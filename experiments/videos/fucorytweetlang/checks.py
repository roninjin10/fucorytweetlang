"""Checks for the bundle.

python3 checks.py             layout, captions, data and excerpt consistency
python3 checks.py --videos    also probe and decode out/*.mp4
python3 checks.py --source D  also compare excerpts with a checkout D
"""
import json
import pathlib
import re
import subprocess
import sys

import kit
from scenes import DEMO, EXCERPT, SOURCE, STATE, STEP, VIDEOS

HERE = pathlib.Path(__file__).resolve().parent


def layout():
    problems = []
    for name, scenes in VIDEOS.items():
        for i, scene in enumerate(scenes, 1):
            last = len(scene.cues) - 1
            texts = scene.paint(last, (1.0,) * len(scene.cues)).texts
            for label, x0, y0, x1, y1 in texts:
                if not (x0 >= 40 and x1 <= kit.W - 40 and y0 >= 24 and y1 <= kit.CAPTION_TOP - 6):
                    problems.append(f"{name} {i}: out of frame: {label!r} {x0:.0f},{y0:.0f},{x1:.0f},{y1:.0f}")
            for a in range(len(texts)):
                for b in range(a + 1, len(texts)):
                    p, q = texts[a], texts[b]
                    clash = min(p[3], q[3]) - max(p[1], q[1]) > 1 and min(p[4], q[4]) - max(p[2], q[2]) > 1
                    if clash:
                        problems.append(f"{name} {i}: text overlaps: {p[0]!r} / {q[0]!r}")
    assert not problems, "\n".join(problems)


def captions():
    for name, scenes in VIDEOS.items():
        cues = kit.timeline(scenes)
        assert cues[0][0] == 0 and all(abs(a[1] - b[0]) < 1e-9 for a, b in zip(cues, cues[1:])), name
        total = cues[-1][1]
        assert 45 <= total <= 90, f"{name}: {total:.1f}s"
        for start, end, text in cues:
            assert len(text) / (end - start) <= 20, f"{name}: too fast: {text}"
        assert (HERE / "captions" / f"{name}.vtt").read_text() == kit.vtt(scenes), f"{name}: stale vtt"


def data():
    assert len(STATE["sha"]) == 40 and sum(STATE["commits_by_day"].values()) == 11
    assert [c["schema"] for c in DEMO["calls"]] == ["drafts", "scorecard", "scorecard", "rewrite", "scorecard"]
    assert DEMO["calls"][-1]["end_ms"] < 160, "trace runs past the drawn axis"
    judges = DEMO["calls"][1:3]
    assert judges[1]["start_ms"] < judges[0]["end_ms"], "judge calls no longer overlap"
    assert STEP["lint-bad"]["exit"] == 1 and STEP["lint-good"]["exit"] == 0
    assert "passed the gate" in STEP["run"]["stdout"] and "scheduled" in STEP["run"]["stdout"]
    assert DEMO["queued"][0]["status"] == "pending" and DEMO["published"][0]["status"] == "posted"
    assert STEP["publish-again"]["stdout"].startswith("nothing due")
    lowered = DEMO["lowered"].splitlines()
    for n, line in enumerate(SOURCE):
        form = re.match(r"(?:voice|thought|rubric|tweet|schedule) (\w+)", line)
        if form:
            assert lowered[n].startswith(f"export const {form[1]}:"), f"line {n + 1} moved"


def source(checkout):
    for e in EXCERPT.values():
        lines = (pathlib.Path(checkout) / e["path"]).read_text().splitlines()
        assert lines[e["first"] - 1:e["last"]] == e["lines"], e["path"]


def videos():
    for name, scenes in VIDEOS.items():
        path = HERE / "out" / f"{name}.mp4"
        info = json.loads(subprocess.check_output(
            ["ffprobe", "-v", "error", "-show_streams", "-show_format", "-of", "json", str(path)]))
        kinds = [s["codec_type"] for s in info["streams"]]
        assert kinds.count("video") == 1 and kinds.count("subtitle") == 1 and "audio" not in kinds, kinds
        v = info["streams"][kinds.index("video")]
        assert (v["width"], v["height"], v["r_frame_rate"], v["pix_fmt"]) == (1280, 720, "24/1", "yuv420p")
        want, got = kit.timeline(scenes)[-1][1], float(v["duration"])
        assert abs(want - got) < 0.05, (want, got)
        inner = subprocess.check_output(["ffmpeg", "-v", "error", "-i", str(path), "-map", "0:s:0", "-f", "webvtt", "-"],
                                        text=True)
        cues = kit.timeline(scenes)
        assert inner.count("-->") == len(cues), f"{name}: embedded cue count"
        flat = " ".join(inner.split())
        assert all(c[2] in flat for c in cues), f"{name}: embedded caption text"
        errors = subprocess.run(["ffmpeg", "-v", "error", "-threads", "1", "-i", str(path), "-map", "0:v", "-f", "null", "-"],
                                capture_output=True, text=True).stderr
        assert not errors, errors
        print(f"{name}: {got:.3f}s, {v['nb_frames']} frames, {len(cues)} cues, no audio, {path.stat().st_size} bytes")


layout()
captions()
data()
if "--source" in sys.argv:
    source(sys.argv[sys.argv.index("--source") + 1])
if "--videos" in sys.argv:
    videos()
print("all checks passed")
