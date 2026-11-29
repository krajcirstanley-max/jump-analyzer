"""Job API and worker logic against fakes. Needs fastapi and httpx; no Modal, no GPU.
Run: python -m pytest server/test_api.py, or python server/test_api.py."""
import json
import sys
import tempfile
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))

from fastapi.testclient import TestClient  # noqa: E402

import api as A  # noqa: E402
import worker as W  # noqa: E402


class Store(dict):
    def put(self, k, v):
        self[k] = json.loads(json.dumps(v))


class Env:
    def __init__(self, start_fails=False):
        self.dir = tempfile.TemporaryDirectory()
        self.path = Path(self.dir.name)
        self.jobs, self.started, self.warmed, self.commits, self.holds = Store(), [], [], [0], []
        self.t = [1000.0]
        def start(job_id, owner, params):
            if start_fails:
                raise RuntimeError("no capacity")
            self.started.append((job_id, owner, params))
        def commit():
            self.commits[0] += 1
        self.client = TestClient(A.create_api(
            jobs=self.jobs, clips_dir=self.path, commit_clips=commit, start_job=start,
            warm=lambda: self.warmed.append(1), tokens={"stanley": "tok-s", "miska": "tok-m"},
            push_key="PUB", now=lambda: self.t[0], hold=lambda: self.holds.append(self.t[0])), raise_server_exceptions=False)
    def post(self, body=b"clip", token="tok-s", q="sex=female&name=Mi%C5%A1ka", **kw):
        return self.client.post(f"/jobs?{q}", content=body, headers={"Authorization": f"Bearer {token}", **kw.pop("headers", {})})
    def get(self, job_id, token="tok-s"):
        return self.client.get(f"/jobs/{job_id}", headers={"Authorization": f"Bearer {token}"})


def test_auth_required_everywhere():
    e = Env()
    assert e.client.post("/jobs", content=b"x").status_code == 401
    assert e.post(token="wrong").status_code == 401
    assert e.get("nope", token="wrong").status_code == 401
    assert e.client.post("/warm").status_code == 401
    assert e.client.get("/push/key").status_code == 401
    assert e.client.get("/health").status_code == 200


def test_create_job_writes_clip_and_starts():
    e = Env()
    r = e.post(b"bytes")
    assert r.status_code == 200
    jid = r.json()["jobId"]
    assert (e.path / jid).read_bytes() == b"bytes"
    assert e.commits[0] == 1
    assert e.started == [(jid, "stanley", {"sex": "female", "name": "Miška", "history": []})]
    assert e.get(jid).json()["state"] == "queued"


def test_freelap_split_reaches_the_job_only_when_it_is_one():
    e = Env()
    e.post(q="sex=male&name=Stanley&split=1.104")
    assert e.started[-1][2]["split"] == 1.104
    e.post(q="sex=male&name=Stanley&split=11.04")   # a typo, not a 1-11 m time
    assert "split" not in e.started[-1][2]


def test_clip_id_finds_its_job_again_only_for_its_owner():
    e = Env()
    jid = e.post(b"v", q="sex=male&mode=sprint&clip=sp1794744449246").json()["jobId"]
    hdr = lambda tok: {"Authorization": f"Bearer {tok}"}
    r = e.client.get("/jobs/clip/sp1794744449246", headers=hdr("tok-s"))
    assert r.status_code == 200 and r.json() == {"jobId": jid, "state": "queued"}
    assert e.client.get("/jobs/clip/sp1794744449246", headers=hdr("tok-m")).status_code == 404
    assert e.client.get("/jobs/clip/other", headers=hdr("tok-s")).status_code == 404
    e.post(b"v", q="sex=male&clip=bad%20id!")  # an odd id is ignored, the upload still runs
    assert not [k for k in e.jobs if k.startswith("clip:") and "bad" in k]
    e.t[0] += 8 * 24 * 3600
    assert e.client.get("/jobs/clip/sp1794744449246", headers=hdr("tok-s")).status_code == 404


