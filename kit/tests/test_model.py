"""The model: sizes, a sane start, the ability to learn, repeatability, checkpoints."""
import json
import math
import os
import tempfile
import unittest

import torch

import _common  # noqa: F401
import model as M
import prepare
import train

DEFAULT = {"vocab": 66, "ctx": 32, "width": 32, "heads": 4, "layers": 2, "mlp": 4}


def run_dir(text, vocab="auto"):
    d = tempfile.mkdtemp(prefix="mfs-kit-")
    path = os.path.join(d, "text.txt")
    with open(path, "w", encoding="utf-8") as fh:
        fh.write(text)
    with open(os.path.join(d, "data.json"), "w", encoding="utf-8") as fh:
        json.dump(prepare.prepare(path, vocab), fh, ensure_ascii=False)
    return d


class ModelTests(unittest.TestCase):
    def test_shapes_and_parameter_count(self):
        m = M.GPT(DEFAULT)
        self.assertEqual(m.count_parameters(), 30528)
        for cfg in ({"vocab": 66, "ctx": 32, "width": 48, "heads": 4, "layers": 2, "mlp": 4},
                    {"vocab": 66, "ctx": 48, "width": 64, "heads": 4, "layers": 3, "mlp": 4}):
            V, T, C, L = cfg["vocab"], cfg["ctx"], cfg["width"], cfg["layers"]
            self.assertEqual(M.GPT(cfg).count_parameters(), 2 * V * C + T * C + L * (12 * C * C + 10 * C) + 2 * C)
        logits, loss = m(torch.zeros(3, 32, dtype=torch.long), torch.zeros(3, 32, dtype=torch.long))
        self.assertEqual(tuple(logits.shape), (3, 32, 66))
        self.assertEqual(loss.dim(), 0)
        table = M.tensor_table(DEFAULT)
        self.assertEqual(len(table), 27)
        state = m.state_dict()
        self.assertEqual(sorted(k for _, k, _ in table), sorted(state.keys()))
        for _, key, shape in table:
            self.assertEqual(tuple(state[key].shape), tuple(shape))

    def test_loss_at_the_start_is_close_to_ln_v(self):
        for seed in (1337, 1, 2):
            torch.manual_seed(seed)
            m = M.GPT(DEFAULT)
            g = torch.Generator().manual_seed(seed)
            x = torch.randint(0, 66, (8, 32), generator=g)
            y = torch.randint(0, 66, (8, 32), generator=g)
            self.assertLess(abs(m(x, y)[1].item() - math.log(66)) / math.log(66), 0.05)

    def test_one_batch_is_memorised(self):
        torch.manual_seed(3)
        m = M.GPT(DEFAULT)
        opt = M.make_optimizer(m, 0.006)
        g = torch.Generator().manual_seed(5)
        x = torch.randint(0, 66, (4, 16), generator=g)
        y = torch.randint(0, 66, (4, 16), generator=g)
        loss, steps = 9.0, 0
        while steps < 400 and loss >= 0.1:
            for group in opt.param_groups:
                group["lr"] = M.lr_at(steps, 400, 0.006)
            _, l = m(x, y)
            opt.zero_grad()
            l.backward()
            torch.nn.utils.clip_grad_norm_(m.parameters(), 1.0)
            opt.step()
            loss, steps = m(x, y)[1].item(), steps + 1
        self.assertLess(loss, 0.1, "after %d steps" % steps)

    def test_same_seed_same_losses_and_resume_continues_the_log(self):
        d1, d2 = run_dir(_common.filler(6000)), run_dir(_common.filler(6000))
        a = train.train(d1, steps=120, seed=11, device="cpu", quiet=True)
        b = train.train(d2, steps=120, seed=11, device="cpu", quiet=True)
        self.assertEqual(a["losses"], b["losses"])
        c = train.train(run_dir(_common.filler(6000)), steps=120, seed=12, device="cpu", quiet=True)
        self.assertNotEqual(a["losses"], c["losses"])
        with open(os.path.join(d1, "log.csv"), encoding="utf-8") as fh:
            rows = fh.read().strip().split("\n")
        self.assertEqual(rows[0], "step,training_loss,held_out_loss,learning_rate,seconds")
        self.assertEqual([r.split(",")[0] for r in rows[1:]], ["0", "100", "120"])
        r = train.train(d1, steps=250, device="cpu", resume=True, quiet=True)
        self.assertEqual(r["step"], 250)
        self.assertEqual(len(r["losses"]), 130)
        with open(os.path.join(d1, "log.csv"), encoding="utf-8") as fh:
            rows = fh.read().strip().split("\n")
        self.assertEqual([x.split(",")[0] for x in rows[1:]], ["0", "100", "120", "200", "250"])
        model, tok, prov = M.read_model_file(os.path.join(d1, "model.json"))
        self.assertEqual(prov["steps"], 250)
        self.assertEqual(prov["madeBy"], "kit")

    def test_checkpoint_loads_as_weights_only(self):
        d = run_dir(_common.filler(4000))
        train.train(d, steps=20, device="cpu", quiet=True)
        ck = torch.load(os.path.join(d, "ckpt.pt"), weights_only=True)          # must not need pickle's full power
        self.assertEqual(sorted(ck.keys()), ["config", "extra", "itos", "model", "optimizer"])
        self.assertEqual(ck["extra"]["step"], 20)
        model, tok, _ = M.load_checkpoint(os.path.join(d, "ckpt.pt"))
        file_model, _, _ = M.read_model_file(os.path.join(d, "model.json"))
        for (k, a), (_, b) in zip(model.state_dict().items(), file_model.state_dict().items()):
            self.assertTrue(torch.equal(a, b), k)

    def test_init_from_a_model_file_keeps_its_vocabulary(self):
        d = run_dir(_common.filler(4000))
        train.train(d, steps=20, device="cpu", quiet=True)
        d2 = run_dir(_common.filler(4000, seed=9).replace("river", "RIVER"), vocab="text")
        os.replace(os.path.join(d, "model.json"), os.path.join(d2, "start.json"))
        r = train.train(d2, steps=15, device="cpu", init_from=os.path.join(d2, "start.json"), quiet=True)
        self.assertEqual(r["step"], 35)
        _, tok, _ = M.read_model_file(os.path.join(d2, "model.json"))
        self.assertEqual(len(tok.itos), 66)

    def test_bad_settings_are_refused(self):
        d = run_dir(_common.filler(4000))
        for kw in ({"steps": 0}, {"steps": 100001}, {"batch": 5}, {"lr": 0.5}, {"seed": -1}):
            with self.assertRaises(ValueError):
                train.train(d, device="cpu", quiet=True, **kw)


if __name__ == "__main__":
    unittest.main()
