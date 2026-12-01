"""Modal deployment: a small EU web API takes the upload, a GPU container runs the job.

The upload goes to the API rather than through a function argument because inputs over
2 MiB are stored in us-east, and the clip should neither leave the EU nor outlive the job.
"""
import os
import time
from pathlib import Path

import modal

ROOT = Path(__file__).resolve().parent.parent
CLIPS = "/clips"
SITE = "/usr/local/lib/python3.12/site-packages/nvidia"
ORT_BIN = "/app/server/node_modules/onnxruntime-node/bin/napi-v6/linux/x64"

# GPU memory snapshots are alpha and Modal does not document whether they capture a child
# process, which is where the models live. Turn on only after a plain deploy works; boot
# health-checks the restored process and starts a fresh one if it came back broken.
SNAPSHOT = False

# The one place the GPU is chosen. A list is tried in order: on 2026-11-18 no H100 was free in the
# EU for over ten minutes and every job would have waited, so the A100 and L40S stand in (all run
# the CUDA 13 build below). Since 2026-11-21 the cheap L4 comes first: H100 jobs (about $4.6/h with
# CPU and memory) used up two Modal budgets on 2026-11-20. L40S is the fallback, same Ada family.
# 2026-11-22: neither L4 nor L40S was free in the EU for over ten minutes and a job sat queued; T4
# (19 sprint clips that day, the same 12-13 s a job as the L4) and A10G stand in after them.
GPU = ["L4", "T4", "A10G", "L40S"]
# My own test and debug runs (server/_local_*_app.py) use this cheapest card, never the live one.
DEBUG_GPU = ["T4", "L4"]
# Pinned: 2.1.280+ is needed for claude-opus-5-5, and the build checks it still has --safe-mode.
CLAUDE_CODE = "2.1.314"

# onnxruntime-node 1.31.1 calls its Linux GPU build "cuda12", but the binary links CUDA 13
# (libcudart.so.13, libcublas*.so.13, libcurand.so.10; cuDNN 9 is loaded at run time), read
# from the NuGet package's ELF headers. CUDA 13 wheels put their libraries in nvidia/cu13/lib.
CUDA_WHEELS = [
    "nvidia-cuda-runtime==13.0.96",
    "nvidia-cublas==13.0.2.14",
    "nvidia-curand==10.4.0.35",
    "nvidia-cudnn-cu13==9.13.1.26",
]
MODELS = ["yolox_tiny_humanart.onnx", "rtmpose_m_halpe26_256x192.onnx", "rtmw_l_384x288.onnx"]

# Same ffmpeg major as the Mac the fixtures were made on, so the HDR-to-RGB pixels match.
FFMPEG_URL = "https://github.com/BtbN/FFmpeg-Builds/releases/download/latest/ffmpeg-n8.1-latest-linux64-gpl-8.1.tar.xz"
NODE_URL = "https://nodejs.org/dist/v22.23.4/node-v22.23.4-linux-x64.tar.xz"

gpu_image = (
    modal.Image.debian_slim(python_version="3.12")
    .apt_install("curl", "xz-utils", "ca-certificates", "libgomp1", "zlib1g")
    .run_commands(
        f"curl -fsSL {FFMPEG_URL} | tar xJ --strip-components=2 -C /usr/local/bin --wildcards '*/bin/ffmpeg' '*/bin/ffprobe'",
        f"curl -fsSL {NODE_URL} | tar xJ --strip-components=1 -C /usr/local",
    )
    .pip_install(*CUDA_WHEELS, "pywebpush==2.5.0", "numpy==2.5.5", "opencv-python-headless==5.1.0.95")
    .env({
        "LD_LIBRARY_PATH": ":".join([ORT_BIN, f"{SITE}/cu13/lib", f"{SITE}/cudnn/lib"]),
        "PYTHONPATH": "/app/server",
        "JUMP_PROVIDER": "cuda",
        "JUMP_FRAME_BUDGET_GB": "13",
        "JUMP_MODELS_DIR": "/app/models",
    })
    .add_local_file(ROOT / "server/package.json", "/app/server/package.json", copy=True)
    .add_local_file(ROOT / "server/package-lock.json", "/app/server/package-lock.json", copy=True)
    .run_commands(
        "cd /app/server && ONNXRUNTIME_NODE_INSTALL=cuda12 npm ci --no-audit --no-fund",
        # Fails the build naming the missing library, instead of a job silently running on
        # CPU later. libcuda and libnvidia-* come from the host driver at run time.
        f"cd {ORT_BIN} && ldd libonnxruntime_providers_cuda.so | grep 'not found' | grep -v -E 'libcuda[.]so|libnvidia' > /tmp/missing || true; cat /tmp/missing; test ! -s /tmp/missing",
        f"npm install -g --no-audit --no-fund @anthropic-ai/claude-code@{CLAUDE_CODE}",
        "claude --help | grep -q -- --safe-mode",
        "ffmpeg -hide_banner -version | head -1 && node -v && claude --version",
    )
)
# Baked in: one step fewer than a Volume, and the models can't drift from the code.
for m in MODELS:
    gpu_image = gpu_image.add_local_file(ROOT / "models" / m, f"/app/models/{m}", copy=True)