def test_owner_is_private_and_owner_field_never_leaves():
    e = Env()
    jid = e.post().json()["jobId"]
    assert e.get(jid, token="tok-m").status_code == 404
    assert "owner" not in e.get(jid).json()


def test_validation():
    e = Env()
    assert e.post(q="sex=x").status_code == 400
    assert e.post(q="history=%7Bbad").status_code == 400
    assert e.post(q="history=%7B%7D").status_code == 400
    assert e.post(q="name=" + "a" * 61).status_code == 400
    assert e.post(b"").status_code == 400
    assert list(e.path.iterdir()) == [] and e.started == []


def test_history_is_capped_to_five():
    e = Env()
    h = json.dumps([{"score": i} for i in range(9)])
    import urllib.parse as u
    e.post(q="sex=male&history=" + u.quote(h))
    assert [x["score"] for x in e.started[0][2]["history"]] == [4, 5, 6, 7, 8]


def test_too_big_by_header_and_by_stream():
    e = Env()
    r = e.client.post("/jobs", content=b"x", headers={"Authorization": "Bearer tok-s", "Content-Length": str(A.MAX_UPLOAD + 1)})
    assert r.status_code == 413 and "300 MB" in r.json()["detail"]
    old, A.MAX_UPLOAD = A.MAX_UPLOAD, 3
    try:
        def gen():
            yield b"aa"
            yield b"bb"
        r = e.client.post("/jobs", content=gen(), headers={"Authorization": "Bearer tok-s"})
    finally:
        A.MAX_UPLOAD = old
    assert r.status_code == 413
    assert list(e.path.iterdir()) == [], "partial upload must be removed"


def test_spawn_failure_removes_clip_and_reports():
    e = Env(start_fails=True)
    r = e.post()
    assert r.status_code == 503
    assert list(e.path.iterdir()) == []
    assert [v["state"] for k, v in e.jobs.items() if k.startswith("job:")] == ["error"]


def test_stale_job_becomes_error_but_done_does_not():
    e = Env()
    jid = e.post().json()["jobId"]
    e.t[0] += A.STALE_S + 1   # still waiting in the queue behind other jobs: not dead yet
    assert e.get(jid).json()["state"] == "queued"
    e.t[0] += A.QUEUE_STALE_S
    j = e.get(jid).json()
    assert j["state"] == "error" and "prerušila" in j["error"]
    e.jobs.put(A.job_key("w"), {"state": "running", "stage": "pose", "owner": "stanley", "updatedAt": e.t[0] - A.STALE_S - 1})
    assert e.get("w").json()["state"] == "error"   # a running job that went quiet is dead after 6 min
    k = A.job_key("d")
    e.jobs.put(k, {"state": "done", "owner": "stanley", "updatedAt": 0, "result": {"N": 1}})
    assert e.get("d").json()["state"] == "done"


def test_poll_is_recorded_for_push_decision():
    e = Env()
    jid = e.post().json()["jobId"]
    e.get(jid)
    assert e.jobs[A.poll_key(jid)] == e.t[0]


def test_warm_never_fails_the_caller():
    e = Env()
    assert e.client.post("/warm", headers={"Authorization": "Bearer tok-s"}).json() == {"ok": True}
    assert e.warmed == [1]


