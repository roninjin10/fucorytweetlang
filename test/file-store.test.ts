import * as NodeServices from "@effect/platform-node/NodeServices"
import { Effect, Exit, FileSystem, Layer } from "effect"
import { execFileSync } from "node:child_process"
import { expect, it } from "vitest"
import type { ScheduledPost } from "../src/runtime/Model.vibe"
import { publishDue } from "../src/runtime/Publish.vibe"
import { fileStore, ScheduleStore } from "../src/runtime/Store.vibe"
import { Poster, PostError } from "../src/runtime/X.vibe"

const pending = (id: string): ScheduledPost => ({
  id,
  spec: "Fixture",
  at: "2020-01-01T00:00:00.000Z",
  createdAt: "2020-01-01T00:00:00.000Z",
  posts: ["test"],
  status: "pending",
  postedIds: [],
})

const fixture = <A, E>(
  run: (path: string, fs: FileSystem.FileSystem) => Effect.Effect<A, E, never>,
) =>
  Effect.runPromise(Effect.gen(function*() {
    const fs = yield* FileSystem.FileSystem
    const directory = yield* fs.makeTempDirectoryScoped()
    return yield* run(`${directory}/queue.json`, fs)
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)))

const open = (path: string, fs: FileSystem.FileSystem) =>
  Effect.provide(ScheduleStore, fileStore(path).pipe(
    Layer.provide(Layer.succeed(FileSystem.FileSystem, fs)),
    Layer.provide(NodeServices.layer),
  ))

const publish = (store: typeof ScheduleStore.Service, poster: typeof Poster.Service) =>
  publishDue().pipe(Effect.provideService(ScheduleStore, store), Effect.provideService(Poster, poster))

it("preserves concurrent modifications and grants each ID to just one layer", () =>
  fixture((path, fs) => Effect.gen(function*() {
    const a = yield* open(path, fs)
    const b = yield* open(path, fs)
    yield* Effect.all([a, b].map((store, i) => store.modify((posts) => [...posts, pending(String(i))])), {
      concurrency: "unbounded",
    })
    expect((yield* a.all()).map((post) => post.id).sort()).toEqual(["0", "1"])
    const results = yield* Effect.all([a.tryClaim("0"), b.tryClaim("0")], { concurrency: "unbounded" })
    expect(results.filter(Boolean)).toEqual([pending("0")])
    const owner = results[0] ? a : b
    const other = results[0] ? b : a
    yield* other.releaseClaim("0")
    expect(yield* other.tryClaim("0")).toBeUndefined()
    expect(yield* other.tryClaim("1")).toEqual(pending("1"))
    yield* owner.releaseClaim("0")
    expect(yield* other.tryClaim("0")).toEqual(pending("0"))
  })))

it("retains a claim across process exit until explicit offline reconciliation", () =>
  fixture((path, fs) => Effect.gen(function*() {
    const store = yield* open(path, fs)
    yield* store.save([pending("p")])
    const child = `
      import * as NodeServices from "@effect/platform-node/NodeServices"
      import { Effect, Layer } from "effect"
      import { fileStore, ScheduleStore } from "./dist/runtime/Store.js"
      const layer = fileStore(process.argv[1]).pipe(Layer.provide(NodeServices.layer))
      const store = await Effect.runPromise(Effect.provide(ScheduleStore, layer))
      console.log((await Effect.runPromise(store.tryClaim("p")))?.id)
    `
    expect(execFileSync(process.execPath, ["--input-type=module", "--eval", child, path], {
      env: {},
      encoding: "utf8",
    }).trim()).toBe("p")
    expect(yield* store.tryClaim("p")).toBeUndefined()
    expect(JSON.parse(yield* fs.readFileString(`${path}.claims.json`))).toEqual(["p"])
    // All writers have stopped. This fixture child performed no delivery.
    yield* fs.writeFileString(`${path}.claims.json`, "[]")
    expect(yield* store.tryClaim("p")).toEqual(pending("p"))
  })))

