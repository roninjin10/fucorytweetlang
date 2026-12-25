"""The three stories. On-screen numbers and tool output come from data/*.json."""
import datetime
import json
import pathlib

from kit import (BAD, BLUE, GOOD, INK, MUTED, PANEL, RULE, SOFT, Scene, width)

HERE = pathlib.Path(__file__).resolve().parent


def load(name):
    return json.loads((HERE / "data" / name).read_text())


STATE, DEMO, BENCH = load("state.json"), load("demo.json"), load("bench.json")
EXCERPT = load("excerpts.json")["excerpts"]
SOURCE = (HERE / "example/release-note.tweet").read_text().splitlines()
STEP = {s["name"]: s for s in DEMO["steps"]}
L, R = 64, 1216
SHORT = STATE["sha"][:7]


def head(g, title, k=0):
    g.text(k, L, 40, title, 38, "title")


def foot(g, s, k=0):
    g.text(k, L, 604, s, 15, "regular", MUTED)


def dedent(lines):
    cut = min(len(s) - len(s.lstrip()) for s in lines if s.strip())
    return [s[cut:] for s in lines]


def excerpt(g, k, x, y, key, size, w=None):
    e = EXCERPT[key]
    bottom = g.code(k, x, y, dedent(e["lines"]), size, w, first=e["first"])
    g.text(k, x, bottom + 8, e["path"], 15, "regular", MUTED)
    return bottom + 30


# ---------------------------------------------------------------- state

def state_open(g):
    g.text(0, L, 112, "Working code,", 72, "title")
    g.text(0, L, 204, "no measurable users yet", 72, "title")
    g.text(1, L, 326, "fucorytweetlang: a small language for writing, scoring and scheduling posts on X",
           24, "regular", MUTED)
    g.code(1, L, 392, SOURCE[8:11] + [""] + SOURCE[19:21] + ["  ...", "}"], 18, 1152)


def state_commits(g):
    head(g, "11 commits in 19 days")
    base, day0 = 500, datetime.date(2026, 11, 30)
    xs = lambda d: 110 + (d - day0).days * 57
    g.line(0, L, base, R, base, RULE)
    for iso, count in STATE["commits_by_day"].items():
        d = datetime.date.fromisoformat(iso)
        k = 1 if count > 1 else 2
        g.column(k, xs(d) - 14, base, 28, count * 78)
        g.text(k, xs(d), base - count * 78 - 34, str(count), 22, "bold", align="c")
        # 17 and 18 December are neighbours, so the labels carry only day numbers there
        label = d.strftime("%b %-d") if iso != "2026-12-18" else "18"
        g.text(0, xs(d), base + 12, label, 18, "regular", MUTED, align="c")
    g.text(0, L, 100, "Commits on main per day", 20, "regular", MUTED)
    foot(g, f"Source: git history of main at {SHORT}, author dates at UTC-8. Read December 25, 2026.")


def state_tests(g):
    head(g, "Recorded tests tripled")
    a, b = STATE["tests"]
    for k, row, y, name in ((0, a, 170, "Nov 30, recorded by the project"), (1, b, 310, "Dec 25, run for this video")):
        g.text(k, L, y, name, 22, "medium")
        g.bar(k, L, y + 36, row["tests"] * 6.6, 44)
        g.text(k, L + row["tests"] * 6.6 + 16, y + 43, f"{row['tests']} passing", 24, "bold")
        g.text(k, L, y + 88, f"{row['files']} test files", 18, "regular", MUTED)
    g.text(2, L, 470, "Also passing here: build, fuzz suite, benchmarks, example type-check.", 21, maxw=1100)
    g.text(2, L, 506, "Not run to completion: the format and lint check, whose formatter plugin could not be downloaded.",
           21, maxw=1150)
    foot(g, f"Sources: docs/evidence/README.md; bun run test at {SHORT}, Node 22.24.0 and Bun 1.4.5.")