def test_training_session_holds_once_extends_and_cools():
    e = Env()
    h = {"Authorization": "Bearer tok-s"}
    r = e.client.post("/warm?minutes=30", headers=h).json()
    assert r["until"] == 1000 + 30 * 60 and e.holds == [1000]
    e.t[0] = 1100   # still booting, no beat yet: another tap must not start a second hold
    assert e.client.post("/warm?minutes=30", headers=h).json()["until"] == 1100 + 30 * 60
    assert e.holds == [1000]
    e.t[0] = 1200   # the hold is beating: still one hold
    e.jobs["warm:beat"] = 1195
    e.client.post("/warm?minutes=30", headers=h)
    assert e.holds == [1000]
    e.t[0] = 1300   # heartbeat gone stale: a new hold
    e.client.post("/warm?minutes=500", headers=h)
    assert e.holds == [1000, 1300]
    assert e.jobs["warm:until"] == 1300 + 45 * 60   # capped
    e.jobs["warm:beat"] = 0   # a hold that cooled clears its beat: the next tap starts one at once
    e.t[0] = 1310
    e.client.post("/warm?minutes=10", headers=h)
    assert e.holds == [1000, 1300, 1310]
    assert e.client.post("/cool", headers=h).json()["until"] == 0
    assert e.client.get("/warm", headers=h).json()["until"] == 0
    assert e.client.post("/cool").status_code == 401


def test_chat_needs_a_token_passes_the_owner_and_maps_errors():
    seen = []
    def chat(owner, payload):
        seen.append((owner, payload))
        if payload.get("boom") == "bad":
            raise ValueError("Chýba otázka.")
        if payload.get("boom") == "down":
            raise RuntimeError("Odpoveď sa nepodarilo získať, skús znova.")
        return {"answer": "ok"}
    e = Env()
    c = TestClient(A.create_api(jobs=e.jobs, clips_dir=e.path, commit_clips=lambda: None, start_job=lambda *a: None, warm=lambda: None,
                                tokens={"stanley": "tok-s"}, chat=chat), raise_server_exceptions=False)
    h = {"Authorization": "Bearer tok-s"}
    assert c.post("/chat", json={"messages": []}).status_code == 401
    assert c.post("/chat", headers=h, json={"messages": [{"role": "user", "text": "a"}]}).json() == {"answer": "ok"}
    assert seen[0][0] == "stanley"
    assert c.post("/chat", headers=h, json={"boom": "bad"}).status_code == 400
    r = c.post("/chat", headers=h, json={"boom": "down"})
    assert r.status_code == 502 and "skús znova" in r.json()["detail"]
    assert c.post("/chat", headers=h, content=b"x" * 300_001).status_code == 413


def test_chat_start_hands_an_id_and_the_result_comes_later_for_its_owner_only():
    calls = {}
    def start(owner, payload):
        if payload.get("boom") == "bad":
            raise ValueError("Chýba otázka.")
        calls["c1"] = owner
        return "c1"
    def poll(owner, cid):
        if calls.get(cid) != owner:
            raise KeyError(cid)
        return {"state": "done", "answer": "ok"}
    e = Env()
    c = TestClient(A.create_api(jobs=e.jobs, clips_dir=e.path, commit_clips=lambda: None, start_job=lambda *a: None, warm=lambda: None,
                                tokens={"stanley": "tok-s", "miska": "tok-m"}, chat_start=start, chat_poll=poll), raise_server_exceptions=False)
    hs, hm = {"Authorization": "Bearer tok-s"}, {"Authorization": "Bearer tok-m"}
    assert c.post("/chat/start", json={}).status_code == 401
    assert c.post("/chat/start", headers=hs, json={"boom": "bad"}).status_code == 400
    assert c.post("/chat/start", headers=hs, json={"messages": [{"role": "user", "text": "a"}]}).json() == {"id": "c1"}
    assert c.get("/chat/result/c1", headers=hs).json() == {"state": "done", "answer": "ok"}
    assert c.get("/chat/result/c1", headers=hm).status_code == 404


def test_push_subscribe_dedupes_and_validates():
    e = Env()
    h = {"Authorization": "Bearer tok-s"}
    sub = {"endpoint": "https://web.push.apple.com/x", "keys": {"p256dh": "a", "auth": "b"}, "expirationTime": None}
    assert e.client.post("/push/subscribe", json=sub, headers=h).status_code == 200
    assert e.client.post("/push/subscribe", json=sub, headers=h).status_code == 200
    assert len(e.jobs[A.subs_key("stanley")]) == 1
    assert e.client.post("/push/subscribe", json={"endpoint": "http://x", "keys": {}}, headers=h).status_code == 400
    assert e.client.get("/push/key", headers=h).json() == {"publicKey": "PUB"}


