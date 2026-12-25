"""Turn the recorded results into the two data files of the /eval page, under gate_rules.py.

It also prints how often the MongoDB question was judged wrong, and why.
With --check it writes nothing, and exits 1 when a data file differs from the results.
"""

import argparse
import json
import re
import sys
import textwrap
from collections import Counter
from pathlib import Path

from gate_rules import MAX_EXTRA_WRONG, Tally, check_rules, tally
from match_eval import HERE, KB

QUESTIONS = HERE / "gate/questions.json"
RESULTS = HERE / "gate/results"
SUMMARY = HERE.parent / "src/lib/data/eval-gate.json"
ANSWERS = HERE.parent / "src/lib/data/eval-gate-answers.json"
RUNS = 5
# Per 1M input and output tokens, the live model costs $2 and $10, the candidate $0.10 and $0.50.
PRICE_RATIO = 20
CAUSES = ("quote rejected", "model said breaks", "chunk not seen", "not found")
# As in evidence.ts, which rejects a shorter quote and maps curly quotes and dashes to plain ones.
MIN_QUOTE_CHARS = 20
MIN_QUOTE_WORDS = 4
PLAIN_MARKS = str.maketrans(
    dict.fromkeys("\u2018\u2019\u201a\u201b", "'")
    | dict.fromkeys("\u201c\u201d\u201e\u201f", '"')
    | dict.fromkeys("\u2010\u2011\u2012\u2013\u2014\u2015\u2212", "-")
)


def read_results(path: Path) -> list[dict]:
    # Not splitlines(): a line separator character may stand unescaped inside a string.
    return [json.loads(line) for line in path.read_text(encoding="utf-8").split("\n") if line]


def rejection(result: dict, kb_text: str) -> dict | None:
    """The quote that the code turned into `breaks`, and why. None when it rejected no quote."""
    proposed = result["proposed"] or {}
    if result["verdict"] != "breaks" or proposed.get("verdict") not in ("holds", "thin"):
        return None
    quote = proposed.get("quote")
    words = (quote or "").translate(PLAIN_MARKS).split()
    if not words:
        return None
    # Whitespace runs may differ, so both sides are compared with single spaces.
    plain = " ".join(words)
    if plain not in " ".join(kb_text.translate(PLAIN_MARKS).split()):
        cause = "not-found"
    elif len(words) < MIN_QUOTE_WORDS or len(plain) < MIN_QUOTE_CHARS:
        cause = "too-short"
    else:
        cause = "wrong-source"
    return {"quote": quote, "cause": cause}


def summarize(
    questions: list[dict], results: list[dict], kb_text: str, live: Tally | None
) -> dict:
    counts = tally(questions, results, kb_text)
    right = [
        sum(r["question"] == q["id"] and r["verdict"] == q["expected"] for r in results)
        for q in questions
    ]
    causes = Counter(
        rejected["cause"] for r in results if (rejected := rejection(r, kb_text))
    )
    return {
        "model": results[0]["model"],
        "right": right,
        "rightTotal": sum(right),
        "wrongTotal": counts.wrong,
        "falseClaims": counts.false_claims,
        "missingQuotes": counts.missing_quotes,
        "blockedQuotes": causes["not-found"],
        "rejectedQuotes": causes.total() - causes["not-found"],
        "retries": sum(len(r["errors"]) for r in results),
        "rules": [
            {"id": rule, "held": held} for rule, held in check_rules(counts, live).items()
        ],
    }