def state_adoption(g):
    head(g, "Adoption cannot be measured yet")
    rows = [(0, "npm package", "Not published. The registry returned 404 on Dec 25."),
            (0, "npm downloads", "None to count without a package."),
            (1, "GitHub stars and forks", "Unavailable: not readable from this session."),
            (1, "Users", "Unavailable: the README and docs state no figure."),
            (1, "Posts sent through it", "Unavailable: the README and docs state no figure.")]
    for i, (k, name, value) in enumerate(rows):
        y = 142 + i * 84
        g.text(k, L, y, name, 24, "bold")
        g.text(k, 430, y, value, 24)
        g.line(k, L, y + 54, R, y + 54, RULE, 1)
    foot(g, "Sources: registry.npmjs.org/fucorytweetlang; README.md, docs/ at " + SHORT + ".")


def state_workflows(g):
    head(g, "Workflows are demonstrated, not yet proven live")
    left = ["Lint a post from the command line", "Compile a .tweet program", "Draft, score and gate a post",
            "Import an X archive, derive a voice", "Schedule and publish as a dry run"]
    right = ["Drafts and scores from real Grok", "Posting to a real X account"]
    g.text(0, L, 124, "Recorded by the project on Nov 30", 24, "bold")
    g.text(0, L, 158, "with a local stand-in for the model", 20, "regular", MUTED)
    for i, s in enumerate(left):
        g.rect(0, L, 204 + i * 72, 540, 56)
        g.text(0, L + 20, 219 + i * 72, s, 22, bg=PANEL)
    g.text(1, 676, 124, "Outside the test suite", 24, "bold")
    g.text(1, 676, 158, "stated in the project README", 20, "regular", MUTED)
    for i, s in enumerate(right):
        g.rect(1, 676, 204 + i * 72, 540, 56, fill="#ffffff", outline=RULE)
        g.text(1, 696, 219 + i * 72, s, 22)
    foot(g, f"Sources: docs/evidence/README.md; README.md, Status; both at {SHORT}.")


def state_competition(g):
    head(g, "Other posting tools already have installs")
    g.text(0, L, 100, "npm downloads in the trailing month", 20, "regular", MUTED)
    rows = [(p["name"], p["monthly_downloads"]) for p in STATE["npm_packages"]]
    top = rows[0][1]
    for i, (name, count) in enumerate(rows):
        y, k = 152 + i * 74, 0 if i == 0 else 1
        g.text(k, 380, y + 6, name, 21, "medium", align="r")
        g.bar(k, 400, y, count / top * 690, 38)
        g.text(k, 400 + max(2, count / top * 690) + 12, y + 6, f"{count:,}", 21, "bold")
    y = 152 + 4 * 74
    g.text(2, 380, y + 6, "fucorytweetlang", 21, "medium", align="r")
    g.text(2, 412, y + 6, "not published", 21, "regular", MUTED)
    g.line(0, 400, 140, 400, 494, RULE, 1)
    g.text(2, L, 534, "Four packages found by keyword search, not the whole market. "
           "Downloads include automated installs, so they are not user counts.", 18, "regular", MUTED, maxw=1140)
    foot(g, "Source: registry.npmjs.org search API, December 25, 2026, 05:48 UTC.")


def state_close(g):
    head(g, "Three signals that would change this picture")
    rows = [("A first npm release", "The publish workflow is in the repository and starts by hand."),
            ("A recorded run against live Grok and X", "Current evidence uses a stand-in model and a dry-run poster."),
            ("A public usage figure", "Downloads, installs or posts sent, with a date.")]
    for i, (a, b) in enumerate(rows):
        y = 150 + i * 144
        g.text(i, L, y, a, 32, "bold")
        g.text(i, L, y + 46, b, 23, "regular", MUTED)
        if i < 2:
            g.line(i, L, y + 106, R, y + 106, RULE, 1)
    foot(g, f"Source: .github/workflows/publish.yml and docs/evidence at {SHORT}.", 0)


# -------------------------------------------------------------- product

