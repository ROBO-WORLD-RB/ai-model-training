"""Stage 8: how good is the model?

    python evaluate.py --run run [--json]

Scores the model on the held-back text, on training text, and against three simple ways of guessing,
then counts how many of the words it writes are real words from the text.
The definitions are the lab's, to the letter, so numbers from the two can be compared.
"""
import argparse
import json
import math
import os
import sys
import unicodedata

import torch

import model as M


def eval_plan(n_ids, batch, ctx, quick):
    """Which windows of the text get scored. Windows of ctx tokens tile the ids from position 0."""
    nwin = (n_ids - 1) // ctx
    eb = min(batch, nwin)
    nb = nwin // eb
    n = min(16, nb) if quick else nb
    stride = max(1, nwin // (n * eb)) if quick else 1
    return {"nwin": nwin, "batch": eb, "batches": n, "stride": stride, "targets": nb * eb * ctx}


@torch.no_grad()
def held_out_loss(model, ids, batch, quick=False, device="cpu"):
    """Mean loss over whole windows of `ids` (a 1-D tensor). quick: at most 16 batches, spread over the text."""
    ctx = model.config["ctx"]
    plan = eval_plan(len(ids), batch, ctx, quick)
    eb, total = plan["batch"], 0.0
    was_training = model.training
    model.eval()
    for k in range(plan["batches"]):
        offs = [(k * eb + b) * plan["stride"] * ctx for b in range(eb)]
        x = torch.stack([ids[o:o + ctx] for o in offs]).to(device)
        y = torch.stack([ids[o + 1:o + ctx + 1] for o in offs]).to(device)
        total += model(x, y)[1].item()
    model.train(was_training)
    return total / plan["batches"]


def baselines(train_ids, held_ids, vocab, targets):
    """Three simple ways of guessing, scored on the same targets as the held-out loss (held[1..targets]).

    uniform: every token equally likely. unigram: by how common each token is.
    bigram: from the token before (pair counts). 0.1 is added to every count.
    """
    a = 0.1
    uni = [a] * vocab
    big = [[a] * vocab for _ in range(vocab)]
    rows = [a * vocab] * vocab
    for t in train_ids:
        uni[t] += 1
    for u, v in zip(train_ids[:-1], train_ids[1:]):
        big[u][v] += 1
        rows[u] += 1
    total = len(train_ids) + a * vocab
    lu = lb = 0.0
    for i in range(1, targets + 1):
        lu -= math.log(uni[held_ids[i]] / total)
        lb -= math.log(big[held_ids[i - 1]][held_ids[i]] / rows[held_ids[i - 1]])
    return {"uniform": math.log(vocab), "unigram": lu / targets, "bigram": lb / targets}


def _is_word_char(ch):
    return unicodedata.category(ch)[0] in "LM"      # letters and combining marks


def words_in(text):
    """Every maximal run of letters and marks, in order."""
    out, cur = [], []
    for ch in text:
        if _is_word_char(ch):
            cur.append(ch)
        elif cur:
            out.append("".join(cur))
            cur = []
    if cur:
        out.append("".join(cur))
    return out


def word_list(text):
    return [w.lower() for w in words_in(text) if len(w) >= 3]


def word_share(samples, reference, train_space_share):
    """Share of generated words (3 letters or more) that occur in the training text.

    Not applicable (share None) with fewer than 20 words, a reference under 50 words,
    or a text written without spaces.
    """
    total = found = 0
    for s in samples:
        ws = words_in(s)
        if s and _is_word_char(s[-1]) and ws:
            ws = ws[:-1]                              # the last word may be cut off
        for w in ws:
            if len(w) >= 3:
                total += 1
                found += w.lower() in reference
    ok = total >= 20 and len(reference) >= 50 and train_space_share >= 0.08
    return {"share": found / total if ok else None, "words": total, "found": found}


def measure(model, tokenizer, data, batch, seed=1337, device="cpu"):
    """Everything evaluate.py reports, as one dict."""
    from sample import generate_ids                   # the sampler lives in sample.py
    text, n_train = data["text"], data["n_train"]
    ids = torch.tensor(tokenizer.encode(text), dtype=torch.long)
    train, held = ids[:n_train], ids[n_train:]
    plan = eval_plan(len(held), batch, model.config["ctx"], False)
    out = {"heldOut": held_out_loss(model, held, batch, device=device),
           "train": held_out_loss(model, train[:len(held)], batch, device=device),
           "baselines": baselines(train.tolist(), held.tolist(), model.config["vocab"], plan["targets"])}
    train_text = text[:n_train]
    prompt = tokenizer.encode(data.get("prompt") or text[:4])
    gen = torch.Generator().manual_seed(seed + 7919)
    rows = generate_ids(model, [prompt] * 8, 150, 1.0, 0, gen, device)
    samples = [tokenizer.decode(r[len(prompt):]) for r in rows]
    space = sum(ch in " \n" for ch in train_text) / max(1, len(train_text))
    ws = word_share(samples, set(word_list(train_text)), space)
    out.update({"wordShare": ws["share"], "words": ws["words"], "parameters": model.count_parameters()})
    return out


def main(argv=None):
    ap = argparse.ArgumentParser(description="Score a trained model.")
    ap.add_argument("--run", default="run")
    ap.add_argument("--json", action="store_true", help="print one JSON object and nothing else")
    ap.add_argument("--batch", type=int, default=8)
    args = ap.parse_args(argv)
    try:
        with open(os.path.join(args.run, "data.json"), encoding="utf-8") as fh:
            data = json.load(fh)
        model, tokenizer, prov = M.read_model_file(os.path.join(args.run, "model.json"))
    except (OSError, ValueError) as err:
        print("evaluate: " + str(err), file=sys.stderr)
        return 1
    torch.manual_seed(0)
    r = measure(model, tokenizer, data, int(prov.get("batch", args.batch)), int(prov.get("seed", 1337)))
    r["steps"] = prov.get("steps")
    if args.json:
        print(json.dumps(r))
        return 0
    b = r["baselines"]
    print("Model: %d weights, %s training steps." % (r["parameters"], r["steps"]))
    print("Loss on training text:                     %.4f" % r["train"])
    print("Loss on unseen text (held-out):            %.4f" % r["heldOut"])
    print("Guessing from the character before:        %.4f   (pair counts)" % b["bigram"])
    print("Guessing by how common each character is:  %.4f" % b["unigram"])
    print("Guessing every character equally:          %.4f" % b["uniform"])
    if r["wordShare"] is None:
        print("Real-word share: not applicable to this text.")
    else:
        print("Real words: %d of every 100 words it writes are words from the text (counted over %d words)."
              % (round(100 * r["wordShare"]), r["words"]))
    print("Lower loss is better. A model worth keeping beats all three ways of guessing.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
