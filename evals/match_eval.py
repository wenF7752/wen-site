"""Post each labelled JD to a running /api/match and compare the verdicts with the labels.

Every post is a real run: it writes the spend counter and costs money.
Case names as arguments limit the posts to those cases.
"""

import json
import re
import sys
import time
import urllib.error
import urllib.request
from dataclasses import dataclass
from pathlib import Path

URL = "http://localhost:5174/api/match"
HERE = Path(__file__).resolve().parent
CASES = HERE / "cases.json"
KB = HERE.parent / "src/lib/data/portfolio-content.ts"
# A run closes itself after 50 s.
TIMEOUT_S = 60


@dataclass
class Expected:
    pattern: str
    allowed: tuple[str, ...]
    no_evidence: bool


@dataclass
class CaseResult:
    name: str
    wrong: list[str]
    missing: list[str]
    false_holds: list[str]
    bad_quotes: list[str]


def score(name: str, expected: list[Expected], events: list[dict], kb_text: str) -> CaseResult:
    labels: dict[str, str] = {}
    verdicts: dict[str, dict] = {}
    for event in events:
        if event["type"] == "requirements":
            labels = {item["id"]: item["label"] for item in event["items"]}
        elif event["type"] == "verdict":
            verdicts[event["requirementId"]] = event

    result = CaseResult(name, [], [], [], [])
    # The model words its own requirement labels, so a label is found by pattern.
    for item in expected:
        judged = [
            (label, verdicts[key]["verdict"])
            for key, label in labels.items()
            if key in verdicts and re.search(item.pattern, label, re.IGNORECASE)
        ]
        if not judged:
            result.missing.append(item.pattern)
        for label, verdict in judged:
            if verdict not in item.allowed:
                result.wrong.append(f"{label}: {verdict}")
            if item.no_evidence and verdict == "holds":
                result.false_holds.append(label)

    for key, event in verdicts.items():
        quote = event["quote"]
        # Only `breaks` may go without a quote.
        unquoted = not quote and event["verdict"] != "breaks"
        if unquoted or (quote and quote not in kb_text):
            result.bad_quotes.append(f"{labels.get(key, key)}: {quote!r}")
    return result


def run_case(url: str, jd: str) -> list[dict]:
    request = urllib.request.Request(
        url, data=json.dumps({"jd": jd}).encode(), headers={"Content-Type": "application/json"}
    )
    try:
        response = urllib.request.urlopen(request, timeout=TIMEOUT_S)
    except urllib.error.HTTPError as error:
        if error.code != 429:
            raise
        wait = int(error.headers["Retry-After"])
        print(f"rate limited, waiting {wait} s", flush=True)
        time.sleep(wait)
        response = urllib.request.urlopen(request, timeout=TIMEOUT_S)
    with response:
        return [json.loads(line) for line in response if line.strip()]


def main(names: list[str] | None = None) -> int:
    cases = json.loads(CASES.read_text(encoding="utf-8"))
    if names:
        known = [case["name"] for case in cases]
        if unknown := [name for name in names if name not in known]:
            raise SystemExit(f"unknown case {', '.join(unknown)}, known: {', '.join(known)}")
        cases = [case for case in cases if case["name"] in names]
    kb_text = KB.read_text(encoding="utf-8")
    failed = False
    for case in cases:
        expected = [
            Expected(label["pattern"], tuple(label["allowed"]), label["no_evidence"])
            for label in case["expected"]
        ]
        events = run_case(URL, case["jd"])
        result = score(case["name"], expected, events, kb_text)
        # Only a run that closes with `end` has measured its labels.
        closing = events[-1] if events else {"type": "no events"}
        outcome = f"{closing['type']} {closing.get('reason', '')}".strip()

        print(f"{result.name}: {outcome}")
        for field in ("false_holds", "bad_quotes", "wrong", "missing"):
            for entry in getattr(result, field):
                print(f"  {field}: {entry}")
        if closing["type"] != "end" or result.false_holds or result.bad_quotes or result.missing:
            failed = True

    print("FAIL" if failed else "PASS")
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
