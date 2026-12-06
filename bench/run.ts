import { Effect } from "effect"
import { readFileSync } from "node:fs"
import { resolve } from "node:path"
import {
  byEngagement,
  DEFAULT_RUBRIC,
  DEFAULT_VOICE,
  defaultSpec,
  draftSystem,
  exemplary,
  humanizeSystem,
  judgeSystem,
  lint,
  lower,
  type Post,
  rank,
  render,
  topExamples,
  weightedLength,
} from "../dist/index.js"

interface BenchResult {
  readonly name: string
  readonly samples: number
  readonly batch: number
  readonly p50Us: number
  readonly p95Us: number
  readonly p99Us: number
  readonly meanUs: number
  readonly opsPerSec: number
}

const isSmoke = process.argv.includes("--smoke")
const WARMUP = isSmoke ? 15 : 80
const SAMPLES = isSmoke ? 25 : 100

function measure(name: string, batch: number, fn: () => unknown): BenchResult {
  let sink: unknown
  for (let i = 0; i < WARMUP; i += 1) {
    sink = fn()
  }

  const timingsNs: Array<number> = new Array(SAMPLES)
  for (let s = 0; s < SAMPLES; s += 1) {
    const start = process.hrtime.bigint()
    for (let b = 0; b < batch; b += 1) {
      sink = fn()
    }
    timingsNs[s] = Number(process.hrtime.bigint() - start)
  }

  if (sink === undefined) {
    throw new Error(`Benchmark ${name} produced undefined sink`)
  }

  timingsNs.sort((a, b) => a - b)
  const totalNs = timingsNs.reduce((acc, v) => acc + v, 0)
  const meanUs = totalNs / SAMPLES / batch / 1_000
  const p50Us = timingsNs[Math.floor(SAMPLES * 0.5)]! / batch / 1_000
  const p95Us = timingsNs[Math.min(SAMPLES - 1, Math.floor(SAMPLES * 0.95))]! / batch / 1_000
  const p99Us = timingsNs[Math.min(SAMPLES - 1, Math.floor(SAMPLES * 0.99))]! / batch / 1_000
  const opsPerSec = meanUs > 0 ? 1_000_000 / meanUs : 0

  return { name, samples: SAMPLES, batch, p50Us, p95Us, p99Us, meanUs, opsPerSec }
}

function formatRow(r: BenchResult): string {
  const padName = r.name.padEnd(32)
  const p50 = r.p50Us.toFixed(2).padStart(9)
  const p95 = r.p95Us.toFixed(2).padStart(9)
  const p99 = r.p99Us.toFixed(2).padStart(9)
  const mean = r.meanUs.toFixed(2).padStart(9)
  const ops = Math.round(r.opsPerSec).toLocaleString("en-US").padStart(11)
  return `${padName} p50=${p50} us  p95=${p95} us  p99=${p99} us  mean=${mean} us  ${ops} ops/s`
}

