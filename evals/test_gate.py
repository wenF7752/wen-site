import io
import json
import tempfile
import unittest
from contextlib import redirect_stdout
from pathlib import Path
from unittest import mock

import gate
from gate import build, mongodb_report, read_results
from gate_rules import tally

FIXTURE = Path(__file__).resolve().parent / "gate/fixture.ndjson"
TEMPLATE = read_results(FIXTURE)[0]
QUOTE = "Wen designed the evaluation process"
KB = f"At work, {QUOTE} that guides model changes."


def question(number, expected, no_evidence=False, label="Evaluation"):
    hits = [{"id": 1, "text": f"{label}: {KB}"}]
    return {
        "id": f"case/{number}",
        "label": label,
        "expected": expected,
        "noEvidence": no_evidence,
        "hits": hits,
    }


QUESTIONS = [
    question(1, "holds"),
    question(2, "breaks", no_evidence=True),
    question(3, "thin", label="MongoDB experience"),
]


def answer(verdict):
    """The fields of a line that follow from its shown verdict."""
    quote = None if verdict in (None, "breaks") else QUOTE
    return {"verdict": verdict, "quote": quote, "proposed": verdict and {"verdict": verdict}}


def results(version, changes={}):
    """A full result set, right everywhere except in `changes`: {(question number, run): fields}."""
    return [
        TEMPLATE
        | {"question": item["id"], "run": run, "version": version, "model": f"{version}-model"}
        | {"errors": [], "quotedText": None}
        | answer(item["expected"])
        | changes.get((number, run), {})
        for number, item in enumerate(QUESTIONS, 1)
        for run in range(1, 6)
    ]


def wrong(count):
    return {(1, run): answer("breaks") for run in range(1, count + 1)}


def decide(candidate={}, live={}):
    return build(QUESTIONS, results("live", live), results("candidate", candidate), KB)[0]


def held(summary, version):
    return {rule["id"]: rule["held"] for rule in summary["versions"][version]["rules"]}


class RulesTest(unittest.TestCase):
    def test_one_false_claim_blocks(self):
        summary = decide({(2, 3): answer("holds")})
        self.assertEqual(summary["outcome"], "blocked")
        self.assertEqual(summary["versions"]["candidate"]["falseClaims"], 1)
        self.assertFalse(held(summary, "candidate")["false-claims"])

    def test_one_shown_quote_outside_the_kb_blocks(self):
        summary = decide({(1, 1): {"quote": "Wen ran Kubernetes for five years"}})
        self.assertEqual(summary["outcome"], "blocked")
        self.assertEqual(summary["versions"]["candidate"]["missingQuotes"], 1)
        self.assertFalse(held(summary, "candidate")["quotes"])

    def test_three_more_wrong_than_live_ships_and_four_blocks(self):
        self.assertEqual(decide(wrong(4), live=wrong(1))["outcome"], "ships")
        summary = decide(wrong(5), live=wrong(1))
        self.assertEqual(summary["outcome"], "blocked")
        self.assertFalse(held(summary, "candidate")["extra-wrong"])

    def test_no_verdict_counts_as_wrong(self):
        version = decide({(1, 2): answer(None)})["versions"]["candidate"]
        self.assertEqual((version["right"], version["wrongTotal"]), ([4, 5, 5], 1))

    def test_live_gets_no_rule_against_itself_and_does_not_block(self):
        summary = decide(live={(2, 1): answer("holds")})
        self.assertEqual(held(summary, "live"), {"false-claims": False, "quotes": True})
        self.assertEqual(
            list(held(summary, "candidate")), ["false-claims", "quotes", "extra-wrong"]
        )
        self.assertEqual(summary["outcome"], "ships")