for (const fault of ["acknowledgement", "interruption"]) {
  it(`blocks another send after a live ${fault} failure, even on restart`, () =>
    fixture((path, fs) => Effect.gen(function*() {
      const seed = yield* open(path, fs)
      yield* seed.save([pending("p")])
      let sends = 0
      const store = yield* open(path, {
        ...fs,
        rename: (from, to) => fs.rename(to === path && sends > 0 ? `${path}.missing` : from, to),
      })
      const poster: typeof Poster.Service = {
        post: () => Effect.suspend(() => {
          sends++
          return fault === "interruption" ? Effect.interrupt : Effect.succeed({ ids: ["synthetic"], urls: [] })
        }),
      }
      expect(Exit.isFailure(yield* Effect.exit(publish(store, poster)))).toBe(true)
      expect(yield* seed.all()).toEqual([pending("p")])
      const restarted = yield* open(path, fs)
      const retry = yield* publish(restarted, {
        post: () => Effect.sync(() => {
          sends++
          return { ids: ["other"], urls: [] }
        }),
      })
      expect(retry.outcomes).toEqual([])
      expect(sends).toBe(1)
      expect(JSON.parse(yield* fs.readFileString(`${path}.claims.json`))).toEqual(["p"])
    })))
}

it("releases a preview, allows cancellation and rejects corrupt claim metadata", () =>
  fixture((path, fs) => Effect.gen(function*() {
    const store = yield* open(path, fs)
    yield* store.save([pending("p"), pending("q")])
    const preview = { dryRun: true, post: () => Effect.succeed({ ids: [], urls: [] }) }
    expect((yield* publish(store, preview)).outcomes.map((o) => o.status)).toEqual(["previewed", "previewed"])
    const other = yield* open(path, fs)
    expect(yield* other.tryClaim("p")).toEqual(pending("p"))
    yield* other.modify((posts) => posts.map((post) => post.id === "p" ? { ...post, status: "cancelled" } : post))
    yield* other.releaseClaim("p")
    expect(yield* store.tryClaim("p")).toBeUndefined()
    yield* fs.writeFileString(`${path}.claims.json`, "")
    expect(Exit.isFailure(yield* Effect.exit(store.tryClaim("q")))).toBe(true)
  })))

it("settles success and partial failure once across competing publishers", () =>
  fixture((path, fs) => Effect.gen(function*() {
    const a = yield* open(path, fs)
    const b = yield* open(path, fs)
    yield* a.save([pending("p"), { ...pending("q"), posts: ["first", "second"] }])
    const calls: Array<string> = []
    const poster: typeof Poster.Service = {
      post: ([first]) => Effect.gen(function*() {
        calls.push(first!)
        yield* Effect.sleep("20 millis")
        if (first === "first") return yield* new PostError({ reason: "partial", postedIds: ["one"] })
        return { ids: ["synthetic"], urls: [] }
      }),
    }
    yield* Effect.all([publish(a, poster), publish(b, poster)], { concurrency: "unbounded" })
    expect(calls.sort()).toEqual(["first", "test"])
    expect(yield* a.all()).toMatchObject([
      { status: "posted", postedIds: ["synthetic"] },
      { status: "failed", postedIds: ["one"] },
    ])
    expect(JSON.parse(yield* fs.readFileString(`${path}.claims.json`))).toEqual([])
  })))

it("does not steal a stale lock or run a queued mutation before ownership", () =>
  fixture((path, fs) => Effect.gen(function*() {
    const store = yield* open(path, fs)
    const lock = `${path}.lock`
    yield* fs.writeFileString(lock, "held")
    let calls = 0
    const result = yield* Effect.exit(store.modify(() => {
      calls++
      return [pending("a")]
    }))
    expect(Exit.isFailure(result)).toBe(true)
    expect(calls).toBe(0)
    expect(yield* fs.readFileString(lock)).toBe("held")
    expect(yield* store.all()).toEqual([])
  })))
