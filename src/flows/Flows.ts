/**
 * Smithers flows over the fucorytweetlang runtime.
 *
 * Each `Action` is one journaled step with a schema for its payload, success
 * and error; each `Flow` is a pure plan over actions. The implementations
 * delegate to the VibeLang runtime services (`Grok`, `ScheduleStore`,
 * `Poster`), so a flow run is resumable, every step is cached by payload, and
 * the same plan drives the CLI, a cron job or a Smithers worker.
 */
import { FlowEngine } from "@smthrs/engine"
import { Action, Flow, Interpreter } from "@smthrs/flows"
import { Node } from "@smthrs/plan"
import { NodeHost } from "@smthrs/platform-node"
import { Effect, Layer, Schema } from "effect"
import { compose } from "../runtime/Compose.vibe"
import { ComposeResult, Posted, ScheduledPost, TweetSpec } from "../runtime/Model.vibe"
import { parseInstant, toIso } from "../runtime/Schedule.vibe"
import { enqueue, nextId, update } from "../runtime/Store.vibe"
import { Poster } from "../runtime/X.vibe"

/** Bumped whenever an implementation changes behaviour, so cached steps are not reused across versions. */
export const IMPLEMENTATION_VERSION = "1"

export class FlowError extends Schema.TaggedError<FlowError>()("FlowError", {
  stage: Schema.String,
  reason: Schema.String
}) {}

const describe = (error: unknown): string => {
  if (typeof error === "object" && error !== null) {
    const record = error as Record<string, unknown>
    const parts = [record["_tag"], record["reason"], record["message"]].filter((part): part is string => typeof part === "string")
    if (parts.length > 0) return parts.join(": ")
  }
  return String(error)
}

const toFlowError = (stage: string) => (error: unknown) => new FlowError({ stage, reason: describe(error) })

const options = { implementationVersion: IMPLEMENTATION_VERSION, nondeterministic: true } as const

/** Runs the compose pipeline for one spec. */
export const ComposeAction = Action.make("fucorytweetlang/Compose", {
  ...options,
  payload: { spec: TweetSpec },
  success: ComposeResult,
  error: FlowError
})

/** Stores a passed result in the schedule at an instant. Fails if the result did not pass the gate. */
export const ScheduleAction = Action.make("fucorytweetlang/Schedule", {
  ...options,
  payload: { result: ComposeResult, at: Schema.String },
  success: ScheduledPost,
  error: FlowError
})

/** Posts one scheduled post and records the outcome in the store. */
export const PublishAction = Action.make("fucorytweetlang/Publish", {
  ...options,
  payload: { post: ScheduledPost },
  success: ScheduledPost,
  error: FlowError
})

const capture = Node.capture

/** Shower thought in, scored candidate out. */
export const ComposeFlow = Flow.make("fucorytweetlang/ComposeFlow", {
  payload: Schema.Struct({ spec: TweetSpec }),
  success: ComposeResult,
  error: FlowError,
  body: capture({ version: IMPLEMENTATION_VERSION }, (payload) => ComposeAction.call({ spec: payload.spec }))
})

/** Compose, then put the winner in the schedule. */
export const ScheduleFlow = Flow.make("fucorytweetlang/ScheduleFlow", {
  payload: Schema.Struct({ spec: TweetSpec, at: Schema.String }),
  success: ScheduledPost,
  error: FlowError,
  body: capture({ version: IMPLEMENTATION_VERSION }, (payload) =>
    Node.all({ result: ComposeAction.call({ spec: payload.spec }), at: Node.succeed(payload.at) }).pipe(
      Node.bindPlanned(
        capture({ version: IMPLEMENTATION_VERSION }, (stage) => ScheduleAction.call({ result: stage.result, at: stage.at }))
      )
    ))
})

/** Publish every post in the payload, in parallel; the caller lists what is due. */
export const PublishDueFlow = Flow.make("fucorytweetlang/PublishDueFlow", {
  payload: Schema.Struct({ posts: Schema.Array(ScheduledPost) }),
  success: Schema.Record(Schema.String, ScheduledPost),
  error: FlowError,
  body: capture({ version: IMPLEMENTATION_VERSION }, (payload) => {
    const members: Record<string, ReturnType<typeof PublishAction.call>> = {}
    for (const post of payload.posts) members[post.id] = PublishAction.call({ post })
    return Node.all(members)
  })
})

/** Action implementations over the runtime services. */
export const implementations = Layer.mergeAll(
  ComposeAction.toLayer(({ spec }) => compose(spec).pipe(Effect.mapError(toFlowError("compose"))), options),
  ScheduleAction.toLayer(
    ({ result, at }) =>
      Effect.gen(function*() {
        const best = result.best
        if (!result.passed || best === undefined) {
          return yield* new FlowError({
            stage: "schedule",
            reason: `${result.spec} did not pass the gate: ${result.failures.map((failure) => `${failure.dimension} ${failure.op} ${failure.wanted}, got ${failure.got}`).join("; ")}`
          })
        }
        const instant = yield* parseInstant(at)
        const id = yield* nextId(result.spec)
        const nowMillis = yield* Effect.clockWith((clock) => clock.currentTimeMillis)
        return yield* enqueue({
          id,
          spec: result.spec,
          posts: best.draft.posts,
          at: toIso(instant),
          status: "pending",
          createdAt: toIso(nowMillis),
          postedIds: []
        })
      }).pipe(Effect.mapError(toFlowError("schedule"))),
    options
  ),
  PublishAction.toLayer(
    ({ post }) =>
      Effect.gen(function*() {
        const poster = yield* Poster
        const outcome = yield* Effect.result(poster.post(post.posts))
        if (outcome._tag === "Success") {
          const posted: typeof Posted.Type = outcome.success
          return yield* update({ ...post, status: "posted", postedIds: posted.ids })
        }
        yield* update({ ...post, status: "failed", error: describe(outcome.failure) })
        return yield* new FlowError({ stage: "publish", reason: describe(outcome.failure) })
      }).pipe(Effect.mapError(toFlowError("publish"))),
    options
  )
)

const engine = Layer.provideMerge(FlowEngine.layerMemory, NodeHost.NodeCrypto.layer)

/**
 * In-memory Smithers engines with the implementations wired for each flow.
 * Provide the runtime services (`Grok`, `ScheduleStore`, `Poster`) underneath.
 */
export const composeRuntime = Interpreter.layerWithImplementations(ComposeFlow, implementations).pipe(Layer.provideMerge(engine))
export const scheduleRuntime = Interpreter.layerWithImplementations(ScheduleFlow, implementations).pipe(Layer.provideMerge(engine))
export const publishDueRuntime = Interpreter.layerWithImplementations(PublishDueFlow, implementations).pipe(Layer.provideMerge(engine))