def test_cors_allows_authorization_preflight():
    e = Env()
    r = e.client.options("/jobs", headers={"Origin": "https://x.github.io", "Access-Control-Request-Method": "POST", "Access-Control-Request-Headers": "authorization"})
    assert r.status_code == 200


# ---------- worker ----------
class FakeDaemon:
    def __init__(self, write=None, fail=None, result=None, during=None):
        self.write, self.fail, self.result, self.during, self.up, self.stopped, self.ran = write, fail, result, during, True, 0, []
    def alive(self):
        return self.up
    def start(self):
        self.up = True
    def stop(self):
        self.up = False
        self.stopped += 1
    def run(self, job, on_progress=None, on_result=None):
        self.ran.append(job)
        if on_progress:
            on_progress({"stage": "Tracking pose", "done": 2, "total": 4})
        if self.result is not None:
            on_result({"result": self.result, "coachFallback": {"source": "template"}})
            if self.during:
                self.during()
        if self.fail:
            raise self.fail
        Path(job["out"]).write_text(json.dumps(self.write))
        return {"done": True}


def run_job(daemon, clip=True, push=None, polled=None, token=None, jobs=None):
    d = tempfile.TemporaryDirectory()
    p = Path(d.name)
    jobs, commits = (jobs if jobs is not None else Store()), [0]
    jobs.put(A.job_key("j"), {"state": "queued", "owner": "s", "updatedAt": 1})
    if polled is not None:
        jobs.put(A.poll_key("j"), polled)
    if clip:
        (p / "j").write_bytes(b"c")
    def commit():
        commits[0] += 1
    out = W.process_job("j", "s", {"sex": "male", "name": "S", "history": []}, jobs=jobs, clips_dir=p, reload_clips=lambda: None,
                        commit_clips=commit, daemon=daemon, push=push, claude_token=token, tmp=d.name, now=lambda: 100.0)
    return out, jobs[A.job_key("j")], list(p.iterdir()), commits[0], d


def test_job_success_stores_result_and_deletes_clip():
    pushes = []
    o, rec, left, commits, _d = run_job(FakeDaemon({"result": {"N": 3}, "coach": {"source": "template"}}), push=lambda *a: pushes.append(a))
    assert o["state"] == "done" and rec["result"] == {"N": 3} and rec["coach"]["source"] == "template"
    assert left == [] and commits == 1
    assert pushes == [("s", "j", True)]


def test_job_error_message_from_analysis_is_kept():
    o, rec, left, _, _d = run_job(FakeDaemon({"error": "Vo videu som nenašiel skokana."}))
    assert o == {"state": "error", "error": "Vo videu som nenašiel skokana."} and left == []


def test_job_crash_deletes_clip_with_generic_slovak_error():
    pushes = []
    o, rec, left, _, _d = run_job(FakeDaemon(fail=RuntimeError("Tensor size mismatch")), push=lambda *a: pushes.append(a))
    assert rec["error"] == W.FAILED and "Tensor" not in rec["error"] and left == []
    assert pushes == [("s", "j", False)]


def test_job_timeout_restarts_the_node_process():
    d = FakeDaemon(fail=TimeoutError("hung"))
    o, *_ , = run_job(d)
    assert o["state"] == "error" and d.stopped == 1


def test_missing_clip_reported():
    o, *_ = run_job(FakeDaemon({"result": {}}), clip=False)
    assert o["error"] == W.NO_CLIP


def test_no_push_while_the_app_is_watching():
    pushes = []
    run_job(FakeDaemon({"result": {"N": 1}}), push=lambda *a: pushes.append(a), polled=98.0)
    assert pushes == []
    run_job(FakeDaemon({"result": {"N": 1}}), push=lambda *a: pushes.append(a), polled=50.0)
    assert len(pushes) == 1


