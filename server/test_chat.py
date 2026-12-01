"""chat.py against a fake `claude`: validation, the prompt, token isolation, failures.
Run: python server/test_chat.py"""
import json
import subprocess
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
import chat as C  # noqa: E402


class Run:
    def __init__(self, stdout='{"result": "Kontakt máš 142 ms. „stlač zem pod seba“"}', stderr="", raise_timeout=False):
        self.stdout, self.stderr, self.raise_timeout, self.calls = stdout, stderr, raise_timeout, []
    def __call__(self, args, **kw):
        self.calls.append((args, kw))
        if self.raise_timeout:
            raise subprocess.TimeoutExpired(args, 1)
        return subprocess.CompletedProcess(args, 0, self.stdout, self.stderr)


def ok_payload():
    return {"jump": {"athlete": "Stanley", "metrics": [{"key": "contactTO", "value": 142}]}, "messages": [{"role": "user", "text": "Chcem byť kratšie na doske, čo mám robiť?"}]}


def test_answer_goes_through_the_cli_with_only_that_token():
    run = Run()
    out = C.answer(ok_payload(), token="tok-s", knowledge="## Coaching SOP", run=run)
    assert out == {"answer": "Kontakt máš 142 ms. „stlač zem pod seba“"}
    args, kw = run.calls[0]
    assert "--safe-mode" in args and "--tools" in args and args[args.index("--model") + 1] == C.MODEL
    assert "Coaching SOP" in args[args.index("--system-prompt") + 1]
    assert kw["env"]["CLAUDE_CODE_OAUTH_TOKEN"] == "tok-s" and "ANTHROPIC_API_KEY" not in kw["env"]
    assert "contactTO" in kw["input"] and kw["input"].rstrip().endswith("Odpovedz na poslednú otázku atléta.")


def test_validation():
    for bad in [None, {}, {"messages": []}, {"messages": [{"role": "assistant", "text": "x"}]},
                {"messages": [{"role": "user", "text": "  "}]}, {"messages": [{"role": "x", "text": "a"}]},
                {"messages": [{"role": "user", "text": "a"}] * 21}, {"jump": {"x": "y" * 30000}, "messages": [{"role": "user", "text": "a"}]}]:
        try:
            C.validate(bad)
        except ValueError:
            continue
        raise AssertionError(f"accepted {bad!r}")


def test_no_token_no_answer_and_errors_hide_the_token():
    try:
        C.answer(ok_payload(), token=None, run=Run())
        raise AssertionError("answered without a token")
    except RuntimeError:
        pass
    run = Run(stdout="", stderr="auth failed for tok-secret")
    try:
        C.answer(ok_payload(), token="tok-secret", run=run)
        raise AssertionError("no answer should raise")
    except RuntimeError as e:
        assert "tok-secret" not in str(e)
    try:
        C.answer(ok_payload(), token="t", run=Run(raise_timeout=True))
        raise AssertionError("timeout should raise")
    except RuntimeError:
        pass


def test_an_error_result_is_not_an_answer():
    for stdout in ['{"is_error": true, "result": "Invalid API key"}']:
        try:
            C.answer(ok_payload(), token="t", run=Run(stdout=stdout))
            raise AssertionError("error text came back as an answer")
        except RuntimeError as e:
            assert "Invalid" not in str(e)



def test_a_sprint_run_gets_the_sprint_coach():
    seen = {}
    def run(args, input, **kw):
        seen["system"] = args[args.index("--system-prompt") + 1]
        seen["args"] = args
        seen["input"] = input
        class P: returncode = 0; stdout = '{"result": "Ako to vyzerá…"}'; stderr = ""
        return P()
    out = C.answer({"sprint": {"tens": [{"m": "0-10", "time": 1.01}]}, "messages": [{"role": "user", "text": "Prečo?"}]}, "tok", run=run)
    assert out == {"answer": "Ako to vyzerá…"}
    assert "šprint" in seen["system"] and "tlač zem dozadu" in seen["system"] and "vysoké koleno" in seen["system"].lower()
    assert seen["input"].startswith("Kontext behu")
    ctx, msgs, kind = C.validate({"jump": {"a": 1}, "messages": [{"role": "user", "text": "x"}]})
    assert kind == "jump"


