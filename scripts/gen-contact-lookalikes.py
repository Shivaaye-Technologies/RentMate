#!/usr/bin/env python3
"""Generates the contact guard's v11 look-alike table, once, for the apps and the database.

Sources (both offline, both checked in or part of Python):
  * scripts/data/unicode-confusables.json: Unicode UTS #39 confusables.txt (10.0.0) as packaged by the npm module
    unicode-confusables 0.1.1 (MIT). Maps a character to its "prototype" (what it is confused with).
  * Python's unicodedata character names: every "LATIN ... LETTER x WITH ..." (strokes, hooks, bars, ...), small
    capitals, insular, dotless and script letters read as plain x. confusables.txt lists only some of them.
  * A short hand list (MANUAL) for look-alikes neither source has; each is named in the review that found it.

A character is mapped when its prototype, with combining marks removed and folded like the guard folds text
(NFKC, lower case), is one ASCII letter or digit. Left out: ASCII, characters the guard's normalisation already turns
into ASCII, characters already in the v9/v10 tables, combining marks, controls, spaces, currency symbols (they keep
amounts apart), decimal digits (v9 table), the Indic scripts U+0900-U+0DFF and Arabic and Hebrew letters (so Hindi,
other Indian-language, Urdu and Hebrew text is never rewritten).

Writes:
  apps/web/src/contactLookalikes.ts            (LOOKALIKE_FROM / LOOKALIKE_TO)
  supabase/migrations/<v11>.sql between the markers "-- LOOKALIKES:BEGIN" and "-- LOOKALIKES:END"
  docs/rollback has no copy: the v11 rollback restores v10's function, which never had this table.

Usage: python3 scripts/gen-contact-lookalikes.py   (idempotent; the vitest suite fails if the outputs drift)
"""
import json
import re
import sys
import unicodedata as ud
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
GUARD = ROOT / "apps/web/src/contactGuard.ts"
OUT_TS = ROOT / "apps/web/src/contactLookalikes.ts"
MIGRATION = ROOT / "supabase/migrations/20261207120000_contact_guard_v11_windows_and_lookalikes.sql"

# Found by the seventh review (Armenian zhe reads as "d"); not in confusables.txt.
MANUAL = {"\u056a": "d"}

# Scripts members write in, never rewritten (with the Indic block U+0900-U+0DFF): Arabic (Urdu) and Hebrew letters
# resemble Latin ones in Unicode's table (alef "l", samekh "o") but are ordinary words in those languages.
LIVING_SCRIPTS_KEPT = {"ARABIC", "HEBREW"}

NAME_RULE = re.compile(
    r"^LATIN (?:SMALL |CAPITAL )?LETTER (?:SMALL CAPITAL |INSULAR |DOTLESS |SCRIPT )?([A-Z])(?: WITH .*)?$"
)


def js_string(name: str, src: str) -> str:
    m = re.search(r"const " + name + r" =\s*\"((?:[^\"\\]|\\.)*)\"", src)
    if not m:
        sys.exit(f"{name} not found in contactGuard.ts")
    body = m.group(1)
    body = re.sub(r"\\u\{([0-9a-fA-F]+)\}", lambda x: chr(int(x.group(1), 16)), body)
    body = re.sub(r"\\u([0-9a-fA-F]{4})", lambda x: chr(int(x.group(1), 16)), body)
    return body


def fold(s: str) -> str:
    """The guard's first step: NFKD, accents U+0300-U+036F removed, NFKC, lower case."""
    s = ud.normalize("NFKD", s)
    s = re.sub("[\u0300-\u036f]", "", s)
    return ud.normalize("NFKC", s).lower()


def strip_marks(s: str) -> str:
    return "".join(c for c in ud.normalize("NFD", s) if not ud.category(c).startswith("M"))


