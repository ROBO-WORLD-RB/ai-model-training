"""The learning criterion for the quick preset. It trains for about a minute, so it runs only when MFS_SLOW=1."""
import json
import os
import tempfile
import unittest

import _common
import evaluate
import model as M
import prepare
import train


@unittest.skipUnless(os.environ.get("MFS_SLOW") == "1", "set MFS_SLOW=1 to run the full quick-preset training")
class QuickRun(unittest.TestCase):
    def test_quick_preset_beats_the_baselines_and_learns_real_words(self):
        d = tempfile.mkdtemp(prefix="mfs-kit-")
        data = prepare.prepare(_common.SAMPLE)
        with open(os.path.join(d, "data.json"), "w", encoding="utf-8") as fh:
            json.dump(data, fh, ensure_ascii=False)
        import torch
        torch.manual_seed(1337)
        fresh = M.GPT({"vocab": 66, "ctx": 32, "width": 32, "heads": 4, "layers": 2, "mlp": 4})
        start = evaluate.measure(fresh, M.CharTokenizer(data["itos"]), data, 8)
        r = train.train(d, preset="quick", device="cpu", quiet=True)
        self.assertEqual(r["parameters"], 30528)
        model, tok, prov = M.read_model_file(os.path.join(d, "model.json"))
        end = evaluate.measure(model, tok, data, 8)
        b = end["baselines"]
        print("kit quick run: %.1f s; unseen-text loss %.4f; baselines %.3f / %.3f / %.3f; real-word share %.3f -> %.3f"
              % (r["seconds"], end["heldOut"], b["bigram"], b["unigram"], b["uniform"],
                 start["wordShare"], end["wordShare"]))
        self.assertLess(end["heldOut"], b["bigram"])
        self.assertLess(b["bigram"], b["unigram"])
        self.assertLess(b["unigram"], b["uniform"])
        self.assertLess(start["wordShare"], 0.10)
        self.assertGreaterEqual(end["wordShare"], 0.40)


if __name__ == "__main__":
    unittest.main()
