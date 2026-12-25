import { readFileSync } from "node:fs"
import { join } from "node:path"
import { expect, it, onTestFinished } from "vitest"
import { openProject } from "./support/command.ts"

const POST = "deleted one cache and the compiler got 40% faster. it took 3 weeks to find."

it("hands a deck draft to publish-due and refuses to repost it after a restart", { timeout: 90_000 }, async () => {
  const { dir, remote, cli, deck, close } = await openProject([POST])
  onTestFinished(close)
  const before = await deck()
  const thought = (await before.call("POST", "thoughts", { text: "one cache was most of the compile time" })).json
  const compose = () => before.call("POST", "compose", { thoughtId: thought.id, variants: 1 })
  remote.modelDown = true
  expect(await compose()).toMatchObject({ status: 500, json: { error: expect.stringContaining("model overloaded") } })
  expect((await before.call("GET", "state")).json.workspace).toMatchObject({ thoughts: [thought], drafts: [] })
  remote.modelDown = false
  const draft = (await compose()).json
  const queued = await before.call("POST", `drafts/${draft.id}/schedule`, { at: "2020-01-02T17:00:00Z" })
  expect(queued.status).toBe(200)
  await before.stop()
  expect(remote.sent).toEqual([])

  expect(await cli(0, "schedule", "list")).toContain(`due      ${queued.json.id}`)
  await cli(0, "publish-due", "--live")
  expect(remote.sent).toEqual([{ text: POST }])

  // The draft still says "scheduled"; only the shared queue knows it went out.
  const after = await deck()
  const { schedule } = (await after.call("GET", "state")).json
  expect(schedule).toMatchObject([{ id: queued.json.id, status: "posted", postedIds: ["x-1"] }])
  expect((await after.call("POST", `drafts/${draft.id}/post`)).status).toBe(409)
  expect((await after.call("POST", `drafts/${draft.id}/schedule`, { at: "2020-01-03T17:00:00Z" })).status).toBe(409)
  await after.stop()
  expect(remote.sent).toHaveLength(1)
  expect(JSON.parse(readFileSync(join(dir, ".fucory", "schedule.json"), "utf8"))).toEqual(schedule)
})
