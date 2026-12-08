import { spawnSync } from "node:child_process"
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { fileURLToPath } from "node:url"
import { describe, expect, it } from "vitest"

// The npm registry has no fucorytweetlang package, so the documented way to run
// the CLI is a built source checkout. These tests run the shell function as
// README.md and SKILL.md print it, from a directory outside the checkout. They
// run only `help` and `prompt`, which read local files and call no service.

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
