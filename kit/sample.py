"""Stage 12: generate text, one token at a time.

    python sample.py --run run --prompt "The " --tokens 200

The sampler is written out so that every step is visible: run the model, take the scores for the
next token, apply temperature and top-k, draw one token, append it, repeat.
"""
import argparse
import json
import os
import sys

import torch

import model as M

MAX_PROMPT, MAX_TOKENS = 2000, 2000


class GenerationError(ValueError):
    pass


def pick(logits, temperature, top_k, gen):
    """One token id from one row of scores. The same rule as the lab's:

    temperature 0 or less: the largest score (lowest id on ties).
    Otherwise the candidates are all ids, or the top_k largest scores (ties: lower id first),
    weighted by exp((score - best) / temperature).
    """
    if not torch.isfinite(logits).all():
        raise GenerationError("This model's numbers have grown too large to use.")
    if temperature <= 0:
        return int(torch.argmax(logits))
    V = logits.numel()
    if 0 < top_k < V:
        order = torch.sort(logits, descending=True, stable=True).indices[:top_k]
    else:
        order = torch.arange(V)
    weights = torch.exp((logits[order] - logits.max()) / temperature)
    return int(order[torch.multinomial(weights, 1, generator=gen)])


@torch.no_grad()
def generate_ids(model, prompts, n_tokens, temperature, top_k, gen, device="cpu"):
    """prompts: a list of equally long lists of token ids. Returns each prompt followed by n_tokens new ids."""
    ctx = model.config["ctx"]
    was_training = model.training
    model.eval()
    rows = torch.tensor(prompts, dtype=torch.long, device=device)
    for _ in range(n_tokens):
        logits, _ = model(rows[:, -ctx:])                 # the model only sees its context window
        last = logits[:, -1, :].cpu()
        nxt = [pick(last[i], temperature, top_k, gen) for i in range(last.size(0))]
        rows = torch.cat([rows, torch.tensor(nxt, dtype=torch.long, device=device).view(-1, 1)], dim=1)
    model.train(was_training)
    return rows.tolist()


def generate(model, tokenizer, prompt, n_tokens=200, temperature=0.8, top_k=0, seed=1337,
             default_prompt="The ", device="cpu"):
    """Returns (prompt used, generated text). An empty prompt is replaced by default_prompt."""
    if len(prompt) > MAX_PROMPT:
        raise GenerationError("The prompt may be at most 2,000 characters long.")
    if type(n_tokens) is not int or not 1 <= n_tokens <= MAX_TOKENS:
        raise GenerationError("The number of tokens must be a whole number from 1 to 2000.")
    if not isinstance(temperature, (int, float)) or isinstance(temperature, bool) or not 0 <= temperature <= 2:
        raise GenerationError("The temperature must be a number from 0 to 2.")
    if type(top_k) is not int or not 0 <= top_k <= model.config["vocab"]:
        raise GenerationError("Top-k must be a whole number from 0 to %d." % model.config["vocab"])
    if type(seed) is not int or not 0 <= seed <= 4294967295:
        raise GenerationError("The seed must be a whole number from 0 to 4294967295.")
    used = prompt if prompt else default_prompt
    ids = tokenizer.encode(used)
    gen = torch.Generator().manual_seed(seed)
    out = generate_ids(model, [ids], n_tokens, temperature, top_k, gen, device)[0]
    return used, tokenizer.decode(out[len(ids):])


def main(argv=None):
    ap = argparse.ArgumentParser(description="Generate text from a trained model.")
    ap.add_argument("--run", default="run")
    ap.add_argument("--model", help="a model file; default: <run>/model.json")
    ap.add_argument("--prompt", default="")
    ap.add_argument("--tokens", type=int, default=200)
    ap.add_argument("--temperature", type=float, default=0.8)
    ap.add_argument("--top-k", type=int, default=0, help="0 means off")
    ap.add_argument("--seed", type=int, default=1337)
    args = ap.parse_args(argv)
    try:
        model, tokenizer, _ = M.read_model_file(args.model or os.path.join(args.run, "model.json"))
        default = "The "
        data_path = os.path.join(args.run, "data.json")
        if os.path.exists(data_path):
            with open(data_path, encoding="utf-8") as fh:
                default = json.load(fh).get("prompt") or default
        used, text = generate(model, tokenizer, args.prompt, args.tokens, args.temperature, args.top_k,
                              args.seed, default)
    except (OSError, ValueError) as err:
        print("sample: " + str(err), file=sys.stderr)
        return 1
    print(used + text)
    return 0


if __name__ == "__main__":
    sys.exit(main())
