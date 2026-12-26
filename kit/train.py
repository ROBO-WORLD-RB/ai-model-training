"""Stages 5 to 7: create a model with random weights and train it.

    python train.py --run run --preset quick

Each step: take a batch of snippets, let the model guess every next character, measure the loss,
work out how each weight should change, and change it slightly. Every 100 steps the model is scored
on the held-back text and a checkpoint is saved, so a stopped run can continue with --resume.

Writes run/ckpt.pt (for resuming), run/model.json (the finished model; the browser lab loads it)
and run/log.csv (step, training loss, held-out loss, learning rate, seconds).
"""
import argparse
import csv
import datetime
import json
import math
import os
import sys
import time

import torch

import model as M
from evaluate import held_out_loss

PRESETS = {
    # the lab's default model: 30,528 weights with the lab's alphabet
    "quick": {"ctx": 32, "width": 32, "heads": 4, "layers": 2, "batch": 8, "steps": 1200, "lr": 0.006},
    # about 200,000 weights; still loads in the lab
    "small": {"ctx": 64, "width": 64, "heads": 4, "layers": 4, "batch": 16, "steps": 2000, "lr": 0.004},
}
EVAL_EVERY = 100


def train(run, preset="quick", steps=None, batch=None, lr=None, seed=1337, device="auto",
          resume=False, init_from=None, quiet=False):
    """Trains and returns a summary dict. Raises ValueError with a readable message on bad input."""
    say = (lambda *a: None) if quiet else print
    with open(os.path.join(run, "data.json"), encoding="utf-8") as fh:
        data = json.load(fh)
    p = PRESETS[preset]
    hyper = {"batch": p["batch"] if batch is None else batch,
             "steps": p["steps"] if steps is None else steps,
             "lr": p["lr"] if lr is None else lr}
    in_range = 1 <= hyper["steps"] <= 100000 and 0.00001 <= hyper["lr"] <= 0.1
    if not in_range or hyper["batch"] not in (4, 8, 16, 32, 64):
        raise ValueError("Steps must be 1 to 100000, the batch size 4, 8, 16, 32 or 64, "
                         "and the learning rate 0.00001 to 0.1.")
    if not 0 <= seed <= 4294967295:
        raise ValueError("The seed must be a whole number from 0 to 4294967295.")
    dev = M.pick_device(device)
    ckpt_path, log_path = os.path.join(run, "ckpt.pt"), os.path.join(run, "log.csv")
    gen = torch.Generator().manual_seed(seed + 1)        # the stream that picks batches
    start, elapsed = 0, 0.0

    if resume:
        model, tokenizer, ck = M.load_checkpoint(ckpt_path)
        optimizer = M.make_optimizer(model, hyper["lr"])
        optimizer.load_state_dict(ck["optimizer"])
        extra = ck["extra"]
        start, seed, elapsed = int(extra["step"]), int(extra["seed"]), float(extra["seconds"])
        hyper = {"batch": int(extra["batch"]), "steps": int(extra["steps"]) if steps is None else steps,
                 "lr": float(extra["lr"])}
        gen.set_state(extra["batch_rng"])
        say("Resuming at step %d of %d." % (start, hyper["steps"]))
    elif init_from:
        model, tokenizer, prov = M.read_model_file(init_from)       # validated like any model file
        start = int(prov.get("steps", 0))
        hyper["steps"] = start + hyper["steps"]
        optimizer = M.make_optimizer(model, hyper["lr"])
        say("Starting from %s at step %d. Its vocabulary is kept: %d characters of this text are outside it."
            % (init_from, start, tokenizer.count_unknown(data["text"])["total"]))
    else:
        torch.manual_seed(seed)                                        # the stream that draws the starting weights
        tokenizer = M.CharTokenizer(data["itos"])
        cfg = {"vocab": len(data["itos"]), "ctx": p["ctx"], "width": p["width"], "heads": p["heads"],
               "layers": p["layers"], "mlp": 4}
        model = M.GPT(M.check_config(cfg))
        optimizer = M.make_optimizer(model, hyper["lr"])

    model.to(dev).train()
    ids = torch.tensor(tokenizer.encode(data["text"]), dtype=torch.long)
    train_ids, held_ids = ids[:data["n_train"]], ids[data["n_train"]:]
    ctx, B = model.config["ctx"], hyper["batch"]
    say("Model: %d weights (width %d, %d layers, context %d). Device: %s. "
        "Text: %d characters for training, %d held back."
        % (model.count_parameters(), model.config["width"], model.config["layers"], ctx, dev,
           len(train_ids), len(held_ids)))

    new_log = not (resume and os.path.exists(log_path))
    log = open(log_path, "w" if new_log else "a", newline="", encoding="utf-8")
    writer = csv.writer(log)
    if new_log:
        writer.writerow(["step", "training_loss", "held_out_loss", "learning_rate", "seconds"])
        first = held_out_loss(model, held_ids, B, quick=True, device=dev)
        writer.writerow([start, "", "%.5f" % first, "", "%.1f" % elapsed])
        say("step %5d   loss on unseen text %.4f   (pure guessing would be %.4f)"
            % (start, first, math.log(model.config["vocab"])))

    def save(step, held, seconds):
        extra = {"step": step, "seed": seed, "batch": B, "steps": hyper["steps"], "lr": hyper["lr"], "seconds": seconds,
                 "batch_rng": gen.get_state(), "held_out": float(held)}
        M.save_checkpoint(ckpt_path, model, optimizer, tokenizer.itos, extra)

    t0, losses, reason, held = time.time(), [], "complete", float("nan")
    for step in range(start, hyper["steps"]):
        rate = M.lr_at(step, hyper["steps"], hyper["lr"]) if not init_from else hyper["lr"]
        for group in optimizer.param_groups:
            group["lr"] = rate
        offs = torch.randint(0, len(train_ids) - ctx, (B,), generator=gen).tolist()
        x = torch.stack([train_ids[o:o + ctx] for o in offs]).to(dev)
        y = torch.stack([train_ids[o + 1:o + ctx + 1] for o in offs]).to(dev)
        _, loss = model(x, y)
        if not math.isfinite(loss.item()):
            reason = "diverged"
            break
        optimizer.zero_grad(set_to_none=True)
        loss.backward()
        torch.nn.utils.clip_grad_norm_(model.parameters(), 1.0)
        optimizer.step()
        losses.append(loss.item())
        done = step + 1
        if done % EVAL_EVERY == 0 or done == hyper["steps"]:
            final = done == hyper["steps"]
            held = held_out_loss(model, held_ids, B, quick=not final, device=dev)
            now = elapsed + time.time() - t0
            mean = sum(losses[-EVAL_EVERY:]) / len(losses[-EVAL_EVERY:])
            writer.writerow([done, "%.5f" % mean, "%.5f" % held, "%.6f" % rate, "%.1f" % now])
            log.flush()
            say("step %5d   loss on training text %.4f   on unseen text %.4f   %.1f s" % (done, mean, held, now))
            save(done, held, now)
    elapsed += time.time() - t0
    log.close()
    step_now = start + len(losses)
    if reason == "diverged":
        say("The loss stopped being a number, which usually means the learning rate is too high. Try a lower --lr.")
        return {"reason": reason, "step": step_now, "losses": losses}
    model_path = os.path.join(run, "model.json")
    provenance = {"madeBy": "kit", "engine": "torch", "textId": "custom",
                  "textTitle": data.get("source", "a text file"), "textChars": data["chars"],
                  "textHash": data["hash"], "seed": seed, "steps": step_now, "batch": B,
                  "peakLr": hyper["lr"], "heldOutLoss": held,
                  "created": datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")}
    M.write_model_file(model_path, model.cpu(), tokenizer.itos, provenance)
    say("Done: %d steps in %.1f seconds. Loss on unseen text: %.4f." % (len(losses), elapsed, held))
    say("Wrote %s, %s and %s" % (ckpt_path, model_path, log_path))
    return {"reason": reason, "step": step_now, "losses": losses, "heldOut": held, "seconds": elapsed,
            "parameters": model.count_parameters()}


def main(argv=None):
    ap = argparse.ArgumentParser(description="Create a model and train it.")
    ap.add_argument("--run", default="run")
    ap.add_argument("--preset", choices=sorted(PRESETS), default="quick")
    ap.add_argument("--steps", type=int, help="planned number of steps (with --init-from: how many more)")
    ap.add_argument("--batch", type=int)
    ap.add_argument("--lr", type=float, help="peak learning rate")
    ap.add_argument("--seed", type=int, default=1337)
    ap.add_argument("--device", choices=("auto", "cpu", "cuda", "mps"), default="auto")
    ap.add_argument("--resume", action="store_true", help="continue from run/ckpt.pt")
    ap.add_argument("--init-from", help="start from a model file (.json), for example one saved by the lab")
    args = ap.parse_args(argv)
    try:
        r = train(args.run, args.preset, args.steps, args.batch, args.lr, args.seed, args.device,
                  args.resume, args.init_from)
    except (OSError, ValueError, KeyError) as err:
        print("train: " + str(err), file=sys.stderr)
        return 1
    return 0 if r["reason"] == "complete" else 2


if __name__ == "__main__":
    sys.exit(main())
