#!/usr/bin/env python3
"""Generates the contact guard's v14 capital and lower-case tables, once, for the apps and the database.

Why (finding N11 of the v13 review): the guard lower-cased text before folding look-alikes, so a Greek or Cyrillic
capital that looks like a Latin letter ("Η", "Ν", "Υ", "Ρ", "Ѕ") became a small letter that does not ("η", "ν", "υ",
"ρ", "ѕ") and "WΗΑΤЅΑΡΡ" was read as "wnatsapp". The database also lower-cased with lower(), whose result depends on
the database's locale: with LC_CTYPE C it leaves non-ASCII capitals alone, with a UTF-8 locale it lower-cases them, so
the same message could be refused in one database and allowed in another.

v14 therefore:
  * folds capitals that look like one Latin letter to that letter first (CAPITAL_FROM / CAPITAL_TO);
  * lower-cases every other character with one fixed table (LOWER_FROM / LOWER_TO), in the apps and in the database
    alike, instead of String.prototype.toLowerCase or lower(). ASCII is lower-cased as before.

Sources (offline): scripts/data/unicode-confusables.json (as for the v11 table) and Python's unicodedata (Unicode
15.1): character names for "LATIN CAPITAL LETTER x WITH ..." and str.lower() for the lower-case table. Only single
code point lower-case forms are used; the one exception in Unicode, U+0130 (capital I with dot above), never reaches
this step because its dot is removed with the other accents.

Writes apps/web/src/contactCapitals.ts. Usage: python3 scripts/gen-contact-capitals.py (idempotent; the vitest suite
fails if the output drifts).
"""
import json
import re
import subprocess
import unicodedata as ud
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "apps/web/src/contactCapitals.ts"
LIVING_SCRIPTS_KEPT = {"ARABIC", "HEBREW"}
ENCLOSED_RULE = re.compile(r"^[A-Z ]*\bLATIN (?:CAPITAL|SMALL) LETTER ([A-Z])$")
NAME_RULE = re.compile(r"^LATIN CAPITAL LETTER (?:SMALL CAPITAL |INSULAR |DOTLESS |SCRIPT )?([A-Z])(?: WITH .*)?$")


def first_steps(s: str) -> str:
    """The guard's steps before lower-casing: NFKD, accents U+0300-U+036F removed, NFKC."""
    s = ud.normalize("NFKD", s)
    s = re.sub("[̀-ͯ]", "", s)
    return ud.normalize("NFKC", s)


def strip_marks(s: str) -> str:
    return "".join(c for c in ud.normalize("NFD", s) if not ud.category(c).startswith("M"))


def main() -> None:
    conf = json.loads((ROOT / "scripts/data/unicode-confusables.json").read_text(encoding="utf8"))

    def prototype(ch: str):
        seen = set()
        p = ch
        while len(p) == 1 and p in conf and p not in seen:
            seen.add(p)
            p = conf[p]
        return None if p == ch else p

    capitals: dict[str, str] = {}
    lower: dict[str, str] = {}
    for cp in range(0x80, 0x110000):
        if 0xD800 <= cp <= 0xDFFF:
            continue
        ch = chr(cp)
        cat = ud.category(ch)
        if cat == "Cn":
            continue
        # What the guard's lower-casing step sees: the character after NFKD / accent removal / NFKC.
        if first_steps(ch) != ch:
            continue
        low = ch.lower()
        if low != ch and len(low) == 1:
            lower[ch] = low
        if cat not in ("Lu", "Lt") or 0x0900 <= cp <= 0x0DFF:
            continue
        if ud.name(ch, "").split(" ")[0] in LIVING_SCRIPTS_KEPT:
            continue
        target = None
        p = prototype(ch)
        if p is not None:
            t = strip_marks(p).lower()
            if re.fullmatch(r"[a-z]", t):
                target = t
            # confusables.txt gives capital I and small l one prototype ("l"); a capital with that shape is an I.
            if target == "l" and not ud.name(ch, "").startswith("LATIN CAPITAL LETTER L"):
                target = "i"
        if target is None:
            m = NAME_RULE.match(ud.name(ch, ""))
            if m:
                target = m.group(1).lower()
        if target is not None:
            capitals[ch] = target

    # Final review of v14 (F1): symbols named as a Latin letter ("NEGATIVE SQUARED LATIN CAPITAL LETTER P",
    # "PARENTHESIZED LATIN SMALL LETTER A") are read as that letter before NFKC, which leaves the negative ones alone and
    # turns the parenthesized ones into "(a)". Invisible format characters (tags, category Cf) and combining letters (category M) are not.
    enclosed: dict[str, str] = {}
    for cp in range(0x80, 0x110000):
        ch = chr(cp)
        cat = ud.category(ch)
        if cat == "Cn" or cat[0] in "LM" or cat in ("Cf", "Cs", "Co"):
            continue
        m = ENCLOSED_RULE.match(ud.name(ch, ""))
        if m:
            enclosed[ch] = m.group(1).lower()
    enc_keys = sorted(enclosed, key=ord)

    cap_keys = sorted(capitals, key=ord)
    low_keys = sorted(lower, key=ord)

    def js(s: str) -> str:
        out, line = [], ""
        for c in s:
            e = f"\\u{{{ord(c):x}}}" if ord(c) > 0xFFFF else f"\\u{ord(c):04x}"
            if len(line) + len(e) > 108:
                out.append(f'  "{line}"')
                line = ""
            line += e
        out.append(f'  "{line}"')
        return " +\n".join(out)

    text = (
        "// GENERATED by scripts/gen-contact-capitals.py. Do not edit by hand.\n"
        "// Contact guard v14 (finding N11): capitals that look like one Latin letter, folded before lower-casing, and the\n"
        "// lower-case table the apps and the database both use instead of a locale-dependent lower case (Unicode "
        f"{ud.unidata_version}).\n"
        f"/** {len(cap_keys)} capitals, each read as the Latin letter it looks like. */\n"
        f"export const CAPITAL_FROM =\n{js(''.join(cap_keys))};\n"
        f"export const CAPITAL_TO = \"{''.join(capitals[k] for k in cap_keys)}\";\n"
        f"/** {len(low_keys)} non-ASCII characters and their single-character lower case. */\n"
        f"export const LOWER_FROM =\n{js(''.join(low_keys))};\n"
        f"export const LOWER_TO =\n{js(''.join(lower[k] for k in low_keys))};\n"
        "// Final review of v14 (F1): symbols named as a Latin letter (negative squared, negative circled, parenthesized),\n"
        "// read as that letter before NFKD/NFKC, in the apps and in the database.\n"
        f"/** {len(enc_keys)} symbols, each read as the Latin letter it is named after. */\n"
        f"export const ENCLOSED_FROM =\n{js(''.join(enc_keys))};\n"
        f"export const ENCLOSED_TO = \"{''.join(enclosed[k] for k in enc_keys)}\";\n"
    )
    OUT.write_text(text, encoding="utf8")
    # Formatted like the rest of the repository so `npm run format:check` stays clean after regenerating.
    subprocess.run(["npx", "prettier", "--write", str(OUT)], cwd=ROOT, check=True, capture_output=True)
    print(f"{OUT.relative_to(ROOT)}: {len(cap_keys)} capitals, {len(low_keys)} lower-case pairs, {len(enc_keys)} enclosed letters")


if __name__ == "__main__":
    main()
