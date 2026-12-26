"""Stages 2 to 4: read a text, clean it, hold a tenth back, and build the vocabulary.

    python prepare.py --text data/sample.txt --run run

Writes run/data.json. Any plain-text file works, in any language, from 2,000 to 2,000,000 characters.
"""
import argparse
import json
import os
import sys

import model as M


def prepare(path, vocab="auto"):
    """Returns the dict that becomes data.json. Raises ValueError with a message a person can act on."""
    if os.path.getsize(path) > M.MAX_FILE_BYTES:
        raise ValueError("This file is larger than 8 MB. The kit reads text files up to 8 MB.")
    with open(path, "rb") as fh:
        raw = fh.read().decode("utf-8", errors="replace")
    if "\x00" in raw or raw.count("\ufffd") > 0.01 * max(1, len(raw)):
        raise ValueError("This does not look like plain text. Use a .txt file saved as UTF-8.")
    text, counts = M.clean_text(raw)
    n = len(text)
    if n < M.MIN_TEXT:
        raise ValueError("After cleaning, this text has %d characters. The kit needs at least 2,000." % n)
    if n > M.MAX_TEXT:
        raise ValueError("After cleaning, this text has %d characters. The kit accepts up to 2,000,000." % n)
    n_train = int(0.9 * n)                       # the last tenth is held back as unseen text
    fits_lab = all(ch in M.LAB_ALPHABET for ch in set(text))
    use_lab = vocab == "lab" or (vocab == "auto" and fits_lab)
    itos = M.lab_vocab() if use_lab else M.build_vocab(text[:n_train])
    tok = M.CharTokenizer(itos)
    return {"version": 1, "source": os.path.basename(path), "chars": n, "hash": M.fnv1a(text), "counts": counts,
            "vocabulary": "the lab's 65-character alphabet" if use_lab else "built from this text",
            "itos": itos, "n_train": n_train, "n_held": n - n_train, "distinct": len(set(text)),
            "unknown": tok.count_unknown(text), "prompt": text[:4], "text": text}


def main(argv=None):
    ap = argparse.ArgumentParser(description="Clean a text, split it and build its vocabulary.")
    ap.add_argument("--text", required=True, help="a plain-text file (UTF-8)")
    ap.add_argument("--run", default="run", help="folder for this run's files")
    ap.add_argument("--vocab", choices=("auto", "text", "lab"), default="auto",
                    help="auto: use the lab's alphabet when the text fits inside it, else build one from the text")
    args = ap.parse_args(argv)
    try:
        data = prepare(args.text, args.vocab)
    except (OSError, ValueError) as err:
        print("prepare: " + str(err), file=sys.stderr)
        return 1
    os.makedirs(args.run, exist_ok=True)
    with open(os.path.join(args.run, "data.json"), "w", encoding="utf-8") as fh:
        json.dump(data, fh, ensure_ascii=False)
    c = data["counts"]
    print("Read %s: %d characters." % (args.text, c["charsBefore"]))
    print("Cleaning removed: %d repeated paragraphs, %d spaces at line ends, %d extra blank lines, "
          "%d control characters."
          % (c["duplicates"], c["trailingSpaces"], c["blankLines"], c["controls"]))
    print("Kept %d characters, %d different ones." % (data["chars"], data["distinct"]))
    print("Split: %d for training, %d held back as unseen text." % (data["n_train"], data["n_held"]))
    print("Vocabulary: %d tokens (%s). Characters outside it: %d."
          % (len(data["itos"]), data["vocabulary"], data["unknown"]["total"]))
    print("Wrote %s" % os.path.join(args.run, "data.json"))
    return 0


if __name__ == "__main__":
    sys.exit(main())