# Code last, so an edit does not rebuild anything above.
gpu_image = (
    gpu_image
    .add_local_file(ROOT / "package.json", "/app/package.json")
    .add_local_dir(ROOT / "js", "/app/js")
    .add_local_dir(ROOT / "server", "/app/server", ignore=lambda p: "node_modules" in p.parts or "__pycache__" in p.parts or p.name.startswith("test_") or p.name == "README.md")
)

api_image = (
    modal.Image.debian_slim(python_version="3.12")
    .pip_install("fastapi==0.162.2")
    .env({"PYTHONPATH": "/app/server"})
    .add_local_file(ROOT / "server/api.py", "/app/server/api.py")
    .add_local_file(ROOT / "server/worker.py", "/app/server/worker.py")
    .add_local_file(ROOT / "server/chat.py", "/app/server/chat.py")
)

# "Opýtaj sa": Claude Code on a small CPU container, so a question never wakes the GPU.
# knowledge.md is the athletes' own notes (tools/build-knowledge.mjs), gitignored: it reaches
# Modal only inside this image.
chat_image = (
    modal.Image.debian_slim(python_version="3.12")
    .apt_install("curl", "xz-utils", "ca-certificates")
    .run_commands(
        f"curl -fsSL {NODE_URL} | tar xJ --strip-components=1 -C /usr/local",
        f"npm install -g --no-audit --no-fund @anthropic-ai/claude-code@{CLAUDE_CODE}",
        "claude --help | grep -q -- --safe-mode",
    )
    .env({"PYTHONPATH": "/app/server"})
    .add_local_file(ROOT / "server/chat.py", "/app/server/chat.py")
    .add_local_file(ROOT / "server/worker.py", "/app/server/worker.py")
    .add_local_file(ROOT / "server/api.py", "/app/server/api.py")   # worker.py imports it (no FastAPI needed at import)
)
if (ROOT / "server/knowledge.md").exists():
    chat_image = chat_image.add_local_file(ROOT / "server/knowledge.md", "/app/server/knowledge.md")
# the whole training's coach: training rules, this week, the newest log, load and fatigue (same build)
if (ROOT / "server/knowledge-session.md").exists():
    chat_image = chat_image.add_local_file(ROOT / "server/knowledge-session.md", "/app/server/knowledge-session.md")

# "Video z tréningu": a CPU container draws the story the app wrote (server/recap_render.py), with
# open fonts (OFL, server/fonts) and one track from the music library (server/make_music.py).
recap_image = (
    modal.Image.debian_slim(python_version="3.12")
    .apt_install("curl", "xz-utils", "ca-certificates")
    .run_commands(f"curl -fsSL {FFMPEG_URL} | tar xJ --strip-components=2 -C /usr/local/bin --wildcards '*/bin/ffmpeg' '*/bin/ffprobe'")
    .pip_install("pillow==11.3.0", "numpy==2.3.4")
    .env({"PYTHONPATH": "/app/server", "RECAP_FONTS": "/app/server/fonts"})
    .add_local_dir(ROOT / "server/fonts", "/app/server/fonts")
    .add_local_file(ROOT / "server/recap_render.py", "/app/server/recap_render.py")
    .add_local_file(ROOT / "server/recap_job.py", "/app/server/recap_job.py")
)
MUSIC = "/music"

app = modal.App("jump-analyzer")
jobs = modal.Dict.from_name("jump-jobs", create_if_missing=True)
clips = modal.Volume.from_name("jump-clips", create_if_missing=True)
music = modal.Volume.from_name("jump-music", create_if_missing=True)
# The athletes' notes for the chat, refreshed from the vault every night on the Mac
# (tools/refresh-knowledge.mjs, launchd) without a redeploy; the copy baked into the image is the fallback.
KNOW = "/knowledge"
knowledge = modal.Volume.from_name("jump-knowledge", create_if_missing=True)
tokens_secret = modal.Secret.from_name("jump-tokens")
vapid_secret = modal.Secret.from_name("jump-vapid")
# JUMP_CLAUDE_TOKENS maps app user to that person's own token; ANTHROPIC_API_KEY is optional.
claude_secret = modal.Secret.from_name("jump-claude")


