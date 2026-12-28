import { Effect } from "effect"
import { spawn, spawnSync } from "node:child_process"
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { fileURLToPath } from "node:url"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { live } from "../src/runtime/Live.vibe"
import { Poster } from "../src/runtime/X.vibe"

// "Nothing posts without --live" is decided in src/cli/Main.vibe, where flags
// choose the poster and the queue file. These tests run the built command as a
// person or cron does, one process per command, and check what reaches the
// network and what is left in the queue. `fetch` is replaced in the child
// before the CLI loads, so no request can leave the machine even if a gate breaks.

const bin = fileURLToPath(new URL("../bin/fucorytweetlang.mjs", import.meta.url))
const token = "test-user-token"
const past = "2020-01-01T00:00:00Z"
const future = "2999-01-01T00:00:00Z"
const first = "shipped the parser rewrite today. 40ms to 3ms on the big file."
const second = "the slow part was a regex we wrote in 2019."
const slop = "Let's delve into the parser."

interface Request {
  readonly url: string
  readonly method: string
  readonly authorization: string | null
  readonly body: unknown
}

interface Queued {
  readonly id: string
  readonly posts: ReadonlyArray<string>
  readonly status: string
  readonly postedIds: ReadonlyArray<string>
  readonly error?: string
}

// Logs every request, then answers like X: ids 101, 102, ... in request order,
// or a 403 for the request number in FAKE_X_REJECT.
const fakeX = `
import { appendFileSync, existsSync, readFileSync } from "node:fs"
const log = process.env.FAKE_X_LOG
globalThis.fetch = async (input, init) => {
  const request = new Request(input, init)
  const text = await request.text()
  appendFileSync(log, JSON.stringify({
    url: request.url,
    method: request.method,
    authorization: request.headers.get("authorization"),
    body: text === "" ? null : JSON.parse(text),
  }) + "\\n")
  const count = readFileSync(log, "utf8").trim().split("\\n").length
  return String(count) === process.env.FAKE_X_REJECT
    ? Response.json({ detail: "You are not permitted to perform this action." }, { status: 403 })
    : Response.json({ data: { id: String(100 + count) } }, { status: 201 })
}
`

let directory = ""

beforeEach(() => {
  directory = mkdtempSync(join(tmpdir(), "fucorytweetlang-cli-"))
  writeFileSync(join(directory, "fake-x.mjs"), fakeX)
})

afterEach(() => {
  rmSync(directory, { recursive: true, force: true })
})

const nodeArgs = (args: ReadonlyArray<string>) => ["--import", "./fake-x.mjs", bin, ...args]

const childEnv = (env: Readonly<Record<string, string>> = {}) => ({
  PATH: process.env["PATH"] ?? "",
  FAKE_X_LOG: join(directory, "requests.jsonl"),
  X_ACCESS_TOKEN: token,
  X_HANDLE: "someone",
  ...env,
})

const cli = (args: ReadonlyArray<string>, env: Readonly<Record<string, string>> = {}) => {
  const result = spawnSync(process.execPath, nodeArgs(args), {
    cwd: directory,
    env: childEnv(env),
    encoding: "utf8",
    timeout: 30_000,
  })
  expect(result.error).toBeUndefined()
  return result
}

const requests = (): ReadonlyArray<Request> => {
  const log = join(directory, "requests.jsonl")
  return existsSync(log) ? readFileSync(log, "utf8").trim().split("\n").map((line) => JSON.parse(line)) : []
}

const queue = (path = ".fucory/schedule.json"): ReadonlyArray<Queued> =>
  JSON.parse(readFileSync(join(directory, path), "utf8"))

const add = (at: string, posts: ReadonlyArray<string>, flags: ReadonlyArray<string> = []) => {
  const result = cli(["schedule", "add", "--at", at, ...flags, ...posts])
  expect(result.status, result.stderr).toBe(0)
}

const tweet = (text: string, replyTo?: string): Request => ({
  url: "https://api.x.com/2/tweets",
  method: "POST",
  authorization: `Bearer ${token}`,
  body: replyTo === undefined ? { text } : { text, reply: { in_reply_to_tweet_id: replyTo } },
})