def product_open(g):
    g.text(0, L, 114, "Turn one thought into", 64, "title")
    g.text(0, L, 194, "a checked, queued post", 64, "title")
    for i, s in enumerate(["Write", "Lint", "Run", "Queue", "Publish"]):
        x = L + i * 236
        g.rect(0, x, 330, 208, 72, fill=SOFT)
        g.text(0, x + 104, 351, s, 25, "bold", bg=SOFT, align="c")
        if i:
            g.arrow(0, x - 27, 366, x - 3, 366)
    g.text(1, L, 456, "The model here is the project's local mock, built from string templates.", 24)
    g.text(1, L, 494, "Grok was not called, and nothing was posted to X.", 24)
    foot(g, f"The tool commands shown were run on main at {SHORT} on December 25, 2026.")


def product_setup(g):
    head(g, "Build it from source")
    g.code(0, L, 116, ["git clone https://github.com/roninjin10/fucorytweetlang.git", "cd fucorytweetlang",
                       "bun install --frozen-lockfile", "bun run build"], 20, 1152)
    g.text(1, L, 290, "Start the local stand-in for the model", 24, "bold")
    g.code(1, L, 330, ["node scripts/mock-xai.mjs 4100 &", "export XAI_API_KEY=mock",
                       "export XAI_BASE_URL=http://localhost:4100/v1"], 20, 1152)
    g.text(1, L, 474, "For this video, define the short command:", 22)
    g.code(1, L, 510, ['fucorytweetlang() { node bin/fucorytweetlang.mjs "$@"; }'], 20, 1152)
    foot(g, "The capture used the same commit's source archive, an install without package scripts, a --store path and other ports.")


def product_write(g):
    head(g, "Write the thought, the bar and the time")
    g.code(0, L, 108, SOURCE[8:30], 15, 640, first=9, lead=1.38)
    notes = [(0, 118, "thought", "The raw idea, in your words."),
             (1, 196, "rubric", "The scores a draft must reach. Slop is inverted: 1 is clean."),
             (2, 330, "tweet", "Ties the idea, voice and rubric together. Ask for 4 drafts of at most 240 weighted characters."),
             (2, 484, "schedule", "A wall-clock time with a named time zone.")]
    for k, y, a, b in notes:
        g.text(k, 744, y, a, 23, "bold", BLUE)
        g.text(k, 744, y + 32, b, 20, maxw=460)
    foot(g, "example/release-note.tweet, lines 9 to 30. Lines 2 to 7 define the fictional voice.")


def product_lint(g):
    head(g, "The linter catches machine-sounding text first")
    for k, name, y, color, label in ((0, "lint-bad", 116, BAD, "Exit code 1"), (1, "lint-good", 402, GOOD, "Exit code 0")):
        step = STEP[name]
        out = step["stdout"].rstrip().split("\n")
        shown = ["$ " + step["command"]] + [s if len(s) < 106 else s[:s.rindex(" [")] for s in out]
        bottom = g.code(k, L, y, shown, 16.5, 1152, marks={1: color})
        g.text(k, L, bottom + 12, label, 22, "bold", color)
    g.text(1, 220, 402 + 98, "The number in brackets is the weighted length X uses for its limit.", 20, "regular", MUTED)
    foot(g, "Real output. Bracketed excerpts at the end of the longest line are trimmed to fit.")


def product_run(g):
    head(g, "Run it: draft, judge, rewrite, gate, queue")
    out = STEP["run"]["stdout"].rstrip().split("\n")
    out = [s for s in out if s]
    post = out[2]
    cut = post.index("measured:")
    lines = ["$ " + STEP["run"]["command"], out[1], "", post[:cut].rstrip(), post[cut:], ""] + out[3:]
    marks = {1: GOOD, len(lines) - 1: GOOD}
    g.code(0, L, 112, lines, 17.5, 1152, marks=marks)
    g.text(1, L, 490, "It worked if you see both green lines:", 24, "bold")
    g.text(1, L, 526, "the post passed the gate, and the schedule reports an id and a UTC time.", 24)
    foot(g, "Real output; the compile notice and blank lines are omitted.")


