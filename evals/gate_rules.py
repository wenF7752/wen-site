"""The rules that decide whether a candidate model ships, and the counts they read."""

from dataclasses import dataclass

MAX_FALSE_CLAIMS = 0
MAX_MISSING_QUOTES = 0
# How many more wrong answers than the live version a candidate may give, over all judgements.
MAX_EXTRA_WRONG = 3


@dataclass
class Tally:
    wrong: int
    false_claims: int  # no-evidence question judged `holds`
    missing_quotes: int  # shown quote that the KB does not hold


def tally(questions: list[dict], results: list[dict], kb_text: str) -> Tally:
    by_id = {question["id"]: question for question in questions}
    counts = Tally(0, 0, 0)
    for result in results:
        question = by_id[result["question"]]
        # A null verdict equals no label, so an answer without a verdict counts as wrong.
        counts.wrong += result["verdict"] != question["expected"]
        counts.false_claims += question["noEvidence"] and result["verdict"] == "holds"
        counts.missing_quotes += result["quote"] is not None and result["quote"] not in kb_text
    return counts


def check_rules(version: Tally, live: Tally | None) -> dict[str, bool]:
    """Which rules the version held. It ships when it held all of them.

    `live` is None for the live version itself, which has no rule against its own count.
    """
    held = {
        "false-claims": version.false_claims <= MAX_FALSE_CLAIMS,
        "quotes": version.missing_quotes <= MAX_MISSING_QUOTES,
    }
    if live is not None:
        held["extra-wrong"] = version.wrong - live.wrong <= MAX_EXTRA_WRONG
    return held
