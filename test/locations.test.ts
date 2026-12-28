import { Effect } from "effect"
import { describe, expect, it } from "vitest"
import { lower, TweetSyntaxError } from "../src/compiler/Lower.vibe"

// Self-contained pieces of a program. Each hides line breaks or unbalanced braces somewhere the scanner has to skip.
// `name` marks the pieces that declare something, always on their first line. `id` keeps repeated names distinct.
interface Piece {
  readonly name?: string
  readonly text: string
}

const PIECES: ReadonlyArray<(id: number) => Piece> = [
  () => ({ text: "/* voice Hidden {\n\n*/\n" }),
  () => ({ text: "const page = `\n${[1, 2].map((n) => `{\n${n}`).join(\"}\")}\n`\n" }),
  () => ({ text: "const joined = \"a\\\n{ b\"\n" }),
  () => ({ text: "function scan() {\n  return /[/}]{/g\n}\n" }),
  (id) => ({
    name: `Spread${id}`,
    text: `thought Spread${id} \`one\ntwo\` {\n  /* three }\n  four */ context "five\\\nsix"\n}\n`,
  }),
  (id) => ({ name: `Noted${id}`, text: `voice Noted${id} {\n  about "x" // }\n\n}\n` }),
  (id) => ({ name: `Inline${id}`, text: `  export rubric Inline${id} { hook >= 3 } // {\n` }),
]

// Every ordered pair, so each piece both precedes and follows every other one.
const LAYOUTS = PIECES.flatMap((first) => PIECES.map((second) => [first(0), second(1)]))
const LINE_ENDINGS = ["\n", "\r\n"]

// Broken programs, with the line each one has to blame, counted from its own first line.
const FAULTS: ReadonlyArray<{ readonly text: string; readonly line: number; readonly message: string }> = [
  { text: "voice Bad {\n  about \"x\"\n  example `open\n}\n", line: 3, message: "Unterminated string" },
  { text: "voice Bad {\n  about \"x\"\n  /* open\n}\n", line: 3, message: "Unterminated comment" },
  { text: "thread Bad `one\ntwo` {\n  posts 2\n", line: 2, message: "Missing closing brace" },
  { text: "thought Bad `one\ntwo\n\\xZZ`\n", line: 3, message: "Invalid hex escape" },
  { text: "voice Bad {\n  about \"a\\\nb\n\\u{110000}\"\n}\n", line: 4, message: "out of range" },
  { text: "thought Bad `one\ntwo` extra\n", line: 2, message: "Unexpected trailing tokens" },
  { text: "tweet Bad \"hi\" {\n  max 200; variants 2\n  model `a\nb` 3\n}\n", line: 3, message: "model takes" },
  { text: "rubric Bad {\n  hook >= 3; /* a\n  b */ slop <= 9\n}\n", line: 3, message: "slop gate value" },
  { text: "schedule Bad {\n  post Missing\n\n}\n", line: 1, message: "schedule Bad needs `at" },
  { text: "thought Bad \"a\"\n\nvoice Bad {\n  about \"x\"\n}\n", line: 3, message: "Duplicate declaration name" },
  { text: "\nvoice TweetSpec {\n  about \"x\"\n}\ntweet Fine \"hi\" {}\n", line: 2, message: "collides" },
]

const lineBreaks = (text: string): number => text.split("\n").length - 1

describe("source locations", () => {
  it.each(FAULTS)("moves \"$message\" by exactly the lines written above it", ({ line, message, text }) => {
    const alone = Effect.runSync(Effect.flip(lower(text)))
    expect(alone).toBeInstanceOf(TweetSyntaxError)
    expect(alone.line).toBe(line)
    expect(alone.message).toContain(message)

    for (const layout of LAYOUTS) {
      const above = layout.map((piece) => piece.text).join("")
      for (const ending of LINE_ENDINGS) {
        const source = (above + text).replaceAll("\n", ending)
        const error = Effect.runSync(Effect.flip(lower(source)))
        expect({ line: error.line, message: error.message }, JSON.stringify(source)).toEqual({
          line: lineBreaks(above) + line,
          message: alone.message,
        })
      }
    }
  })

  it("lowers each piece to the same lines wherever it sits, and leaves plain code alone", () => {
    for (const layout of LAYOUTS) {
      for (const ending of LINE_ENDINGS) {
        const texts = layout.map((piece) => piece.text.replaceAll("\n", ending))
        const source = texts.join("")
        const label = JSON.stringify(source)
        const result = Effect.runSync(lower(source))
        const emitted = result.code.split("\n")
        const declared: Array<{ name: string; line: number }> = []
        let offset = 0

        for (const [index, text] of texts.entries()) {
          const height = lineBreaks(text)
          const here = emitted.slice(offset, offset + height)
          // Lowered alone, a piece has the same lines, followed by its own import footer.
          const alone = Effect.runSync(lower(text)).code.split("\n").slice(0, height)
          expect(here, label).toEqual(alone)

          const name = layout[index]?.name
          if (name === undefined) {
            expect(here, label).toEqual(text.split("\n").slice(0, height))
          } else {
            declared.push({ name, line: offset + 1 })
            expect(here[0], label).toContain(`export const ${name}: `)
            expect(here.slice(1).join("").trim(), label).toBe("")
          }
          offset += height
        }

        expect(result.declarations.map(({ line, name }) => ({ name, line })), label).toEqual(declared)
      }
    }
  })
})