def test_the_chat_keeps_the_cue_under_the_run_and_knows_the_phases():
    seen = {}
    def run(args, input, **kw):
        seen["system"] = args[args.index("--system-prompt") + 1]
        seen["input"] = input
        class P: returncode = 0; stdout = '{"result": "ok"}'; stderr = ""
        return P()
    C.answer({"sprint": {"advice": {"cue": "udri zem ako ťažké vrece"}}, "messages": [{"role": "user", "text": "Tlačiť alebo ťahať?"}]}, "tok", run=run)
    assert "povel „udri zem ako ťažké vrece“" in seen["input"]
    assert "NIE „tlač dozadu“" in seen["system"] and "Push a pull" in seen["system"] and "počas behu už nič nerieš" in seen["system"]
    C.answer({"sprint": {"advice": None}, "messages": [{"role": "user", "text": "x"}]}, "tok", run=run)
    assert "Pod behom" not in seen["input"]


def test_a_whole_training_gets_the_training_coach_and_room():
    seen = {}
    def run(args, input, **kw):
        seen["system"] = args[args.index("--system-prompt") + 1]
        seen["args"] = args
        seen["input"] = input
        seen["timeout"] = kw.get("timeout")
        class P: returncode = 0; stdout = '{"result": "Tréning…"}'; stderr = ""
        return P()
    big = {"den": "2026-11-29", "trening": [{"co": "Miška · akcel 30 m", "riadok": "x" * 400}] * 150}
    notes = "CNS " * 50000   # ~200 kB of notes: never on the command line (its limit is 128 kB per argument)
    out = C.answer({"session": big, "messages": [{"role": "user", "text": "Zhodnoť tréning."}]}, "tok", knowledge=notes, run=run)
    assert out == {"answer": "Tréning…"}
    assert "tréningový deň" in seen["system"] and "každého atléta zvlášť" in seen["system"] and "WebSearch" in seen["system"] and len(seen["system"]) < 20000
    assert seen["args"][seen["args"].index("--tools") + 1] == C.TOOLS and "--allowedTools" in seen["args"]
    assert seen["input"].startswith("Poznámky atlétov") and notes in seen["input"] and "Kontext tréningu" in seen["input"] and seen["timeout"] >= 140


def test_a_streamed_answer_reports_the_reply_as_it_grows():
    lines = [
        {"type": "stream_event", "event": {"type": "message_start"}},
        {"type": "stream_event", "event": {"type": "content_block_start", "content_block": {"type": "tool_use", "name": "WebSearch"}}},
        {"type": "stream_event", "parent_tool_use_id": "x", "event": {"type": "content_block_delta", "delta": {"type": "text_delta", "text": "agent"}}},
        {"type": "stream_event", "event": {"type": "message_start"}},
        {"type": "stream_event", "event": {"type": "content_block_delta", "delta": {"type": "text_delta", "text": "Rekord je "}}},
        {"type": "stream_event", "event": {"type": "content_block_delta", "delta": {"type": "text_delta", "text": "8,95 m."}}},
        {"type": "result", "subtype": "success", "is_error": False, "result": "Rekord je 8,95 m."},
    ]
    class P:
        def __init__(self, *a, **kw):
            import io
            self.args = a[0]; self.stdin = io.StringIO(); self.stdout = iter(json.dumps(x) + "\n" for x in lines); self.returncode = 0
        def wait(self): return 0
        def kill(self): pass
    seen = []
    out = C.answer({"session": {"den": "x"}, "messages": [{"role": "user", "text": "Aký je rekord?"}]}, "tok", popen=P, on_partial=lambda t, s, forced: seen.append((t, s)))
    assert out == {"answer": "Rekord je 8,95 m."}
    assert ("", "Hľadám na webe…") in seen and seen[-1] == ("Rekord je 8,95 m.", None) and not any("agent" in t for t, _ in seen)


if __name__ == "__main__":
    for name, fn in list(globals().items()):
        if name.startswith("test_"):
            fn()
            print("ok  ", name)