class BuildTest(unittest.TestCase):
    def test_an_incomplete_or_mixed_result_set_gives_no_decision(self):
        live, candidate = results("live"), results("candidate")
        cases = {
            "missing": (live, candidate[1:]),
            "doubled": (live + live[:1], candidate),
            "judgeHash": (live, candidate[1:] + [candidate[0] | {"judgeHash": "other"}]),
            "rulesCommit": (live, [line | {"rulesCommit": "other"} for line in candidate]),
        }
        for message, (first, second) in cases.items():
            with self.subTest(message), self.assertRaisesRegex(ValueError, message):
                build(QUESTIONS, first, second, KB)

    def test_only_a_quote_that_the_kb_does_not_hold_counts_as_blocked(self):
        def shown(verdict, proposed, quote):
            return answer(verdict) | {"proposed": {"verdict": proposed, "quote": quote}}

        changes = {
            (1, 1): shown("breaks", "holds", "Wen ran Kubernetes for five years"),
            # Real text, with other whitespace than the knowledge base has.
            (1, 2): shown("breaks", "thin", "Wen  designed\nthe evaluation process"),
            (1, 3): shown("breaks", "holds", "Wen designed the"),
            (1, 4): shown("breaks", "holds", None),
            (1, 5): shown("thin", "holds", QUOTE),
            (2, 1): shown("breaks", "breaks", "Wen ran Kubernetes for five years"),
        }
        summary, answers = build(QUESTIONS, results("live"), results("candidate", changes), KB)
        version = summary["versions"]["candidate"]
        self.assertEqual((version["blockedQuotes"], version["rejectedQuotes"]), (1, 2))
        causes = [
            item["rejected"] and item["rejected"]["cause"]
            for item in answers["case/1"]["candidate"]
        ]
        self.assertEqual(causes, ["not-found", "wrong-source", "too-short", None, None])
        self.assertEqual(
            answers["case/1"]["candidate"][2]["rejected"],
            {"quote": "Wen designed the", "cause": "too-short"},
        )
        self.assertIsNone(answers["case/2"]["candidate"][0]["rejected"])

    def test_a_quote_is_looked_up_as_the_code_looks_it_up(self):
        kb = 'The team called it "eval first" - Wen\'s rule for model changes.'
        cases = {
            # Curly quotes and dashes stand for the plain ones.
            "it \u201ceval first\u201d \u2013 Wen\u2019s rule": "wrong-source",
            "called it eval first, the rule of Wen": "not-found",
            # Under 4 words, and under 20 characters.
            "model changes, honestly": "not-found",
            "rule for model": "too-short",
            "for model changes.": "too-short",
        }
        for quote, cause in cases.items():
            with self.subTest(quote):
                result = {"verdict": "breaks", "proposed": {"verdict": "holds", "quote": quote}}
                self.assertEqual(gate.rejection(result, kb), {"quote": quote, "cause": cause})

    def test_page_data(self):
        live = results("live", {(1, 4): answer("thin") | {"errors": ["a", "b"]}})
        live[-1]["at"] = "2026-12-31T23:59:59.000Z"
        summary, answers = build(QUESTIONS, live[::-1], results("candidate"), KB)
        self.assertEqual(
            (summary["recordedOn"], summary["runs"], summary["answers"], summary["priceRatio"]),
            ("2026-12-31", 5, 15, 20),
        )
        self.assertEqual(
            summary["questions"][2],
            {"id": "case/3", "label": "MongoDB experience", "expected": "thin"},
        )
        version = summary["versions"]["live"]
        self.assertEqual(
            (version["model"], version["rightTotal"], version["retries"]), ("live-model", 14, 2)
        )
        # By run, whatever the order of the lines.
        self.assertEqual(
            [item["verdict"] for item in answers["case/1"]["live"]],
            ["holds", "holds", "holds", "thin", "holds"],
        )
        self.assertEqual(
            list(answers["case/1"]["candidate"][0]),
            ["verdict", "quote", "evidenceTitle", "reason", "rejected"],
        )


