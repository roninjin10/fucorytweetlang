import { spawnSync } from "node:child_process"
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { fileURLToPath } from "node:url"
import { describe, expect, it } from "vitest"

// The npm registry has no fucorytweetlang package, so the documented way to run
// the CLI is a built source checkout. These tests run the shell function as
// README.md and SKILL.md print it, from a directory outside the checkout. No test calls an external service.

const root = fileURLToPath(new URL("..", import.meta.url))
const documents = ["README.md", "SKILL.md"]
const warning = "the name returns 404"
const read = (file: string) => readFileSync(join(root, file), "utf8")

const runDocumented = (file: string, command: string) => {
  const definition = /^fucorytweetlang\(\) \{ .* \}$/m.exec(read(file))?.[0]
  expect(definition, "shell function definition").toBeTruthy()
  expect(definition).toContain("\"$HOME/fucorytweetlang/bin/fucorytweetlang.mjs\"")
  const outside = mkdtempSync(join(tmpdir(), "fucorytweetlang-docs-"))
  try {
    const script = `${definition!.replaceAll("\"$HOME/fucorytweetlang/", "\"$FUCORYTWEETLANG_CHECKOUT/")}\n${command}`
    const result = spawnSync("sh", ["-c", script], {
      cwd: outside,
      env: { PATH: process.env["PATH"] ?? "", FUCORYTWEETLANG_CHECKOUT: root },
      encoding: "utf8",
      timeout: 30_000,
    })
    expect(readdirSync(outside)).toEqual([])
    return result
  } finally {
    rmSync(outside, { recursive: true, force: true })
  }
}

it("describes the scheduled thread for readers who cannot see the deck screenshot", () => {
  const image = /!\[([^\]]*)\]\((docs\/evidence\/06-scheduled\.png)\)/.exec(read("README.md"))
  expect(image, "scheduled thread screenshot").not.toBeNull()
  const [, description, path] = image!
  expect(description).toMatch(/thread/i)
  expect(description).toMatch(/schedul/i)
  expect(readFileSync(join(root, path!)).subarray(1, 4).toString()).toBe("PNG")
})

describe("documented commands run from a source checkout", () => {
  it.each(documents)("%s does not send readers to the unpublished registry package", (file) => {
    const lines = read(file).split("\n")
    expect(lines.filter((line) => line.includes(warning)).length).toBe(1)
    const rest = lines.filter((line) => !line.includes(warning)).join("\n")
    expect(rest).not.toMatch(/\b(bunx|npx|pnpm dlx|yarn dlx)\s+(-y\s+)?fucorytweetlang\b/)
    expect(rest).not.toMatch(/\b(npm install|npm i|bun add|pnpm add|yarn add)\s+fucorytweetlang\b/)
  })

  it.each(documents)("%s defines a shell function that prints the usage from another directory", (file) => {
    const result = runDocumented(file, "fucorytweetlang help")
    expect(result.status, result.stderr).toBe(0)
    expect(result.stdout).toContain("fucorytweetlang compile")
    expect(result.stdout).toContain("fucorytweetlang prompt")
  })

  it("prints SKILL.md through the documented prompt command", () => {
    const result = runDocumented("README.md", "fucorytweetlang prompt")
    expect(result.status, result.stderr).toBe(0)
    expect(result.stdout.trim()).toBe(read("SKILL.md").trim())
  })
})

it("runs a standalone program with sibling imports from outside the checkout", { timeout: 30_000 }, () => {
  const outside = mkdtempSync(join(tmpdir(), "fucorytweetlang-run-"))
  try {
    mkdirSync(join(outside, "posts"))
    writeFileSync(join(outside, "posts", "helper.vibe"), `import type { Voice } from "fucorytweetlang"
export const example: Voice = { name: "Will", about: "compiler", soundsLike: "technical", never: [], examples: [] }
`)
    writeFileSync(join(outside, "posts", "a.tweet"), `import { example } from "./helper.vibe"
import type { Voice } from "fucorytweetlang"
import { DEFAULT_RUBRIC } from "fucorytweetlang"
voice Author { about "compiler" }
tweet Example "thought" { voice example }
export const imported = example
`)
    const result = spawnSync(process.execPath, [join(root, "bin/fucorytweetlang.mjs"), "run", "posts/a.tweet", "--only", "None", "--json"], {
      cwd: outside,
      env: { PATH: process.env["PATH"] ?? "" },
      encoding: "utf8",
      timeout: 25_000,
    })
    expect(result.status, result.stderr + result.stdout).toBe(0)
    expect(JSON.parse(result.stdout)).toEqual([])
    expect(readdirSync(join(outside, ".fucory", "build"))).toEqual([])
    expect(readdirSync(outside).sort()).toEqual([".fucory", "posts"])
  } finally {
    rmSync(outside, { recursive: true, force: true })
  }
})
