import { Arbitrary, Effect, Exit, Layer, Schema } from "effect"
import { beforeEach, describe, expect, it } from "vitest"
import { lower, TweetSyntaxError } from "../src/compiler/Lower.vibe"
import { rank } from "../src/runtime/Compose.vibe"
import {
  ArchiveError,
  byEngagement,
  engagement,
  exemplary,
  parseArchive,
  type Post,
  postFromApi,
  postFromArchive,
} from "../src/runtime/Corpus.vibe"
import { fits, overBy, urls, weightedLength } from "../src/runtime/Length.vibe"
import { lint } from "../src/runtime/Lint.vibe"
import {
  type Candidate,
  DEFAULT_MODEL,
  DEFAULT_RUBRIC,
  DEFAULT_VOICE,
  defaultSpec,
  type Dimension,
  DIMENSIONS,
  gateFailures,
  type Rubric,
  type ScheduledPost,
  type Scorecard,
  scoreOf,
} from "../src/runtime/Model.vibe"
import { render } from "../src/runtime/Prompts.vibe"
import { publishDue } from "../src/runtime/Publish.vibe"
import { BadInstant, due, parseInstant, toIso, upcoming } from "../src/runtime/Schedule.vibe"
import { enqueue, memoryStore, ScheduleStore, update } from "../src/runtime/Store.vibe"
import { Poster, PostError, postUrl } from "../src/runtime/X.vibe"

