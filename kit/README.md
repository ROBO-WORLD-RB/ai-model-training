# Model from scratch: the kit

Six short Python files that take a text file and turn it into a small language model you can talk to.
They walk the same twelve stages as the website's story and its browser lab, at a size a laptop can train.

- `prepare.py` cleans the text, holds a tenth back and builds the vocabulary (stages 2 to 4).
- `train.py` creates a model with random weights and trains it (stages 5 to 7).
- `evaluate.py` scores it on the held-back text and against three simple ways of guessing (stage 8).
- `sample.py` generates text from a prompt (stage 12).
- `serve.py` answers requests over HTTP on your own computer (stage 11).
- `model.py` holds the model itself and everything that reads or writes one.

## What this is, and what it is not

The model is a GPT-style transformer. It reads one character at a time and learns to predict the next one.
After training it writes text in the style of what it read. It does not know what the words mean and it
cannot answer questions. It is not a chatbot. The largest preset here has about 200,000 weights; the models
in the news have hundreds of billions.

PyTorch supplies the tensors and works out the gradients. The attention step, the training loop and the
sampler are written out in plain view, so you can read and change every part.

## What you need

- Python 3.10 or newer.
- PyTorch 2.x: `pip install torch`. Nothing else: every other import is from Python's standard library.
- No graphics processor is needed. Everything below was run on a two-core processor.

## The five commands

Run them in this folder, in this order. The times are what we measured on a two-core 2.1 GHz processor
with PyTorch 2.16, from pressing Enter to the prompt coming back.

### 1. Prepare (stages 2 to 4): about 2 seconds

```
python prepare.py --text data/sample.txt --run run
```

```
Read data/sample.txt: 120048 characters.
Cleaning removed: 0 repeated paragraphs, 0 spaces at line ends, 0 extra blank lines, 0 control characters.
Kept 120048 characters, 37 different ones.
Split: 108043 for training, 12005 held back as unseen text.
Vocabulary: 66 tokens (the lab's 65-character alphabet). Characters outside it: 0.
Wrote run/data.json
```

`data/sample.txt` is the lab's default text: simple made-up sentences written by the site's own script.

### 2. Train (stages 5 to 7): about 9 seconds

```
python train.py --run run --preset quick
```

```
Model: 30528 weights (width 32, 2 layers, context 32). Device: cpu. Text: 108043 characters for training, 12005 held back.
step     0   loss on unseen text 4.2497   (pure guessing would be 4.1897)
step   100   loss on training text 2.6423   on unseen text 2.2178   0.4 s
...
step  1200   loss on training text 0.9993   on unseen text 1.0010   5.7 s
Done: 1200 steps in 5.7 seconds. Loss on unseen text: 1.0010.
Wrote run/ckpt.pt, run/model.json and run/log.csv
```

Loss measures how surprised the model is by the right next character. Lower is better. Your numbers will
differ in the last digits from ours, because different processors round differently.

### 3. Evaluate (stage 8): about 2 seconds

```
python evaluate.py --run run
```

```
Model: 30528 weights, 1200 training steps.
Loss on training text:                     0.9954
Loss on unseen text (held-out):            1.0010
Guessing from the character before:        2.1444   (pair counts)
Guessing by how common each character is:  3.0012
Guessing every character equally:          4.1897
Real words: 70 of every 100 words it writes are words from the text (counted over 181 words).
Lower loss is better. A model worth keeping beats all three ways of guessing.
```

### 4. Sample (stage 12): about 2 seconds

```
python sample.py --run run --prompt "The " --tokens 200
```

It prints the prompt followed by 200 new characters: mostly real words in sentence-like order, with some
invented ones. Change `--temperature` (0 to 2, default 0.8), `--top-k` (0 means off) and `--seed`.

### 5. Serve (stage 11): starts in about 2 seconds, then runs until you stop it

```
python serve.py --run run --port 8000
```

```
Serving on http://127.0.0.1:8000  (this computer only). Stop with Ctrl+C.
```

From a second terminal:

```
curl -s -X POST http://127.0.0.1:8000/generate -H "Content-Type: application/json" -d '{"prompt": "The ", "tokens": 80}'
```

The reply is JSON: `{"text": "...", "tokens": 80, "seconds": 0.04}`. The server listens on 127.0.0.1 and
no flag changes that, so other machines cannot reach it. It checks the `Host` header, the content type and
the body size (16 KB at most; prompts up to 2,000 characters; up to 500 tokens per request).

## Your own text

Any plain-text file works, in any language, from 2,000 to 2,000,000 characters:

```
python prepare.py --text my-text.txt --run mine
python train.py --run mine --preset quick
```

Save the file as UTF-8. Each character becomes one token. If the text has more than 255 different
characters, the rarest become one "unknown" token, and `prepare.py` tells you how many. Real prose is harder
than the sample text: expect a higher loss and fewer real words after the same number of steps, and try
`--steps 3000` or the `small` preset.

## What the numbers mean

- **Loss on unseen text** is measured on the last tenth of the text, which training never sees. It is the honest score.
- **Loss on training text** is the same measure on text the model did train on. If it is much lower than the
  loss on unseen text, the model is memorising instead of learning.
- **The three ways of guessing** are baselines: simple methods to beat. Guessing every character equally
  knows nothing. Guessing by how common each character is knows the alphabet. Guessing from the character
  before knows which letters follow which. A model that cannot beat the third has learned very little.
- **Real words** counts words of three or more letters in 1,200 generated characters and reports how many
  occur in the training text. It is not reported for texts written without spaces.

## Moving a model to and from the browser lab

`run/model.json` is the same file format the lab saves. In the lab, step 11, choose the file under
"Load a model file". To continue in the kit from a model saved by the lab:

```
python train.py --run run --init-from model-from-the-lab.json --steps 300
```

`--init-from` keeps the vocabulary in the file, trains at a steady learning rate, and counts any characters
of your text that the model has never seen. Model files hold numbers and labels only, and every read goes
through one validator that checks sizes, shapes and values before anything is used. Checkpoints
(`run/ckpt.pt`) are loaded with PyTorch's weights-only mode for the same reason.

## Going further

- `--preset small`: width 64, 4 layers, context 64, batch 16, 2,000 steps: about 212,000 weights. On the
  same two-core processor it took under a minute and reached a loss of 0.65 on unseen text of the sample.
  Its model file still loads in the lab.
- `--steps`, `--batch`, `--lr` and `--seed` override a preset. The same seed gives the same run on the same machine.
- `--resume` continues a stopped run from `run/ckpt.pt` and keeps adding to `run/log.csv`.
- `--device auto` (the default) uses an NVIDIA graphics processor through CUDA, or an Apple one through MPS,
  when PyTorch finds one. **Not tested here:** the build machine has no graphics processor, so only `cpu` was run.
- For anything bigger, edit `PRESETS` in `train.py`. The model file format allows a width up to 128, up to
  6 layers and a context up to 128.

## Tests

```
python -m unittest discover -s tests
```

About 10 seconds. They check the model's sizes, that a fresh model scores close to pure guessing, that it can
memorise one batch, that the same seed gives the same losses, resuming, weights-only loading, the sampler,
the server's limits, the model file validator, and that PyTorch and the website's JavaScript engine compute
the same numbers from the same weights (`tests/fixtures/parity.json`). One more test trains the full `quick`
preset and checks that it learns; it runs when `MFS_SLOW=1` is set.

## Licence

MIT. See `LICENSE`. The sample text was generated by the Model from scratch project's own script and is
covered by the same licence.
