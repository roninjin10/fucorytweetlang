// Exhaustive finite-state check of the claim, post, commit, release protocol that keeps
// a scheduled post from going out twice. `next` is the model, `explore` visits every
// reachable state, and the conformance test replays every edge on publishDue + fileStore.
//
// Bounds: 2 publishDue runs, 1 cancel, 2 due posts, 1 future post. Assumptions: a store
// call is atomic, actors share a process, an interrupted request never reached X, and
// commits succeed ("commit lost" below shows why that one matters).
import { Effect, Exit, FileSystem, Layer, Path } from "effect"
import { describe, expect, it } from "vitest"
import type { ScheduledPost } from "../src/runtime/Model.vibe"
import { publishDue } from "../src/runtime/Publish.vibe"
import { fileStore, ScheduleStore, update } from "../src/runtime/Store.vibe"
import { Poster, PostError } from "../src/runtime/X.vibe"

type Fault = "holder ignored" | "status ignored" | "early release" | "commit lost"
type Step = readonly [actor: number, outcome: string]
interface State {
  posts: Array<{ status: string; holder: number | null; sent: number }>
  // `queue` is the rest of the actor's snapshot; its head is the post in hand.
  actors: Array<{ pc: string; queue: Array<number>; aborting: boolean }>
}

const DUE = ["first", "second"]
const CANCELLER = 2
const COMMITS = ["posted", "failed", "cancelled"]
const ENDED = ["done", "aborted"]

const initial = (target: number): State => ({
  posts: DUE.map(() => ({ status: "pending", holder: null, sent: 0 })),
  actors: [0, 1, CANCELLER].map((actor) =>
    actor === CANCELLER ? { pc: "claim", queue: [target], aborting: false } : { pc: "read", queue: [], aborting: false }
  ),
})

const enabled = ({ actors }: State, fault?: Fault) =>
  actors.flatMap(({ pc }, actor): Array<Step> => {
    if (ENDED.includes(pc)) return []
    if (pc === "post") return [[actor, "posted"], [actor, "failed"], [actor, "interrupted"]]
    return fault === "commit lost" && COMMITS.includes(pc) ? [[actor, "go"], [actor, "lost"]] : [[actor, "go"]]
  })

function next(before: State, [actor, outcome]: Step, fault?: Fault): State {
  const state = structuredClone(before)
  const self = state.actors[actor]!
  const post = state.posts[self.queue[0]!]!
  const advance = (queue: Array<number>) => {
    self.queue = self.aborting ? [] : queue
    self.pc = self.aborting ? "aborted" : queue.length === 0 ? "done" : "claim"
  }
  if (self.pc === "read") {
    advance([...DUE.keys()].filter((index) => state.posts[index]!.status === "pending"))
  } else if (self.pc === "claim") {
    const free = post.holder === null || fault === "holder ignored"
    if (free && (post.status === "pending" || fault === "status ignored")) {
      post.holder = actor
      self.pc = actor === CANCELLER ? "cancelled" : "post"
    } else advance(self.queue.slice(1))
  } else if (self.pc === "post") {
    self.aborting = outcome === "interrupted"
    self.pc = self.aborting ? "release" : outcome
    if (!self.aborting) post.sent += 1
    if (fault === "early release") post.holder = null
  } else if (self.pc === "release") {
    post.holder = null
    advance(self.queue.slice(1))
  } else {
    if (outcome === "lost") self.aborting = true
    else post.status = self.pc
    self.pc = "release"
  }
  return state
}

function violations({ posts, actors }: State) {
  const ended = actors.every(({ pc }) => ENDED.includes(pc))
  const aborted = actors.some(({ pc }) => pc === "aborted")
  return posts.flatMap(({ status, holder, sent }, post) => {
    const inside = [...actors.keys()].filter((actor) =>
      actors[actor]!.queue[0] === post && actors[actor]!.pc !== "claim"
    )
    const committing = inside.some((actor) => COMMITS.includes(actors[actor]!.pc))
    const checks = {
      "sent at most once": sent <= 1,
      "one holder": inside.length <= 1 && (inside[0] ?? null) === holder,
      "status matches sent": status === "pending"
        ? sent === 0 || committing
        : sent === (status === "cancelled" ? 0 : 1),
      "nothing stranded": !ended || (holder === null && (aborted || status !== "pending")),
    }
    return Object.entries(checks).flatMap(([name, ok]) => (ok ? [] : [name]))
  })
}

