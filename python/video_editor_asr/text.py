"""Small token helpers shared by the GigaAM adapter."""

from __future__ import annotations


def split_token(tok: str) -> tuple[str, str, str]:
    """Return (leading punctuation, core, trailing punctuation)."""
    i, j = 0, len(tok)
    while i < j and not tok[i].isalnum():
        i += 1
    while j > i and not tok[j - 1].isalnum():
        j -= 1
    return tok[:i], tok[i:j], tok[j:]
