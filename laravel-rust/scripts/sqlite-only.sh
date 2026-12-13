#!/usr/bin/env bash
# Fails while SQL that only SQLite runs is left in the Rust sources (src/ and tests/), so code
# written against the SQLite seed cannot bring it back. Production runs Postgres (README, Postgres).
# `src/dialect.rs` and `tests/support/` branch per database (for the app and its tests); they are
# not scanned.
# usage: bash scripts/sqlite-only.sh [--count]   (--count prints every kind, found or not)
set -euo pipefail
cd "$(dirname "$0")/.."
exec python3 - "$@" <<'PY'
import collections
import pathlib
import re
import sys

EXEMPT = {pathlib.Path("src/dialect.rs"), pathlib.Path("tests/support/mod.rs"), pathlib.Path("tests/support/fixture.rs")}
SCHEMA = pathlib.Path("tests/fixtures/schema.pg.sql").read_text()


def boolean_columns():
    found = set()
    for table in re.finditer(r"CREATE TABLE \S+ \((.*?)\n\);", SCHEMA, re.S):
        for column in re.finditer(r'^\s+"?(\w+)"? boolean\b', table.group(1), re.M):
            found.add(column.group(1))
    return found


def time_columns():
    """Columns Postgres keeps as `timestamptz` or `date`, which take and give no text."""
    found = set()
    for table in re.finditer(r"CREATE TABLE \S+ \((.*?)\n\);", SCHEMA, re.S):
        for column in re.finditer(r'^\s+"?(\w+)"? (?:timestamp|date)\b', table.group(1), re.M):
            found.add(column.group(1))
    return found


def json_columns():
    """(table, column) pairs Postgres keeps as `jsonb`, which reads into no String."""
    found = set()
    for table in re.finditer(r"CREATE TABLE (\S+) \((.*?)\n\);", SCHEMA, re.S):
        for column in re.finditer(r'^\s+"?(\w+)"? jsonb\b', table.group(2), re.M):
            found.add((table.group(1), column.group(1)))
    return found


BOOLEANS = "|".join(sorted(boolean_columns()))
SQLISH = re.compile(r"\b(SELECT|INSERT|UPDATE|DELETE|FROM|WHERE|JOIN|VALUES|SET)\b")
TIME_NAME = "(?:" + "|".join(
    [r"\w*(?:_time|_at|_date|_until|_since|_after|_before|_start|_end|joined|expire_date)", *sorted(time_columns())]
) + ")"
SQL_KINDS = {
    "json_each": r"\bjson_each\b",
    "SQLite JSON function": r"\bjson_(?:extract|array|object|group_array|group_object|valid|type|set|insert|remove)\(",
    "two-argument MIN/MAX": r"\b(?:MIN|MAX|min|max)\((?:[^()]|\([^()]*\))*,(?:[^()]|\([^()]*\))*\)",
    "strftime/date/datetime/julianday/unixepoch": r"\b(?:strftime|datetime|julianday|unixepoch|date)\(",
    "boolean compared with 0/1": rf"\b(?:{BOOLEANS})\s*(?:=|<>|!=)\s*[01]\b(?!\.)",
    "INSERT OR": r"\bINSERT OR\b",
    "AUTOINCREMENT": r"\bAUTOINCREMENT\b",
    "COLLATE NOCASE": r"\bNOCASE\b",
    "GROUP_CONCAT": r"\b(?:GROUP_CONCAT|group_concat)\(",
    "IFNULL": r"\b(?:IFNULL|ifnull)\(",
    "comparison COALESCEd to 0/1": r"\bCOALESCE\([^()]*(?:=|<|>|\bIS\b)[^()]*,\s*[01]\s*\)",
    "typeof()": r"\btypeof\(",
    "pragma/sqlite_ tables": r"\bpragma_\w+|\bsqlite_(?:master|schema|sequence)\b",
    "unquoted user table": r'\b(?:FROM|JOIN|UPDATE|INTO)\s+user\b(?!_)',
    "raw ? placeholder": r"\?",
    "IN a table name (no subquery)": r"\bIN (?!\()(?!\{)[a-z_]+\b",
    # NOTE: SQLite's LIKE ignores case and Postgres's does not; a pattern from input folds case on both.
    "LIKE on input without LOWER on both sides": r"(?<!\)\s)\bLIKE\s+(?!LOWER\()(?!')",
}
RUST_KINDS = {
    "time parameter as text (now: &str)": re.compile(r"\b(?:now|\w+_after|\w+_before): (?:Option<)?&str\b"),
    "time column read as a String scalar": re.compile(
        rf'"SELECT (?:MAX\(|MIN\()?(?:\w+\.)?{TIME_NAME}\b(?:[^"\\]|\\.)*"\s*\)\s*\.scalar::<String>'
        rf'|: (?:Option<)?String>? = db::query!\(\s*(?:\w+,\s*)?"SELECT (?:MAX\(|MIN\()?(?:\w+\.)?{TIME_NAME}\b(?:[^"\\]|\\.)*"\s*\)\s*\.scalar\(\)'
    ),
}
BOOL_FIELD = re.compile(r"^\s+(?:pub(?:\((?:crate|super)\))?\s+)?(\w+): bool\b", re.M)
FROM_ROW_FIELD = re.compile(rf"^\s+(?:pub(?:\((?:crate|super)\))?\s+)?({TIME_NAME}): (?:Option<)?String\b", re.M)


