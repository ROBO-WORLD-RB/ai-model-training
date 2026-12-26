"""Model from scratch, the kit: the model and everything that reads or writes one.

This file holds
  * the GPT-style model, with attention written out step by step,
  * the optimiser set-up and the learning-rate schedule,
  * cleaning and the character tokenizer (stages 3 and 4),
  * the model file format shared with the browser lab (a .json file), with one validator,
  * checkpoints for resuming a run.

PyTorch supplies tensors and automatic differentiation. Nothing else is imported.
The browser lab computes exactly the same model in plain JavaScript; tests/test_parity.py proves it.
"""
import base64
import json
import math
import os
import re
import struct
import unicodedata

import torch
import torch.nn as nn
import torch.nn.functional as F

FORMAT, VERSION = "mfs-model", 1
MAX_FILE_BYTES = 8 * 1024 * 1024
MAX_WEIGHT = 10000.0
MIN_TEXT, MAX_TEXT = 2000, 2000000
WARMUP_STEPS = 20
# The lab's built-in texts share this alphabet. prepare.py uses it when a text fits inside it,
# so that a model trained on the sample text has the lab's default size.
LAB_ALPHABET = "\n !\"'(),-.:;?ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz"


class ModelFileError(ValueError):
    """A model file was refused. The message says what is wrong with it."""


# --------------------------------------------------------------------------- the model

class Block(nn.Module):
    """One layer: attention, then a small two-layer network, each added back into the stream."""

    def __init__(self, width, heads):
        super().__init__()
        self.heads = heads
        self.ln1 = nn.LayerNorm(width, eps=1e-5)
        self.qkv = nn.Linear(width, 3 * width, bias=False)   # queries, keys and values in one matrix
        self.proj = nn.Linear(width, width)
        self.ln2 = nn.LayerNorm(width, eps=1e-5)
        self.fc = nn.Linear(width, 4 * width)
        self.mproj = nn.Linear(4 * width, width)

    def forward(self, x):
        B, T, C = x.shape
        H, D = self.heads, C // self.heads
        q, k, v = self.qkv(self.ln1(x)).split(C, dim=2)
        q = q.view(B, T, H, D).transpose(1, 2)               # [B, H, T, D]
        k = k.view(B, T, H, D).transpose(1, 2)
        v = v.view(B, T, H, D).transpose(1, 2)
        scores = (q @ k.transpose(-2, -1)) / math.sqrt(D)    # how much each position looks at each other one
        future = torch.triu(torch.ones(T, T, dtype=torch.bool, device=x.device), diagonal=1)
        scores = scores.masked_fill(future, float("-inf"))   # a position may not look ahead
        weights = torch.softmax(scores, dim=-1)
        mixed = (weights @ v).transpose(1, 2).reshape(B, T, C)
        x = x + self.proj(mixed)
        x = x + self.mproj(F.gelu(self.fc(self.ln2(x)), approximate="tanh"))
        return x


class GPT(nn.Module):
    """A decoder-only transformer. config: vocab, ctx, width, heads, layers, mlp (always 4)."""

    def __init__(self, config):
        super().__init__()
        self.config = dict(config)
        V, ctx, C, L = config["vocab"], config["ctx"], config["width"], config["layers"]
        self.wte = nn.Embedding(V, C)       # one row of numbers per token
        self.wpe = nn.Embedding(ctx, C)     # one row per position
        self.blocks = nn.ModuleList(Block(C, config["heads"]) for _ in range(L))
        self.lnf = nn.LayerNorm(C, eps=1e-5)
        self.head = nn.Linear(C, V, bias=False)
        std = 1.0 / (3.0 * math.sqrt(C))
        for name, p in self.named_parameters():
            if p.dim() == 2:
                residual = name.endswith(("proj.weight", "mproj.weight"))
                nn.init.normal_(p, mean=0.0, std=std / math.sqrt(2 * L) if residual else std)
            elif name.endswith("bias"):
                nn.init.zeros_(p)

    def forward(self, idx, targets=None):
        """idx: [B, T] token ids. Returns (logits [B, T, V], loss or None)."""
        T = idx.shape[1]
        x = self.wte(idx) + self.wpe(torch.arange(T, device=idx.device))
        for block in self.blocks:
            x = block(x)
        logits = self.head(self.lnf(x))
        loss = None
        if targets is not None:
            loss = F.cross_entropy(logits.reshape(-1, logits.size(-1)), targets.reshape(-1))
        return logits, loss

    def count_parameters(self):
        return sum(p.numel() for p in self.parameters())


