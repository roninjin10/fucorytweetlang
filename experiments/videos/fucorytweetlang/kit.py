"""Small drawing kit: 2x supersampled Pillow canvas, cue-driven reveals, layout registry.

Every element belongs to a caption cue `k`. While that cue starts, the element
fades (or a bar grows) from 0 to 1. Text boxes are recorded so checks.py can
prove that nothing leaves the frame and no two texts collide.
"""
import functools
import math
import os
import textwrap

from PIL import Image, ImageDraw, ImageFont

W, H, FPS, S = 1280, 720, 24, 2
REVEAL = 0.7                       # seconds an element takes to appear
CAPTION_TOP = 636
PAPER, INK, MUTED, RULE = "#ffffff", "#191919", "#5c5c5c", "#d9d9d9"
PANEL, BAND, BLUE, SOFT = "#f5f6f8", "#eceef2", "#257de0", "#dbe8f9"
GOOD, BAD = "#006c10", "#b82a2b"

INTER = os.environ.get("INTER_DIR", "/usr/share/fonts/opentype/inter")
DEJAVU = os.environ.get("DEJAVU_DIR", "/usr/share/fonts/truetype/dejavu")
FILES = {"regular": f"{INTER}/Inter-Regular.otf", "medium": f"{INTER}/Inter-Medium.otf",
         "bold": f"{INTER}/Inter-SemiBold.otf", "title": f"{INTER}/InterDisplay-Bold.otf",
         "mono": f"{DEJAVU}/DejaVuSansMono.ttf", "monob": f"{DEJAVU}/DejaVuSansMono-Bold.ttf"}


@functools.lru_cache(None)
def font(face, size):
    return ImageFont.truetype(FILES[face], int(size * S))


def width(s, size, face="regular"):
    return font(face, size).getlength(s) / S


def wrap(s, size, face, maxw):
    lines, line = [], ""
    for word in s.split():
        trial = f"{line} {word}".strip()
        if line and width(trial, size, face) > maxw:
            lines.append(line)
            line = word
        else:
            line = trial
    return lines + [line]


def rgb(c):
    return tuple(int(c[i:i + 2], 16) for i in (1, 3, 5))


def mix(a, b, p):
    a, b = rgb(a), rgb(b)
    return tuple(round(x + (y - x) * p) for x, y in zip(a, b))


