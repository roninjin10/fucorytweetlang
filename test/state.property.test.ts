// Shrinking model-based tests: arguments round-trip, and both schedule stores
// follow one specification. See test/semantics.property.test.ts for replay.

import * as NodeServices from "@effect/platform-node/NodeServices"
import { expect, it } from "@effect/vitest"
import { Arbitrary, Effect, FileSystem, Schema } from "effect"
import { parseArgs } from "../src/cli/Args.vibe"
import type { ScheduledPost } from "../src/runtime/Model.vibe"
import { enqueue, fileStore, memoryStore, ScheduleStore, update } from "../src/runtime/Store.vibe"

const { PROPERTY_REPLAY: replay, PROPERTY_RUNS, PROPERTY_SEED: seed = "state-v1" } = process.env
const budget = (runs: number) => ({
  timeout: 30_000,
  arbitrary: { runs: Number(PROPERTY_RUNS ?? runs), seed, ...(replay === undefined ? {} : { replay }) },
})
const pick = <T>(items: ReadonlyArray<T>) =>
  Arbitrary.map(
    Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: items.length - 1 }))),
    (index) => items[index]!,
  )

const argument = Arbitrary.all([pick([0, 1, 2, 3]), pick(["max", "store"]), pick(["x", "", "-1", "a=b", "="])])
it.prop(
  "any interleaving of flags and positionals parses back",
  { parts: Arbitrary.array(argument, { maxLength: 8 }), rest: Arbitrary.array(pick(["x", "--live", "--"])) },
  ({ parts, rest }) => {
    const argv = parts.flatMap(([kind, key, value]) =>
      [[value], ["--live"], [`--${key}=${value}`], [`--${key}`, value]][kind]!
    )
    const parsed = parseArgs(["run", ...argv, "--", ...rest])
    const flags = parts.filter(([kind]) => kind > 0)
      .map(([kind, key, value]): [string, string | true] => (kind === 1 ? ["live", true] : [key, value]))
    expect(parsed.command).toBe("run")
    expect(parsed.positionals).toEqual([...parts.filter(([kind]) => kind === 0).map(([, , value]) => value), ...rest])
    expect(new Map(parsed.flags)).toEqual(new Map(flags))
  },
  budget(500),
)

const command = Arbitrary.all({
  op: pick(["enqueue", "claim", "release", "update"]),
  id: pick(["a", "b"]),
  status: pick(["pending", "posted"] as const),
  body: pick(["", "\"\n\u2028", "\u65e5"]),
})
const AT = "2026-12-02T17:00:00.000Z"
it.live.prop(
  "the file and memory stores follow one specification",
  { commands: Arbitrary.array(command, { maxLength: 12 }) },
  ({ commands }) =>
    Effect.gen(function*() {
      const fs = yield* FileSystem.FileSystem
      const path = `${yield* fs.makeTempDirectoryScoped()}/queue/schedule.json`
      for (const layer of [memoryStore, fileStore(path)]) {
        yield* Effect.gen(function*() {
          const store = yield* ScheduleStore
          let posts: ReadonlyArray<ScheduledPost> = []
          const held = new Set<string>()
          for (const { op, id, status, body } of commands) {
            const post: ScheduledPost = { id, status, posts: [body], spec: "S", at: AT, createdAt: AT, postedIds: [] }
            if (op === "enqueue") {
              yield* enqueue(post)
              posts = [...posts, post]
            } else if (op === "update") {
              yield* update(post)
              posts = posts.map((old) => (old.id === id ? post : old))
            } else if (op === "release") {
              yield* store.releaseClaim(id)
              held.delete(id)
            } else {
              const first = posts.find((old) => old.id === id)
              const granted = !held.has(id) && first?.status === "pending"
              expect(yield* store.tryClaim(id)).toEqual(granted ? first : undefined)
              if (granted) held.add(id)
            }
            expect(yield* store.all()).toEqual(posts)
          }
        }).pipe(Effect.provide(layer))
      }
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  budget(100),
)