// Breadth first, so every path is a shortest trace.
function explore(target: number, fault?: Fault) {
  const nodes: Array<{ state: State; path: Array<Step> }> = [{ state: initial(target), path: [] }]
  const seen = new Set([JSON.stringify(initial(target))])
  const edges: Array<{ from: State; to: State; path: Array<Step> }> = []
  for (const { state: from, path: prefix } of nodes) {
    for (const step of enabled(from, fault)) {
      const to = next(from, step, fault)
      const path = [...prefix, step]
      edges.push({ from, to, path })
      if (!seen.has(JSON.stringify(to))) nodes.push({ state: to, path })
      seen.add(JSON.stringify(to))
    }
  }
  return { nodes, edges }
}

const doubleSend = (fault?: Fault) =>
  explore(1, fault).nodes.find(({ state }) => violations(state).includes("sent at most once"))

type Store = typeof ScheduleStore.Service
const scheduled = (id: string, at: string): ScheduledPost => ({
  id,
  spec: "Spec",
  posts: [id],
  at,
  status: "pending",
  createdAt: at,
  postedIds: [],
})
// Out of order on purpose: publishDue must sort before it claims.
const QUEUE = [scheduled("future", "2999-01-01"), scheduled("second", "2020-01-02"), scheduled("first", "2020-01-01")]

const makeStore = () => {
  const files = new Map<string, string>()
  const disk = FileSystem.layerNoop({
    exists: (path) => Effect.sync(() => files.has(path)),
    makeDirectory: () => Effect.void,
    readFileString: (path) => Effect.sync(() => files.get(path)!),
    writeFileString: (path, text) => Effect.sync(() => void files.set(path, text)),
    rename: (from, to) => Effect.sync(() => void files.set(to, files.get(from)!)),
  })
  const layer = fileStore("/queue.json").pipe(Layer.provide(Layer.merge(disk, Path.layer)))
  return Effect.runPromise(Effect.provide(
    Effect.gen(function*() {
      return yield* ScheduleStore
    }),
    layer,
  ))
}

// The calls `schedule cancel` and the deck make.
const cancel = (id: string) => Effect.gen(function*() {
  const store = yield* ScheduleStore
  const claimed = yield* store.tryClaim(id)
  if (claimed !== undefined) yield* Effect.ensuring(update({ ...claimed, status: "cancelled" }), store.releaseClaim(id))
})