class MongodbTest(unittest.TestCase):
    def test_each_wrong_answer_has_its_cause(self):
        seen = {"firstChunks": [1], "seenChunks": [1]}
        lines = results(
            "live",
            {
                (3, 1): seen | answer("breaks") | {"proposed": {"verdict": "thin"}},
                (3, 2): seen | answer("breaks"),
                (3, 3): {"firstChunks": [2], "seenChunks": [2, 4]} | answer("breaks"),
                (3, 4): seen | answer(None),
            },
        )
        report = mongodb_report(QUESTIONS, lines)
        self.assertIn("wrong in 4 of 5 runs", report)
        for cause in ("quote rejected", "model said breaks", "chunk not seen", "not found"):
            self.assertIn(f"{cause}: 1", report)

    def test_with_no_known_mongodb_chunk_only_the_first_hits_prove_a_miss(self):
        questions = [*QUESTIONS[:2], QUESTIONS[2] | {"hits": [{"id": 1, "text": KB}]}]
        thin = answer("breaks") | {"proposed": {"verdict": "thin"}}
        lines = results(
            "live",
            {
                (3, 1): thin | {"firstChunks": [1, 2], "seenChunks": [1, 2]},
                # A second search brought a chunk that may be the one.
                (3, 2): thin | {"firstChunks": [1], "seenChunks": [1, 4]},
            },
        )
        report = mongodb_report(questions, [line for line in lines if line["run"] <= 2])
        self.assertIn("chunk not seen: 1", report)
        self.assertIn("quote rejected: 1", report)

    def test_it_needs_exactly_one_mongodb_question(self):
        for count, questions in ((0, QUESTIONS[:2]), (2, [QUESTIONS[2], QUESTIONS[2]])):
            with self.subTest(count), self.assertRaisesRegex(ValueError, f"{count} MongoDB"):
                mongodb_report(questions, [])


class MainTest(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        root = Path(folder.name)
        self.summary, self.answers = root / "summary.json", root / "answers.json"
        (root / "questions.json").write_text(json.dumps(QUESTIONS), encoding="utf-8")
        (root / "kb.ts").write_text(KB, encoding="utf-8")
        # JSON.stringify leaves a line separator unescaped inside a string.
        live = results("live", {(1, 1): {"reason": "two\u2028lines"}})
        for name, lines in (("live", live), ("candidate", results("candidate")), ("mongodb", [])):
            text = "".join(json.dumps(line, ensure_ascii=False) + "\n" for line in lines)
            (root / f"{name}.ndjson").write_text(text, encoding="utf-8")
        patch = mock.patch.multiple(
            gate,
            QUESTIONS=root / "questions.json",
            RESULTS=root,
            KB=root / "kb.ts",
            SUMMARY=self.summary,
            ANSWERS=self.answers,
        )
        patch.start()
        self.addCleanup(patch.stop)

    def exit_code(self, *argv):
        with redirect_stdout(io.StringIO()):
            return gate.main(list(argv))

    def test_check_compares_and_writes_nothing(self):
        self.assertEqual(self.exit_code("--check"), 1)
        self.assertFalse(self.summary.exists() or self.answers.exists())
        self.assertEqual(self.exit_code(), 0)
        self.assertEqual(self.exit_code("--check"), 0)
        changed = self.summary.read_text(encoding="utf-8").replace('"runs": 5', '"runs": 6')
        self.summary.write_text(changed, encoding="utf-8")
        self.assertEqual(self.exit_code("--check"), 1)
        self.assertEqual(self.summary.read_text(encoding="utf-8"), changed)


class LayoutTest(unittest.TestCase):
    def test_a_long_array_of_numbers_fills_its_lines_as_prettier_does(self):
        text = gate.page_json({"versions": {"live": {"right": [5] * 33, "rightTotal": 165}}})
        first_line = "5, " * 30 + "5,"
        self.assertIn(f'\t\t\t"right": [\n\t\t\t\t{first_line}\n\t\t\t\t5, 5\n\t\t\t],\n', text)


class FixtureTest(unittest.TestCase):
    def test_the_recorded_shape_is_read(self):
        lines = read_results(FIXTURE)
        labelled = question(1, "holds") | {"id": "full-stack-engineer/1"}
        self.assertEqual(tally([labelled], lines, KB).wrong, 2)


if __name__ == "__main__":
    unittest.main()
