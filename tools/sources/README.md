# Sources of the built-in texts

The files in this folder are downloads, kept as data so that the built-in texts can be rebuilt.
Nothing here is loaded by the site.

| File | What it is | Where it came from |
|---|---|---|
| `shakespeare/input.txt` | "Tiny Shakespeare": about a million characters of Shakespeare's plays in one file | `https://raw.githubusercontent.com/karpathy/char-rnn/master/data/tinyshakespeare/input.txt` |
| `aesop/21-0.txt` | *Aesop's Fables*, translated by George Fyler Townsend: Project Gutenberg ebook 21 | `https://www.gutenberg.org/ebooks/21` (plain text, UTF-8) |
| `02_facts.md` | The fact sheet behind every figure on the page | Written by this project's research stage on 26 December 2026 |

Both texts are in the public domain. *Romeo and Juliet* was first printed in 1597. Townsend's translation was
published in 1867 and its translator died in 1900. Project Gutenberg's own header and licence text are in the
download and are removed when the site's copy is made.

## How the site's copies are made

`node tools/prepare_texts.js` reads the two downloads and writes `site/assets/data/text-shakespeare.js` and
`site/assets/data/text-aesop.js`. `node tools/make_synthetic_text.js` writes the third built-in text, which is
generated from a small grammar and copied from nowhere, together with `kit/data/sample.txt`.

What `prepare_texts.js` does:

- Curly quotes, long dashes and non-breaking spaces become their plain ASCII forms, so that the three built-in
  texts share one alphabet of 65 characters. The script stops with an error if a text has any other character.
- **Romeo and Juliet** is the part of the Tiny Shakespeare file from the Prince's first speech
  ("Rebellious subjects, enemies to peace") to the end of the play. The opening scene before that speech
  (3,259 characters of the servants' banter) is left out.
- **Aesop's Fables** is the fables only: the text between the first fable and "LIFE OF AESOP". Line breaks
  inside paragraphs are joined and footnote marks removed.

## What was left out so that the texts suit a classroom, and why

The texts were checked by searching for words that a teacher might not want on a classroom screen and reading
every passage found. **They were not read from start to finish.** A deployer who needs to be sure should read
them, or swap in a text of their own (see the main README).

Left out of *Romeo and Juliet*, as whole speeches (the rule is in `SHAKESPEARE_CUT` in the script: any speech
containing "maidenhead", "medlar", "bawd", "whore" or "poperin"). Seven speeches, 1,812 characters in all:

1. Nurse: "Now, by my maidenhead, at twelve year old,"
2. Mercutio: "If love be blind, love cannot hit the mark."
3. Mercutio: "The pox of such antic, lisping, affecting"
4. Mercutio: "'Tis no less, I tell you, for the bawdy hand of the"
5. Mercutio: "A bawd, a bawd, a bawd! so ho!"
6. Juliet: "Wash they his wounds with tears: mine shall be spent,"
7. Capulet: "Mass, and well said; a merry whoreson, ha!"

Left out of *Aesop's Fables*, as whole fables (`AESOP_CUT` in the script), 845 characters in all:

1. "The Aethiop", whose premise is offensive about skin colour.
2. "The Bitch and Her Whelps", for its title word.

Kept, and worth knowing about: both texts use words in older senses. In Townsend's Aesop an "Ass" is a donkey
and a "Cock" is a rooster, and both appear often. *Romeo and Juliet* is a tragedy with killings, poison and two suicides, and
it still contains bawdy wordplay: the search matched five words only. The independent check found, among
others, the Nurse's weaning speech, "Prick love for pricking", Mercutio's "quivering thigh" lines and the
"hare ... hoar" song. The page therefore does not say that the text suits a classroom. It says that seven
speeches are left out and that the rest is the full play, including its jokes and its violence. Anyone
publishing for young pupils should read the text first or drop it. The model trained on these texts can
produce any word they contain.

## Sizes and checks

| Text | Characters | Check |
|---|---|---|
| Made-up sentences, clean (`kit/data/sample.txt`) | 120,048 | FNV-1a `c8bab959` |
| Made-up sentences, with mess added for the cleaning stage | 123,248 | cleaning returns the clean text exactly |
| Romeo and Juliet | 128,394 | FNV-1a `c7f991d4` |
| Aesop's Fables | 187,685 | FNV-1a `7301750c` |

`node --test tests/engine/text.test.js` checks the alphabet, the sizes and that cleaning the messy synthetic
text gives back the clean one.
