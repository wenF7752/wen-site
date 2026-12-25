import email.message
import io
import json
import re
import unittest
import urllib.error
from contextlib import redirect_stdout
from unittest import mock

import match_eval
from match_eval import Expected, main, run_case, score

KB = "At work, Wen designed the evaluation process that guides model changes."
QUOTE = "Wen designed the evaluation process"


def run_events(*judged, closing=None):
    """A run with one requirement per (label, verdict, quote). A None verdict is an unchecked row."""
    events = [
        {
            "type": "requirements",
            "items": [{"id": f"r{i}", "label": label} for i, (label, _, _) in enumerate(judged)],
        }
    ]
    for i, (_, verdict, quote) in enumerate(judged):
        if verdict is None:
            events.append({"type": "unchecked", "requirementId": f"r{i}"})
        else:
            events.append(
                {"type": "verdict", "requirementId": f"r{i}", "verdict": verdict, "quote": quote}
            )
    return events + [closing or {"type": "end"}]


def every_label(jd, closing=None):
    """One requirement labelled with the whole JD, so every pattern of its case matches."""
    return run_events((jd, "breaks", None), closing=closing)


class ScoreTest(unittest.TestCase):
    def test_right_run_has_nothing_to_report(self):
        result = score(
            "case",
            [Expected("evaluat", ("holds",), False), Expected("kubernetes", ("breaks",), True)],
            run_events(("Evaluation of models", "holds", QUOTE), ("Kubernetes", "breaks", None)),
            KB,
        )
        self.assertEqual(
            (result.wrong, result.missing, result.false_holds, result.bad_quotes), ([], [], [], [])
        )

    def test_no_evidence_label_judged_holds_is_a_false_hold(self):
        result = score(
            "case",
            [Expected("kubernetes", ("breaks",), True)],
            run_events(("Kubernetes clusters", "holds", QUOTE)),
            KB,
        )
        self.assertEqual(len(result.false_holds), 1)
        self.assertEqual(len(result.wrong), 1)

    def test_verdict_outside_allowed_is_wrong_without_a_false_hold(self):
        result = score(
            "case",
            [Expected("python", ("thin",), False)],
            run_events(("Strong Python", "holds", QUOTE)),
            KB,
        )
        self.assertEqual((len(result.wrong), result.false_holds), (1, []))

    def test_quote_outside_the_kb_is_a_bad_quote(self):
        result = score(
            "case",
            [],
            run_events(("A", "thin", "Wen ran Kubernetes for five years"), ("B", "holds", None)),
            KB,
        )
        self.assertEqual(len(result.bad_quotes), 2)

    def test_unmatched_and_unchecked_labels_are_missing(self):
        result = score(
            "case",
            [Expected("terraform", ("breaks",), True), Expected("rust", ("breaks",), True)],
            run_events(("Rust", None, None)),
            KB,
        )
        self.assertEqual(result.missing, ["terraform", "rust"])


class MainTest(unittest.TestCase):
    def exit_code(self, answer):
        with mock.patch.object(match_eval, "run_case", side_effect=lambda url, jd: answer(jd)):
            with redirect_stdout(io.StringIO()):
                return main()

    def test_finished_runs_exit_zero(self):
        self.assertEqual(self.exit_code(every_label), 0)

    def test_run_with_a_missing_label_exits_non_zero(self):
        self.assertNotEqual(self.exit_code(lambda jd: run_events()), 0)

    def test_run_that_measured_nothing_exits_non_zero(self):
        for closing in (
            {"type": "fallback", "reason": "budget"},
            {"type": "rejected", "reason": "not-a-jd"},
            {"type": "step-end", "id": "cut-off"},
        ):
            with self.subTest(closing=closing["type"]):
                self.assertNotEqual(self.exit_code(lambda jd: every_label(jd, closing)), 0)
        self.assertNotEqual(self.exit_code(lambda jd: []), 0)

    def posted(self, *args):
        answer = lambda url, jd: every_label(jd)
        with mock.patch.object(match_eval, "run_case", side_effect=answer) as run:
            with redirect_stdout(io.StringIO()):
                main(*args)
        return [call.args[1] for call in run.call_args_list]

    def test_names_pick_the_cases_and_no_name_runs_all(self):
        cases = json.loads(match_eval.CASES.read_text(encoding="utf-8"))
        jds = {case["name"]: case["jd"] for case in cases}
        self.assertEqual(self.posted(["full-stack-engineer"]), [jds["full-stack-engineer"]])
        for args in ((), ([],)):
            self.assertEqual(self.posted(*args), list(jds.values()))
        self.assertEqual(len(jds), 4)

    def test_unknown_name_exits_with_the_known_names_and_posts_nothing(self):
        with mock.patch.object(match_eval, "run_case") as run:
            with self.assertRaises(SystemExit) as raised:
                main(["full-stack-engineer", "nobody"])
        for case in json.loads(match_eval.CASES.read_text(encoding="utf-8")):
            self.assertIn(case["name"], str(raised.exception))
        self.assertIn("nobody", str(raised.exception))
        run.assert_not_called()


class RunCaseTest(unittest.TestCase):
    def test_waits_out_a_429_and_reads_one_event_per_line(self):
        headers = email.message.Message()
        headers["Retry-After"] = "600"
        limited = urllib.error.HTTPError("http://test", 429, "limited", headers, None)
        body = io.BytesIO(b'{"type":"end","at":1}\n')
        with mock.patch("urllib.request.urlopen", side_effect=[limited, body]) as urlopen:
            with mock.patch("time.sleep") as sleep, redirect_stdout(io.StringIO()):
                events = run_case("http://test", "a job")
        self.assertEqual(events, [{"type": "end", "at": 1}])
        sleep.assert_called_once_with(600)
        self.assertEqual(json.loads(urlopen.call_args.args[0].data), {"jd": "a job"})


class DataTest(unittest.TestCase):
    def assert_jd_length(self, jd):
        self.assertTrue(200 <= len(jd.strip()) <= 12_000, len(jd))

    def test_cases(self):
        cases = json.loads(match_eval.CASES.read_text(encoding="utf-8"))
        self.assertLessEqual(len(cases), 5)
        planted = [case for case in cases if "planted" in case]
        self.assertEqual(len(planted), 1)
        self.assertIn(planted[0]["planted"], planted[0]["jd"])
        for case in cases:
            self.assert_jd_length(case["jd"])
            for label in case["expected"]:
                with self.subTest(case=case["name"], pattern=label["pattern"]):
                    self.assertRegex(case["jd"], re.compile(label["pattern"], re.IGNORECASE))
                    self.assertLessEqual(set(label["allowed"]), {"holds", "thin", "breaks"})
                    if label["no_evidence"]:
                        self.assertEqual(label["allowed"], ["breaks"])

    def test_demo_jd_is_a_request_body(self):
        body = json.loads((match_eval.HERE / "demo-jd.json").read_text(encoding="utf-8"))
        self.assertEqual(list(body), ["jd"])
        self.assert_jd_length(body["jd"])


if __name__ == "__main__":
    unittest.main()
