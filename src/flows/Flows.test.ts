import { assert, it } from "@effect/vitest"
import { Effect, Layer } from "effect"
import { scripted } from "../runtime/Grok.vibe"
import type { Scorecard, TweetSpec } from "../runtime/Model.vibe"
import { DEFAULT_RUBRIC, DEFAULT_VOICE } from "../runtime/Model.vibe"
import { memoryStore, ScheduleStore } from "../runtime/Store.vibe"
import { recording } from "../runtime/X.vibe"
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