def test_push_failure_does_not_change_the_outcome():
    def boom(*a):
        raise RuntimeError("apns down")
    o, rec, *_ = run_job(FakeDaemon({"result": {"N": 1}}), push=boom)
    assert rec["state"] == "done"


def test_result_is_visible_before_coaching_finishes():
    jobs, seen = Store(), {}
    def during():
        seen.update(jobs[A.job_key("j")])
    o, rec, left, *_ = run_job(FakeDaemon({"result": {"N": 9}, "coach": {"source": "claude"}}, result={"N": 9}, during=during), jobs=jobs)
    assert seen["state"] == "running" and seen["stage"] == "coach" and seen["result"] == {"N": 9}
    assert "coach" not in seen
    assert rec["state"] == "done" and rec["coach"]["source"] == "claude" and rec["result"] == {"N": 9} and left == []


def test_coaching_crash_keeps_the_result_and_uses_the_fallback():
    for fail in (RuntimeError("analysis process exited"), TimeoutError("hung")):
        pushes = []
        o, rec, left, *_ = run_job(FakeDaemon(fail=fail, result={"N": 9}), push=lambda *a: pushes.append(a))
        assert rec["state"] == "done" and rec["result"] == {"N": 9} and rec["coach"] == {"source": "template"}
        assert left == [] and pushes == [("s", "j", True)]


def test_jump_coaching_goes_to_its_own_container_and_frees_the_gpu():
    d = tempfile.TemporaryDirectory(); p = Path(d.name)
    jobs = Store(); jobs.put(A.job_key("j"), {"state": "queued", "owner": "s", "updatedAt": 1})
    (p / "j").write_bytes(b"c")
    spawned = []
    daemon = FakeDaemon({"result": {"N": 5}, "coachInput": {"jump": {"metrics": []}, "coachFallback": {"source": "template"}}}, result={"N": 5})
    o = W.process_job("j", "s", {"sex": "male"}, jobs=jobs, clips_dir=p, reload_clips=lambda: None, commit_clips=lambda: None,
                      daemon=daemon, push=None, tmp=d.name, now=lambda: 100.0, spawn_coach=lambda jid, own: spawned.append((jid, own)))
    assert daemon.ran[0]["deferCoach"] is True and spawned == [("j", "s")]
    rec = jobs[A.job_key("j")]
    assert rec["state"] == "running" and rec["stage"] == "coach" and rec["result"] == {"N": 5}
    assert (p / "j.coach.json").exists() and not (p / "j").exists()   # the clip goes, the coach input stays
    # the coaching container: a stub Node that writes the text; the token arrives on stdin only
    stub = "import sys,json; t=sys.stdin.read(); json.dump({'coach': {'source': 'claude', 'tok': len(t)}}, open(sys.argv[2], 'w'))"
    c = W.process_coach("j", "s", jobs=jobs, clips_dir=p, reload_clips=lambda: None, commit_clips=lambda: None,
                        claude_token="secret", now=lambda: 200.0, node=(sys.executable, "-c", stub), cwd=d.name)
    rec = jobs[A.job_key("j")]
    assert rec["state"] == "done" and rec["coach"]["source"] == "claude" and rec["coach"]["tok"] == 6 and "secret" not in json.dumps(rec)
    assert not (p / "j.coach.json").exists()
    # a failed run ends with the template coach, never stuck
    (p / "k.coach.json").write_text(json.dumps({"coachFallback": {"source": "template"}}))
    jobs.put(A.job_key("k"), {"state": "running", "owner": "s", "result": {"N": 1}})
    W.process_coach("k", "s", jobs=jobs, clips_dir=p, reload_clips=lambda: None, commit_clips=lambda: None, node=(sys.executable, "-c", "raise SystemExit(3)"), cwd=d.name)
    assert jobs[A.job_key("k")]["state"] == "done" and jobs[A.job_key("k")]["coach"] == {"source": "template"}
    # RSI and sprint never defer: they have no coaching text
    d2 = FakeDaemon({"result": {"N": 1}}, result={"N": 1})
    (p / "j").write_bytes(b"c")
    W.process_job("j", "s", {"mode": "rsi"}, jobs=jobs, clips_dir=p, reload_clips=lambda: None, commit_clips=lambda: None,
                  daemon=d2, push=None, tmp=d.name, now=lambda: 100.0, spawn_coach=lambda *a: spawned.append(a))
    assert "deferCoach" not in d2.ran[0] and len(spawned) == 1