@app.cls(
    image=gpu_image,
    gpu=GPU,
    region="eu",
    # 32 GB keeps a 120 fps sprint clip's frames in memory, decoded once instead of once per pass
    # (16 GB streamed: four full decodes of 1080x1920; 2026-11-15). 8 CPUs for the decode.
    cpu=8.0,
    memory=32768,
    volumes={CLIPS: clips},
    secrets=[vapid_secret, claude_secret],
    # Idle GPU time is billed: 10 s still lets a gallery batch flow from one job into the next.
    scaledown_window=10,
    timeout=450,
    retries=modal.Retries(max_retries=1, initial_delay=1.0, backoff_coefficient=1.0),
    # A batch from the gallery is 9-11 clips at once (2026-11-20: 11 jobs took 6.5 min on 2 containers,
    # each running its jobs one after another). 4 containers, each aiming at one job (target_inputs).
    max_containers=4,
    enable_memory_snapshot=SNAPSHOT,
    experimental_options={"enable_gpu_snapshot": True} if SNAPSHOT else None,
)
# The warm-up and a job share a container; jobs still run one at a time. 2, not 4: a container took
# 4 jobs of a 9-clip batch the moment it came up and ran them one after another while the other
# containers were still starting (2026-11-20: 9 clips done 99-275 s after upload, 20-45 s each).
@modal.concurrent(max_inputs=2, target_inputs=1)
class Analyzer:
    @modal.enter(snap=SNAPSHOT)
    def boot(self):
        import threading

        from worker import Daemon, daemon_env

        self.lock = threading.Lock()
        self.daemon = Daemon(["node", "/app/server/analyze.mjs", "--serve"], cwd="/app", env=daemon_env())
        self.report(self.daemon.start())

    @modal.enter(snap=False)
    def after_restore(self):
        if not SNAPSHOT:
            return
        try:
            self.daemon.run({"ping": True}, stall=30, limit=30)
        except Exception as e:
            print("restored process is unusable, starting a new one:", repr(e))
            self.report(self.daemon.restart())

    @staticmethod
    def report(info):
        print("analysis process ready:", info)
        heavy = (info.get("msPerRun") or {}).get("rtmw-l-384", 0)
        if info.get("provider") != "cuda" or heavy > 150:
            print(f"WARNING: rtmw-l-384 took {heavy} ms per run; this looks like CPU, not the GPU.")

    @modal.method()
    def warm(self):
        return self.daemon.info

    # A training session: stay up while the deadline in the jobs dict is ahead (api.py /warm with
    # minutes). The method timeout is 450 s, so a hold hands over to a fresh one before it.
    @modal.method()
    def hold(self):
        import time

        t0 = time.time()
        while time.time() - t0 < 380:
            if time.time() >= float(jobs.get("warm:until") or 0):
                jobs["warm:beat"] = 0   # gone: the next tap starts a new hold at once
                return "cooled"
            jobs["warm:beat"] = time.time()
            time.sleep(15)
        if time.time() < float(jobs.get("warm:until") or 0):
            jobs["warm:beat"] = time.time()
            Analyzer().hold.spawn()
        return "handed over"

    @modal.method()
    def run(self, job_id, owner, params):
        from worker import claude_token_for, make_push, process_job

        push = make_push(jobs, os.environ.get("VAPID_PRIVATE"), os.environ.get("VAPID_SUB"))
        with self.lock:
            return process_job(job_id, owner, params, jobs=jobs, clips_dir=CLIPS, reload_clips=clips.reload, commit_clips=clips.commit, daemon=self.daemon, push=push,
                               claude_token=claude_token_for(owner, os.environ.get("JUMP_CLAUDE_TOKENS")),
                               spawn_coach=lambda jid, own: coach_job.spawn(jid, own))

    @modal.exit()
    def stop(self):
        self.daemon.stop()


# A jump's coaching text, on a CPU container after the GPU job has saved the numbers.
coach_image = (
    chat_image
    .add_local_file(ROOT / "package.json", "/app/package.json")
    .add_local_dir(ROOT / "js", "/app/js")
    .add_local_file(ROOT / "server/coach.mjs", "/app/server/coach.mjs")
    .add_local_file(ROOT / "server/claude-cli.mjs", "/app/server/claude-cli.mjs")
    .add_local_file(ROOT / "server/coach-run.mjs", "/app/server/coach-run.mjs")
)


@app.function(image=coach_image, region="eu", cpu=1.0, memory=2048, volumes={CLIPS: clips}, secrets=[claude_secret], timeout=300, scaledown_window=120)
def coach_job(job_id, owner):
    from worker import claude_token_for, process_coach

    process_coach(job_id, owner, jobs=jobs, clips_dir=CLIPS, reload_clips=clips.reload, commit_clips=clips.commit,
                  claude_token=claude_token_for(owner, os.environ.get("JUMP_CLAUDE_TOKENS")))


