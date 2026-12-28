"""Render the videos.

python3 render.py state|product|engineering|all   write out/<name>.mp4 and captions/<name>.vtt
python3 render.py --stills <name>                 write one finished PNG per scene to out/stills
python3 render.py --captions                      only rewrite captions/*.vtt
"""
import pathlib
import subprocess
import sys

import kit
from scenes import VIDEOS

HERE = pathlib.Path(__file__).resolve().parent
OUT = HERE / "out"


def captions(name):
    path = HERE / "captions" / f"{name}.vtt"
    path.parent.mkdir(exist_ok=True)
    path.write_text(kit.vtt(VIDEOS[name]))
    return path


def render(name):
    OUT.mkdir(exist_ok=True)
    target = OUT / f"{name}.mp4"
    command = ["ffmpeg", "-y", "-loglevel", "error", "-f", "rawvideo", "-pix_fmt", "rgb24",
               "-s", f"{kit.W}x{kit.H}", "-r", str(kit.FPS), "-i", "-", "-i", str(captions(name)),
               "-map", "0:v", "-map", "1:s", "-an", "-c:v", "libx264", "-threads", "1", "-preset", "medium",
               "-crf", "18", "-pix_fmt", "yuv420p", "-c:s", "mov_text", "-metadata:s:s:0", "language=eng",
               "-disposition:s:0", "0", "-movflags", "+faststart", str(target)]
    encoder = subprocess.Popen(command, stdin=subprocess.PIPE)
    drawn = 0
    for scene in VIDEOS[name]:
        last = pixels = None
        for n in range(round(scene.seconds * kit.FPS)):
            state = scene.state(n / kit.FPS)
            if state != last:
                last, pixels = state, scene.paint(*state).frame().tobytes()
                drawn += 1
            encoder.stdin.write(pixels)
    encoder.stdin.close()
    if encoder.wait():
        raise SystemExit("ffmpeg failed")
    print(f"{target} ({drawn} distinct frames)")


def stills(name):
    folder = OUT / "stills"
    folder.mkdir(parents=True, exist_ok=True)
    for i, scene in enumerate(VIDEOS[name], 1):
        last = len(scene.cues) - 1
        scene.paint(last, (1.0,) * len(scene.cues)).frame().save(folder / f"{name}-{i}.png")


if __name__ == "__main__":
    args = sys.argv[1:] or ["all"]
    if args[0] == "--captions":
        for each in VIDEOS:
            captions(each)
    elif args[0] == "--stills":
        for each in args[1:] or VIDEOS:
            stills(each)
    else:
        for each in VIDEOS if args[0] == "all" else args:
            render(each)
