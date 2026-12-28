# fucorytweetlang videos

Three captioned 1280x720, 24 fps videos with no audio, about fucorytweetlang at
main `f5965ebcb4cfc75332430001053b379285cdcdfa`, as of December 25, 2026.

| Video | Story |
| --- | --- |
| `state` | Tested code whose adoption cannot be measured yet |
| `product` | One thought from a `.tweet` file to a queued, dry-run post |
| `engineering` | The same run traced through seven modules |

## Render

```sh
python3 render.py --stills       # one finished PNG per scene, out/stills
python3 render.py all            # out/*.mp4 and captions/*.vtt
python3 checks.py --videos       # layout, captions, data, then the rendered files
python3 checks.py --source DIR   # also compare code excerpts with a checkout
```

Built with Python 3, Pillow 13.0.0 and ffmpeg 6.1.1 (libx264, mov_text). Fonts:
Inter (OTF) and DejaVu Sans Mono; set `INTER_DIR` or `DEJAVU_DIR` if they live
elsewhere. Rendering needs no network and no checkout.

Captions are drawn into the picture, embedded as an English subtitle track that
is off by default, and written to `captions/*.vtt` for a later voiceover.

## Files

- `render.py`: entry point. `scenes.py`: the three stories. `kit.py`: drawing and timing.
- `checks.py`: checks. `example/release-note.tweet`: original example program.
- `capture_demo.py`: reruns the example against a built checkout and writes `data/demo.json`.
- `build_data.py`: refreshes excerpts, benchmark rows and npm figures from saved inputs.

To repeat the capture: get the source at the SHA, `bun install --frozen-lockfile`,
`bun run build`, then `python3 capture_demo.py CHECKOUT EMPTY_DIR`. It uses the
project's `scripts/mock-xai.mjs` on loopback, a dummy key and no `--live`.

## Sources

Read December 25, 2026. Repository paths are at the SHA above.

- Commit counts: history of `main`, https://github.com/roninjin10/fucorytweetlang
- 45 tests on 2026-11-30, recorded workflows: `docs/evidence/README.md`
- 139 tests, benchmark figures: `bun run test`, `bun run bench`, Node 22.24.0, Bun 1.4.5
- Live calls not covered by tests: `README.md`, Status
- npm name returns 404: https://registry.npmjs.org/fucorytweetlang
- Monthly downloads (05:48 UTC): https://registry.npmjs.org/-/v1/search with `text=postiz`,
  `text=typefully` and `text=schedule+tweets`
- Publish workflow: `.github/workflows/publish.yml`
- Code excerpts: paths and line numbers in `data/excerpts.json`. The project is MIT licensed.

## Limits

- The model was the project's mock, which returns string templates. Grok was not called
  and nothing was posted to X, so writing quality, live latency and live posting are untested.
- GitHub stars and forks could not be read. No user or post count was found in the README or docs.
- The four npm packages came from keyword searches. They are not a market survey, and downloads are not users.
- `bun run check` did not finish because its formatter plugin host was unreachable.
- Trace timings are one run and benchmarks ran on a shared machine; expect other numbers.
