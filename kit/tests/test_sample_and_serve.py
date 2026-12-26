"""The sampler and the local HTTP server."""
import http.client
import json
import threading
import unittest

import torch

import _common  # noqa: F401
import model as M
import sample
import serve


def tiny(seed=1):
    torch.manual_seed(seed)
    m = M.GPT({"vocab": 12, "ctx": 16, "width": 16, "heads": 2, "layers": 1, "mlp": 4})
    return m, M.CharTokenizer(["<unk>"] + list("abcdefghijk"))


class SampleTests(unittest.TestCase):
    def test_repeatable_with_a_seed(self):
        m, tok = tiny()
        a = sample.generate(m, tok, "abc", 40, 0.9, 0, 5)
        self.assertEqual(a, sample.generate(m, tok, "abc", 40, 0.9, 0, 5))
        self.assertNotEqual(a, sample.generate(m, tok, "abc", 40, 0.9, 0, 6))
        self.assertEqual(len(a[1]), 40)

    def test_greedy_at_temperature_zero(self):
        m, tok = tiny()
        _, text = sample.generate(m, tok, "abc", 5, 0, 0, 1)
        ids = tok.encode("abc")
        for ch in text:
            logits, _ = m(torch.tensor([ids[-16:]]))
            want = int(torch.argmax(logits[0, -1]))
            self.assertEqual(tok.stoi.get(ch, 0), want)
            ids.append(want)
        self.assertEqual(sample.pick(torch.zeros(6), 0, 0, None), 0)          # lowest id on ties

    def test_top_k_keeps_only_the_k_best(self):
        g = torch.Generator().manual_seed(3)
        logits = torch.tensor([0.0, 3.0, 1.0, 3.0, 2.0, -1.0])
        seen = {sample.pick(logits, 1.0, 2, g) for _ in range(400)}
        self.assertEqual(seen, {1, 3})
        flat = torch.zeros(6)
        self.assertEqual({sample.pick(flat, 1.0, 2, g) for _ in range(400)}, {0, 1})   # ties: lower id first
        for k in (0, 6, 99):
            self.assertEqual({sample.pick(flat, 1.0, k, g) for _ in range(600)}, {0, 1, 2, 3, 4, 5})

    def test_empty_prompt_bad_values_and_an_overflowing_model(self):
        m, tok = tiny()
        used, text = sample.generate(m, tok, "", 5, 0.8, 0, 1, default_prompt="ab")
        self.assertEqual(used, "ab")
        self.assertEqual(len(text), 5)
        for kw in ({"n_tokens": 0}, {"n_tokens": 2001}, {"temperature": 2.5}, {"temperature": -1},
                   {"top_k": 13}, {"top_k": -1}, {"seed": -5}):
            args = {"n_tokens": 5, "temperature": 0.8, "top_k": 0, "seed": 1}
            args.update(kw)
            with self.assertRaises(sample.GenerationError):
                sample.generate(m, tok, "abc", **args)
        with self.assertRaises(sample.GenerationError):
            sample.generate(m, tok, "a" * 2001, 5)
        with torch.no_grad():
            m.head.weight.fill_(float("inf"))
        with self.assertRaises(sample.GenerationError):
            sample.generate(m, tok, "abc", 5)


class ServeTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        m, tok = tiny()
        cls.server = serve.make_server(m, tok, 0, "ab")
        cls.port = cls.server.server_address[1]
        cls.thread = threading.Thread(target=cls.server.serve_forever, daemon=True)
        cls.thread.start()

    @classmethod
    def tearDownClass(cls):
        cls.server.shutdown()
        cls.server.server_close()

    def ask(self, method, path, body=None, headers=None, raw=None):
        conn = http.client.HTTPConnection("127.0.0.1", self.port, timeout=10)
        h = {"Content-Type": "application/json"} if method == "POST" else {}
        h.update(headers or {})
        payload = raw if raw is not None else (json.dumps(body).encode() if body is not None else None)
        conn.request(method, path, body=payload, headers=h)
        r = conn.getresponse()
        data = r.read()
        conn.close()
        return r.status, (json.loads(data) if data else None), dict(r.getheaders())

    def test_binds_to_this_computer_only(self):
        self.assertEqual(self.server.server_address[0], "127.0.0.1")
        self.assertEqual(serve.ADDRESS, "127.0.0.1")

    def test_health_and_generate_answer(self):
        status, body, headers = self.ask("GET", "/health")
        self.assertEqual(status, 200)
        self.assertEqual(body["ok"], True)
        self.assertEqual(body["vocab"], 12)
        status, body, headers = self.ask("POST", "/generate", {"prompt": "abc", "tokens": 30, "seed": 4})
        self.assertEqual(status, 200)
        self.assertEqual(len(body["text"]), 30)
        self.assertEqual(body["tokens"], 30)
        self.assertNotIn("Access-Control-Allow-Origin", headers)
        again = self.ask("POST", "/generate", {"prompt": "abc", "tokens": 30, "seed": 4})[1]
        self.assertEqual(again["text"], body["text"])
        local_host = {"Host": "localhost:%d" % self.port}
        self.assertEqual(self.ask("POST", "/generate", {"prompt": "abc", "tokens": 5}, local_host)[0], 200)

    def test_limits_and_refusals(self):
        self.assertEqual(self.ask("POST", "/generate", {"prompt": "abc"}, {"Host": "evil.example"})[0], 400)
        self.assertEqual(self.ask("GET", "/health", headers={"Host": "evil.example:%d" % self.port})[0], 400)
        self.assertEqual(self.ask("POST", "/generate", {"prompt": "abc"}, {"Content-Type": "text/plain"})[0], 415)
        form_type = {"Content-Type": "application/x-www-form-urlencoded"}
        self.assertEqual(self.ask("POST", "/generate", {"prompt": "abc"}, form_type)[0], 415)
        self.assertEqual(self.ask("POST", "/generate", raw=b"{not json")[0], 400)
        self.assertEqual(self.ask("POST", "/generate", raw=b"[1, 2]")[0], 400)
        self.assertEqual(self.ask("POST", "/generate", {"prompt": "x" * 2001})[0], 400)
        self.assertEqual(self.ask("POST", "/generate", {"prompt": "abc", "tokens": 501})[0], 400)
        self.assertEqual(self.ask("POST", "/generate", {"prompt": "abc", "tokens": 5, "temperature": 9})[0], 400)
        self.assertEqual(self.ask("POST", "/generate", {"prompt": "x" * 1900, "pad": "y" * 16000})[0], 413)
        self.assertEqual(self.ask("POST", "/other", {"prompt": "abc"})[0], 404)
        self.assertEqual(self.ask("GET", "/generate")[0], 404)
        self.assertEqual(self.ask("PUT", "/generate", {"prompt": "abc"})[0], 405)
        self.assertEqual(self.ask("DELETE", "/health")[0], 405)
        status, body, _ = self.ask("POST", "/generate", {"prompt": "", "tokens": 3})
        self.assertEqual(status, 200)
        self.assertIn("error", self.ask("POST", "/generate", {"tokens": "many"})[1])

    def test_missing_length_is_refused(self):
        import socket
        s = socket.create_connection(("127.0.0.1", self.port), timeout=10)
        request_head = "POST /generate HTTP/1.1\r\nHost: 127.0.0.1:%d\r\nContent-Type: application/json\r\n\r\n"
        s.sendall((request_head % self.port).encode())
        reply = s.recv(4096).decode()
        s.close()
        self.assertTrue(reply.startswith("HTTP/1.0 411") or reply.startswith("HTTP/1.1 411"), reply[:40])


if __name__ == "__main__":
    unittest.main()
