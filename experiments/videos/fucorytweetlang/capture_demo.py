"""Run the example program for real and record what happened.

usage: python3 capture_demo.py <built fucorytweetlang checkout> <empty work dir>

The model is the project's own scripts/mock-xai.mjs (string templates on
loopback). A small recording proxy sits between the CLI and that mock, so the
stage order, request sizes and response times are measured, not assumed. The
child environment has no proxy variables, a dummy key and no --live flag:
nothing leaves the machine. Results land in data/demo.json.
"""
import http.client
import http.server
import json
import os
import pathlib
import shutil
import subprocess
import sys
import threading
import time

HERE = pathlib.Path(__file__).resolve().parent
MOCK, PROXY = 41877, 41878
CALLS = []


class Recorder(http.server.BaseHTTPRequestHandler):
    def do_POST(self):
        body = self.rfile.read(int(self.headers["content-length"]))
        request = json.loads(body)
        started = time.perf_counter()
        link = http.client.HTTPConnection("127.0.0.1", MOCK, timeout=20)
        link.request("POST", self.path, body, {
            "content-type": "application/json", "authorization": self.headers["authorization"]})
        reply = link.getresponse()
        data = reply.read()
        ended = time.perf_counter()
        CALLS.append({
            "schema": request["text"]["format"]["name"], "model": request["model"],
            "effort": request.get("reasoning", {}).get("effort"), "path": self.path,
            "status": reply.status, "request_bytes": len(body), "reply_bytes": len(data),
            "start": started, "end": ended,
            "reply": json.loads(json.loads(data)["output"][0]["content"][0]["text"])})
        self.send_response(reply.status)
        self.send_header("content-type", "application/json")
        self.send_header("content-length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def log_message(self, *args):
        pass


def main():
    checkout, work = (pathlib.Path(a).resolve() for a in sys.argv[1:3])
    env = {"PATH": os.environ["PATH"], "HOME": str(work), "XAI_API_KEY": "mock",
           "XAI_BASE_URL": f"http://127.0.0.1:{PROXY}/v1"}
    source = HERE / "example" / "release-note.tweet"
    # The driver resolves packages upward from .fucory/build, so run in the checkout.
    target = checkout / "release-note.tweet"
    shutil.copyfile(source, target)
    cli = ["node", str(checkout / "bin/fucorytweetlang.mjs")]
    store = ["--store", str(work / "schedule.json")]
    steps = []

    def step(name, args, shown):
        begun = time.perf_counter()
        done = subprocess.run(cli + args, cwd=checkout, env=env, capture_output=True, text=True, timeout=120)
        steps.append({"name": name, "command": shown, "exit": done.returncode,
                      "stdout": done.stdout, "stderr": done.stderr,
                      "seconds": round(time.perf_counter() - begun, 3)})
        return done.stdout

    mock = subprocess.Popen(["node", str(checkout / "scripts/mock-xai.mjs"), str(MOCK)],
                            env=env, stdout=subprocess.PIPE, text=True)
    server = http.server.ThreadingHTTPServer(("127.0.0.1", PROXY), Recorder)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    try:
        mock.stdout.readline()
        bad = "Here's the thing: it's not about speed, it's about trust. #buildinpublic"
        good = "cut the cold start from 900ms to 210ms by loading one config file later."
        step("lint-bad", ["lint", bad], f'lint "{bad}"')
        step("lint-good", ["lint", good], f'lint "{good}"')
        step("compile", ["compile", "release-note.tweet"], "compile release-note.tweet")
        lowered = (checkout / ".fucory/build/release-note.vibe").read_text()
        step("run", ["run", "release-note.tweet", "--schedule"] + store,
             "run release-note.tweet --schedule")
        run_calls = list(CALLS)
        queued = json.loads((work / "schedule.json").read_text())
        step("list", ["schedule", "list"] + store, "schedule list")
        step("publish", ["publish-due"] + store, "publish-due")
        step("publish-again", ["publish-due"] + store, "publish-due")
        published = json.loads((work / "schedule.json").read_text())
        step("json", ["run", "release-note.tweet", "--json"], "run release-note.tweet --json")
    finally:
        mock.terminate()
        server.shutdown()
    result = json.loads(steps[-1]["stdout"])
    first = min(c["start"] for c in run_calls)
    for call in run_calls:
        call["start_ms"] = round((call.pop("start") - first) * 1000, 2)
        call["end_ms"] = round((call.pop("end") - first) * 1000, 2)
    out = {"steps": steps[:-1], "calls": run_calls, "result": result, "lowered": lowered,
           "queued": queued, "published": published}
    text = json.dumps(out, indent=1, ensure_ascii=False)
    text = text.replace(str(work), "$WORK").replace(str(checkout), "$CHECKOUT")
    (HERE / "data").mkdir(exist_ok=True)
    (HERE / "data" / "demo.json").write_text(text + "\n")
    print("wrote data/demo.json with", len(run_calls), "model calls")


main()