def make_optimizer(model, lr):
    """AdamW as the lab uses it: weight decay 0.01 on every two-dimensional tensor, none elsewhere."""
    decay = [p for p in model.parameters() if p.dim() == 2]
    rest = [p for p in model.parameters() if p.dim() != 2]
    groups = [{"params": decay, "weight_decay": 0.01}, {"params": rest, "weight_decay": 0.0}]
    return torch.optim.AdamW(groups, lr=lr, betas=(0.9, 0.99), eps=1e-8)


def lr_at(step, total, peak):
    """Learning rate for step index `step` (from 0): warm-up, cosine decay, then a floor of a tenth of the peak."""
    floor = 0.1 * peak
    if step < WARMUP_STEPS:
        return peak * (step + 1) / WARMUP_STEPS
    if step >= total:
        return floor
    return floor + 0.5 * (peak - floor) * (1 + math.cos(math.pi * (step - WARMUP_STEPS) / (total - WARMUP_STEPS)))


def pick_device(name="auto"):
    if name != "auto":
        return torch.device(name)
    if torch.cuda.is_available():
        return torch.device("cuda")
    if getattr(torch.backends, "mps", None) is not None and torch.backends.mps.is_available():
        return torch.device("mps")
    return torch.device("cpu")


# --------------------------------------------------------------------------- cleaning and tokens

def clean_text(raw):
    """Stage 3. Returns (clean text, counts of what each step removed). The lab does the same, in the same order."""
    counts = {"charsBefore": len(raw)}
    t = raw
    counts["surrogates"] = len(re.findall("[\ud800-\udfff]", t))
    t = re.sub("[\ud800-\udfff]", "\ufffd", t)
    nfc = unicodedata.normalize("NFC", t)
    counts["recomposed"] = max(1, len(t) - len(nfc)) if nfc != t else 0
    t = nfc
    counts["lineEndings"] = len(re.findall("\r\n?", t))
    t = re.sub("\r\n?", "\n", t)
    counts["tabs"] = t.count("\t")
    t = t.replace("\t", " ")
    control = "[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\ufeff]"
    counts["controls"] = len(re.findall(control, t))
    t = re.sub(control, "", t)
    before = len(t)
    t = re.sub(" +\\Z", "", re.sub(" +(?=\n)", "", t))
    counts["trailingSpaces"] = before - len(t)
    before = len(t)
    t = re.sub("\n{3,}", "\n\n", t)
    counts["blankLines"] = before - len(t)
    paragraphs, seen, kept = t.split("\n\n"), set(), []
    counts["duplicates"] = counts["duplicateChars"] = 0
    for p in paragraphs:
        key = p.rstrip("\n")
        if len(key) >= 40:
            if key in seen:
                counts["duplicates"] += 1
                counts["duplicateChars"] += len(p) + 2
                continue
            seen.add(key)
        kept.append(p)
    if counts["duplicates"]:
        t = "\n\n".join(kept)
        if paragraphs[-1] is not kept[-1] and paragraphs[-1].endswith("\n") and not t.endswith("\n"):
            t += "\n"
    counts["charsAfter"] = len(t)
    return t, counts


def build_vocab(train_text):
    """Stage 4. The 255 most frequent characters, sorted by code point, after <unk> at id 0."""
    freq = {}
    for ch in train_text:
        freq[ch] = freq.get(ch, 0) + 1
    ranked = sorted(freq.items(), key=lambda item: (-item[1], ord(item[0])))
    return ["<unk>"] + sorted((ch for ch, _ in ranked[:255]), key=ord)


def lab_vocab():
    return ["<unk>"] + sorted(LAB_ALPHABET, key=ord)