// Deterministic PRNG (Mulberry32) so every fuzz failure is 100% reproducible.
function mulberry32(seed: number): () => number {
  let state = seed >>> 0
  return () => {
    state = (state + 0x6d2b79f5) >>> 0
    let t = Math.imul(state ^ (state >>> 15), 1 | state)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

function int(rng: () => number, min: number, max: number): number {
  return min + Math.floor(rng() * (max - min + 1))
}

function pick<T>(rng: () => number, items: ReadonlyArray<T>): T {
  return items[Math.floor(rng() * items.length)]!
}

function randomString(rng: () => number, alphabet: string, minLen: number, maxLen: number): string {
  const len = int(rng, minLen, maxLen)
  let out = ""
  for (let i = 0; i < len; i += 1) {
    out += alphabet[Math.floor(rng() * alphabet.length)]!
  }
  return out
}

// The input the running loop is on, printed when its test fails.
let current: unknown
beforeEach(({ onTestFailed }) => {
  current = undefined
  onTestFailed(() => {
    if (current !== undefined) console.error(`Last input: ${JSON.stringify(current)}`)
  })
})

// Checks a property over a fixed seed. A failure prints the shrunk input and a replay token, which reruns that one
// case when passed as `replay`. `minimum` is how many cases have to reach each label, so a generator that stops
// producing what its property is about fails instead of passing on nothing.
async function check<A>(
  arbitrary: Arbitrary.Arbitrary<A>,
  property: (value: A, reached: (label: string) => void) => void,
  { minimum, ...options }: Arbitrary.CheckOptions & { readonly minimum: Readonly<Record<string, number>> },
): Promise<void> {
  const counts = new Map<string, number>()
  const attempt = (value: A) =>
    Effect.try({
      try: () => {
        const labels = new Set<string>()
        property(value, (label) => labels.add(label))
        for (const label of labels) counts.set(label, (counts.get(label) ?? 0) + 1)
        return true
      },
      catch: (error) => error,
    })
  const result = await Effect.runPromise(Arbitrary.checkEffect(arbitrary, attempt, options))
  const failure = Arbitrary.formatCheckFailure(result)
  if (failure !== undefined) {
    const cause = result._tag === "Falsified" && "error" in result.failure ? result.failure.error : undefined
    throw new Error(failure, { cause })
  }
  for (const [label, least] of Object.entries(minimum)) {
    expect(counts.get(label) ?? 0, `cases that reached "${label}"`).toBeGreaterThanOrEqual(least)
  }
}

const between = (minimum: number, maximum: number) => Schema.Int.check(Schema.isBetween({ minimum, maximum }))

const oneOf = <A>(options: ReadonlyArray<A>): Arbitrary.Arbitrary<A> =>
  Arbitrary.map(Arbitrary.schema(between(0, options.length - 1)), (index) => options[index]!)

// Text made of the pieces that break quoting, brace matching and line counting.
const Text = Schema.Array(
  Schema.Literals(["ship", " ", "\"", "'", "`", "\\", "\n", "\r\n", "\t", "\u2028", "{", "}", "//", "/*"]),
).check(Schema.isMaxLength(6))

const Program = Schema.Struct({
  quote: Schema.Literals(["\"", "'", "`"]),
  texts: Schema.Array(Text).check(Schema.isMinLength(8), Schema.isMaxLength(8)),
  gate: Schema.Struct({
    dimension: Schema.Literals(DIMENSIONS),
    op: Schema.Literals([">=", "<="]),
    value: between(1, 5),
  }),
  max: between(1, 25_000),
  variants: between(1, 10),
  posts: between(2, 10),
  search: Schema.Literals(["x", "web"]),
})

// A `.tweet` program with all six forms, and the constants that lowering it has to declare.
function program({ gate, max, posts, quote, search, texts, variants }: typeof Program.Type) {
  const [about, soundsLike, never, example, text, context, inline, at] = texts.map((pieces) => pieces.join(""))
  const V = { name: "V", about, soundsLike, never: [never, "emoji"], examples: [example] }
  const T = { name: "T", text, context }
  const R = { name: "R", gates: [gate] }
  const P = { ...defaultSpec(T, V), name: "P", max, variants, rubric: R, search: [search] }
  const L = { ...defaultSpec({ name: "L", text: inline }, DEFAULT_VOICE), format: "thread", posts }
  const S = { name: "S", spec: P, at }
  // Double quotes use escapes; the other two keep their line breaks, so a string can span lines.
  const write = (value: string) =>
    quote === "\""
      ? JSON.stringify(value)
      : quote + value.replaceAll("\\", "\\\\").replaceAll(quote, `\\${quote}`) + quote
  const source = `// voice A {
const brace = "{", regex = /{/g, page = \`
voice B {
\`
voice V { // not the end }
  about ${write(about)}
  sounds like ${write(soundsLike)}
  never ${write(never)}, "emoji"
  example ${write(example)}
}
thought T {
  ${write(text)}
  context ${write(context)}
}
rubric R { ${gate.dimension} ${gate.op} ${gate.value} }
tweet P from T {
  voice V
  rubric R
  max ${max}
  variants ${variants}
  search ${search}
}
thread L ${write(inline)} {
  posts ${posts}
}
schedule S {
  post P
  at ${write(at)}
}
// end`
  return { source, constants: { V, T, R, P, L, S } }
}

// Runs lowered code as plain JS, to compare what the compiler wrote with what the program said.
function evaluate(code: string): unknown {
  const js = code.replace(/^import .*$/gm, "").replace(/^export const (\w+): \w+ = /gm, "const $1 = ")
  const run = new Function("DEFAULT_MODEL", "DEFAULT_RUBRIC", "DEFAULT_VOICE", `${js}\nreturn { V, T, R, P, L, S }`)
  return run(DEFAULT_MODEL, DEFAULT_RUBRIC, DEFAULT_VOICE)
}

describe("Fuzz & Property Invariants: Compiler / Lowering", () => {
  const fragments = [
    "voice ",
    "thought ",
    "rubric ",
    "tweet ",
    "thread ",
    "schedule ",
    "export ",
    "from ",
    "about ",
    "handle ",
    "sounds like ",
    "never ",
    "example ",
    "specificity >= 4",
    "slop <= 1",
    "max 280",
    "variants 6",
    "posts 3",
    "search x web",
    "stages draft lint",
    "post Foo",
    "at \"2026-12-02 09:00 America/Los_Angeles\"",
    "{",
    "}",
    "\"",
    "'",
    "`",
    "\\",
    "\\n",
    "// comment\n",
    "/* block */",
    "/* unterminated",
    "\n",
    ";",
    "\u2028",
    "\u2029",
    "Foo",
    "Bar123",
    "999",
    "-42",
    ">=",
    "<=",
    ">",
    "<",
    "@#$%^&*()",
    "🏴‍☠️",
    "const x = 1\n",
  ]

  it("never throws uncaught exceptions across 600 adversarial compiler inputs", () => {
    const rng = mulberry32(0xc0de_f001)
    for (let i = 0; i < 600; i += 1) {
      const count = int(rng, 0, 24)
      let src = ""
      for (let j = 0; j < count; j += 1) {
        src += pick(rng, fragments)
      }
      current = src
      const exit = Effect.runSyncExit(lower(src))
      if (Exit.isFailure(exit)) {
        const failure = exit.cause.reasons.find((r) => r._tag === "Fail")
        expect(failure).toBeDefined()
        if (failure && failure._tag === "Fail") {
          expect(failure.error).toBeInstanceOf(TweetSyntaxError)
          expect(Number.isFinite(failure.error.line)).toBe(true)
          expect(failure.error.line).toBeGreaterThanOrEqual(0)
          expect(failure.error.message.length).toBeGreaterThan(0)
        }
      } else {
        expect(typeof exit.value.code).toBe("string")
        expect(Array.isArray(exit.value.declarations)).toBe(true)
      }
    }
  })

  it("lowers 600 programs and checks their edits for located errors", { timeout: 30_000 }, async () => {
    const edit = Schema.Struct({ at: between(0, 999), remove: between(0, 4), insert: Schema.Literals(fragments) })
    const edits = Schema.Array(edit).check(Schema.isMinLength(1), Schema.isMaxLength(3))
    const programs = Arbitrary.map(Arbitrary.schema(Schema.Struct({ input: Program, edits })), ({ edits, input }) => {
      const { source } = program(input)
      const edited = edits.reduce((text, { at, insert, remove }) => {
        const start = at % (text.length + 1)
        return text.slice(0, start) + insert + text.slice(start + remove)
      }, source)
      return { source, edited, input }
    })

    await check(programs, ({ edited, input, source }, reached) => {
      const lowered = Effect.runSync(lower(source))
      expect(evaluate(lowered.code)).toEqual(program(input).constants)
      const lines = source.split("\n")
      const loweredLines = lowered.code.split("\n")
      expect(loweredLines.slice(0, 4)).toEqual(lines.slice(0, 4))
      expect(loweredLines[lines.length - 1]).toBe("// end")

      const editedLines = edited.split("\n")
      const exit = Effect.runSyncExit(lower(edited))
      if (Exit.isFailure(exit)) {
        const failure = exit.cause.reasons.find((r) => r._tag === "Fail")
        expect(failure?.error).toBeInstanceOf(TweetSyntaxError)
        expect(failure?.error.message).not.toBe("")
        expect(editedLines[failure!.error.line - 1]).toBeDefined()
        reached("located error")
      } else if (exit.value.declarations.length > 0) {
        const emitted = exit.value.code.split("\n")
        for (const { kind, line, name } of exit.value.declarations) {
          expect(editedLines[line - 1]).toContain(`${kind} ${name}`)
          expect(emitted[line - 1]).toContain(`const ${name}: `)
        }
        reached("edited declaration")
      }
    }, { seed: 0xc0de_f001, runs: 600, minimum: { "edited declaration": 100, "located error": 100 } })
  })

  it("preserves exact source line numbers and declaration metadata across 300 generated programs", () => {
    const rng = mulberry32(0xc0de_f002)
    const safeChars = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789 .,!?-_/@#:'\t"

    const esc = (s: string) =>
      s.replace(/\\/g, "\\\\").replace(/"/g, "\\\"").replace(/\n/g, "\\n").replace(/\t/g, "\\t")

    for (let i = 0; i < 300; i += 1) {
      const about = randomString(rng, safeChars, 1, 40)
      const thoughtText = randomString(rng, safeChars, 1, 50)
      const minScore = int(rng, 1, 5)
      const maxSlop = int(rng, 1, 5)
      const variants = int(rng, 1, 10)
      const leadingBlanks = int(rng, 0, 3)

      const lines: Array<string> = []
      for (let b = 0; b < leadingBlanks; b += 1) lines.push(`// header ${b}`)
      const voiceLine = lines.length + 1
      lines.push(`voice V${i} {`)
      lines.push(`  handle "@user${i}"`)
      lines.push(`  about "${esc(about)}"`)
      lines.push(`  never "hashtags", "emoji"`)
      lines.push(`}`)
      lines.push("")
      const thoughtLine = lines.length + 1
      lines.push(`thought T${i} "${esc(thoughtText)}"`)
      const rubricLine = lines.length + 1
      lines.push(`rubric R${i} {`)
      lines.push(`  specificity >= ${minScore}`)
      lines.push(`  slop <= ${maxSlop}`)
      lines.push(`}`)
      const tweetLine = lines.length + 1
      lines.push(`tweet P${i} from T${i} {`)
      lines.push(`  voice V${i}`)
      lines.push(`  rubric R${i}`)
      lines.push(`  variants ${variants}`)
      lines.push(`}`)
      const sentinelLine = lines.length + 1
      lines.push(`// SENTINEL_${i}`)

      const source = lines.join("\n") + "\n"
      current = source
      const result = Effect.runSync(lower(source))

      expect(result.declarations.map((d) => ({ kind: d.kind, name: d.name, line: d.line }))).toEqual([
        { kind: "voice", name: `V${i}`, line: voiceLine },
        { kind: "thought", name: `T${i}`, line: thoughtLine },
        { kind: "rubric", name: `R${i}`, line: rubricLine },
        { kind: "tweet", name: `P${i}`, line: tweetLine },
      ])

      const emittedLines = result.code.split("\n")
      expect(emittedLines[sentinelLine - 1]).toBe(`// SENTINEL_${i}`)
    }
  })
})

describe("Fuzz & Property Invariants: Prompt Template Rendering (Security & Idempotence)", () => {
  it("resists prototype pollution and recursive template injection across 600 randomized cases", () => {
    const rng = mulberry32(0x5ec0_f003)
    const protoKeys = [
      "toString",
      "valueOf",
      "constructor",
      "hasOwnProperty",
      "isPrototypeOf",
      "propertyIsEnumerable",
      "toLocaleString",
      "__proto__",
      "prototype",
    ]
    const validKeys = ["voice", "rules", "format", "banned", "dimensions", "gate", "limit", "alpha", "beta"]
    const payloadAlphabet = "abcxyz0123456789 {}[]$\\\n\t'\"<>;"

    for (let i = 0; i < 600; i += 1) {
      const protoKey = pick(rng, protoKeys)
      const k1 = pick(rng, validKeys)
      const k2 = pick(rng, validKeys)
      const unknownKey = `unknown_${i}`

      // Injection payload attempts to expand {{k2}}, {{protoKey}}, and $& / $1 JS replacement specials
      const rawVal1 = `val_${randomString(rng, payloadAlphabet, 0, 20)}_{{${k2}}}_{{${protoKey}}}_$&_$1`
      const rawVal2 = `safe_${i}_${randomString(rng, "abcdef012345 ", 1, 15)}`

      // Also test with an object inheriting from a polluted prototype
      const parent = { inheritedSecret: "LEAKED", [protoKey]: "POLLUTED" }
      const vars: Record<string, string> = Object.create(parent)
      vars[k1] = rawVal1
      if (k2 !== k1) vars[k2] = rawVal2

      const template =
        `[{{${k1}}}] [{{ ${protoKey} }}] [{{inheritedSecret}}] [{{${unknownKey}}}] [{{${k2}}}]`
      current = { template, vars }
      const rendered = render(template, vars)

      // 1. Prototype & inherited keys MUST NOT be expanded
      expect(rendered).toContain(`[{{ ${protoKey} }}]`)
      expect(rendered).toContain("[{{inheritedSecret}}]")
      expect(rendered).not.toContain("LEAKED")
      expect(rendered).not.toContain("POLLUTED")

      // 2. Unknown placeholders MUST stay verbatim
      expect(rendered).toContain(`[{{${unknownKey}}}]`)

      // 3. Single-pass non-recursive substitution: injected {{k2}} inside rawVal1 stays literal!
      expect(rendered).toContain(`[${rawVal1}]`)

      // 4. Idempotence when substituted values contain no placeholders
      const cleanVars = { [k1]: rawVal2 }
      const cleanTpl = `prefix {{${k1}}} mid {{${unknownKey}}} suffix`
      const once = render(cleanTpl, cleanVars)
      const twice = render(once, cleanVars)
      expect(twice).toBe(once)
    }
  })
})

describe("Fuzz & Property Invariants: Handle Normalization, URLs & Corpus Archive Parsing", () => {
  it("enforces handle normalization idempotence and safe URL construction across 500 cases", () => {
    const rng = mulberry32(0x1a4d_f004)
    const handleChars = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789_"
    const normalizeHandle = (raw: string): string => raw.trim().replace(/^@+/, "")

    for (let i = 0; i < 500; i += 1) {
      const prefix = "@".repeat(int(rng, 0, 4))
      const padL = " ".repeat(int(rng, 0, 3))
      const padR = " ".repeat(int(rng, 0, 3))
      const core = randomString(rng, handleChars, 1, 20)
      const raw = `${padL}${prefix}${core}${padR}`
      current = raw
      const tweetId = String(int(rng, 1, 999_999_999))

      const norm1 = normalizeHandle(raw)
      const norm2 = normalizeHandle(norm1)
      expect(norm2).toBe(norm1)
      expect(norm1).toBe(core)

      // postUrl strips a single leading '@' so postUrl("@h", id) === postUrl("h", id)
      const urlBare = postUrl(norm1, tweetId)
      const urlAt = postUrl(`@${norm1}`, tweetId)
      expect(urlAt).toBe(urlBare)
      expect(urlBare).toBe(`https://x.com/${core}/status/${tweetId}`)
      expect(urlBare.includes("@@")).toBe(false)
    }
  })

  it("never throws uncaught exceptions on 500 arbitrary archive/API payloads", () => {
    const rng = mulberry32(0x1a4d_f005)
    const tokens = [
      "window.YTD.tweets.part0 = ",
      "[",
      "]",
      "{",
      "}",
      "\"tweet\":",
      "\"id_str\":\"123\"",
      "\"full_text\":\"hello &amp; &lt;world&gt;\"",
      "\"favorite_count\":\"NaN\"",
      "\"retweet_count\":-5",
      "\"created_at\":\"not-a-date\"",
      "null",
      "true",
      ",",
      ":",
      "\"\"",
      "garbage",
    ]

    for (let i = 0; i < 500; i += 1) {
      const len = int(rng, 0, 14)
      let payload = ""
      for (let j = 0; j < len; j += 1) payload += pick(rng, tokens)

      current = payload
      const exit = Effect.runSyncExit(parseArchive(payload))
      if (Exit.isFailure(exit)) {
        const failure = exit.cause.reasons.find((r) => r._tag === "Fail")
        expect(failure).toBeDefined()
        if (failure && failure._tag === "Fail") {
          expect(failure.error).toBeInstanceOf(ArchiveError)
        }
      } else {
        const seenIds = new Set<string>()
        for (const post of exit.value) {
          expect(seenIds.has(post.id)).toBe(false)
          seenIds.add(post.id)
          expect(post.likes).toBeGreaterThanOrEqual(0)
          expect(post.reposts).toBeGreaterThanOrEqual(0)
          expect(post.replies).toBeGreaterThanOrEqual(0)
        }
      }

      // Direct object decoders handle arbitrary non-records cleanly
      expect(postFromArchive(payload)).toBeUndefined()
      expect(postFromApi(payload)).toBeUndefined()
    }
  })

  it("reads the posts out of 500 archives and API payloads, and rejects the archives once cut off", async () => {
    // What a payload holds, beside what has to come out.
    const texts = [["ship]", "ship]"], ["&amp;", "&"], ["lt;", "lt;"], ["&lt;", "<"], ["&quot;", "\""], ["&#39;", "'"]]
    const counts = [[7.9, 7], ["12", 12], [-5, 0], ["-5", 0], ["NaN", 0], [undefined, 0]] as const
    const epoch = "1970-01-01T00:00:00.000Z"
    const dates = [["2018-10-10T22:19:24+02:00", "2018-10-10T20:19:24.000Z"], ["not-a-date", epoch], [undefined, epoch]]
    const notPosts = [null, 5, "text", [], {}, { tweet: { id_str: "1" } }, { id_str: 1, full_text: "numeric id" }]

    const fields = Arbitrary.all({
      id: oneOf(["1", "2", "3", "4"]),
      text: Arbitrary.array(oneOf(texts), { maxLength: 4 }),
      date: oneOf(dates),
      likes: oneOf(counts),
      reposts: oneOf(counts),
      replies: oneOf(counts),
      kind: oneOf(["original", "replied_to", "retweeted"]),
      wrapped: oneOf([true, false]),
    })
    const item = Arbitrary.map(fields, ({ date, id, kind, likes, replies, reposts, text, wrapped }) => {
      const raw = text.map(([written]) => written).join("")
      const isReply = kind === "replied_to"
      const isRepost = kind === "retweeted"
      const tweet = {
        id_str: id,
        full_text: raw,
        created_at: date[0],
        favorite_count: likes[0],
        retweet_count: reposts[0],
        reply_count: replies[0],
        in_reply_to_status_id_str: isReply ? "99" : "",
        ...(isRepost && { retweeted_status: {} }),
      }
      const public_metrics = { like_count: likes[0], retweet_count: reposts[0], reply_count: replies[0] }
      return {
        entry: wrapped ? { tweet } : tweet,
        api: { id, text: raw, created_at: date[0], public_metrics, referenced_tweets: [{ type: kind }] },
        post: {
          id,
          text: text.map(([, decoded]) => decoded).join(""),
          createdAt: date[1],
          likes: likes[1],
          reposts: reposts[1],
          replies: replies[1],
          isReply,
          isRepost,
        },
      }
    })
    const archives = Arbitrary.all({
      items: Arbitrary.array(item, { minLength: 1, maxLength: 8 }),
      others: Arbitrary.array(oneOf(notPosts), { maxLength: 2 }),
      prefix: oneOf(["", "window.YTD.tweets.part0 = "]),
      suffix: oneOf(["", ";\n"]),
      cut: Arbitrary.schema(between(0, 1_999)),
    })

    await check(archives, ({ cut, items, others, prefix, suffix }, reached) => {
      for (const { api, post } of items) expect(postFromApi(api)).toEqual(post)
      for (const other of others) expect([postFromArchive(other), postFromApi(other)]).toEqual([undefined, undefined])

      const json = JSON.stringify([...others, ...items.map(({ entry }) => entry)])
      const posts = items.map(({ post }) => post)
      const firsts = posts.filter(({ id }, index) => posts.findIndex((post) => post.id === id) === index)
      expect(Effect.runSync(parseArchive(prefix + json + suffix))).toEqual(firsts)
      if (firsts.length < posts.length) reached("duplicate id")
      if (/"favorite_count":"?-/.test(json)) reached("negative count")

      const exit = Effect.runSyncExit(parseArchive(prefix + json.slice(0, cut % json.length)))
      const failure = Exit.isFailure(exit) ? exit.cause.reasons.find((r) => r._tag === "Fail") : undefined
      expect(failure?.error).toBeInstanceOf(ArchiveError)
    }, { seed: 0x1a4d_f005, runs: 500, minimum: { "duplicate id": 100, "negative count": 100 } })
  })
})

describe("Fuzz & Property Invariants: Weighted Length, Anti-Slop Linter & Ranking", () => {
  it("satisfies length, NFC invariance, and lint consistency across 500 randomized strings", () => {
    const rng = mulberry32(0x1e46_f006)
    const chunks = [
      "hello ",
      "compiler ",
      "e\u0301",
      "\u00e9",
      "日本語",
      "🏴‍☠️",
      "👨‍👩‍👧‍👦",
      "https://example.com/a/b ",
      "#slop ",
      "— ",
      "Here's the thing ",
      "delve ",
      "agree? ",
      "1/ ",
      "\"quotes\" ",
      "“curly” ",
      "\n\n",
      "42ms ",
    ]

    for (let i = 0; i < 500; i += 1) {
      const count = int(rng, 0, 12)
      let text = ""
      for (let j = 0; j < count; j += 1) text += pick(rng, chunks)
      current = text

      const w = weightedLength(text)
      expect(Number.isInteger(w)).toBe(true)
      expect(w).toBeGreaterThanOrEqual(0)
      expect(weightedLength(text.normalize("NFC"))).toBe(w)

      const limit = int(rng, 10, 320)
      expect(fits(text, limit)).toBe(w <= limit)
      expect(overBy(text, limit)).toBe(Math.max(0, w - limit))

      const report1 = lint([text], { max: limit, voice: DEFAULT_VOICE })
      const report2 = lint([text], { max: limit, voice: DEFAULT_VOICE })
      expect(report1).toEqual(report2)
      expect(report1.ok).toBe(report1.issues.every((issue) => issue.severity !== "error"))
      expect(report1.weightedLength).toBe(w)
    }
  })

  it("preserves permutation, monotonicity, and idempotence for engagement, candidate ranking, and rubric gates (500 cases)", () => {
    const rng = mulberry32(0x7a4c_f007)

    for (let trial = 0; trial < 250; trial += 1) {
      const n = int(rng, 0, 25)
      const posts: Array<Post> = Array.from({ length: n }, (_, idx) => ({
        id: `p-${trial}-${idx}`,
        text: idx % 3 === 0
          ? `measured pass ${idx} took ${10 + idx}ms after removing one redundant hash table lookup from hot loop.`
          : `short ${idx} https://x.com`,
        createdAt: "2026-12-01T00:00:00.000Z",
        likes: int(rng, 0, 1000),
        reposts: int(rng, 0, 500),
        replies: int(rng, 0, 500),
        isReply: rng() < 0.2,
        isRepost: rng() < 0.2,
      }))
      current = posts

      const snapshotIds = posts.map((p) => p.id)
      const sorted1 = byEngagement(posts)
      const sorted2 = byEngagement(sorted1)

      // Non-mutating & exact permutation
      expect(posts.map((p) => p.id)).toEqual(snapshotIds)
      expect(sorted1.map((p) => p.id).sort()).toEqual([...snapshotIds].sort())
      // Non-increasing engagement & idempotent engagement order
      for (let k = 1; k < sorted1.length; k += 1) {
        expect(engagement(sorted1[k - 1]!)).toBeGreaterThanOrEqual(engagement(sorted1[k]!))
      }
      expect(sorted2.map(engagement)).toEqual(sorted1.map(engagement))

      // Exemplary subset guarantees
      const ex = exemplary(posts)
      for (let k = 0; k < ex.length; k += 1) {
        const p = ex[k]!
        expect(p.isReply).toBe(false)
        expect(p.isRepost).toBe(false)
        expect(weightedLength(p.text)).toBeGreaterThanOrEqual(40)
        expect(weightedLength(p.text)).toBeLessThanOrEqual(280)
        expect(urls(p.text).length).toBe(0)
        expect(p.text.startsWith("@")).toBe(false)
        expect(lint([p.text], { allowEmoji: true }).ok).toBe(true)
        if (k > 0) expect(engagement(ex[k - 1]!)).toBeGreaterThanOrEqual(engagement(p))
      }
    }

    for (let trial = 0; trial < 250; trial += 1) {
      const n = int(rng, 1, 12)
      const candidates: Array<Candidate> = Array.from({ length: n }, (_, idx) => {
        const text = rng() < 0.4
          ? "Here's the thing #slop — delve"
          : `concrete benchmark ${idx}: reduced allocation overhead by ${5 + idx}% on arm64.`
        const scorecard: Scorecard = {
          scores: DIMENSIONS.map((dim) => ({ dimension: dim, score: int(rng, 1, 5), note: "n" })),
          verdict: pick(rng, ["publish", "revise", "kill"] as const),
          strongestLine: text,
          fix: "",
        }
        return {
          draft: { angle: `a-${idx}`, posts: [text] },
          lint: lint([text], { max: 280 }),
          scorecard,
        }
      })
      current = candidates

      const ranked1 = rank(candidates)
      const ranked2 = rank(ranked1)
      expect(ranked1.length).toBe(candidates.length)

      const errCount = (c: Candidate) => c.lint.issues.filter((issue) => issue.severity === "error").length
      const keyOf = (c: Candidate) => [
        errCount(c),
        -(c.scorecard ? scoreOf(c.scorecard, "overall") : 0),
        c.scorecard ? scoreOf(c.scorecard, "slop") : 0,
        -(c.scorecard ? scoreOf(c.scorecard, "specificity") : 0),
      ]
      for (let k = 1; k < ranked1.length; k += 1) {
        const prev = keyOf(ranked1[k - 1]!)
        const curr = keyOf(ranked1[k]!)
        const cmp = prev[0]! - curr[0]! || prev[1]! - curr[1]! || prev[2]! - curr[2]! || prev[3]! - curr[3]!
        expect(cmp).toBeLessThanOrEqual(0)
      }
      expect(ranked2.map(keyOf)).toEqual(ranked1.map(keyOf))

      // Rubric gate evaluation soundness
      const rubric: Rubric = {
        name: "R",
        gates: Array.from({ length: int(rng, 0, 5) }, () => ({
          dimension: pick(rng, DIMENSIONS) as Dimension,
          op: pick(rng, [">=", "<="] as const),
          value: int(rng, 1, 5),
        })),
      }
      current = { rubric, candidate: candidates[0] }
      const sc = candidates[0]!.scorecard!
      const failures = gateFailures(rubric, sc)
      for (const f of failures) {
        const got = scoreOf(sc, f.dimension)
        expect(f.got).toBe(got)
        expect(f.op === ">=" ? got < f.wanted : got > f.wanted).toBe(true)
      }
      const expectedFailures = rubric.gates.filter((g) => {
        const got = scoreOf(sc, g.dimension)
        return g.op === ">=" ? got < g.value : got > g.value
      })
      expect(failures.length).toBe(expectedFailures.length)
    }
  })
})

describe("Fuzz & Property Invariants: Scheduler State Machine & Instant Parser", () => {
  it("reads 500 offset and wall-clock instants and rejects their near misses", async () => {
    const offsets: Record<string, number | undefined> = { "Z": 0, "+05:45": 345, "-08:00": -480, "+14:00": 840 }
    const zones = ["UTC", "Etc/GMT+8", "America/Los_Angeles", "America/Argentina/Buenos_Aires", "Asia/Kathmandu"]
    const instants = Schema.Struct({
      year: between(1971, 2037),
      month: between(1, 12),
      day: between(1, 31),
      // Clocks change before 04:00, when a wall-clock time can name no instant or two.
      hour: between(4, 23),
      minute: between(0, 59),
      second: between(0, 59),
      zone: Schema.Literals([...Object.keys(offsets), ...zones, "Europe/London", "Australia/Lord_Howe"]),
    })

    await check(Arbitrary.schema(instants), ({ year, ...fields }, reached) => {
      const offset = offsets[fields.zone]
      const days = new Date(Date.UTC(year, fields.month, 0)).getUTCDate()
      const valid = { ...fields, day: Math.min(fields.day, days) }
      const write = ({ zone, ...at }: typeof valid) => {
        const [month, day, hour, minute, second] = [at.month, at.day, at.hour, at.minute, at.second]
          .map((value) => String(value).padStart(2, "0"))
        const [separator, gap] = offset === undefined ? [" ", " "] : ["T", ""]
        return `${year}-${month}-${day}${separator}${hour}:${minute}:${second}${gap}${zone}`
      }

      const millis = Effect.runSync(parseInstant(write(valid)))
      const reading = Date.UTC(year, valid.month - 1, valid.day, valid.hour, valid.minute, valid.second)
      if (offset === undefined) {
        const clock = new Date(millis).toLocaleString("en-US", { timeZone: valid.zone, hourCycle: "h23" })
        const { day, hour, minute, month, second } = valid
        expect(clock.match(/\d+/g)?.map(Number)).toEqual([month, day, year, hour, minute, second])
        reached("wall clock")
      } else {
        expect(millis).toBe(reading - offset * 60_000)
        reached("offset")
      }

      const zone = offset === undefined ? "Mars/Olympus" : "+24:00"
      const midnight = { hour: 24, minute: 0, second: 0 }
      const misses = [{ month: 13 }, { day: days + 1 }, midnight, { minute: 60 }, { second: 60 }, { zone }]
      for (const raw of [write(valid).replace("-", "/"), ...misses.map((miss) => write({ ...valid, ...miss }))]) {
        const exit = Effect.runSyncExit(parseInstant(raw))
        const failure = Exit.isFailure(exit) ? exit.cause.reasons.find((r) => r._tag === "Fail") : undefined
        expect(failure?.error, raw).toBeInstanceOf(BadInstant)
      }
    }, { seed: 0x5c4e_f008, runs: 500, minimum: { offset: 100, "wall clock": 100 } })
  })

  it("fuzzes parseInstant on 500 malformed inputs and verifies ISO roundtrips", () => {
    const rng = mulberry32(0x5c4e_f008)
    const badPieces = ["2026", "99", "00", "-", " ", "T", ":", "Z", "+08:00", "Mars/Phobos", "UTC", "abc", "\n"]

    for (let i = 0; i < 500; i += 1) {
      const len = int(rng, 0, 8)
      let raw = ""
      for (let j = 0; j < len; j += 1) raw += pick(rng, badPieces)

      current = raw
      const exit = Effect.runSyncExit(parseInstant(raw))
      if (Exit.isFailure(exit)) {
        const failure = exit.cause.reasons.find((r) => r._tag === "Fail")
        expect(failure).toBeDefined()
        if (failure && failure._tag === "Fail") {
          expect(failure.error).toBeInstanceOf(BadInstant)
        }
      } else {
        expect(Number.isFinite(exit.value)).toBe(true)
      }
    }

    // Valid generated ISO instants roundtrip cleanly through toIso -> parseInstant
    const baseMillis = Date.parse("2026-01-01T00:00:00.000Z")
    for (let i = 0; i < 200; i += 1) {
      const ms = baseMillis + int(rng, 0, 365 * 24 * 60) * 60_000
      const iso = toIso(ms)
      current = iso
      const parsed = Effect.runSync(parseInstant(iso))
      expect(parsed).toBe(ms)
    }
  })

  it("enforces disjoint partition, chronological ordering, and monotonicity across 500 schedules", () => {
    const rng = mulberry32(0x5c4e_f009)
    const statuses = ["pending", "posted", "failed", "cancelled"] as const
    const baseMillis = Date.parse("2026-12-01T00:00:00.000Z")
    let atTheInstant = 0

    for (let trial = 0; trial < 500; trial += 1) {
      const count = int(rng, 0, 20)
      const posts: Array<ScheduledPost> = Array.from({ length: count }, (_, idx) => {
        const atMs = baseMillis + int(rng, -50_000, 50_000) * 1_000
        return {
          id: `s-${trial}-${idx}`,
          spec: `Spec${idx}`,
          posts: [`post ${idx}`],
          at: toIso(atMs),
          status: pick(rng, statuses),
          createdAt: toIso(baseMillis - 100_000_000),
          postedIds: [],
        }
      })

      // Half the time exactly when a post is scheduled, the boundary between due and upcoming.
      const now1 = count > 0 && rng() < 0.5
        ? Date.parse(pick(rng, posts).at)
        : baseMillis + int(rng, -60_000, 20_000) * 1_000
      const now2 = now1 + int(rng, 0, 60_000) * 1_000
      current = { posts, now1, now2 }

      const d1 = due(posts, now1)
      const u1 = upcoming(posts, now1)
      const d2 = due(posts, now2)
      const u2 = upcoming(posts, now2)

      // 1. Disjoint partition of pending posts
      const d1Ids = new Set(d1.map((p) => p.id))
      const u1Ids = new Set(u1.map((p) => p.id))
      for (const id of d1Ids) expect(u1Ids.has(id)).toBe(false)

      const pendingCount = posts.filter((p) => p.status === "pending").length
      expect(d1.length + u1.length).toBe(pendingCount)

      // 2. Only pending posts, sorted oldest-first, matching threshold
      for (let k = 0; k < d1.length; k += 1) {
        expect(d1[k]!.status).toBe("pending")
        expect(Date.parse(d1[k]!.at)).toBeLessThanOrEqual(now1)
        if (k > 0) expect(Date.parse(d1[k - 1]!.at)).toBeLessThanOrEqual(Date.parse(d1[k]!.at))
      }
      if (d1.some((post) => Date.parse(post.at) === now1)) atTheInstant += 1
      for (let k = 0; k < u1.length; k += 1) {
        expect(u1[k]!.status).toBe("pending")
        expect(Date.parse(u1[k]!.at)).toBeGreaterThan(now1)
        if (k > 0) expect(Date.parse(u1[k - 1]!.at)).toBeLessThanOrEqual(Date.parse(u1[k]!.at))
      }

      // 3. Monotonicity as time advances (now1 <= now2): due grows, upcoming shrinks
      const d2Ids = new Set(d2.map((p) => p.id))
      const u2Ids = new Set(u2.map((p) => p.id))
      for (const id of d1Ids) expect(d2Ids.has(id)).toBe(true)
      for (const id of u2Ids) expect(u1Ids.has(id)).toBe(true)
    }
    expect(atTheInstant, "schedules with a post due exactly now").toBeGreaterThanOrEqual(20)
  })

  it("enforces at-most-once delivery and publishDue idempotence across 100 randomized state-machine traces", async () => {
    const rng = mulberry32(0x5c4e_f00a)

    for (let trace = 0; trace < 100; trace += 1) {
      const now = Date.now()
      const attemptedByPost = new Map<string, number>()
      current = { trace }

      const flakyPoster = Layer.succeed(Poster, {
        post: (texts) =>
          Effect.gen(function*() {
            const key = texts[0] ?? ""
            attemptedByPost.set(key, (attemptedByPost.get(key) ?? 0) + 1)
            if (key.includes("FAIL_ME")) {
              return yield* new PostError({ reason: "simulated X outage", status: 503 })
            }
            return { ids: texts.map((_, idx) => `x-${trace}-${idx}`), urls: [] }
          }),
      })

      const layer = Layer.mergeAll(memoryStore, flakyPoster)

      await Effect.runPromise(
        Effect.gen(function*() {
          const store = yield* ScheduleStore
          const total = int(rng, 2, 10)
          const cancelledIds = new Set<string>()
          const futureIds = new Set<string>()

          for (let i = 0; i < total; i += 1) {
            const isFuture = rng() < 0.35
            const willFail = rng() < 0.3
            const id = `trace-${trace}-post-${i}`
            const atMs = isFuture ? now + 3_600_000 + i * 1_000 : now - 60_000 - (total - i) * 1_000
            if (isFuture) futureIds.add(id)

            const post: ScheduledPost = {
              id,
              spec: `Spec${i}`,
              posts: [`${willFail ? "FAIL_ME:" : "OK:"}${id}`],
              at: toIso(atMs),
              status: "pending",
              createdAt: toIso(now - 120_000),
              postedIds: [],
            }
            yield* enqueue(post)

            // Randomly cancel some pending posts before publishDue
            if (rng() < 0.25) {
              cancelledIds.add(id)
              yield* update({ ...post, status: "cancelled" })
            }
          }

          // First publishDue run
          const report1 = yield* publishDue()
          // Second immediate publishDue run MUST be a complete no-op (idempotent!)
          const report2 = yield* publishDue()
          expect(report2.outcomes).toEqual([])

          const finalPosts = yield* store.all()
          current = finalPosts
          expect(finalPosts.length).toBe(total)

          for (const post of finalPosts) {
            const attempts = attemptedByPost.get(post.posts[0]!) ?? 0
            if (cancelledIds.has(post.id)) {
              expect(post.status).toBe("cancelled")
              expect(attempts).toBe(0)
            } else if (futureIds.has(post.id)) {
              expect(post.status).toBe("pending")
              expect(attempts).toBe(0)
            } else if (post.posts[0]!.includes("FAIL_ME")) {
              expect(post.status).toBe("failed")
              expect(post.error).toBeDefined()
              expect(attempts).toBe(1)
            } else {
              expect(post.status).toBe("posted")
              expect(post.postedIds.length).toBe(1)
              expect(attempts).toBe(1)
            }
          }

          // Outcomes count equals exact non-cancelled due posts
          const expectedProcessed = finalPosts.filter(
            (p) => !cancelledIds.has(p.id) && !futureIds.has(p.id),
          ).length
          expect(report1.outcomes.length).toBe(expectedProcessed)
        }).pipe(Effect.provide(layer)),
      )
    }
  })
})
