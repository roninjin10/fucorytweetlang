import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { expect, it, onTestFinished } from "vitest"
import { ABOUT, openProject, TOKEN } from "./support/command.ts"

const THOUGHT = "one cache was most of the compile time"
const BEST = "spent 3 weeks making the compiler 40% faster. 38 of those points came from deleting one cache."
const FIRST = "deleted one cache and the compiler got 40% faster."
const SECOND = "the first version took 3 weeks. the second took an afternoon."
const THIRD = "38 of the 40 points were that one cache."
const PROGRAM = `voice Will { about "Builds compilers."; sounds like "lowercase, dry" }
thought Cache { "${THOUGHT}" }
thread CacheThread from Cache { voice Will; posts 3; variants 1 }
schedule Morning { post CacheThread; at "2020-01-02 09:00 America/Los_Angeles" }
`
const ARCHIVE = [
  { id_str: "1", full_text: BEST, favorite_count: "120", retweet_count: "9" },
  { id_str: "2", full_text: "RT @someone: a repost", favorite_count: "0", retweet_count: "0" },
].map((tweet) => ({ tweet: { created_at: "Wed Oct 10 20:19:24 +0000 2018", ...tweet } }))

it("turns an archive into a voice that later drafts use, across a model outage", { timeout: 60_000 }, async () => {
  const { dir, remote, cli, close } = await openProject([FIRST])
  onTestFinished(close)
  const state = (name: string) => join(dir, ".fucory", name)
  writeFileSync(join(dir, "wrong.js"), "not an archive")
  await cli(1, "tweets", "import", "wrong.js")
  expect(existsSync(state("corpus.json"))).toBe(false)
  mkdirSync(join(dir, "archive", "data"), { recursive: true })
  writeFileSync(join(dir, "archive", "data", "tweets.js"), `window.YTD.tweets.part0 = ${JSON.stringify(ARCHIVE)}`)
  expect(await cli(0, "tweets", "import", "archive", "--handle", "@fucory")).toContain("imported 2 posts (1 originals")

  expect(await cli(64, "voice", "derive", "--out")).toContain("--out")
  expect(remote.prompts).toEqual([])
  expect(existsSync(state("workspace.json"))).toBe(false)
  remote.modelDown = true
  expect(await cli(1, "voice", "derive", "--name", "Will")).toContain("model overloaded")
  expect(existsSync(state("workspace.json"))).toBe(false)
  remote.modelDown = false
  await cli(0, "voice", "derive", "--name", "Will")
  const voice = { name: "Will", handle: "@fucory", about: ABOUT, examples: [BEST] }
  expect(JSON.parse(await cli(0, "voice", "show"))).toMatchObject(voice)

  remote.prompts = []
  const draft = JSON.parse(await cli(0, "draft", THOUGHT, "--variants", "1", "--json"))
  expect(draft).toMatchObject({ passed: true, best: { draft: { posts: [FIRST] } } })
  for (const text of [THOUGHT, ABOUT, BEST]) expect(remote.prompts[0]).toContain(text)
  expect(remote.sent).toEqual([])
})

it("schedules a .tweet thread and finishes it without reposting after X breaks it", { timeout: 90_000 }, async () => {
  const posts = [FIRST, SECOND, THIRD]
  const { dir, remote, cli, close } = await openProject(posts)
  onTestFinished(close)
  const store = join(dir, ".fucory", "schedule.json")
  const queue = () => JSON.parse(readFileSync(store, "utf8"))
  writeFileSync(join(dir, "cache.tweet"), PROGRAM)
  remote.modelDown = true
  await cli(1, "run", "cache.tweet", "--schedule")
  expect(existsSync(store)).toBe(false)
  remote.modelDown = false
  await cli(0, "run", "cache.tweet", "--schedule")
  expect(queue()).toMatchObject([{ posts, at: "2020-01-02T17:00:00.000Z", status: "pending", postedIds: [] }])
  expect(remote.sent).toEqual([])

  // X briefly rate limits the request, accepts the first post, then rejects the second.
  remote.refusals = [{ status: 429, detail: "rate limited" }, undefined, { status: 403, detail: "duplicate content" }]
  const broken = await cli(1, "publish-due", "--live")
  const second = { text: SECOND, reply: { in_reply_to_tweet_id: "x-1" } }
  expect(remote.sent).toEqual([{ text: FIRST }, { text: FIRST }, second])
  expect(queue()).toMatchObject([{ status: "failed", postedIds: ["x-1"] }])
  expect(queue()[0].error).toContain("duplicate content")
  expect(broken + JSON.stringify(queue())).not.toContain(TOKEN)

  // Cron comes round again: the half-posted thread must not go out twice.
  remote.sent = []
  expect(await cli(0, "publish-due", "--live")).toContain("nothing due")
  expect(remote.sent).toEqual([])
  await cli(0, "schedule", "add", "--at", "2020-01-03T17:00:00Z", SECOND, THIRD)
  expect(await cli(0, "publish-due", "--live")).toContain("https://x.com/fucory/status/x-3")
  expect(remote.sent).toEqual([{ text: SECOND }, { text: THIRD, reply: { in_reply_to_tweet_id: "x-2" } }])
  expect(queue()).toMatchObject([{ status: "failed" }, { status: "posted", postedIds: ["x-2", "x-3"] }])
})

it.each([
  ["environment", "queues/team schedule.json", undefined, "queues/team schedule.json"],
  ["explicit flag", "env.json", "flag.json", "flag.json"],
  ["empty environment", "", undefined, ".fucory/schedule.json"],
] as const)("run --schedule and publish-due agree on the %s store", { timeout: 60_000 }, async (_, env, flag, file) => {
  const posts = [FIRST, SECOND, THIRD]
  const { dir, remote, cli, close } = await openProject(posts, env)
  onTestFinished(close)
  const args = flag === undefined ? [] : ["--store", flag]
  writeFileSync(join(dir, "cache.tweet"), PROGRAM)
  await cli(0, "run", "cache.tweet", "--schedule", ...args)
  const saved = join(dir, file)
  expect(existsSync(saved)).toBe(true)
  const original = readFileSync(saved, "utf8")
  expect(JSON.parse(original)).toMatchObject([{ posts, status: "pending" }])
  expect(await cli(0, "publish-due", ...args)).toContain("previewed ")
  expect(readFileSync(saved, "utf8")).toBe(original)
  expect(remote.sent).toEqual([])
  if (env) expect(existsSync(join(dir, ".fucory", "schedule.json"))).toBe(false)
  if (flag) expect(existsSync(join(dir, env))).toBe(false)
})


it("validates CLI flags before writing or drafting", { timeout: 30_000 }, async () => {
  const { dir, remote, cli, close } = await openProject([FIRST])
  onTestFinished(close)
  writeFileSync(join(dir, "a.tweet"), PROGRAM)
  expect(await cli(64, "compile", "a.tweet", "--out")).toContain("--out")
  expect(existsSync(join(dir, ".fucory", "build", "a.vibe"))).toBe(false)
  expect(await cli(0, "draft", "-h")).toContain("fucorytweetlang compile")
  expect(remote.prompts).toEqual([])
})
