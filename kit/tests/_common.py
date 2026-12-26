"""Shared by the kit's tests: the import path and a small text."""
import os
import random
import sys

KIT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..")
sys.path.insert(0, KIT)
SAMPLE = os.path.join(KIT, "data", "sample.txt")


def filler(n, seed=7):
    """n characters of plain English-like text in one paragraph."""
    rng = random.Random(seed)
    words = ("the river runs past a small bridge and two goats watch old boats drift under green trees "
             "while children sing").split()
    out = []
    size = 0
    while size < n:
        w = rng.choice(words) + (". " if rng.random() < 0.12 else " ")
        out.append(w)
        size += len(w)
    return "".join(out)[:n - 1] + "."
