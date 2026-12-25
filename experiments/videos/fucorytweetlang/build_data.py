"""Collect the small data files the scenes read (authoring step, not needed to render).

usage: python3 build_data.py <checkout> <bench log> <dir of saved npm search replies>
"""
import json
import pathlib
import re
import sys

HERE = pathlib.Path(__file__).resolve().parent
SHA = "f5965ebcb4cfc75332430001053b379285cdcdfa"
EXCERPTS = {
    "lower": ("src/compiler/Lower.vibe", 1227, 1227),
    "retry": ("src/runtime/Compose.vibe", 216, 222),
    "judge": ("src/runtime/Compose.vibe", 232, 235),
    "gate": ("src/runtime/Model.vibe", 194, 195),
    "claim": ("src/runtime/Store.vibe", 97, 106),
    "dryrun": ("src/runtime/Live.vibe", 25, 25),
}
PACKAGES = ["postiz", "@corsair-dev/typefully", "@breakreach/twitter-mcp", "typefully"]


def main():
    checkout, bench, npm = map(pathlib.Path, sys.argv[1:4])
    excerpts = {}
    for key, (path, first, last) in EXCERPTS.items():
        lines = (checkout / path).read_text().splitlines()[first - 1:last]
        excerpts[key] = {"path": path, "first": first, "last": last, "lines": lines}
    (HERE / "data/excerpts.json").write_text(json.dumps({"sha": SHA, "excerpts": excerpts}, indent=1) + "\n")

    rows = []
    for m in re.finditer(r"^(\S+/\S+)\s+p50=\s*([\d.]+) us\s+p95=\s*([\d.]+) us", bench.read_text(), re.M):
        rows.append({"name": m[1], "p50_us": float(m[2]), "p95_us": float(m[3])})
    (HERE / "data/bench.json").write_text(json.dumps(
        {"sha": SHA, "command": "bun run bench", "runtime": "Bun 1.4.5, Linux, shared 4-core sandbox",
         "date": "2026-12-25", "rows": rows}, indent=1) + "\n")

    found = {}
    for reply in sorted(npm.glob("*.json")):
        for item in json.loads(reply.read_text()).get("objects", []):
            p = item["package"]
            if p["name"] in PACKAGES:
                found[p["name"]] = {"name": p["name"], "version": p["version"], "published": p["date"][:10],
                                    "monthly_downloads": item["downloads"]["monthly"]}
    state = json.loads((HERE / "data/state.json").read_text())
    state["npm_packages"] = [found[name] for name in PACKAGES]
    (HERE / "data/state.json").write_text(json.dumps(state, indent=1) + "\n")


main()