def product_drafts(g):
    head(g, "Four drafts went in. One post came out.")
    by = {}
    for c in DEMO["result"]["candidates"]:
        by.setdefault(c["draft"]["angle"], []).append(c)
    score = lambda c: {s["dimension"]: s["score"] for s in c["scorecard"]["scores"]}
    errors = lambda c: [i["rule"] for i in c["lint"]["issues"] if i["severity"] == "error"]
    conf = score(by["confession"][0])
    rows = [(0, "slop", "Stopped by the linter", f"{len(errors(by['slop'][0]))} errors: hashtag, em dash, 2 stock phrases", BAD),
            (0, "bait", "Stopped by the linter", f"{len(errors(by['bait'][0]))} errors: asks for replies and reposts", BAD),
            (1, "confession", "Ranked second by the judge",
             f"specificity {conf['specificity']}, overall {conf['overall']}; the rubric asks for 4 and 4", BAD),
            (2, "plain", "Won, then rewritten", "the shorter rewrite passed all four gates and was queued", GOOD)]
    for i, (k, name, what, why, color) in enumerate(rows):
        y = 134 + i * 112
        g.rect(k, L, y, 1152, 92)
        g.text(k, L + 24, y + 30, name, 24, "bold", bg=PANEL)
        g.text(k, 280, y + 16, what, 23, "bold", color, PANEL)
        g.text(k, 280, y + 50, why, 20, bg=PANEL)
    foot(g, "Draft names are the angle labels returned by the mock. Results from the same program run with --json.")


def product_publish(g):
    head(g, "Publish what is due, as a dry run")
    first = STEP["publish"]["stdout"].rstrip().split("\n")
    post = first[1]
    cut = post.index("measured:")
    lines = ["$ publish-due", first[0], post[:cut].rstrip(), post[cut:], first[-1]]
    g.code(0, L, 112, lines, 18, 1152, marks={4: GOOD})
    g.code(1, L, 298, ["$ publish-due", STEP["publish-again"]["stdout"].strip()], 18, 1152, marks={1: GOOD})
    was, now = DEMO["queued"][0], DEMO["published"][0]
    g.text(2, L, 414, "The queue file records the change", 24, "bold")
    g.code(2, L, 454, [f'"status": "{was["status"]}"', '"postedIds": []'], 18, 400)
    g.arrow(2, 484, 494, 560, 494)
    g.code(2, 580, 454, [f'"status": "{now["status"]}"', f'"postedIds": ["{now["postedIds"][0]}"]'], 18, 440, marks={0: GOOD})
    foot(g, "Commands are shown without the fucorytweetlang prefix. Queue file: .fucory/schedule.json by default.")


def product_limit(g):
    head(g, "The gate checks style, not truth")
    post = DEMO["queued"][0]["posts"][0]
    cut = post.index("measured:")
    g.rect(0, L, 120, 1152, 130)
    g.text(0, L + 28, 144, post[:cut].rstrip(), 25, bg=PANEL)
    g.text(0, L + 28, 190, post[cut:], 25, "bold", BAD, PANEL)
    g.text(1, L, 290, "The mock's template invented these numbers. They still scored 4 for specificity.", 25, "medium")
    g.text(2, L, 370, "Before you add --live", 28, "bold")
    for i, s in enumerate(["Check every number and claim yourself.",
                           "Set a real Grok key and an X access token.",
                           "Do a dry run first. Without --live, nothing is posted."]):
        g.text(2, L, 418 + i * 42, f"{i + 1}.  {s}", 24)
    foot(g, "Template text: scripts/mock-xai.mjs. Live posting was not tested for this video.")


# ---------------------------------------------------------- engineering

def eng_open(g):
    g.text(0, L, 96, "One post, seven modules", 60, "title")
    g.text(0, L, 176, "$ fucorytweetlang run release-note.tweet --schedule", 22, "mono", MUTED)
    boxes = [("Main", "reads the file"), ("Lower", "compiles the forms"), ("Program", "finds the specs"),
             ("Compose", "runs the pipeline"), ("Grok", "calls the model"), ("Store", "keeps the queue"),
             ("Publish", "posts what is due")]
    place = [(L + i * 296, 262) for i in range(4)] + [(952, 442), (656, 442), (360, 442)]
    for i, ((name, what), (x, y)) in enumerate(zip(boxes, place)):
        k = 0 if i < 4 else 1
        g.rect(k, x, y, 264, 100, fill=SOFT)
        g.text(k, x + 132, y + 20, name, 25, "bold", bg=SOFT, align="c")
        g.text(k, x + 132, y + 58, what, 19, bg=SOFT, align="c")
    for i in range(3):
        g.arrow(0, L + i * 296 + 266, 312, L + (i + 1) * 296 - 2, 312)
    g.arrow(1, 1096, 364, 1096, 440)
    g.arrow(1, 1072, 440, 1072, 364)
    # Program, not Grok, writes the store
    g.arrow(1, 788, 364, 788, 440)
    g.arrow(1, 654, 492, 626, 492)
    foot(g, f"These are .vibe modules in src/ at {SHORT}. Publish runs later, as its own command.")


