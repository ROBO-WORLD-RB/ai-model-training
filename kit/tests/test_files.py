"""The model file validator, and a scan of what the kit imports."""
import ast
import base64
import copy
import json
import os
import struct
import sys
import tempfile
import unittest

import torch

import _common
import model as M

FIXTURE = os.path.join(os.path.dirname(os.path.abspath(__file__)), "fixtures", "parity.json")


def set_f32(f, tensor, index, value):
    raw = bytearray(base64.b64decode(f["tensors"][tensor]["data"]))
    struct.pack_into("<f", raw, 4 * index, value)
    f["tensors"][tensor]["data"] = base64.b64encode(bytes(raw)).decode("ascii")


class FileTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        with open(FIXTURE, encoding="utf-8") as fh:
            fx = json.load(fh)
        cls.good, cls.q8 = fx["model"], fx["q8"]

    def refused(self, data, words):
        with self.assertRaises(M.ModelFileError) as cm:
            M.validate_model_file(data)
        self.assertIn(words, str(cm.exception))

    def test_valid_files_load(self):
        for f in (self.good, self.q8):
            v = M.validate_model_file(json.dumps(f))
            model, tok = M.model_from_validated(v)
            self.assertEqual(model.count_parameters(), sum(len(t) for t in v["tensors"].values()))
        self.assertEqual(M.validate_model_file(self.good)["provenance"]["madeBy"], "tools")

    def test_every_damaged_file_is_refused_with_its_reason(self):
        def damaged(fn, q8=False):
            f = copy.deepcopy(self.q8 if q8 else self.good)
            fn(f)
            return json.dumps(f)
        cases = [
            (json.dumps(self.good)[:5000], "not a JSON file"),
            (json.dumps([self.good]), "top level is not an object"),
            (damaged(lambda f: f.update(version=2)), "version 1 model file"),
            (damaged(lambda f: f.update(format="other")), "version 1 model file"),
            (damaged(lambda f: f["config"].update(vocab=300)), "vocabulary must have 2 to 256"),
            (damaged(lambda f: f["config"].update(ctx=4)), "context must be 8 to 128"),
            (damaged(lambda f: f["config"].update(width=18, heads=4)), "divide evenly"),
            (damaged(lambda f: f["config"].update(heads=3)), "heads must be 1, 2, 4 or 8"),
            (damaged(lambda f: f["config"].update(layers=9)), "1 to 6 layers"),
            (damaged(lambda f: f["config"].update(mlp=2)), "MLP ratio must be 4"),
            (damaged(lambda f: f["config"].update(ctx=8.5)), "whole number"),
            (damaged(lambda f: f["config"].update(width="16")), "whole number"),
            (damaged(lambda f: f["tokenizer"]["itos"].pop()), "exactly"),
            (damaged(lambda f: f["tokenizer"]["itos"].__setitem__(0, "x")), "must be <unk>"),
            (damaged(lambda f: f["tokenizer"]["itos"].__setitem__(3, "ab")), "not a single character"),
            (damaged(lambda f: f["tokenizer"]["itos"].__setitem__(3, f["tokenizer"]["itos"][2])), "repeats"),
            (damaged(lambda f: f.update(encoding="f64")), "f32 or q8"),
            (damaged(lambda f: f["tensors"].pop()), "exactly"),
            (damaged(lambda f: f["tensors"][2].update(shape=[1, 16])), "wrong shape"),
            (damaged(lambda f: f["tensors"][0].update(data=f["tensors"][0]["data"][4:])), "wrong amount of data"),
            (damaged(lambda f: f["tensors"][0].update(data="!" + f["tensors"][0]["data"][1:])), "not valid base64"),
            (damaged(lambda f: set_f32(f, 0, 7, float("nan"))), "not a number"),
            (damaged(lambda f: set_f32(f, 4, 0, float("inf"))), "not a number"),
            (damaged(lambda f: set_f32(f, 4, 3, 1e6)), "larger than 10,000"),
            (damaged(lambda f: f["tensors"][0].update(scale=-0.01), q8=True), "invalid range"),
            (damaged(lambda f: f["tensors"][0].pop("lo"), q8=True), "invalid range"),
            (damaged(lambda f: f["tensors"][0].update(scale=1000), q8=True), "larger than 10,000"),
            (damaged(lambda f: f.update(padding="x" * (9 * 1024 * 1024))), "larger than 8 MB"),
        ]
        for data, words in cases:
            with self.subTest(words=words):
                self.refused(data, words)
        lone = damaged(lambda f: f["tokenizer"]["itos"].__setitem__(3, "\ud800"))     # a lone surrogate
        self.assertTrue("\\ud800" in lone)
        self.refused(lone, "not a single character")
        self.refused('{"format": "mfs-model", "version": 1, "config": {"vocab": NaN}}', "not a JSON file")

    def test_hostile_keys_and_oversize_files(self):
        text = json.dumps(self.good)
        polluted_config = '"config": {"__proto__": {"vocab": 300}, "__class__": "x", '
        hostile = ('{"__proto__": {"polluted": 1}, "constructor": {"prototype": {"polluted": 1}}, '
                   + text[1:].replace('"config": {', polluted_config, 1))
        v = M.validate_model_file(hostile)
        self.assertEqual(v["config"], M.validate_model_file(text)["config"])
        self.assertEqual(sorted(v.keys()), ["config", "encoding", "itos", "provenance", "tensors"])
        f = copy.deepcopy(self.good)
        f["provenance"].update(evil="x", textTitle="<b>" * 200, steps=float("inf"))
        p = M.validate_model_file(f)["provenance"]
        self.assertNotIn("evil", p)
        self.assertNotIn("steps", p)
        self.assertEqual(len(p["textTitle"]), 200)
        d = tempfile.mkdtemp(prefix="mfs-kit-")
        big = os.path.join(d, "big.json")
        with open(big, "wb") as fh:
            fh.truncate(9 * 1024 * 1024)
        with self.assertRaises(M.ModelFileError) as cm:
            M.read_model_file(big)
        self.assertIn("8 MB", str(cm.exception))

    def test_write_then_read_is_exact(self):
        torch.manual_seed(2)
        m = M.GPT({"vocab": 12, "ctx": 16, "width": 16, "heads": 2, "layers": 2, "mlp": 4})
        itos = ["<unk>"] + list("abcdefghijk")
        d = tempfile.mkdtemp(prefix="mfs-kit-")
        path = os.path.join(d, "m.json")
        M.write_model_file(path, m, itos, {"madeBy": "kit", "steps": 3})
        back, tok, prov = M.read_model_file(path)
        for (k, a), (_, b) in zip(m.state_dict().items(), back.state_dict().items()):
            self.assertTrue(torch.equal(a, b), k)
        self.assertEqual(tok.itos, itos)
        self.assertEqual(prov, {"madeBy": "kit", "steps": 3})
        M.write_model_file(path, m, itos, {}, encoding="q8")
        q, _, _ = M.read_model_file(path)
        for (k, a), (_, b) in zip(m.state_dict().items(), q.state_dict().items()):
            span = (a.max() - a.min()).item()
            self.assertLessEqual((a - b).abs().max().item(), span / 255 / 2 + 1e-6, k)


class ImportScan(unittest.TestCase):
    def test_the_kit_imports_only_the_standard_library_and_torch(self):
        own = {"model", "prepare", "train", "evaluate", "sample", "serve", "_common"}
        allowed = set(sys.stdlib_module_names) | {"torch"} | own
        seen = set()
        for folder in (_common.KIT, os.path.join(_common.KIT, "tests")):
            for name in sorted(os.listdir(folder)):
                if not name.endswith(".py"):
                    continue
                with open(os.path.join(folder, name), encoding="utf-8") as fh:
                    tree = ast.parse(fh.read(), filename=name)
                for node in ast.walk(tree):
                    if isinstance(node, ast.Import):
                        seen.update(a.name.split(".")[0] for a in node.names)
                    elif isinstance(node, ast.ImportFrom) and node.level == 0:
                        seen.add(node.module.split(".")[0])
        self.assertEqual(seen - allowed, set())
        self.assertIn("torch", seen)


if __name__ == "__main__":
    unittest.main()