class CharTokenizer:
    """One token per character. A character the model has never seen becomes <unk> (id 0)."""

    def __init__(self, itos):
        self.itos = list(itos)
        self.stoi = {ch: i for i, ch in enumerate(self.itos) if i > 0}

    def encode(self, text):
        return [self.stoi.get(ch, 0) for ch in text]

    def decode(self, ids):
        return "".join("\ufffd" if i == 0 else self.itos[i] for i in ids)

    def count_unknown(self, text):
        missing = [ch for ch in text if ch not in self.stoi]
        return {"distinct": len(set(missing)), "total": len(missing)}


def fnv1a(text):
    """32-bit FNV-1a over the UTF-8 bytes, as eight hex digits. Identifies a text without storing it."""
    h = 0x811C9DC5
    for b in text.encode("utf-8"):
        h = ((h ^ b) * 0x01000193) & 0xFFFFFFFF
    return "%08x" % h


# --------------------------------------------------------------------------- the model file (.json)

def tensor_table(config):
    """The one place that maps file tensor names to state_dict keys. Order is the file's canonical order."""
    V, ctx, C, L = config["vocab"], config["ctx"], config["width"], config["layers"]
    Fw = config["mlp"] * C
    table = [("wte", "wte.weight", (V, C)), ("wpe", "wpe.weight", (ctx, C))]
    for l in range(L):
        a, b = "h%d." % l, "blocks.%d." % l
        table += [
            (a + "ln1.g", b + "ln1.weight", (C,)), (a + "ln1.b", b + "ln1.bias", (C,)),
            (a + "attn.qkv.w", b + "qkv.weight", (3 * C, C)),
            (a + "attn.proj.w", b + "proj.weight", (C, C)), (a + "attn.proj.b", b + "proj.bias", (C,)),
            (a + "ln2.g", b + "ln2.weight", (C,)), (a + "ln2.b", b + "ln2.bias", (C,)),
            (a + "mlp.fc.w", b + "fc.weight", (Fw, C)), (a + "mlp.fc.b", b + "fc.bias", (Fw,)),
            (a + "mlp.proj.w", b + "mproj.weight", (C, Fw)), (a + "mlp.proj.b", b + "mproj.bias", (C,)),
        ]
    table += [("lnf.g", "lnf.weight", (C,)), ("lnf.b", "lnf.bias", (C,)), ("head.w", "head.weight", (V, C))]
    return table


def quantize(values):
    """8 bits per weight. values: a list of floats. Returns (lo, scale, bytes). Computed in double precision."""
    lo, hi = min(values), max(values)
    scale = (hi - lo) / 255.0
    if scale == 0:
        return lo, scale, bytes(len(values))
    return lo, scale, bytes(min(255, max(0, math.floor((w - lo) / scale + 0.5))) for w in values)


def dequantize(codes, lo, scale):
    return [lo + q * scale for q in codes]


