"""PyTorch against the browser engine: same weights and batch, same numbers.

The fixture was written by the site's JavaScript engine (tests/engine/parity.test.js in the site's
project). These tests rebuild the model from the fixture's model file and compare.
"""
import base64
import json
import os
import struct
import sys
import unittest

import torch

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."))
import model as M  # noqa: E402

FIXTURE = os.path.join(os.path.dirname(os.path.abspath(__file__)), "fixtures", "parity.json")


def floats(b64):
    raw = base64.b64decode(b64)
    return list(struct.unpack("<%df" % (len(raw) // 4), raw))


class Parity(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        with open(FIXTURE, encoding="utf-8") as fh:
            cls.fx = json.load(fh)
        torch.manual_seed(0)

    def build(self):
        fx = self.fx
        model, tok = M.model_from_validated(M.validate_model_file(fx["model"]))
        idx = torch.tensor(fx["idx"]).view(fx["B"], fx["T"])
        tgt = torch.tensor(fx["tgt"]).view(fx["B"], fx["T"])
        return model, idx, tgt

    def flat(self, model, grad=False):
        state = dict(model.named_parameters())
        out = []
        for _, key, _ in M.tensor_table(model.config):
            t = state[key].grad if grad else state[key].detach()
            out.append(t.flatten())
        return torch.cat(out)

    def test_logits_and_loss(self):
        fx = self.fx
        model, idx, tgt = self.build()
        logits, loss = model(idx, tgt)
        self.assertLessEqual(abs(loss.item() - fx["loss"]), 1e-4)
        js = torch.tensor(floats(fx["logits"])).view_as(logits)
        self.assertLessEqual((logits - js).abs().max().item(), 1e-4)
        print("parity: loss diff %.2e, logits max diff %.2e"
              % (abs(loss.item() - fx["loss"]), (logits - js).abs().max().item()))

    def test_gradients_per_tensor(self):
        fx = self.fx
        model, idx, tgt = self.build()
        model(idx, tgt)[1].backward()
        js = torch.tensor(floats(fx["grads"]))
        state, o, worst = dict(model.named_parameters()), 0, 0.0
        for name, key, _ in M.tensor_table(model.config):
            g = state[key].grad.flatten()
            j = js[o:o + g.numel()]
            o += g.numel()
            rel = ((g - j).norm() / (g.norm() + j.norm() + 1e-30)).item()
            worst = max(worst, rel)
            self.assertLessEqual(rel, 1e-3, name)
        self.assertEqual(o, js.numel())
        print("parity: worst tensor-level gradient error %.2e" % worst)

    def test_one_optimiser_step(self):
        fx = self.fx
        model, idx, tgt = self.build()
        opt = M.make_optimizer(model, fx["lr"])
        model(idx, tgt)[1].backward()
        norm = torch.nn.utils.clip_grad_norm_(model.parameters(), 1.0)
        self.assertLessEqual(abs(norm.item() - fx["gradNorm"]) / fx["gradNorm"], 1e-4)
        grads = self.flat(model, grad=True).clone()          # after clipping
        opt.step()
        diff = (self.flat(model) - torch.tensor(floats(fx["after"]))).abs()
        # Adam's first update is lr * g / (|g| + 1e-8). Where a gradient is within a hundred times 1e-8 of
        # zero, float32 rounding in g decides the result, so those few elements get the loose bound lr.
        firm = grads.abs() >= 1e-6
        self.assertGreater(int(firm.sum()), 0.98 * grads.numel())
        self.assertLessEqual(diff[firm].max().item(), 1e-5)
        self.assertLessEqual(diff.max().item(), fx["lr"])
        n_soft = int((~firm).sum())
        print("parity: weights after one clipped AdamW step, max diff %.2e on %d elements; "
              "%d elements with a gradient under 1e-6 differ by at most %.2e"
              % (diff[firm].max().item(), int(firm.sum()), n_soft, diff[~firm].max().item() if n_soft else 0.0))

    def test_eight_bit_weights_agree_exactly(self):
        fx = self.fx
        v = M.validate_model_file(fx["q8"])
        decoded = [x for name, _, _ in M.tensor_table(v["config"]) for x in v["tensors"][name]]
        self.assertEqual(decoded[::8], floats(fx["q8sample"]))
        model, _, _ = self.build()
        mine = M.model_file_object(model, fx["model"]["tokenizer"]["itos"], {}, encoding="q8")
        for a, b in zip(mine["tensors"], fx["q8"]["tensors"]):
            self.assertEqual(a["data"], b["data"], a["name"])
            self.assertEqual(a["lo"], b["lo"])
            self.assertEqual(a["scale"], b["scale"])
        f32 = M.model_file_object(model, fx["model"]["tokenizer"]["itos"], fx["model"]["provenance"])
        self.assertEqual(f32["tensors"], fx["model"]["tensors"])
        self.assertEqual(f32["config"], fx["model"]["config"])

    def test_cleaning_vocabulary_and_schedule(self):
        c = self.fx["clean"]
        text, counts = M.clean_text(c["raw"])
        self.assertEqual(text, c["text"])
        self.assertEqual(counts, c["counts"])
        self.assertEqual(M.build_vocab(text), c["vocab"])
        self.assertEqual(M.fnv1a(text), c["hash"])
        tok = M.CharTokenizer(c["vocab"])
        self.assertEqual(tok.decode(tok.encode(text)), text)
        for ch in "\u025b\u0254\u014b\u0947\U0001F600\u4f60":
            self.assertIn(ch, tok.stoi)
        self.assertEqual(tok.count_unknown(text + "\u2603\u2603q"), {"distinct": 2, "total": 3})
        for step, total, peak, want in self.fx["schedule"]:
            self.assertAlmostEqual(M.lr_at(step, total, peak), want, places=15)


if __name__ == "__main__":
    unittest.main()
