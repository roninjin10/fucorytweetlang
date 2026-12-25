// Shrinking property tests with independent oracles: each generator builds the
// expected answer, renders it, and requires the runtime to recover it.
//
//   bunx vitest run test/semantics.property.test.ts
//   PROPERTY_SEED=42 PROPERTY_RUNS=2000 bunx vitest run test/semantics.property.test.ts
//   PROPERTY_REPLAY='<token>' bunx vitest run test/semantics.property.test.ts -t '<test name>'

import { expect, it } from "@effect/vitest"
import { Arbitrary, Effect, Schema } from "effect"
import { lower } from "../src/compiler/Lower.vibe"
import { weightedLength } from "../src/runtime/Length.vibe"
import { parseInstant } from "../src/runtime/Schedule.vibe"

const { PROPERTY_REPLAY: replay, PROPERTY_RUNS, PROPERTY_SEED: seed = "semantics-v1" } = process.env
const budget = (runs: number) => ({
  timeout: 30_000,
  arbitrary: { runs: Number(PROPERTY_RUNS ?? runs), seed, ...(replay === undefined ? {} : { replay }) },
})
const int = (minimum: number, maximum: number) =>
  Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum, maximum })))
// Shrinks toward the first item, so list the simplest one first.
const pick = <T>(items: ReadonlyArray<T>) => Arbitrary.map(int(0, items.length - 1), (index) => items[index]!)

const PARTS = ["a", "\"", "'", "`", "\\", "{", "}", "//", "/*", "\n", "\t", "\r", "\0", "\u2028", "\u65e5"]
const text = Arbitrary.map(Arbitrary.array(pick(PARTS), { maxLength: 6 }), (parts) => parts.join(""))

// `style` is consumed cyclically to choose quotes, escapes and separators.
function checkProgram(style: ReadonlyArray<number>, about: string, thought: string, at: string, host: string): void {
  let cursor = 0
  const choose = <T>(items: ReadonlyArray<T>): T => items[style[cursor++ % style.length]! % items.length]!
  const literal = (value: string): string => {
    const open = choose(["\"", "'", "`"])
    const body = [...value].map((character) => {
      const code = character.charCodeAt(0).toString(16)
      if (character === open || character === "\\") return `\\${character}`
      if (character === "\r") return "\\r"
      return choose([character, `\\u${code.padStart(4, "0")}`, `\\u{${code}}`, `\\\n${character}`])
    })
    return open + body.join("") + open
  }
  const block = (...statements: ReadonlyArray<string>) => {
    const ends = ["\n", ";", " // } '\n", " /* { `\n */ ;"]
    return `{${choose(["\n", " ", " // { \"\n"])}${statements.map((line) => line + choose(ends)).join("")}}`
  }
  // Host code between the forms mentions them without declaring any.
  const json = JSON.stringify(host)
  const items = [
    `voice V ${block(`about ${literal(about)}`, `never ${literal(at)}, ${literal(thought)}`)}`,
    `text = \`\nvoice Fake {\n${host.replace(/[\\`]/g, "\\$&")} \${\`\${"}"}\`}\n\``,
    `thought T ${choose([literal(thought), block(literal(thought))])}`,
    `/*\nvoice Fake {\n${host}\n*/`,
    `tweet P from T ${block("voice V", "max 99", "model \"m\"")}`,
    `if (/["'\`{/]/.test(${json})) {\nvoice Fake {\nabout ${json}\n}\n}`,
    `schedule S ${block("post P", `at ${literal(at)}`)}`,
  ]
  const V = { name: "V", about, never: [at, thought], examples: [] }
  const T = { name: "T", text: thought }
  const P = { name: "P", thought: T, voice: V, format: "single", max: 99, variants: 6, rubric: "R", model: "m", search: [] }

  const rows = Effect.runSync(lower(items.map((item) => `${item}\n`).join(""))).code.split("\n")
  const declared: Array<string> = []
  let line = 0
  items.forEach((item, index) => {
    const height = item.split("\n").length
    // Drop the type annotation so the row runs as JavaScript.
    if (index % 2 === 0) declared.push(rows[line]!.replace(/^export const (\w): \w+ = /, "const $1 = "))
    else expect(rows.slice(line, line + height).join("\n")).toBe(item)
    line += height
  })
  const run = new Function("DEFAULT_RUBRIC", `${declared.join("\n")}\nreturn { V, T, P, S }`)
  expect(run("R")).toEqual({ V, T, P, S: { name: "S", spec: P, at } })
}
it.each([
  ["control characters", [0], "\t\0\u2028", ""],
  ["a raw newline", [0], "\n", ""],
  ["a quote in host code", [0], "a", "`"],
])("compiler example: %s", (_, style, value, host) => checkProgram(style, value, value, value, host))
it.prop(
  "lowered constants evaluate to the declared values in place",
  { style: Arbitrary.array(int(0, 11), { minLength: 1, maxLength: 16 }), about: text, thought: text, at: text, host: text },
  ({ style, about, thought, at, host }) => checkProgram(style, about, thought, at, host),
  budget(300),
)