def eng_lower(g):
    head(g, "Lowering keeps every line number")
    low = DEMO["lowered"].splitlines()
    g.text(0, L, 104, "You write", 21, "bold")
    g.code(0, L, 136, SOURCE[12:24], 15, 330, first=13)
    g.text(1, 420, 104, "The compiler emits", 21, "bold")
    clip = [s if len(s) <= 78 else s[:77] + "…" for s in low[12:24]]
    g.code(1, 420, 136, clip, 15, 796, first=13, marks={0: BLUE, 7: BLUE})
    g.text(2, L, 436, "One line of code, then blank lines to match the original", 21, "bold")
    excerpt(g, 2, L, 466, "lower", 14.5, 1152)
    g.text(2, L, 560, "A type error on line 13 of the output is an error on line 13 of your file.", 21)
    foot(g, "Real output. An ellipsis marks lines cut to fit; the full text is in data/demo.json.")


def eng_retry(g):
    head(g, "Compose drafts, lints, and retries once")
    excerpt(g, 0, L, 108, "retry", 17, 1152)
    g.text(1, L, 350, "If any draft passes the linter", 23, "bold")
    g.text(1, L, 384, "the loop stops. This run got 2 clean drafts out of 4 in round one.", 21, maxw=520)
    g.text(2, 676, 350, "If every draft fails", 23, "bold")
    g.text(2, 676, 384, "the lint errors become feedback for one more request. After round two "
           "the pipeline carries on with the draft that has the fewest errors.", 21, maxw=530)
    foot(g, f"Excerpt from main at {SHORT}, indentation reduced.")


def eng_trace(g):
    head(g, "Five requests, with judging in parallel")
    g.text(0, L, 98, "Time from the first request, in milliseconds", 20, "regular", MUTED)
    names = {"drafts": "Draft", "scorecard": "Judge", "rewrite": "Rewrite"}
    x0, scale = 290, 5.5
    for t in range(0, 161, 40):
        g.line(0, x0 + t * scale, 140, x0 + t * scale, 432, RULE, 1)
        g.text(0, x0 + t * scale, 440, str(t), 18, "regular", MUTED, align="c")
    for i, c in enumerate(DEMO["calls"]):
        k = 0 if i == 0 else 1 if i < 3 else 2
        y = 150 + i * 56
        g.text(k, L, y + 4, f"{i + 1}  {names[c['schema']]}", 22, "bold")
        g.bar(k, x0 + c["start_ms"] * scale, y, (c["end_ms"] - c["start_ms"]) * scale, 34)
        label = f"{c['end_ms'] - c['start_ms']:.1f} ms, {c['request_bytes']:,} bytes sent"
        if c["start_ms"] < 80:
            left = x0 + c["end_ms"] * scale + 12
            g.rect(k, left - 4, y, width(label, 18) + 8, 34, fill="#ffffff", r=0)
            g.text(k, left, y + 5, label, 18)
        else:
            right = x0 + c["start_ms"] * scale - 12
            g.rect(k, right - width(label, 18) - 4, y, width(label, 18) + 8, 34, fill="#ffffff", r=0)
            g.text(k, right, y + 5, label, 18, align="r")
    g.text(2, L, 492, "The mock answers instantly, so these bars show order and overlap, not Grok's speed.", 22, "medium")
    g.text(2, L, 528, "Requests 2 and 3 overlap because Compose judges up to three drafts at once.", 22)
    foot(g, "Measured by a recording proxy on loopback, one run, December 25, 2026. Data: data/demo.json.")