@app.function(image=recap_image, region="eu", cpu=8.0, memory=16384, volumes={CLIPS: clips, MUSIC: music}, timeout=900, scaledown_window=10)
def render_recap(rid, owner):
    from recap_job import process_recap

    music.reload()   # the library may have grown since this container mounted it
    process_recap(rid, owner, jobs=jobs, clips_dir=CLIPS, reload_clips=clips.reload, commit_clips=clips.commit, music_dir=MUSIC)


@app.function(image=chat_image, region="eu", cpu=1.0, memory=2048, secrets=[claude_secret], volumes={KNOW: knowledge}, timeout=360, scaledown_window=600)
def ask(owner, payload):
    import subprocess
    from chat import answer
    from worker import claude_token_for

    name = "knowledge-session.md" if isinstance(payload, dict) and payload.get("session") is not None else "knowledge.md"
    try:
        knowledge.reload()   # last night's notes, also in a container that has been warm since
    except Exception as e:
        print("knowledge reload failed:", repr(e)[:120])
    k = Path(KNOW) / name
    if not k.exists():
        k = Path("/app/server") / name
    # the reply as it is written, for the app to show while it waits (2026-12-01: "funguje rýchlo"),
    # at most ~2 writes a second; a tool starting is written at once
    cid = modal.current_function_call_id()
    last = [0.0]
    def partial(text, status, forced):
        now = time.time()
        if not cid or (not forced and now - last[0] < 0.5):
            return
        last[0] = now
        try:
            jobs[f"chatp:{cid}"] = {"text": text[-8000:], "status": status, "at": now}
        except Exception as e:
            print("chat partial write failed:", repr(e)[:120])
    try:
        return answer(payload, claude_token_for(owner, os.environ.get("JUMP_CLAUDE_TOKENS")), k.read_text() if k.exists() else "",
                      popen=subprocess.Popen, on_partial=partial)
    finally:
        try:
            jobs.pop(f"chatp:{cid}", None)
        except Exception:
            pass


@app.function(
    image=api_image,
    region="eu",
    routing_region="eu-west",
    cpu=1.0,
    memory=1024,
    volumes={CLIPS: clips},
    secrets=[tokens_secret, vapid_secret],
    scaledown_window=300,
    timeout=1800,  # a slow connection on the biggest allowed clip
)
@modal.concurrent(max_inputs=32)
@modal.asgi_app()
def web():
    from api import create_api, load_tokens
    from chat import validate

    def chat_call(owner, payload):
        validate(payload)   # a bad request is a 400 here, without waking the chat container
        return ask.remote(owner, payload)

    # an answer that goes on when the app is closed: spawned, its call id kept with its owner
    def chat_start(owner, payload):
        validate(payload)
        call = ask.spawn(owner, payload)
        jobs[f"chat:{call.object_id}"] = {"owner": owner, "at": time.time()}
        return call.object_id

    def chat_poll(owner, cid):
        meta = jobs.get(f"chat:{cid}")
        if not isinstance(meta, dict) or meta.get("owner") != owner:
            raise KeyError(cid)
        try:
            out = modal.FunctionCall.from_id(cid).get(timeout=0)
        except (TimeoutError, modal.exception.TimeoutError):
            p = jobs.get(f"chatp:{cid}")   # the reply so far and what it is doing
            return {"state": "running", **({"partial": p.get("text") or "", "status": p.get("status")} if isinstance(p, dict) else {})}
        except modal.exception.OutputExpiredError:
            return {"state": "error", "detail": "Odpoveď na serveri vypršala, opýtaj sa znova."}
        except Exception as e:
            print("chat call failed:", type(e).__name__, str(e)[:200])
            return {"state": "error", "detail": str(e) if isinstance(e, (RuntimeError, ValueError)) else "Odpoveď sa nepodarilo získať, skús znova."}
        return {"state": "done", **(out if isinstance(out, dict) else {"answer": str(out)})}

    return create_api(
        jobs=jobs,
        clips_dir=CLIPS,
        commit_clips=clips.commit,
        start_job=lambda job_id, owner, params: Analyzer().run.spawn(job_id, owner, params),
        warm=lambda: Analyzer().warm.spawn(),
        hold=lambda: Analyzer().hold.spawn(),
        chat=chat_call,
        chat_start=chat_start,
        chat_poll=chat_poll,
        start_recap=lambda rid, owner: render_recap.spawn(rid, owner),
        reload_clips=clips.reload,
        tokens=load_tokens(os.environ.get("JUMP_TOKENS")),
        push_key=os.environ.get("VAPID_PUBLIC", ""),
    )


@app.function(image=api_image, region="eu", volumes={CLIPS: clips}, schedule=modal.Period(hours=1))
def sweep():
    """Deletes clips left behind by a container that died before it could."""
    from worker import sweep_clips

    clips.reload()
    print("clips removed:", sweep_clips(CLIPS, clips.commit))
