import { type ChildProcess, spawn } from "node:child_process"
import { once } from "node:events"
import { mkdirSync, mkdtempSync, readdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs"
import { createServer } from "node:http"
import type { AddressInfo } from "node:net"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { fileURLToPath } from "node:url"
import { expect } from "vitest"

// Runs the built command (`bun run build` first, as CI does), one process per
// step, against a loopback stand-in for xAI and X. The preload sends api.x.com
// there and refuses any other host, so `--live` never leaves the machine.

const root = fileURLToPath(new URL("../..", import.meta.url))
export const TOKEN = "e2e-user-token"
export const ABOUT = "Builds compilers and posts what got faster, what got deleted and what broke."
const PRELOAD = `const send = globalThis.fetch
globalThis.fetch = async (input, init) => {
  const url = new URL(input instanceof Request ? input.url : input)
  if (url.origin === "https://api.x.com") return send(process.env.E2E_GATEWAY + url.pathname, init)
  if (url.hostname !== "127.0.0.1") throw new Error("blocked " + url.origin)
  return send(input, init)
}`

const listen = async (server: ReturnType<typeof createServer>) => {
  await once(server.listen(0, "127.0.0.1"), "listening")
  return (server.address() as AddressInfo).port
}

export const openProject = async (posts: ReadonlyArray<string>, store?: string) => {
  const remote = {
    modelDown: false,
    prompts: [] as Array<string>,
    /** What X was asked to post, and the refusals it answers with first (`undefined` accepts). */
    sent: [] as Array<unknown>,
    refusals: [] as Array<{ status: number; detail: string } | undefined>,
  }
  const answer = (schema: string) => {
    if (schema === "drafts") return { candidates: [{ angle: "plain", posts }] }
    if (schema === "rewrite") return { angle: "plain", posts }
    if (schema === "voice") return { about: ABOUT, soundsLike: "lowercase, dry", never: ["hashtags"] }
    const scores = ["specificity", "hook", "insight", "voice", "clarity", "slop", "overall"]
      .map((dimension) => ({ dimension, score: dimension === "slop" ? 1 : 5, note: "fixture" }))
    return { scores, verdict: "publish", strongestLine: posts[0], fix: "" }
  }
  let created = 0
  const gateway = createServer(async (request, response) => {
    let raw = ""
    for await (const chunk of request) raw += chunk
    const reply = (status: number, body: unknown) =>
      response.writeHead(status, { "content-type": "application/json", "retry-after": "0" }).end(JSON.stringify(body))
    if (request.url === "/v1/responses") {
      if (remote.modelDown) return reply(503, { error: "model overloaded" })
      remote.prompts.push(raw)
      const text = JSON.stringify(answer(JSON.parse(raw).text.format.name))
      return reply(200, { output: [{ type: "message", role: "assistant", content: [{ type: "output_text", text }] }] })
    }
    if (request.headers.authorization !== `Bearer ${TOKEN}`) return reply(401, {})
    remote.sent.push(JSON.parse(raw))
    const refusal = remote.refusals.shift()
    return refusal ? reply(refusal.status, refusal) : reply(201, { data: { id: `x-${++created}` } })
  })
  const url = `http://127.0.0.1:${await listen(gateway)}`

  // A consumer's project, with this checkout linked in as the installed package.
  const dir = mkdtempSync(join(tmpdir(), "fucorytweetlang-e2e-"))
  writeFileSync(join(dir, "preload.mjs"), PRELOAD)
  writeFileSync(join(dir, "package.json"), "{ \"type\": \"module\" }")
  mkdirSync(join(dir, "node_modules"))
  symlinkSync(root, join(dir, "node_modules", "fucorytweetlang"))
  for (const entry of readdirSync(join(root, "node_modules"))) {
    symlinkSync(join(root, "node_modules", entry), join(dir, "node_modules", entry))
  }

  const running = new Map<ChildProcess, Promise<{ code: number | null; output: string }>>()
  const start = (args: ReadonlyArray<string>) => {
    // A fresh environment: a real key or token must not reach these processes.
    const env = {
      ...(store === undefined ? {} : { FUCORY_STORE: store }),
      PATH: process.env["PATH"] ?? "",
      NODE_OPTIONS: "--import ./preload.mjs",
      E2E_GATEWAY: url,
      XAI_API_KEY: "e2e-model-key",
      XAI_BASE_URL: `${url}/v1`,
      X_ACCESS_TOKEN: TOKEN,
      X_HANDLE: "@fucory",
    }
    const child = spawn(process.execPath, [join(root, "bin", "fucorytweetlang.mjs"), ...args], { cwd: dir, env })
    let output = ""
    child.stdout.on("data", (text) => (output += text))
    child.stderr.on("data", (text) => (output += text))
    const done = once(child, "close").then(([code]) => ({ code: code as number | null, output }))
    running.set(child, done)
    return { child, done }
  }
  const cli = async (status: number, ...args: ReadonlyArray<string>) => {
    const { code, output } = await start(args).done
    expect(code, output).toBe(status)
    return output
  }
  const deck = async () => {
    const { child, done } = start(["deck", "--port", "0", "--live"])
    let output = ""
    child.stdout!.on("data", (text) => (output += text))
    const announcedPort = () => Number(/deck at http:\/\/127\.0\.0\.1:(\d+)/.exec(output)?.[1] ?? 0)
    await expect.poll(announcedPort, { timeout: 10_000 }).toBeGreaterThan(0)
    const port = announcedPort()
    const call = async (method: string, route: string, body?: unknown) => {
      const headers = { "content-type": "application/json", "x-fucory-deck": "1" }
      const init = body === undefined ? { method, headers } : { method, headers, body: JSON.stringify(body) }
      const response = await fetch(`http://127.0.0.1:${port}/api/${route}`, init)
      return { status: response.status, json: await response.json() as any }
    }
    const ready = () => call("GET", "state").then((state) => state.status, () => 0)
    await expect.poll(ready, { timeout: 20_000 }).toBe(200)
    return { call, stop: () => (child.kill("SIGTERM"), done) }
  }
  const close = async () => {
    for (const child of running.keys()) child.kill("SIGKILL")
    await Promise.all(running.values())
    gateway.closeAllConnections()
    await once(gateway.close(), "close")
    rmSync(dir, { recursive: true, force: true })
  }
  return { dir, remote, cli, deck, close }
}