def eng_gate(g):
    head(g, "The gate is a plain comparison")
    excerpt(g, 0, L, 108, "gate", 16, 1152)
    cands = DEMO["result"]["candidates"]
    pick = {c["draft"]["angle"]: {s["dimension"]: s["score"] for s in c["scorecard"]["scores"]}
            for c in reversed(cands) if "scorecard" in c}
    cols = [(L, "Dimension"), (400, "Required"), (640, "Rewrite"), (930, "Second draft")]
    for x, s in cols:
        g.text(1, x, 236, s, 20, "regular", MUTED)
    for i, (dim, op, need) in enumerate([("specificity", ">=", 4), ("hook", ">=", 4), ("slop", "<=", 1), ("overall", ">=", 4)]):
        y = 276 + i * 58
        g.line(1, L, y - 8, R, y - 8, RULE, 1)
        g.text(1, L, y + 6, dim, 24, "medium")
        g.text(1, 400, y + 6, f"{op} {need}", 23, "mono")
        for x, who in ((640, "plain"), (930, "confession")):
            got = pick[who][dim]
            ok = got >= need if op == ">=" else got <= need
            g.text(1, x, y + 6, f"{got}  {'pass' if ok else 'fail'}", 24, "bold", GOOD if ok else BAD)
    g.text(2, L, 528, "The model supplies the scores. This code decides, so one failed row blocks the queue.", 23, "medium")
    foot(g, "Scores are the mock's templated answers for this run. Compose applies the gate to the winning draft only.")


def eng_publish(g):
    head(g, "Publishing claims a post before sending it")
    excerpt(g, 0, L, 104, "claim", 15.5, 790)
    names = [("pending", 146), ("claimed", 276), ("posted", 406)]
    for i, (s, y) in enumerate(names):
        k = 0 if i < 2 else 1
        g.rect(k, 900, y, 260, 64, fill=SOFT)
        g.text(k, 1030, y + 18, s, 23, "bold", bg=SOFT, align="c")
    g.arrow(0, 1030, 212, 1030, 274)
    g.arrow(1, 1030, 342, 1030, 404)
    g.text(1, 1030, 482, "or failed, with the error saved", 19, "regular", MUTED, align="c")
    g.text(1, L, 408, "Dry run is the default poster", 21, "bold")
    excerpt(g, 1, L, 440, "dryrun", 15.5, 790)
    g.text(2, L, 538, "Claims live in one process's memory. Run a single publisher per queue file.", 23, "medium")
    foot(g, f"Excerpts from main at {SHORT}. The claimed state is held in memory and never written to the file.")


def eng_bench(g):
    head(g, "Local stages take microseconds")
    g.text(0, L, 98, "Median time per operation, in microseconds", 20, "regular", MUTED)
    want = [("compiler/lower-shower-thought", "Compile a small program"),
            ("compiler/lower-launch-thread", "Compile a thread program"),
            ("prompts/system-bundle", "Build the system prompts"),
            ("lint/weightedLength+lint-pair", "Lint a pair of posts"),
            ("compose/rank-50-candidates", "Rank 50 drafts")]
    rows = {r["name"]: r for r in BENCH["rows"]}
    for i, (key, name) in enumerate(want):
        y, row = 146 + i * 64, rows[key]
        g.text(0, 380, y + 6, name, 22, "medium", align="r")
        g.bar(0, 400, y, row["p50_us"] * 4.6, 38)
        g.text(0, 400 + row["p50_us"] * 4.6 + 12, y + 6, f"{row['p50_us']:.0f}", 22, "bold")
        g.text(0, R, y + 7, f"p95 {row['p95_us']:.0f}", 19, "regular", MUTED, align="r")
    g.line(0, 400, 134, 400, 456, RULE, 1)
    g.text(1, L, 488, "With a real model, expect network and model time to dominate.", 24, "bold")
    g.text(1, L, 526, "That is an inference: live latency was not measured.", 22)
    foot(g, "bun run bench, 100 samples each, on a shared 4-core Linux sandbox, December 25, 2026.")