describe("the command line only posts with --live", { timeout: 60_000 }, () => {
  it.each([
    ["no flag", []],
    ["--dry-run", ["--dry-run"]],
    ["--live=false", ["--live=false"]],
  ])("post and publish-due with %s send nothing, even with a token set", (_name, flags) => {
    add(past, [first])
    for (const command of [["post", first], ["publish-due"]]) {
      const result = cli([...command, ...flags])
      expect(result.status, result.stderr).toBe(0)
      expect(result.stdout).toContain(`[dry-run] post:\n${first}`)
      expect(result.stdout).not.toMatch(/^posted /m)
      expect(queue()).toMatchObject([{ status: "pending", postedIds: [] }])
    }
    expect(requests()).toEqual([])
  })

  it("forcing a lint override does not enable publishing or preview future posts", () => {
    const direct = cli(["post", "--force", slop])
    expect(direct.status, direct.stderr).toBe(0)
    expect(direct.stdout).toContain("[dry-run] post:")
    add(past, [slop], ["--force"])
    add(future, [second])
    const before = queue()
    const preview = cli(["publish-due"])
    expect(preview.status, preview.stderr).toBe(0)
    expect(preview.stdout).toContain(slop)
    expect(preview.stdout).not.toContain(second)
    expect(queue()).toEqual(before)
    expect(requests()).toEqual([])
  })

  it("previews a due thread twice without rewriting its queue and later publishes exactly once", () => {
    const file = "custom.json"
    add(past, [first, second], ["--store", file])
    add(future, [second], ["--store", file])
    const env = { FUCORY_STORE: file }
    const original = readFileSync(join(directory, file), "utf8")
    for (const flag of [[], ["--dry-run"]]) {
      const preview = cli(["publish-due", ...flag], env)
      expect(preview.status, preview.stderr).toBe(0)
      expect(readFileSync(join(directory, file), "utf8")).toBe(original)
      expect(preview.stdout).toContain("previewed " + queue(file)[0]!.id)
      expect(preview.stdout).toContain("[dry-run] post 2/2")
    }
    expect(requests()).toEqual([])
    expect(cli(["publish-due", "--live"], env).status).toBe(0)
    expect(cli(["publish-due", "--live"], env).stdout).toContain("nothing due")
    expect(requests()).toEqual([tweet(first), tweet(second, "101")])
    expect(queue(file)).toMatchObject([{ status: "posted", postedIds: ["101", "102"] }, { status: "pending" }])
  })

  it("post --live sends the thread as a chain of self-replies", () => {
    const result = cli(["post", "--live", first, second])
    expect(result.status, result.stderr).toBe(0)
    expect(requests()).toEqual([tweet(first), tweet(second, "101")])
    expect(result.stdout).toContain("https://x.com/someone/status/101\nhttps://x.com/someone/status/102")
    expect(result.stdout).not.toContain("[dry-run]")
  })

  it.each([[["post", first]], [["publish-due"]]])("%j refuses --live together with --dry-run", (command) => {
    add(past, [first])
    const before = queue()
    const result = cli([...command, "--live", "--dry-run"])
    expect(result.status).toBe(64)
    expect(result.stderr).toContain("cannot combine --live and --dry-run")
    expect(requests()).toEqual([])
    expect(queue()).toEqual(before)
  })

  it("post --live without a token exits 78 and sends nothing", () => {
    const result = cli(["post", "--live", first], { X_ACCESS_TOKEN: "" })
    expect(result.status).toBe(78)
    expect(result.stderr).toContain("X_ACCESS_TOKEN")
    expect(requests()).toEqual([])
  })

  it("holds slop back from post --live and the queue unless --force is given", () => {
    for (const command of [["post", "--live", slop], ["schedule", "add", "--at", past, slop]]) {
      const result = cli(command)
      expect(result.status).toBe(64)
      expect(result.stdout).toContain("[delve]")
      expect(result.stderr).toContain("--force")
    }
    expect(requests()).toEqual([])
    expect(existsSync(join(directory, ".fucory/schedule.json"))).toBe(false)

    expect(cli(["post", "--live", "--force", slop]).status).toBe(0)
    expect(requests()).toEqual([tweet(slop)])
    add(past, [slop], ["--force"])
    expect(queue().map((post) => post.posts)).toEqual([[slop]])
  })
})