// Deterministic PRNG for synthetic corpus & candidate fixtures.
function mulberry32(seed: number): () => number {
  let state = seed >>> 0
  return () => {
    state = (state + 0x6d2b79f5) >>> 0
    let t = Math.imul(state ^ (state >>> 15), 1 | state)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

const rootDir = resolve(import.meta.dirname, "..")
const smallTweet = readFileSync(resolve(rootDir, "examples/shower-thought.tweet"), "utf8")
const complexTweet = readFileSync(resolve(rootDir, "examples/launch-thread.tweet"), "utf8")

const spec = defaultSpec(
  {
    name: "CacheDelete",
    text: "spent 3 weeks making the compiler 40% faster. 38 of those points came from deleting one cache.",
    context: "Measured on a 900-module monorepo before and after removing the AST cache.",
  },
  DEFAULT_VOICE,
)

const template = "{{voice}}\n\nRules:\n{{rules}}\n\nFormat: {{format}}\nLimit: {{limit}}\nKeep: {{unknown}}"
const templateVars = {
  voice: DEFAULT_VOICE.about,
  rules: "One idea per post. Two concrete anchors. No hashtags.",
  format: "single post",
  limit: "280",
}

const cleanPost = "spent 3 weeks making the compiler 40% faster. 38 of those points came from deleting one cache."
const slopPost =
  "Here's the thing — we're thrilled to announce a robust, seamless, transformative game-changer! Let's dive in 🧵 #AI Thoughts? https://example.com"

const rng = mulberry32(0xf0c07eed)
const samplePosts: Array<Post> = Array.from({ length: 1_000 }, (_, i) => ({
  id: String(1_000_000 + i),
  text: i % 5 === 0
    ? slopPost
    : `measured build ${i}: cut cold link time from ${40 + (i % 60)}s to ${12 + (i % 15)}s by dropping duplicate passes.`,
  createdAt: new Date(1_760_000_000_000 + i * 3_600_000).toISOString(),
  likes: Math.floor(rng() * 5_000),
  reposts: Math.floor(rng() * 800),
  replies: Math.floor(rng() * 400),
  isReply: i % 7 === 0,
  isRepost: i % 11 === 0,
}))

const sampleCandidates = Array.from({ length: 50 }, (_, i) => {
  const text = i % 4 === 0 ? slopPost : `${cleanPost} (variant ${i})`
  return {
    draft: { angle: `angle-${i}`, posts: [text] },
    lint: lint([text], { max: 280, voice: DEFAULT_VOICE }),
    scorecard: {
      scores: [
        { dimension: "specificity" as const, score: 1 + (i % 5), note: "ok" },
        { dimension: "hook" as const, score: 1 + ((i + 1) % 5), note: "ok" },
        { dimension: "insight" as const, score: 1 + ((i + 2) % 5), note: "ok" },
        { dimension: "voice" as const, score: 1 + ((i + 3) % 5), note: "ok" },
        { dimension: "clarity" as const, score: 4, note: "ok" },
        { dimension: "slop" as const, score: 1 + (i % 4), note: "ok" },
        { dimension: "overall" as const, score: 1 + ((i * 3) % 5), note: "ok" },
      ],
      verdict: i % 2 === 0 ? ("publish" as const) : ("revise" as const),
      strongestLine: cleanPost,
      fix: "",
    },
  }
})

// Sanity-check all fixtures before timing.
const loweredCheck = Effect.runSync(lower(complexTweet))
if (loweredCheck.declarations.length !== 5) {
  throw new Error(`Expected 5 declarations in launch-thread.tweet, got ${loweredCheck.declarations.length}`)
}
const rankedCheck = byEngagement(samplePosts)
if (rankedCheck.length !== samplePosts.length) {
  throw new Error("Engagement ranking changed corpus size")
}

console.log(
  `=== fucorytweetlang Benchmarks (${isSmoke ? "smoke" : "full"}, warmup=${WARMUP}, samples=${SAMPLES}) ===`,
)

const results: ReadonlyArray<BenchResult> = [
  measure("compiler/lower-shower-thought", isSmoke ? 4 : 20, () => Effect.runSync(lower(smallTweet))),
  measure("compiler/lower-launch-thread", isSmoke ? 4 : 20, () => Effect.runSync(lower(complexTweet))),
  measure("prompts/render-template", isSmoke ? 20 : 100, () => render(template, templateVars)),
  measure("prompts/system-bundle", isSmoke ? 4 : 20, () => [
    draftSystem(spec),
    judgeSystem(DEFAULT_VOICE, DEFAULT_RUBRIC),
    humanizeSystem(spec),
  ]),
  measure("lint/weightedLength+lint-pair", isSmoke ? 4 : 20, () => [
    weightedLength(cleanPost),
    lint([cleanPost], { max: 280, voice: DEFAULT_VOICE }),
    lint([slopPost], { max: 280, voice: DEFAULT_VOICE }),
  ]),
  measure("corpus/byEngagement-1000", isSmoke ? 2 : 10, () => byEngagement(samplePosts)),
  measure("corpus/exemplary+top12-200", 1, () => {
    const slice = samplePosts.slice(0, 200)
    return [exemplary(slice).length, topExamples(slice, 12)]
  }),
  measure("compose/rank-50-candidates", isSmoke ? 5 : 25, () => rank(sampleCandidates)),
]

for (const result of results) {
  console.log(formatRow(result))
}