def _b64_length(nbytes):
    return 4 * ((nbytes + 2) // 3)


def _refuse_constant(name):
    raise ValueError("not a JSON number: " + name)


def check_config(c):
    """Returns a clean config dict or raises ModelFileError. Limits as in the lab."""
    if type(c) is not dict:
        raise ModelFileError("The model settings are missing.")
    cfg = {}
    for key in ("vocab", "ctx", "width", "heads", "layers", "mlp"):
        v = c.get(key)
        if type(v) is float and v == int(v) and abs(v) < 1e9:
            v = int(v)
        if type(v) is not int:
            raise ModelFileError('The model setting "%s" must be a whole number.' % key)
        cfg[key] = v
    if not 2 <= cfg["vocab"] <= 256:
        raise ModelFileError("The vocabulary must have 2 to 256 tokens. This one has %d." % cfg["vocab"])
    if not 8 <= cfg["ctx"] <= 128:
        raise ModelFileError("The context must be 8 to 128 tokens. This one is %d." % cfg["ctx"])
    if cfg["heads"] not in (1, 2, 4, 8):
        raise ModelFileError("The number of heads must be 1, 2, 4 or 8. This one is %d." % cfg["heads"])
    if not 16 <= cfg["width"] <= 128 or cfg["width"] % cfg["heads"] != 0:
        raise ModelFileError("The width must be 16 to 128 and divide evenly by the number of heads. "
                             "This one is %d with %d heads." % (cfg["width"], cfg["heads"]))
    if not 1 <= cfg["layers"] <= 6:
        raise ModelFileError("The model must have 1 to 6 layers. This one has %d." % cfg["layers"])
    if cfg["mlp"] != 4:
        raise ModelFileError("The MLP ratio must be 4. This one is %d." % cfg["mlp"])
    return cfg


PROVENANCE_KEYS = ("madeBy", "engine", "textId", "textTitle", "textChars", "textHash", "seed", "steps",
                   "batch", "peakLr", "heldOutLoss", "created", "node")


def _clean_provenance(p):
    out = {}
    if type(p) is not dict:
        return out
    for key in PROVENANCE_KEYS:
        v = p.get(key)
        if type(v) is str:
            out[key] = v[:200]
        elif type(v) in (int, float) and math.isfinite(v):
            out[key] = v
    return out


def validate_model_file(data):
    """The one validator. data: bytes or str (the file's content) or an already parsed dict.

    Returns {"config", "itos", "tensors": {file name: flat list of floats}, "encoding", "provenance"}.
    Raises ModelFileError with a message that names the problem. Checks run in a fixed order and
    stop at the first failure; the size is checked before anything is parsed.
    """
    if isinstance(data, (bytes, bytearray, str)):
        if len(data) > MAX_FILE_BYTES:
            raise ModelFileError("This file is larger than 8 MB, which is the most a model file may be.")
        try:
            f = json.loads(data, parse_constant=_refuse_constant)
        except (ValueError, RecursionError):
            raise ModelFileError("This is not a JSON file, or it is cut short.") from None
    else:
        f = data
    if type(f) is not dict:
        raise ModelFileError("This is not a model file: its top level is not an object.")
    if f.get("format") != FORMAT or type(f.get("version")) not in (int, float) or f.get("version") != VERSION:
        raise ModelFileError("This is not a version 1 model file from Model from scratch.")
    cfg = check_config(f.get("config"))
    tok = f.get("tokenizer")
    itos = tok.get("itos") if type(tok) is dict else None
    if type(itos) is not list or len(itos) != cfg["vocab"]:
        raise ModelFileError("The vocabulary list must have exactly %d entries." % cfg["vocab"])
    if itos[0] != "<unk>":
        raise ModelFileError("The first vocabulary entry must be <unk>.")
    seen = set()
    for i, s in enumerate(itos[1:], start=1):
        if type(s) is not str or len(s) != 1 or 0xD800 <= ord(s) <= 0xDFFF:
            raise ModelFileError("Vocabulary entry %d is not a single character." % i)
        if s in seen:
            raise ModelFileError("Vocabulary entry %d repeats an earlier entry." % i)
        seen.add(s)
    encoding = f.get("encoding")
    if encoding not in ("f32", "q8"):
        raise ModelFileError("The weight encoding must be f32 or q8.")
    table, tensors = tensor_table(cfg), f.get("tensors")
    if type(tensors) is not list or len(tensors) != len(table):
        raise ModelFileError("The file must hold exactly %d tensors for this model size." % len(table))
    for i, (name, _, shape) in enumerate(table):
        t = tensors[i]
        if type(t) is not dict or t.get("name") != name:
            raise ModelFileError('Tensor %d should be "%s".' % (i + 1, name))
        if t.get("shape") != list(shape):
            expected_shape = ", ".join(str(n) for n in shape)
            raise ModelFileError('Tensor "%s" has the wrong shape. It should be [%s].' % (name, expected_shape))
        n = math.prod(shape)
        d = t.get("data")
        if type(d) is not str or len(d) != _b64_length(n if encoding == "q8" else 4 * n):
            raise ModelFileError('Tensor "%s" holds the wrong amount of data.' % name)
        if encoding == "q8":
            lo, scale = t.get("lo"), t.get("scale")
            numbers = type(lo) in (int, float) and type(scale) in (int, float)
            if not numbers or not math.isfinite(lo) or not math.isfinite(scale) or scale < 0:
                raise ModelFileError('Tensor "%s" has a missing or invalid range (lo, scale).' % name)
    out = {}
    for i, (name, _, shape) in enumerate(table):
        t, n = tensors[i], math.prod(shape)
        try:
            raw = base64.b64decode(t["data"], validate=True)
        except ValueError:
            raise ModelFileError('Tensor "%s" is not valid base64.' % name) from None
        if len(raw) != (n if encoding == "q8" else 4 * n):
            raise ModelFileError('Tensor "%s" is not valid base64.' % name)
        if encoding == "q8":
            values = dequantize(raw, float(t["lo"]), float(t["scale"]))
            if all(abs(v) < 3e38 for v in values):
                values = list(struct.unpack("<%df" % n, struct.pack("<%df" % n, *values)))
        else:
            values = list(struct.unpack("<%df" % n, raw))
        for v in values:
            if not math.isfinite(v) or abs(v) > MAX_WEIGHT:
                raise ModelFileError('Tensor "%s" holds a value that is not a number, or is larger than 10,000.' % name)
        out[name] = values
    return {"config": cfg, "itos": itos, "tensors": out, "encoding": encoding,
            "provenance": _clean_provenance(f.get("provenance"))}


def model_from_validated(v):
    """Builds the model and tokenizer from validate_model_file's result."""
    model = GPT(v["config"])
    state = {}
    for name, key, shape in tensor_table(v["config"]):
        state[key] = torch.tensor(v["tensors"][name], dtype=torch.float32).view(*shape)
    model.load_state_dict(state)
    return model, CharTokenizer(v["itos"])


def read_model_file(path):
    """Every read of a model file goes through here. Returns (model, tokenizer, provenance)."""
    if os.path.getsize(path) > MAX_FILE_BYTES:
        raise ModelFileError("This file is larger than 8 MB, which is the most a model file may be.")
    with open(path, "rb") as fh:
        v = validate_model_file(fh.read())
    model, tokenizer = model_from_validated(v)
    return model, tokenizer, v["provenance"]


def model_file_object(model, itos, provenance, encoding="f32"):
    """The plain dict that becomes a model file. encoding: "f32" (exact) or "q8" (8 bits per weight)."""
    state, tensors = model.state_dict(), []
    for name, key, shape in tensor_table(model.config):
        values = state[key].detach().cpu().to(torch.float64).flatten().tolist()
        if encoding == "q8":
            lo, scale, codes = quantize(values)
            b64 = base64.b64encode(codes).decode("ascii")
            tensors.append({"name": name, "shape": list(shape), "lo": lo, "scale": scale, "data": b64})
        else:
            b64 = base64.b64encode(struct.pack("<%df" % len(values), *values)).decode("ascii")
            tensors.append({"name": name, "shape": list(shape), "data": b64})
    cfg = model.config
    return {"format": FORMAT, "version": VERSION,
            "config": {k: int(cfg[k]) for k in ("vocab", "ctx", "width", "heads", "layers", "mlp")},
            "tokenizer": {"type": "char", "itos": list(itos)},
            "encoding": "q8" if encoding == "q8" else "f32", "tensors": tensors,
            "provenance": _clean_provenance(provenance)}


def write_model_file(path, model, itos, provenance, encoding="f32"):
    with open(path, "w", encoding="utf-8") as fh:
        json.dump(model_file_object(model, itos, provenance, encoding), fh, ensure_ascii=False, separators=(",", ":"))


# --------------------------------------------------------------------------- checkpoints (for resuming)

def save_checkpoint(path, model, optimizer, itos, extra):
    """A checkpoint holds only tensors, numbers, strings, lists and dicts, so it can be loaded as weights only."""
    torch.save({"config": {k: int(v) for k, v in model.config.items()}, "itos": list(itos),
                "model": model.state_dict(), "optimizer": optimizer.state_dict(), "extra": dict(extra)}, path)


def load_checkpoint(path, device="cpu"):
    """weights_only=True: loading cannot run code hidden in the file."""
    ck = torch.load(path, map_location=device, weights_only=True)
    model = GPT(check_config(ck["config"]))
    model.load_state_dict(ck["model"])
    return model, CharTokenizer(ck["itos"]), ck