describe("live(), the wiring a program imports", () => {
  it("only posts when dryRun is explicitly false", async () => {
    const fetch = vi.fn(async () => Response.json({ data: { id: "101" } }, { status: 201 }))
    vi.stubGlobal("fetch", fetch)
    vi.stubEnv("X_ACCESS_TOKEN", token)
    vi.spyOn(console, "log").mockImplementation(() => {})
    const post = (options?: Parameters<typeof live>[0]) =>
      Effect.runPromise(Effect.provide(Effect.flatMap(Poster, (poster) => poster.post([first])), live(options)))
    try {
      for (const options of [undefined, {}, { storePath: join(directory, "queue.json") }, { dryRun: true }]) {
        await post(options)
      }
      expect(fetch).not.toHaveBeenCalled()
      expect((await post({ dryRun: false })).ids).toEqual(["101"])
      expect(fetch).toHaveBeenCalledTimes(1)
    } finally {
      vi.unstubAllGlobals()
      vi.unstubAllEnvs()
      vi.restoreAllMocks()
    }
  })
})

describe("the queue survives between commands", { timeout: 60_000 }, () => {
  it("publish-due --live sends due posts once and leaves cancelled and future ones", () => {
    add(past, [first])
    add(past, ["this one was a mistake."])
    add(future, [second])
    const cancelled = queue()[1]!.id
    expect(cli(["schedule", "cancel", cancelled]).status).toBe(0)

    const published = cli(["publish-due", "--live"])
    expect(published.status, published.stderr).toBe(0)
    expect(requests()).toEqual([tweet(first)])
    expect(queue().map(({ status, postedIds }) => ({ status, postedIds }))).toEqual([
      { status: "posted", postedIds: ["101"] },
      { status: "cancelled", postedIds: [] },
      { status: "pending", postedIds: [] },
    ])

    const again = cli(["publish-due", "--live"])
    expect(again.status, again.stderr).toBe(0)
    expect(again.stdout).toContain("nothing due")
    expect(requests()).toHaveLength(1)
  })

  it("a thread that breaks half way exits 1, keeps the sent id and is not sent again", () => {
    add(past, [first, second])
    const result = cli(["publish-due", "--live"], { FAKE_X_REJECT: "2" })
    expect(result.status).toBe(1)
    expect(result.stdout).toContain("You are not permitted to perform this action.")
    expect(requests()).toEqual([tweet(first), tweet(second, "101")])
    expect(queue()).toMatchObject([{ status: "failed", postedIds: ["101"] }])
    expect(queue()[0]!.error).toContain("You are not permitted to perform this action.")

    cli(["publish-due", "--live"])
    expect(requests()).toHaveLength(2)
  })

  it("publishes from --store over FUCORY_STORE over the default queue", () => {
    add(past, ["from the default queue."])
    add(past, ["from the env queue."], ["--store", "env.json"])
    add(past, ["from the flag queue."], ["--store", "flag.json"])
    const env = { FUCORY_STORE: "env.json" }

    expect(cli(["publish-due", "--live", "--store", "flag.json"], env).status).toBe(0)
    expect(requests()).toEqual([tweet("from the flag queue.")])
    expect(cli(["publish-due", "--live"], env).status).toBe(0)
    expect(requests().slice(1)).toEqual([tweet("from the env queue.")])
    expect(queue("flag.json")[0]!.status).toBe("posted")
    expect(queue("env.json")[0]!.status).toBe("posted")
    expect(queue()[0]!.status).toBe("pending")
  })

  it("refuses a damaged queue file without overwriting it or posting", () => {
    add(past, [first])
    const path = join(directory, ".fucory/schedule.json")
    const damaged = readFileSync(path, "utf8").slice(0, -4)
    writeFileSync(path, damaged)
    for (const command of [["schedule", "add", "--at", past, second], ["publish-due", "--live"]]) {
      const result = cli(command)
      expect(result.status).toBe(1)
      expect(result.stderr).toContain("StoreError")
    }
    expect(readFileSync(path, "utf8")).toBe(damaged)
    expect(requests()).toEqual([])
  })

  it("daemon --live picks up posts added while it runs and sends each once", async () => {
    add(past, [first])
    const daemon = spawn(process.execPath, nodeArgs(["daemon", "--live", "--every", "0.1"]), {
      cwd: directory,
      env: childEnv(),
      stdio: ["ignore", "pipe", "inherit"],
    })
    const closed = new Promise((resolve) => daemon.once("close", resolve))
    let output = ""
    daemon.stdout.setEncoding("utf8").on("data", (text: string) => {
      output += text
    })
    // Two idle ticks after the nth post show that it was not picked up again.
    const idleAfter = (count: number) =>
      expect.poll(() => (output.split(/^posted .*$/m)[count]?.match(/^nothing due/gm) ?? []).length, {
        timeout: 20_000,
      }).toBeGreaterThanOrEqual(2)
    try {
      await idleAfter(1)
      add(past, [second])
      await idleAfter(2)
    } finally {
      daemon.kill("SIGKILL")
      await closed
    }
    expect(requests()).toEqual([tweet(first), tweet(second)])
    expect(queue().map((post) => post.status)).toEqual(["posted", "posted"])
  })
})

