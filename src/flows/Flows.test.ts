import * as NodeServices from "@effect/platform-node/NodeServices"
import { assert, it } from "@effect/vitest"
import { Duration, Effect, FileSystem, Layer } from "effect"
import { scripted } from "../runtime/Grok.vibe"
import type { ScheduledPost, Scorecard, TweetSpec } from "../runtime/Model.vibe"
import { DEFAULT_RUBRIC, DEFAULT_VOICE } from "../runtime/Model.vibe"
import { enqueue, fileStore, memoryStore, ScheduleStore } from "../runtime/Store.vibe"
import { DryRunPoster, Poster, PostError, recording } from "../runtime/X.vibe"
import { ComposeFlow, composeRuntime, FlowError, PublishDueFlow, publishDueRuntime, ScheduleFlow, scheduleRuntime } from "./Flows.ts"

const spec: TweetSpec = {
  name: "Joke",
  thought: { name: "Joke", text: "my friend joked that a DSL wrote this tweet" },
  voice: DEFAULT_VOICE,
  format: "single",
  max: 280,
  variants: 2,
  rubric: DEFAULT_RUBRIC,
  model: "grok-4.7",
  search: []
}

const card = (overall: number): Scorecard => ({
  scores: [
    { dimension: "specificity", score: 4, note: "" },
    { dimension: "hook", score: 4, note: "" },
    { dimension: "insight", score: 4, note: "" },
    { dimension: "voice", score: 4, note: "" },
    { dimension: "clarity", score: 4, note: "" },
    { dimension: "slop", score: 1, note: "" },
    { dimension: "overall", score: overall, note: "" }
  ],
  verdict: overall >= 4 ? "publish" : "revise",
  strongestLine: "so we built the DSL",
  fix: ""
})

const drafts = {
  candidates: [
    { angle: "plain", posts: ["a friend joked that a DSL wrote my tweet. so we built the DSL. 412 lines of vibelang."] },
    { angle: "ok", posts: ["we built a tweet language because of one joke."] }
  ]
}

const happyPath = () => scripted([drafts, card(4), card(3), drafts.candidates[0], card(5)])

it.live("ComposeFlow runs the pipeline as one journaled action", () =>
  Effect.gen(function*() {
    const grok = happyPath()
    const layer = composeRuntime.pipe(Layer.provideMerge(Layer.mergeAll(grok.layer, memoryStore, recording().layer)))
    const result = yield* ComposeFlow.execute({ spec }, { executionId: "compose-1" }).pipe(Effect.provide(layer))
    assert.strictEqual(result.passed, true)
    assert.strictEqual(result.best?.draft.angle, "plain")
    assert.strictEqual(grok.requests.length, 5)
  }))

it.live("ScheduleFlow composes then enqueues, and PublishDueFlow posts", () =>
  Effect.gen(function*() {
    const grok = happyPath()
    const poster = recording()
    const services = Layer.mergeAll(grok.layer, memoryStore, poster.layer)
    const store = yield* Effect.provide(ScheduleStore, services)
    const scheduleLayer = scheduleRuntime.pipe(Layer.provideMerge(Layer.succeed(ScheduleStore, store)), Layer.provideMerge(services))
    const scheduled = yield* ScheduleFlow.execute({ spec, at: "2026-12-02 09:00 America/Los_Angeles" }, { executionId: "schedule-1" }).pipe(
      Effect.provide(scheduleLayer)
    )
    assert.strictEqual(scheduled.status, "pending")
    assert.strictEqual(scheduled.at, "2026-12-02T17:00:00.000Z")
    assert.deepStrictEqual(scheduled.posts, drafts.candidates[0]!.posts)

    const publishLayer = publishDueRuntime.pipe(Layer.provideMerge(Layer.succeed(ScheduleStore, store)), Layer.provideMerge(services))
    const published = yield* PublishDueFlow.execute({ posts: [scheduled] }, { executionId: "publish-1" }).pipe(Effect.provide(publishLayer))
    assert.strictEqual(published[scheduled.id]?.status, "posted")
    assert.deepStrictEqual(poster.posted, [scheduled.posts])
    const all = yield* store.all()
    assert.strictEqual(all[0]?.status, "posted")
  }))

it.live("ScheduleFlow refuses a result that failed the gate", () =>
  Effect.gen(function*() {
    const grok = scripted([drafts, card(2), card(2), drafts.candidates[0], card(2)])
    const layer = scheduleRuntime.pipe(Layer.provideMerge(Layer.mergeAll(grok.layer, memoryStore, recording().layer)))
    const outcome = yield* Effect.result(
      ScheduleFlow.execute({ spec, at: "2026-12-02T17:00:00Z" }, { executionId: "schedule-2" }).pipe(Effect.provide(layer))
    )
    assert.strictEqual(outcome._tag, "Failure")
    if (outcome._tag === "Failure") {
      assert.ok(outcome.failure instanceof FlowError)
      assert.ok(String(outcome.failure.reason).includes("did not pass the gate"))
    }
  }))