class Stage:
    def __init__(self, progress):
        self.p = progress
        self.img = Image.new("RGB", (W * S, H * S), PAPER)
        self.d = ImageDraw.Draw(self.img)
        self.texts = []            # (label, x0, y0, x1, y1)

    def on(self, k):
        return self.p[k] if k < len(self.p) else 0.0

    def text(self, k, x, y, s, size=20, face="regular", color=INK, bg=PAPER, maxw=None, align="l", lead=1.35):
        """Draw text with its top left (or centre / right) at x, y. Returns the y below it."""
        lines = wrap(s, size, face, maxw) if maxw else s.split("\n")
        p = self.on(k)
        for line in lines:
            w = width(line, size, face)
            left = x - (w / 2 if align == "c" else w if align == "r" else 0)
            if line.strip():
                self.texts.append((line, left, y, left + w, y + size * 1.2))
                if p > 0:
                    self.d.text((left * S, y * S), line, font=font(face, size), fill=mix(bg, color, p))
            y += size * lead
        return y

    def rect(self, k, x, y, w, h, fill=PANEL, outline=None, r=8, stroke=2, bg=PAPER):
        p = self.on(k)
        if p > 0 and w > 0:
            self.d.rounded_rectangle([x * S, y * S, (x + w) * S, (y + h) * S], min(r, w / 2, h / 2) * S,
                                     fill=mix(bg, fill, p) if fill else None,
                                     outline=mix(bg, outline, p) if outline else None, width=stroke * S)

    def bar(self, k, x, y, w, h, fill=BLUE):
        """A bar that grows from a square baseline to a rounded end."""
        p = self.on(k)
        full = max(2, w * p)
        if p > 0:
            r = min(4, full / 2)
            self.d.rounded_rectangle([x * S, y * S, (x + full) * S, (y + h) * S], r * S, fill=fill,
                                     corners=(False, True, True, False))

    def column(self, k, x, base, w, h, fill=BLUE):
        p = self.on(k)
        if p > 0:
            self.d.rounded_rectangle([x * S, (base - h * p) * S, (x + w) * S, base * S], 4 * S, fill=fill,
                                     corners=(True, True, False, False))

    def line(self, k, x0, y0, x1, y1, color=RULE, stroke=2):
        p = self.on(k)
        if p > 0:
            self.d.line([x0 * S, y0 * S, (x0 + (x1 - x0) * p) * S, (y0 + (y1 - y0) * p) * S],
                        fill=rgb(color), width=int(stroke * S))

    def arrow(self, k, x0, y0, x1, y1, color=MUTED, stroke=2):
        """An arrow that draws itself towards x1, y1."""
        p = self.on(k)
        if p <= 0:
            return
        ex, ey = x0 + (x1 - x0) * p, y0 + (y1 - y0) * p
        a = math.atan2(y1 - y0, x1 - x0)
        self.d.line([x0 * S, y0 * S, (ex - 6 * math.cos(a)) * S, (ey - 6 * math.sin(a)) * S],
                    fill=rgb(color), width=int(stroke * S))
        tip = [(ex, ey)] + [(ex - 11 * math.cos(a + o), ey - 11 * math.sin(a + o)) for o in (0.45, -0.45)]
        self.d.polygon([(px * S, py * S) for px, py in tip], fill=rgb(color))

    def code(self, k, x, y, lines, size=17, w=None, bg=PANEL, marks=None, first=None, pad=16, lead=1.45):
        """A code or terminal panel. marks: {line index: colour}; first: first line number."""
        gutter = width(f"{(first or 0) + len(lines)}", size, "mono") + 16 if first is not None else 0
        need = max(width(s, size, "mono") for s in lines) + gutter + 2 * pad
        w = w or need
        assert need <= w + 0.5, f"code panel too narrow: need {need:.0f}, have {w}"
        h = len(lines) * size * lead + 2 * pad - size * (lead - 1.2)
        self.rect(k, x, y, w, h, fill=bg)
        for i, s in enumerate(lines):
            ty = y + pad + i * size * lead
            if first is not None:
                self.text(k, x + pad, ty, str(first + i), size, "mono", MUTED, bg)
            if s.strip():
                color = (marks or {}).get(i, INK)
                self.text(k, x + pad + gutter, ty, s, size, "monob" if i in (marks or {}) else "mono", color, bg)
        return y + h

    def caption(self, s):
        self.d.rectangle([0, CAPTION_TOP * S, W * S, H * S], fill=rgb(BAND))
        lines = wrap(s, 24, "medium", 1120)
        assert len(lines) <= 2, f"caption needs {len(lines)} lines: {s}"
        y = CAPTION_TOP + (84 - len(lines) * 32) / 2
        for line in lines:
            self.d.text((W / 2 * S, y * S), line, font=font("medium", 24), fill=rgb(INK), anchor="ma")
            y += 32

    def frame(self):
        return self.img.reduce(S)


def cue_seconds(s):
    return max(2.75, round((len(s.split()) / 2.9 + 0.5) * FPS) / FPS)


class Scene:
    def __init__(self, draw, cues):
        self.draw, self.cues = draw, cues
        self.lengths = [cue_seconds(c) for c in cues]
        self.seconds = sum(self.lengths)

    def state(self, t):
        """(cue index, reveal progress per cue) at scene time t."""
        progress, start, now = [], 0.0, 0
        for i, length in enumerate(self.lengths):
            raw = min(1.0, max(0.0, (t - start) / REVEAL))
            progress.append(round(1 - (1 - raw) ** 3, 4))
            if t >= start - 1e-9:
                now = i
            start += length
        return now, tuple(progress)

    def paint(self, cue, progress):
        stage = Stage(progress)
        self.draw(stage)
        stage.caption(self.cues[cue])
        return stage


def timeline(scenes):
    """[(start, end, caption)] over the whole video."""
    out, t = [], 0.0
    for scene in scenes:
        for text, length in zip(scene.cues, scene.lengths):
            out.append((t, t + length, text))
            t += length
    return out


def vtt(scenes):
    def stamp(x):
        ms = round(x * 1000)
        return f"{ms // 3600000:02}:{ms // 60000 % 60:02}:{ms // 1000 % 60:02}.{ms % 1000:03}"
    blocks = [f"{i}\n{stamp(a)} --> {stamp(b)}\n" + "\n".join(textwrap.wrap(s, 62))
              for i, (a, b, s) in enumerate(timeline(scenes), 1)]
    return "WEBVTT\n\n" + "\n\n".join(blocks) + "\n"