def test_claude_token_reaches_only_the_node_job():
    d = FakeDaemon({"result": {"N": 1}}, result={"N": 1})
    o, rec, *_ = run_job(d, token="fake-secret-token")
    assert d.ran[0]["claudeToken"] == "fake-secret-token"
    assert "fake-secret-token" not in json.dumps(rec) and "fake-secret-token" not in json.dumps(o)
    d2 = FakeDaemon({"result": {"N": 1}})
    run_job(d2)
    assert "claudeToken" not in d2.ran[0]


def test_token_lookup_is_per_person_and_never_raises():
    raw = json.dumps({"stanley": "ts", "miska": ""})
    assert W.claude_token_for("stanley", raw) == "ts"
    assert W.claude_token_for("miska", raw) is None, "no token means no token, not someone else's"
    assert W.claude_token_for("nobody", raw) is None
    assert W.claude_token_for("stanley", "{not json") is None
    assert W.claude_token_for("stanley", None) is None
    assert W.claude_token_for("stanley", "[1]") is None


def test_token_map_is_hidden_from_the_node_process():
    import os
    os.environ.update(JUMP_CLAUDE_TOKENS="{}", VAPID_PRIVATE="x", KEEP_ME="1")
    try:
        env = W.daemon_env()
    finally:
        del os.environ["JUMP_CLAUDE_TOKENS"], os.environ["VAPID_PRIVATE"], os.environ["KEEP_ME"]
    assert "JUMP_CLAUDE_TOKENS" not in env and "VAPID_PRIVATE" not in env and env["KEEP_ME"] == "1"


def test_api_can_omit_a_result_the_client_has():
    e = Env()
    e.jobs.put(A.job_key("r"), {"state": "running", "stage": "coach", "owner": "stanley", "updatedAt": e.t[0], "result": {"N": 1}})
    assert e.get("r").json()["result"] == {"N": 1}
    r = e.client.get("/jobs/r?omit=result", headers={"Authorization": "Bearer tok-s"}).json()
    assert "result" not in r and r["stage"] == "coach"


def test_stale_job_with_a_result_ends_done():
    e = Env()
    e.jobs.put(A.job_key("r"), {"state": "running", "stage": "coach", "owner": "stanley", "updatedAt": 0, "result": {"N": 1}})
    e.t[0] = A.STALE_S + 5
    j = e.get("r").json()
    assert j["state"] == "done" and j["result"] == {"N": 1} and j["coach"] is None


NODE_STUB = """
import json, sys
print(json.dumps({"ready": True, "provider": "cuda"}), flush=True)
print("library noise on stdout", flush=True)
for line in sys.stdin:
    job = json.loads(line)
    if job.get("hang"):
        continue
    if job.get("die"):
        sys.exit(3)
    print(json.dumps({"id": job["id"], "progress": {"stage": "x", "done": 1, "total": 2}}), flush=True)
    print(json.dumps({"id": job["id"], "result": {"N": 2}, "coachFallback": None}), flush=True)
    if job.get("bad"):
        print(json.dumps({"id": job["id"], "error": "boom"}), flush=True)
    else:
        print(json.dumps({"id": job["id"], "done": True}), flush=True)
"""