def literal_spans(text):
    """Yields (start, end) of each string literal in Rust source, skipping comments and chars."""
    i, n = 0, len(text)
    while i < n:
        c = text[i]
        if text.startswith("//", i):
            j = text.find("\n", i)
            i = n if j < 0 else j
        elif text.startswith("/*", i):
            j = text.find("*/", i + 2)
            i = n if j < 0 else j + 2
        elif c == "r" and (i == 0 or not (text[i - 1].isalnum() or text[i - 1] == "_")) and i + 1 < n and text[i + 1] in '#"':
            j, hashes = i + 1, 0
            while j < n and text[j] == "#":
                hashes += 1
                j += 1
            if j < n and text[j] == '"':
                end = text.find('"' + "#" * hashes, j + 1)
                yield (i, end + 1 + hashes)
                i = end + 1 + hashes
            else:
                i += 1
        elif c == "b" and i + 1 < n and text[i + 1] == '"' and (i == 0 or not (text[i - 1].isalnum() or text[i - 1] == "_")):
            i += 1
        elif c == '"':
            j = i + 1
            while text[j] != '"':
                j += 2 if text[j] == "\\" else 1
            yield (i, j + 1)
            i = j + 1
        elif c == "'":
            if text[i + 1] == "\\":
                i = text.find("'", i + 3) + 1
            elif i + 2 < n and text[i + 2] == "'":
                i += 3
            else:
                i += 1
        else:
            i += 1


def from_row_bodies(text):
    for derive in re.finditer(r"#\[derive\([^)]*\bFromRow\b[^)]*\)\]", text):
        start = text.find("{", derive.end())
        end = text.find("\n}", start)
        if start >= 0 and end >= 0:
            yield start, text[start:end]


TIME_COLUMNS = "|".join(sorted(time_columns(), key=len, reverse=True))
TIME_ALIAS = re.compile(rf'(?:\b(?:MIN|MAX|COALESCE)\()?(?:\w+\.)?\b(?:{TIME_COLUMNS})\b\)?\s+AS\s+\\?"?(\w+)')
ANY_STRING_FIELD = re.compile(r"^\s+(?:pub(?:\((?:crate|super)\))?\s+)?(\w+): (?:Option<)?String\b", re.M)

JSON_COLUMNS = json_columns()