// Weights are written by hand from the twitter-text v3 configuration.
const SEGMENTS: ReadonlyArray<readonly [value: string, weight: number]> = [
  ["a", 1],
  ["e\u0301", 1],
  ["\u201cq\u201d", 3],
  ["\u2026", 2],
  ["\u65e5\u672c", 4],
  ["deploy.sh", 9],
  ["\u{1f44d}\u{1f3fd}", 2],
  ["\u{1f468}\u200d\u{1f467}", 2],
  ["\u{1f1fa}\u{1f1f8}", 2],
  ["1\ufe0f\u20e3", 2],
  ["https://example.com/v1.2/a?b=c", 23],
  ["vibelang.sh", 23],
]
const segment = Arbitrary.all([pick(SEGMENTS), pick(["", ".", "?!", ")"])])
it.prop(
  "weighted length is the sum of hand-weighted segments",
  { parts: Arbitrary.array(segment, { minLength: 1, maxLength: 12 }) },
  ({ parts }) => {
    const weight = parts.reduce((sum, [[, own], after]) => sum + own + after.length, parts.length - 1)
    expect(weightedLength(parts.map(([[value], after]) => value + after).join(" "))).toBe(weight)
  },
  budget(500),
)

// What a clock on the wall in `zone` shows at `instant`, as if it were UTC.
const wallAt = (instant: number, zone: string) =>
  Date.parse(`${new Date(instant).toLocaleString("sv-SE", { timeZone: zone }).replace(" ", "T")}Z`)
function checkLocal(wall: number, zone: string): void {
  const actual = Effect.runSync(parseInstant(`${new Date(wall).toISOString().slice(0, 19).replace("T", " ")} ${zone}`))
  // Read the wall time with the offsets in force a day before and a day after.
  const candidates = [-86_400_000, 86_400_000].map((shift) => wall - (wallAt(wall + shift, zone) - wall - shift))
  const exact = candidates.filter((instant) => wallAt(instant, zone) === wall)
  // A skipped wall time has no exact instant; it must still use a real offset.
  expect(exact.length > 0 ? exact : candidates).toContain(actual)
}
it.each([
  ["2026-03-08T02:30Z", "America/Los_Angeles"],
  ["2026-11-01T01:30Z", "America/Los_Angeles"],
  ["2026-10-04T02:15Z", "Australia/Lord_Howe"],
])("instant example: %s on a wall in %s", (wall, zone) => checkLocal(Date.parse(wall), zone))
const ZONES = ["UTC", "America/Los_Angeles", "Europe/London", "Asia/Kathmandu", "Australia/Lord_Howe", "Etc/GMT+8"]
it.prop(
  "a wall-clock time shows the same digits on a clock in its zone",
  { minute: int(0, 20 * 366 * 24 * 60), zone: pick(ZONES) },
  ({ minute, zone }) => checkLocal(Date.UTC(2020, 0, 1) + minute * 60_000, zone),
  budget(400),
)