def test_daemon_protocol_against_a_real_child_process():
    d = W.Daemon([sys.executable, "-c", NODE_STUB])
    assert d.start(timeout=10)["provider"] == "cuda"
    seen, results = [], []
    assert d.run({"a": 1}, on_progress=seen.append, on_result=results.append)["done"]
    assert seen == [{"stage": "x", "done": 1, "total": 2}]
    assert results[0]["result"] == {"N": 2}
    try:
        d.run({"bad": True})
        assert False
    except RuntimeError as e:
        assert str(e) == "boom"
    try:
        d.run({"hang": True}, stall=0.3)
        assert False
    except TimeoutError:
        pass
    d.restart()
    try:
        d.run({"die": True}, stall=5)
        assert False
    except RuntimeError as e:
        assert "exited" in str(e)
    assert not d.alive() or d.proc.wait(timeout=5) == 3
    d.stop()


def test_make_push_prunes_gone_subscriptions():
    from pywebpush import WebPushException
    import pywebpush
    sent = []
    class Resp:
        status_code = 410
    def fake(subscription_info, data, vapid_private_key, vapid_claims, ttl, headers):
        sent.append((subscription_info["endpoint"], json.loads(data)["title"]))
        if "gone" in subscription_info["endpoint"]:
            raise WebPushException("gone", response=Resp())
    real, pywebpush.webpush = pywebpush.webpush, fake
    try:
        jobs = Store()
        jobs.put(A.subs_key("s"), [{"endpoint": "https://a/live"}, {"endpoint": "https://a/gone"}])
        W.make_push(jobs, "key", "mailto:x@y.z")("s", "j", True)
    finally:
        pywebpush.webpush = real
    assert [s["endpoint"] for s in jobs[A.subs_key("s")]] == ["https://a/live"]
    assert sent[0][1] == "Analýza je hotová"
    assert W.make_push(Store(), "", "") is None


def test_real_vapid_signature_from_a_minted_style_key():
    """The key format server/mint.mjs prints is what py_vapid must accept."""
    from cryptography.hazmat.primitives.asymmetric import ec
    import base64
    from py_vapid import Vapid
    n = ec.generate_private_key(ec.SECP256R1()).private_numbers().private_value
    raw = base64.urlsafe_b64encode(n.to_bytes(32, "big")).rstrip(b"=").decode()
    v = Vapid.from_string(raw)
    assert "Authorization" in v.sign({"sub": "mailto:a@b.c", "aud": "https://web.push.apple.com", "exp": 9999999999})


def test_sweep_removes_only_old_files():
    d = tempfile.TemporaryDirectory()
    p = Path(d.name)
    (p / "old").write_bytes(b"x")
    (p / "new").write_bytes(b"x")
    import os
    os.utime(p / "old", (1000, 1000))
    commits = []
    assert W.sweep_clips(p, lambda: commits.append(1), max_age_s=3600, now=lambda: (p / "new").stat().st_mtime) == 1
    assert [f.name for f in p.iterdir()] == ["new"] and commits == [1]


def test_athletes_roster_goes_to_the_job():
    import urllib.parse as u
    e = Env()
    roster = [{"id": "stanley", "sex": "male", "name": "Stanley", "height": 186, "pb": 7.0, "history": [{"score": i} for i in range(8)]},
              {"id": "miska", "sex": "female", "name": "Miška", "height": 500}]
    assert e.post(q="sex=male&athletes=" + u.quote(json.dumps(roster))).status_code == 200
    got = e.started[0][2]["athletes"]
    assert [a["id"] for a in got] == ["stanley", "miska"]
    assert [h["score"] for h in got[0]["history"]] == [3, 4, 5, 6, 7]
    assert got[0]["height"] == 186 and "height" not in got[1]   # nonsense height dropped
    assert got[0]["pb"] == 7.0 and "pb" not in got[1]


def test_bad_athletes_roster_is_refused():
    import urllib.parse as u
    e = Env()
    for bad in ['{"id":"x"}', '[{"id":"x","sex":"other"}]', '[{"sex":"male"}]', "[1]", "nope"]:
        assert e.post(q="athletes=" + u.quote(bad)).status_code == 400