def build(
    questions: list[dict], live: list[dict], candidate: list[dict], kb_text: str
) -> tuple[dict, dict]:
    """The page summary and the answers. A result set that allows no decision raises ValueError."""
    versions = {"live": live, "candidate": candidate}
    pairs = Counter((q["id"], run) for q in questions for run in range(1, RUNS + 1))
    for name, results in versions.items():
        recorded = Counter((r["question"], r["run"]) for r in results)
        if recorded != pairs:
            raise ValueError(
                f"{name} results: missing {sorted(pairs - recorded)}, "
                f"doubled or unknown {sorted(recorded - pairs)}"
            )
    # One judge code and one committed set of rules, or the versions cannot be compared.
    for key in ("judgeHash", "rulesCommit"):
        if len({r[key] for r in live + candidate}) > 1:
            raise ValueError(f"the results differ in {key}")

    by_pair = {
        name: {(r["question"], r["run"]): r for r in results}
        for name, results in versions.items()
    }
    answers = {
        q["id"]: {
            name: [
                {
                    key: lines[q["id"], run][key]
                    for key in ("verdict", "quote", "evidenceTitle", "reason")
                }
                | {"rejected": rejection(lines[q["id"], run], kb_text)}
                for run in range(1, RUNS + 1)
            ]
            for name, lines in by_pair.items()
        }
        for q in questions
    }
    live_version = summarize(questions, live, kb_text, None)
    candidate_version = summarize(questions, candidate, kb_text, tally(questions, live, kb_text))
    ships = all(rule["held"] for rule in candidate_version["rules"])
    summary = {
        "recordedOn": max(r["at"] for r in live + candidate)[:10],
        "runs": RUNS,
        "answers": len(questions) * RUNS,
        "priceRatio": PRICE_RATIO,
        "maxExtraWrong": MAX_EXTRA_WRONG,
        "questions": [{key: q[key] for key in ("id", "label", "expected")} for q in questions],
        "versions": {"live": live_version, "candidate": candidate_version},
        "outcome": "ships" if ships else "blocked",
    }
    return summary, answers


def page_json(data: dict) -> str:
    """JSON in the layout that `prettier --check` accepts."""

    # Prettier fills lines of up to 100 columns with numbers, where json.dumps gives one each.
    def fill(array: re.Match) -> str:
        indent, key, body = array.groups()
        numbers = " ".join(body.split())
        line = f"{indent}{key}[{numbers}]"
        # A tab counts as 2 columns, and the comma after the array as 1.
        if len(line) + len(indent) + 1 <= 100:
            return line
        rows = textwrap.wrap(numbers, width=100 - 2 * (len(indent) + 1))
        return "\n".join([f"{indent}{key}[", *(f"{indent}\t{row}" for row in rows), f"{indent}]"])

    text = json.dumps(data, indent="\t", ensure_ascii=False) + "\n"
    return re.sub(r'(?m)^(\t*)("right": )\[([\d,\s]+)\]', fill, text)


def mongodb_report(questions: list[dict], results: list[dict]) -> str:
    # `record mongodb` picks its question with the same pattern.
    found = [q for q in questions if re.search("mongo", q["label"], re.IGNORECASE)]
    if len(found) != 1:
        raise ValueError(f"{len(found)} MongoDB questions, not 1")
    question = found[0]
    runs = [r for r in results if r["question"] == question["id"]]
    wrong = [r for r in runs if r["verdict"] != question["expected"]]
    # A result keeps only the ids of the chunks it saw, so the id of the chunk that names
    # MongoDB comes from the first hits, or from any answer that quoted it.
    named = {chunk["id"] for chunk in question["hits"] if "MongoDB" in chunk["text"]}
    named |= {r["proposed"]["chunkId"] for r in results if "MongoDB" in (r["quotedText"] or "")}

    def cause(result: dict) -> str:
        seen = set(result["seenChunks"])
        # With no known id, only a run that saw nothing beyond the first hits surely missed it.
        if not named & seen and (named or seen <= set(result["firstChunks"])):
            return "chunk not seen"
        proposed = (result["proposed"] or {}).get("verdict")
        if proposed == "breaks":
            return "model said breaks"
        if result["verdict"] == "breaks" and proposed:
            return "quote rejected"
        return "not found"

    causes = Counter(cause(r) for r in wrong)
    return "\n".join(
        [
            f'MongoDB, "{question["label"]}", expected {question["expected"]}:',
            f"wrong in {len(wrong)} of {len(runs)} runs with this wording",
            *(f"  {name}: {causes[name]}" for name in CAUSES),
        ]
    )


def main(argv: list[str]) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--check", action="store_true")
    check = parser.parse_args(argv).check

    questions = json.loads(QUESTIONS.read_text(encoding="utf-8"))
    live, candidate, repeats = (
        read_results(RESULTS / f"{name}.ndjson") for name in ("live", "candidate", "mongodb")
    )
    summary, answers = build(questions, live, candidate, KB.read_text(encoding="utf-8"))
    differs = False
    for path, data in ((SUMMARY, summary), (ANSWERS, answers)):
        text = page_json(data)
        if not check:
            path.write_text(text, encoding="utf-8")
        elif not path.exists() or path.read_text(encoding="utf-8") != text:
            print(f"{path.name} differs from the results")
            differs = True
    print(mongodb_report(questions, live + repeats))
    return 1 if differs else 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
