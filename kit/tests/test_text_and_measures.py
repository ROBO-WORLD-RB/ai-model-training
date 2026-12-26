"""Cleaning, vocabulary, baselines and the real-word share."""
import json
import os
import tempfile
import unittest

import torch

import _common
import evaluate
import model as M
import prepare

FIXTURE = os.path.join(os.path.dirname(os.path.abspath(__file__)), "fixtures", "parity.json")
LINE = ("K\u025bk\u025b y\u025b d\u025b\u014b, \u0254 \u014b "
        "\u0926\u0947\u0935\u0928\u093e\u0917\u0930\u0940 \U0001F600 \u4f60\u597d. ")


class TextTests(unittest.TestCase):
    def write(self, text):
        d = tempfile.mkdtemp(prefix="mfs-kit-")
        path = os.path.join(d, "t.txt")
        with open(path, "w", encoding="utf-8", newline="") as fh:
            fh.write(text)
        return path

    def test_any_script_survives_and_rare_characters_are_counted(self):
        data = prepare.prepare(self.write(LINE * 80))
        self.assertEqual(data["vocabulary"], "built from this text")
        tok = M.CharTokenizer(data["itos"])
        for ch in "\u025b\u0254\u014b\u0947\U0001F600\u4f60":
            self.assertIn(ch, tok.stoi)
        self.assertEqual(tok.decode(tok.encode(data["text"])), data["text"])
        self.assertEqual(data["unknown"], {"distinct": 0, "total": 0})
        # 336 different characters, the rare ones in the training part
        many = "".join(chr(0x4E00 + i) for i in range(300)) + LINE * 80
        d2 = prepare.prepare(self.write(many), "text")
        self.assertEqual(len(d2["itos"]), 256)
        self.assertGreater(d2["unknown"]["total"], 0)
        back = M.CharTokenizer(d2["itos"]).decode(M.CharTokenizer(d2["itos"]).encode(d2["text"]))
        self.assertEqual(len(back), len(d2["text"]))
        self.assertEqual(back.count("\ufffd"), d2["unknown"]["total"])

    def test_cleaning_counts_and_the_split(self):
        para = "This paragraph is long enough to count as a repeat when seen twice."
        raw = ("\ufeffOne\ttwo  \r\nthree\rfour\u0007 \n\n\n\n" + para + "\n\n" + para + "\n\n"
               + _common.filler(3000) + "\n")
        data = prepare.prepare(self.write(raw))
        c = data["counts"]
        counts = [c["lineEndings"], c["tabs"], c["controls"], c["trailingSpaces"], c["blankLines"], c["duplicates"]]
        self.assertEqual(counts, [2, 1, 2, 3, 2, 1])
        self.assertEqual(data["n_train"], int(0.9 * data["chars"]))
        self.assertEqual(data["n_train"] + data["n_held"], data["chars"])
        self.assertEqual(data["vocabulary"], "the lab's 65-character alphabet")
        self.assertEqual(len(data["itos"]), 66)

    def test_the_sample_text_is_already_clean(self):
        data = prepare.prepare(_common.SAMPLE)
        self.assertEqual(data["chars"], 120048)
        self.assertEqual(data["hash"], "c8bab959")
        self.assertEqual(data["counts"]["charsBefore"], 120048)
        self.assertEqual(len(data["itos"]), 66)

    def test_short_binary_and_oversize_texts_are_refused(self):
        for text, word in ((_common.filler(1999), "at least 2,000"), ("ab\x00" * 1000, "plain text")):
            with self.assertRaises(ValueError) as cm:
                prepare.prepare(self.write(text))
            self.assertIn(word, str(cm.exception))
        big = self.write("x")
        with open(big, "wb") as fh:
            fh.truncate(9 * 1024 * 1024)
        with self.assertRaises(ValueError) as cm:
            prepare.prepare(big)
        self.assertIn("8 MB", str(cm.exception))


class MeasureTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        with open(FIXTURE, encoding="utf-8") as fh:
            cls.fx = json.load(fh)

    def test_baselines_match_the_lab_and_are_ordered_on_the_sample(self):
        b = self.fx["baselines"]
        mine = evaluate.baselines(b["train"], b["held"], b["vocab"], b["targets"])
        for key in ("uniform", "unigram", "bigram"):
            self.assertAlmostEqual(mine[key], b["result"][key], places=12)
        data = prepare.prepare(_common.SAMPLE)
        ids = M.CharTokenizer(data["itos"]).encode(data["text"])
        train, held = ids[:data["n_train"]], ids[data["n_train"]:]
        plan = evaluate.eval_plan(len(held), 8, 32, False)
        r = evaluate.baselines(train, held, 66, plan["targets"])
        self.assertLess(r["bigram"], r["unigram"])
        self.assertLess(r["unigram"], r["uniform"])
        self.assertAlmostEqual(r["unigram"], 3.0012, places=3)
        self.assertAlmostEqual(r["bigram"], 2.1444, places=3)

    def test_real_word_share_on_fixed_strings(self):
        w = self.fx["wordShare"]
        ref = set(evaluate.word_list(w["trainText"]))
        self.assertIn("cafe\u0301", ref)            # a combining mark stays inside its word
        mine = evaluate.word_share(w["samples"], ref, 0.19)
        self.assertEqual(mine["words"], w["result"]["words"])
        self.assertEqual(mine["found"], w["result"]["found"])
        self.assertAlmostEqual(mine["share"], w["result"]["share"], places=12)
        self.assertIsNone(evaluate.word_share(w["samples"], ref, 0.01)["share"])         # text without spaces
        self.assertIsNone(evaluate.word_share(["the goat runs"], ref, 0.19)["share"])    # too few words
        self.assertIsNone(evaluate.word_share(w["samples"], {"the", "goat"}, 0.19)["share"])

    def test_evaluation_windows_match_the_lab(self):
        expected_plan = {"nwin": 6, "batch": 6, "batches": 1, "stride": 1, "targets": 192}
        self.assertEqual(evaluate.eval_plan(200, 8, 32, False), expected_plan)
        p = evaluate.eval_plan(12005, 8, 32, True)
        self.assertEqual((p["nwin"], p["batch"], p["batches"], p["stride"]), (375, 8, 16, 2))
        torch.manual_seed(1)
        m = M.GPT({"vocab": 20, "ctx": 32, "width": 16, "heads": 2, "layers": 1, "mlp": 4})
        ids = torch.arange(200) % 20
        self.assertTrue(0 < evaluate.held_out_loss(m, ids, 8) < 10)


if __name__ == "__main__":
    unittest.main()