def main() -> None:
    src = GUARD.read_text(encoding="utf8")
    existing = set(js_string("DIGIT_FROM", src)) | set(js_string("CONFUSABLE_FROM", src)) | set(
        js_string("CONFUSABLE_FROM_V10", src)
    )
    conf = json.loads((ROOT / "scripts/data/unicode-confusables.json").read_text(encoding="utf8"))

    def prototype(ch: str):
        seen = set()
        p = ch
        while len(p) == 1 and p in conf and p not in seen:
            seen.add(p)
            p = conf[p]
        if p == ch:
            return None
        return p

    table: dict[str, str] = {}
    for cp in range(0x80, 0x110000):
        if 0x0900 <= cp <= 0x0DFF or 0xD800 <= cp <= 0xDFFF:
            continue
        ch = chr(cp)
        if ud.name(ch, "").split(" ")[0] in LIVING_SCRIPTS_KEPT:
            continue
        cat = ud.category(ch)
        if cat[0] in "MCZ" or cat in ("Sc", "Nd", "Cn"):
            continue
        target = None
        if ch in MANUAL:
            target = MANUAL[ch]
        else:
            p = prototype(ch)
            if p is not None:
                t = fold(strip_marks(p))
                if re.fullmatch(r"[a-z0-9]", t):
                    target = t
            if target is None:
                m = NAME_RULE.match(ud.name(ch, ""))
                if m:
                    target = m.group(1).lower()
        if target is None:
            continue
        folded = fold(ch)
        if re.fullmatch(r"[\x00-\x7f]*", folded):
            continue  # the guard's normalisation already reads it as ASCII
        for key in {ch, folded}:
            if len(key) != 1 or key in existing or key.isascii():
                continue
            table.setdefault(key, target)

    keys = sorted(table, key=ord)
    frm = "".join(keys)
    to = "".join(table[k] for k in keys)
    assert len(frm) == len(to)

    def js_escape(s: str) -> str:
        return "".join(f"\\u{{{ord(c):x}}}" if ord(c) > 0xFFFF else f"\\u{ord(c):04x}" for c in s)

    chunks = [keys[i : i + 12] for i in range(0, len(keys), 12)]
    ts_from = "\n".join(f'  "{js_escape("".join(c))}" +' for c in chunks).rstrip(" +")
    ts_to = "\n".join(
        f'  "{"".join(table[k] for k in c)}" +' for c in [keys[i : i + 96] for i in range(0, len(keys), 96)]
    ).rstrip(" +")
    OUT_TS.write_text(
        "// GENERATED by scripts/gen-contact-lookalikes.py. Do not edit by hand.\n"
        "// Contact guard v11 look-alike table (Unicode confusables.txt 10.0.0 via unicode-confusables 0.1.1, Latin\n"
        "// letter names from Unicode 15.1, and the review's hand list). The database translates the same code points in\n"
        "// the same order (private.contact_normalise in the v11 migration); apps/web/src/contactGuardV11.test.ts checks it.\n"
        f"/** {len(keys)} code points. */\n"
        f"export const LOOKALIKE_FROM =\n{ts_from};\n"
        f"export const LOOKALIKE_TO =\n{ts_to};\n",
        encoding="utf8",
    )

    def sql_escape(s: str) -> str:
        return "".join(f"\\+{ord(c):06X}" if ord(c) > 0xFFFF else f"\\{ord(c):04X}" for c in s)

    sql_from = "\n".join(
        ("    " if i == 0 else "    || ") + f"U&'{sql_escape(''.join(c))}'" for i, c in enumerate(chunks)
    )
    sql_to = "\n".join(
        ("    " if i == 0 else "    || ") + "'" + "".join(table[k] for k in c) + "'"
        for i, c in enumerate([keys[j : j + 96] for j in range(0, len(keys), 96)])
    )
    block = (
        "-- LOOKALIKES:BEGIN (generated by scripts/gen-contact-lookalikes.py; LOOKALIKE_FROM/LOOKALIKE_TO in\n"
        "-- apps/web/src/contactLookalikes.ts, the same code points in the same order)\n"
        f"  t := translate(t,\n{sql_from},\n{sql_to});\n"
        "  -- LOOKALIKES:END"
    )
    mig = MIGRATION.read_text(encoding="utf8")
    new = re.sub(r"-- LOOKALIKES:BEGIN.*?-- LOOKALIKES:END", lambda _m: block, mig, flags=re.S)
    if "-- LOOKALIKES:BEGIN" not in mig:
        sys.exit("markers not found in the v11 migration")
    MIGRATION.write_text(new, encoding="utf8")
    # Formatted like the rest of the repository so `npm run format:check` stays clean after regenerating.
    import subprocess

    subprocess.run(["npx", "prettier", "--write", str(OUT_TS)], cwd=ROOT, check=True, capture_output=True)
    digits = sum(1 for k in keys if table[k].isdigit())
    print(f"{len(keys)} look-alikes ({digits} read as digits) -> {OUT_TS.relative_to(ROOT)} and {MIGRATION.name}")


if __name__ == "__main__":
    main()