// Runs the actors with each service call parked until a step releases it.
async function run(store: Store, target: number, path: Array<Step>) {
  await Effect.runPromise(store.save(QUEUE))
  const slots: Array<{ at: string; go?: (outcome: string) => void }> = []
  const wake: Array<() => void> = []
  const sent: Array<string> = []
  let draining = false
  const move = (actor: number, action: () => void) => new Promise<void>((resolve) => {
    wake[actor] = resolve
    action()
  })
  const start = (actor: number) => {
    const park = (at: string, go?: (outcome: string) => void) => {
      slots[actor] = go ? { at, go } : { at }
      wake[actor]!()
    }
    const gate = <A, E>(at: string, body: (outcome: string) => Effect.Effect<A, E>) =>
      Effect.suspend(() =>
        draining
          ? body("posted")
          : Effect.flatMap(
            Effect.callback<string>((resume) => park(at, (outcome) => resume(Effect.succeed(outcome)))),
            body,
          )
      )
    const gated: Store = {
      all: () => gate("read", store.all),
      save: (posts) => gate("save", () => store.save(posts)),
      modify: (change) => gate("commit", () => store.modify(change)),
      tryClaim: (id) => gate(`claim ${id}`, () => store.tryClaim(id)),
      releaseClaim: (id) => gate(`release ${id}`, () => store.releaseClaim(id)),
    }
    const poster: typeof Poster.Service = {
      post: ([id = ""]) => gate(`post ${id}`, (outcome) => {
        if (outcome === "interrupted") return Effect.interrupt
        sent.push(id)
        return outcome === "failed"
          ? Effect.fail(new PostError({ reason: "rejected mid-thread", postedIds: [`x-${id}`] }))
          : Effect.succeed({ ids: [`x-${id}`], urls: [] })
      }),
    }
    const program: Effect.Effect<unknown, unknown, ScheduleStore | Poster> = actor === CANCELLER
      ? cancel(DUE[target]!)
      : publishDue()
    void Effect.runPromiseExit(
      program.pipe(Effect.provideService(ScheduleStore, gated), Effect.provideService(Poster, poster)),
    ).then((exit) => park(Exit.isSuccess(exit) ? "done" : "aborted"))
  }
  for (const actor of [0, 1, CANCELLER]) await move(actor, () => start(actor))
  for (const [actor, outcome] of path) await move(actor, () => slots[actor]!.go!(outcome))
  const posts = await Effect.runPromise(store.all())
  const seen = {
    actors: slots.map(({ at }) => at),
    posts: posts.map(({ id, status, postedIds, error }) => ({
      id,
      status,
      postedIds,
      failed: error !== undefined,
      sent: sent.filter((other) => other === id).length,
    })),
  }
  draining = true
  for (const [actor, { go }] of slots.entries()) if (go) await move(actor, () => go("posted"))
  return seen
}

// What `run` must observe in a model state.
const project = ({ actors, posts }: State) => ({
  actors: actors.map(({ pc, queue }) =>
    COMMITS.includes(pc) ? "commit" : queue.length === 0 ? pc : `${pc} ${DUE[queue[0]!]}`
  ),
  posts: QUEUE.map(({ id }) => {
    const { status, sent } = posts[DUE.indexOf(id)] ?? { status: "pending", sent: 0 }
    return {
      id,
      status,
      postedIds: status === "posted" || status === "failed" ? [`x-${id}`] : [],
      failed: status === "failed",
      sent,
    }
  }),
})

describe.each([0, 1])("Schedule claim model, cancelling due post %i", (target) => {
  const { nodes, edges } = explore(target)

  it("holds every invariant in every reachable state", () => {
    for (const { state, path } of nodes) expect(violations(state), path.join(" ")).toEqual([])
    for (const { from, to, path } of edges) {
      for (const [post, { status }] of from.posts.entries()) {
        if (status !== "pending") expect(to.posts[post]!.status, path.join(" ")).toBe(status)
      }
    }
    expect(new Set(nodes.flatMap(({ state }) => state.posts.map(({ status }) => status))).size).toBe(4)
  })

  it("matches publishDue on every edge", async () => {
    for (const { to, path } of edges) {
      expect(await run(await makeStore(), target, path), path.join(" ")).toEqual(project(to))
    }
  }, 60_000)
})

describe("Schedule claim model: invalid transitions", () => {
  it.each<Fault>(["holder ignored", "status ignored", "early release", "commit lost"])(
    "sends twice with %s",
    (fault) => {
      expect(doubleSend(fault)).toBeDefined()
      expect(doubleSend()).toBeUndefined()
    },
  )

  it("replays the counterexample on a store that ignores the holder", async () => {
    const { path } = doubleSend("holder ignored")!
    expect(path.join(" ")).toBe("0,go 0,go 0,posted 1,go 1,go 1,posted")
    const store = await makeStore()
    const tryClaim: Store["tryClaim"] = (id) =>
      Effect.map(store.all(), (posts) => posts.find((post) => post.id === id && post.status === "pending"))
    expect((await run({ ...store, tryClaim }, 1, path)).posts[2]).toMatchObject({ id: "first", sent: 2 })
    // The real store refuses the second claim, so publisher 1 moves on.
    expect((await run(await makeStore(), 1, path.slice(0, 5))).actors).toEqual([
      "commit",
      "claim second",
      "claim second",
    ])
  })
})