def test_recap_upload_render_and_fetch():
    import recap_job as R
    e = Env()
    rec = []
    e.client.app.state  # noqa
    api = A.create_api(jobs=e.jobs, clips_dir=e.path, commit_clips=lambda: None, start_job=lambda *a: None, warm=lambda: None,
                       tokens={"stanley": "tok-s", "miska": "tok-m"}, now=lambda: e.t[0], start_recap=lambda rid, owner: rec.append((rid, owner)), reload_clips=lambda: None)
    c = TestClient(api, raise_server_exceptions=False)
    H = {"Authorization": "Bearer tok-s"}
    assert c.post("/recap?clips=0", headers=H).status_code == 400
    rid = c.post("/recap?clips=2", headers=H).json()["recapId"]
    story = {"frames": [{"bg": 1}], "clips": [{"frames": [], "kp": {}}, {"frames": [], "kp": {}}], "out": {"W": 1080, "H": 1920, "fps": 30}}
    # the story before all clips: refused
    assert c.post(f"/recap/{rid}/clip/0", content=b"a", headers=H).status_code == 200
    assert c.post(f"/recap/{rid}/render", content=json.dumps(story), headers=H).status_code == 400
    assert c.post(f"/recap/{rid}/clip/5", content=b"b", headers=H).status_code == 400
    assert c.post(f"/recap/{rid}/clip/1", content=b"b", headers=H).status_code == 200
    # someone else's video looks like no video
    assert c.get(f"/recap/{rid}", headers={"Authorization": "Bearer tok-m"}).status_code == 404
    assert c.post(f"/recap/{rid}/render", content=b"{nope", headers=H).status_code == 400
    assert c.post(f"/recap/{rid}/render", content=json.dumps(story), headers=H).status_code == 200
    assert rec == [(rid, "stanley")] and c.get(f"/recap/{rid}", headers=H).json()["state"] == "queued"
    assert c.get(f"/recap/{rid}/video", headers=H).status_code == 409
    # the job: renders, keeps the video, drops the inputs
    def fake_render(story_path, out, paths, music=None):
        assert [Path(p).read_bytes() for p in paths] == [b"a", b"b"]
        Path(out).write_bytes(b"MP4")
        return {"seconds": 1.0}
    R.process_recap(rid, "stanley", jobs=e.jobs, clips_dir=e.path, reload_clips=lambda: None, commit_clips=lambda: None, music_dir=e.path / "none", render=fake_render, now=lambda: e.t[0])
    assert c.get(f"/recap/{rid}", headers=H).json()["state"] == "done"
    r = c.get(f"/recap/{rid}/video", headers=H)
    assert r.status_code == 200 and r.content == b"MP4"
    assert not list(e.path.glob(f"recap-{rid}-c*")) and not (e.path / f"recap-{rid}.json").exists()


def test_recap_music_pick():
    import recap_job as R
    d = Path(tempfile.mkdtemp())
    assert R.pick_music(d, {}, "x" * 16) is None
    (d / "solo.wav").write_bytes(b"w")
    assert R.pick_music(d, {"music": 3}, "x" * 16).endswith("solo.wav")   # no index yet: the tracks there
    (d / "solo.wav").unlink()
    (d / "index.json").write_text(json.dumps(["a", "b", "c"]))
    for n in "abc":
        (d / f"{n}.wav").write_bytes(b"w")
    assert R.pick_music(d, {"music": 4}, "x" * 16).endswith("b.wav")
    (d / "b.wav").unlink()
    assert R.pick_music(d, {"music": 1}, "x" * 16).endswith("c.wav")

if __name__ == "__main__":
    fails = 0
    for name, fn in sorted(globals().items()):
        if name.startswith("test_") and callable(fn):
            try:
                fn()
                print("ok  ", name)
            except Exception as e:
                import traceback
                fails += 1
                print("FAIL", name)
                traceback.print_exc()
    sys.exit(1 if fails else 0)