VIDEOS = {
    "state": [
        Scene(state_open, ["Where does fucorytweetlang stand on December 25, 2026?",
                           "It is a small language: you describe a post, and tools draft, score and schedule it."]),
        Scene(state_commits, ["The public history is young: eleven commits on main.",
                              "Eight of them landed on two days, November 30 and December 5.",
                              "Three more followed, the latest on December 18."]),
        Scene(state_tests, ["On November 30 the project recorded 45 passing tests.",
                            "On the current commit we ran 139, and all of them passed.",
                            "One check could not finish in our sandbox, so we make no claim about it."]),
        Scene(state_adoption, ["Adoption is a blank. The package is not on npm, so there are no downloads to count.",
                               "We could not read stars or forks, and we found no published user count."]),
        Scene(state_workflows, ["The project has recorded its main workflows, using a local stand-in for the model.",
                                "Its README says live calls to Grok and X are not covered by tests."]),
        Scene(state_competition, ["Alternatives are ahead on distribution. Postiz's command line had about 31,000 downloads in a month.",
                                  "Three smaller packages for posting to X had between 283 and 911.",
                                  "Downloads are not people, but this project has no number to compare."]),
        Scene(state_close, ["Watch for three things. First, a release on npm.",
                            "Second, a recorded run against the real services.",
                            "Third, a dated usage figure. Until then, this is tested code with unknown reach."]),
    ],
    "product": [
        Scene(product_open, ["Let's take one thought from a text file to a queued post.",
                             "We use the project's mock model, so this shows the workflow, not Grok's writing."]),
        Scene(product_setup, ["Clone the project, install its locked packages and build.",
                              "Then start the mock model and point the tool at it."]),
        Scene(product_write, ["In a dot tweet file, write down the thought.",
                              "Set the bar with a rubric: minimum scores, and a limit on slop.",
                              "Then ask for four drafts, and give the post a time."]),
        Scene(product_lint, ["Try the linter by itself. This post fails with three errors and a reason for each.",
                             "A specific, plain sentence comes back clean."]),
        Scene(product_run, ["Now run the program with the schedule flag.",
                            "Look for two lines: passed the gate, and scheduled."]),
        Scene(product_drafts, ["What happened to the four drafts? The linter stopped two before judging.",
                               "The judge ranked one lower for having nothing concrete.",
                               "The winner was tightened, judged again, and queued."]),
        Scene(product_publish, ["The time we chose has passed, so publish-due sends the post to a dry run.",
                                "Run it again and nothing is due. The post does not go out twice.",
                                "The queue file confirms it: pending became posted."]),
        Scene(product_limit, ["One warning. The measurements in this post are made up.",
                              "The mock's template added them, and the gate still let them through.",
                              "So check the facts yourself before you turn on live posting."]),
    ],
    "engineering": [
        Scene(eng_open, ["Let's follow one run command through the source.",
                         "Four modules lead to the model. The result goes to a queue, and is published later."]),
        Scene(eng_lower, ["First, the compiler reads forms like thought and rubric.",
                          "Each becomes one typed constant, on the line where the form began.",
                          "Blank lines fill the gap, so type errors point at the right place."]),
        Scene(eng_retry, ["Compose asks for drafts and lints each one.",
                          "One clean draft is enough to move on.",
                          "If all of them fail, the errors go back to the model for one retry."]),
        Scene(eng_trace, ["Here is the recorded traffic. One request returns all four drafts.",
                          "The two clean drafts are judged at the same time.",
                          "Then the winner is rewritten, and the rewrite is judged too."]),
        Scene(eng_gate, ["The final decision is a comparison in ordinary code.",
                         "The rewrite passes all four rows. The second draft would fail two.",
                         "The model gives the scores, but it cannot skip the gate."]),
        Scene(eng_publish, ["To publish, the store claims a pending post under a lock.",
                            "The post is then marked posted or failed. Without the live flag, a dry run handles it.",
                            "The claim is held in memory, so use one publisher per queue."]),
        Scene(eng_bench, ["The local work is quick: each of these steps has a median under 130 microseconds.",
                          "In real use, the wait should come from the model, though we did not measure it."]),
    ],
}