it.live("PublishDueFlow publishes multiple due posts in parallel without losing file store updates", () =>
  Effect.scoped(
    Effect.gen(function*() {
      const fs = yield* FileSystem.FileSystem
      const dir = yield* fs.makeTempDirectoryScoped()
      const storePath = `${dir}/schedule.json`
      const posted: Array<ReadonlyArray<string>> = []
      const delayedPoster = Layer.succeed(Poster, {
        post: (posts) =>
          Effect.gen(function*() {
            yield* Effect.sleep(Duration.millis(15))
            posted.push(posts)
            return { ids: [`id-${posted.length}`], urls: [] }
          })
      })
      const storeLayer = fileStore(storePath).pipe(Layer.provide(NodeServices.layer))
      const store = yield* Effect.provide(ScheduleStore, storeLayer)
      const makeDue = (id: string, text: string): ScheduledPost => ({
        id,
        spec: "Spec",
        posts: [text],
        at: "2020-01-01T00:00:00.000Z",
        status: "pending",
        createdAt: "2020-01-01T00:00:00.000Z",
        postedIds: []
      })
      const duePosts = [makeDue("p1", "first post"), makeDue("p2", "second post"), makeDue("p3", "third post")]
      for (const item of duePosts) {
        yield* enqueue(item).pipe(Effect.provideService(ScheduleStore, store))
      }

      const grok = scripted([])
      const services = Layer.mergeAll(grok.layer, Layer.succeed(ScheduleStore, store), delayedPoster)
      const publishLayer = publishDueRuntime.pipe(Layer.provideMerge(services))
      const published = yield* PublishDueFlow.execute({ posts: duePosts }, { executionId: "publish-multi" }).pipe(
        Effect.provide(publishLayer)
      )

      const all = yield* store.all()
      assert.strictEqual(posted.length, 3)
      assert.strictEqual(all.length, 3)
      for (const item of duePosts) {
        assert.strictEqual(published[item.id]?.status, "posted")
        const saved = all.find((entry) => entry.id === item.id)
        assert.strictEqual(saved?.status, "posted")
        assert.strictEqual(saved?.postedIds.length, 1)
      }
    })
  ).pipe(Effect.provide(NodeServices.layer)))

it.live("PublishDueFlow preserves partial thread postedIds, avoids double-wrapping FlowError, and rejects cancelled posts", () =>
  Effect.gen(function*() {
    const failingPoster = Layer.succeed(Poster, {
      post: () => Effect.fail(new PostError({ reason: "post 2 rejected", status: 403, postedIds: ["partial-1"] }))
    })
    const store = yield* Effect.provide(ScheduleStore, memoryStore)
    const pendingThread: ScheduledPost = {
      id: "thread-partial",
      spec: "Spec",
      posts: ["one", "two"],
      at: "2020-01-01T00:00:00.000Z",
      status: "pending",
      createdAt: "2020-01-01T00:00:00.000Z",
      postedIds: []
    }
    yield* enqueue(pendingThread).pipe(Effect.provideService(ScheduleStore, store))
    const services = Layer.mergeAll(scripted([]).layer, Layer.succeed(ScheduleStore, store), failingPoster)
    const publishLayer = publishDueRuntime.pipe(Layer.provideMerge(services))

    const partialOutcome = yield* Effect.result(
      PublishDueFlow.execute({ posts: [pendingThread] }, { executionId: "publish-partial" }).pipe(Effect.provide(publishLayer))
    )
    const all = yield* store.all()
    assert.strictEqual(partialOutcome._tag, "Failure")
    if (partialOutcome._tag === "Failure") {
      assert.ok(partialOutcome.failure instanceof FlowError)
      assert.ok(!partialOutcome.failure.reason.startsWith("FlowError:"))
    }
    assert.strictEqual(all[0]?.status, "failed")
    assert.deepStrictEqual(all[0]?.postedIds, ["partial-1"])

    const cancelledPost: ScheduledPost = { ...pendingThread, id: "untracked-cancelled", status: "cancelled" }
    const cancelledOutcome = yield* Effect.result(
      PublishDueFlow.execute({ posts: [cancelledPost] }, { executionId: "publish-cancelled" }).pipe(Effect.provide(publishLayer))
    )
    assert.strictEqual(cancelledOutcome._tag, "Failure")
    if (cancelledOutcome._tag === "Failure") {
      assert.ok(cancelledOutcome.failure instanceof FlowError)
      assert.ok(cancelledOutcome.failure.reason.includes("cancelled, not pending"))
      assert.ok(!cancelledOutcome.failure.reason.startsWith("FlowError:"))
    }
  }))

it.live("PublishDueFlow previews stored and detached posts without recording a delivery", () =>
  Effect.gen(function*() {
    const store = yield* Effect.provide(ScheduleStore, memoryStore)
    const post: ScheduledPost = {
      id: "queued", posts: ["preview"], spec: "Spec", status: "pending", postedIds: [],
      createdAt: "2020-01-01T00:00:00.000Z", at: "2020-01-01T00:00:00.000Z"
    }
    yield* enqueue(post).pipe(Effect.provideService(ScheduleStore, store))
    const services = Layer.mergeAll(scripted([]).layer, Layer.succeed(ScheduleStore, store), DryRunPoster)
    const layer = publishDueRuntime.pipe(Layer.provideMerge(services))
    const posts = [post, { ...post, id: "detached" }]
    const results = yield* PublishDueFlow.execute({ posts }, { executionId: "preview" }).pipe(Effect.provide(layer))
    assert.deepStrictEqual(results["queued"], post)
    assert.deepStrictEqual(results["detached"], posts[1])
    assert.deepStrictEqual(yield* store.all(), [post])
    assert.deepStrictEqual(yield* store.tryClaim(post.id), post)
    yield* store.releaseClaim(post.id)
  }))
