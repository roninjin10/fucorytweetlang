import { Flow } from "@smthrs/flow"
import { Node } from "@smthrs/plan"
import { CiJob } from "@smthrs/sandbox"
import { Schema } from "effect"

const promptCheck = CiJob.make("gardening-prompt", {
  steps: [
    {
      name: "verify-prompt",
      run: "test -s .smithers/prompts/gardening.md && head -n 5 .smithers/prompts/gardening.md",
    },
  ],
})

const checkBuildTestExamples = CiJob.make("check-build-test-examples", {
  steps: [
    {
      name: "install",
      run: "bun install --frozen-lockfile",
      timeoutSeconds: 300,
    },
    {
      name: "check-format-and-lint",
      run: "bun run check",
      timeoutSeconds: 300,
    },
    {
      name: "build",
      run: "bun run build",
      timeoutSeconds: 300,
    },
    {
      name: "test",
      run: "bun run test",
      timeoutSeconds: 300,
    },
    {
      name: "fuzz",
      run: "bun run test:fuzz",
      timeoutSeconds: 300,
    },
    {
      name: "bench-smoke",
      run: "bun run bench -- --smoke",
      timeoutSeconds: 180,
    },
    {
      name: "examples",
      run: "bun run examples",
      timeoutSeconds: 300,
    },
  ],
})

export default Flow.make("gardening", {
  description: "Daily fucorytweetlang gardening: prompt verification, format/lint check, build, unit tests, and example compilation.",
  capabilities: ["sandbox:job"],
  modelInvocable: true,
  payload: {
    run: Schema.String,
    repo: Schema.String,
    sha: Schema.String,
    ref: Schema.String,
    event: Schema.String,
  },
  success: Schema.Struct({
    promptCheck: CiJob.Result,
    checkBuildTestExamples: CiJob.Result,
  }),
  body: (run) =>
    Node.all({
      promptCheck: promptCheck.call(run),
      checkBuildTestExamples: checkBuildTestExamples.call(run),
    }),
})