def json_reads(literal):
    """A `jsonb` column selected as it is (`v.value AS value`), not through `CAST(... AS TEXT)`."""
    aliases = {}
    for table, alias in re.findall(r'\b(?:FROM|JOIN)\s+\\?"?(\w+)\\?"?\s+(?:AS\s+)?(\w+)', literal):
        aliases[alias] = table
    for found in re.finditer(
        r"(?<!CAST\()(?<!COALESCE\()\b(\w+)\.(\w+)\s+AS\b|\b(?:COALESCE|LOWER|UPPER|TRIM|LENGTH)\((\w+)\.(\w+)\s*[,)]",
        literal,
    ):
        table_alias, column = (found.group(1), found.group(2)) if found.group(1) else (found.group(3), found.group(4))
        if (aliases.get(table_alias), column) in JSON_COLUMNS:
            yield found
    for select in re.finditer(r"\bSELECT\s+(.*?)\s+FROM\s+\\?\"?(\w+)\\?\"?", literal, re.S):
        if re.search(r"\bINSERT\b", literal[: select.start()]):
            continue
        for found in re.finditer(r"(?:^|,)\s*(\w+)(?=\s*(?:,|$|\s+AS\b))", select.group(1)):
            if (select.group(2), found.group(1)) in JSON_COLUMNS:
                yield select


counts = collections.Counter()
hits = []
files = sorted(pathlib.Path("src").rglob("*.rs")) + sorted(pathlib.Path("tests").rglob("*.rs"))
for path in files:
    if path in EXEMPT:
        continue
    text = path.read_text()
    line_of = lambda offset: text.count("\n", 0, offset) + 1
    for start, end in literal_spans(text):
        # NOTE: SQL's own quoted text is data, blanked so a `?` in a URL is not a placeholder.
        literal = re.sub(r"'[^'\n]*'", lambda quoted: "'" + " " * (len(quoted.group()) - 2) + "'", text[start:end])
        if not SQLISH.search(literal):
            continue
        for kind, pattern in SQL_KINDS.items():
            for found in re.finditer(pattern, literal):
                counts[kind] += 1
                hits.append(f"{path}:{line_of(start + found.start())}: {kind}")
        for found in json_reads(literal):
            counts["jsonb column read without CAST AS TEXT"] += 1
            hits.append(f"{path}:{line_of(start + found.start())}: jsonb column read without CAST AS TEXT")
    for kind, pattern in RUST_KINDS.items():
        for found in pattern.finditer(text):
            counts[kind] += 1
            hits.append(f"{path}:{line_of(found.start())}: {kind}")
    aliases = set(TIME_ALIAS.findall(text))
    flags = {name for _, body in from_row_bodies(text) for name in BOOL_FIELD.findall(body)}
    for start, end in literal_spans(text):
        for found in re.finditer(r"\b[01] AS (\w+)", text[start:end]):
            if found.group(1) in flags:
                counts["integer read into a bool field"] += 1
                hits.append(f"{path}:{line_of(start + found.start())}: integer read into a bool field ({found.group(1)})")
    for start, body in from_row_bodies(text):
        for found in FROM_ROW_FIELD.finditer(body):
            counts["time field read as String"] += 1
            hits.append(f"{path}:{line_of(start + found.start(1))}: time field read as String ({found.group(1)})")
        for found in ANY_STRING_FIELD.finditer(body):
            if found.group(1) in aliases and not FROM_ROW_FIELD.match(found.group(0)):
                counts["time field read as String"] += 1
                hits.append(f"{path}:{line_of(start + found.start(1))}: time column read as String through an alias ({found.group(1)})")

if "--count" in sys.argv:
    for kind in [
        *SQL_KINDS,
        "jsonb column read without CAST AS TEXT",
        *RUST_KINDS,
        "time field read as String",
        "integer read into a bool field",
    ]:
        print(f"{counts[kind]:5}  {kind}")
    print(f"{sum(counts.values()):5}  in all")
else:
    print("\n".join(hits))
if hits:
    print(f"sqlite-only: {len(hits)} SQLite-only constructs (README, Postgres)", file=sys.stderr)
    sys.exit(1)
PY