describe("queue previews", { timeout: 60_000 }, () => {
  it("previews without posting credentials", () => {
    add(past, [first])
    const result = cli(["publish-due"], { X_ACCESS_TOKEN: "" })
    expect(result.status, result.stderr).toBe(0)
    expect(result.stdout).toContain(first)
    expect(queue()[0]?.status).toBe("pending")
    expect(requests()).toEqual([])
  })

  it("can cancel a previewed post before the next cron tick", () => {
    add(past, [first])
    expect(cli(["publish-due"]).status).toBe(0)
    expect(cli(["schedule", "cancel", queue()[0]!.id]).status).toBe(0)
    expect(cli(["publish-due", "--live"]).stdout).toContain("nothing due")
    expect(queue()[0]?.status).toBe("cancelled")
    expect(requests()).toEqual([])
  })

  it("does not re-preview the successful prefix of a failed thread", () => {
    add(past, [first, second])
    expect(cli(["publish-due", "--live"], { FAKE_X_REJECT: "2" }).status).toBe(1)
    const before = queue()
    expect(cli(["publish-due"]).stdout).toContain("nothing due")
    expect(queue()).toEqual(before)
    expect(requests()).toHaveLength(2)
  })

  it("previews a backlog oldest first without reordering the file", () => {
    add("2021-01-01T00:00:00Z", [second])
    add(past, [first])
    const before = queue()
    const preview = cli(["publish-due"])
    expect(preview.stdout).toContain(first)
    expect(preview.stdout.indexOf(first)).toBeLessThan(preview.stdout.indexOf(second))
    expect(queue()).toEqual(before)
    expect(requests()).toEqual([])
  })

  it("keeps due posts pending across multiple preview daemon ticks", async () => {
    add(past, [first])
    const before = queue()
    const daemon = spawn(process.execPath, nodeArgs(["daemon", "--every", "0.1"]), {
      cwd: directory, env: childEnv(), stdio: ["ignore", "pipe", "inherit"],
    })
    const closed = new Promise((resolve) => daemon.once("close", resolve))
    let output = ""
    daemon.stdout.setEncoding("utf8").on("data", (text) => (output += text))
    try {
      await expect.poll(() => output.match(/^previewed /gm)?.length ?? 0, { timeout: 20_000 }).toBeGreaterThanOrEqual(2)
    } finally {
      daemon.kill("SIGKILL")
      await closed
    }
    expect(queue()).toEqual(before)
    expect(requests()).toEqual([])
  })
})
