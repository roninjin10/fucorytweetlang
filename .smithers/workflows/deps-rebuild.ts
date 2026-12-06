import { Flow } from "@smthrs/flow"
import { Node } from "@smthrs/plan"
import { CiJob } from "@smthrs/sandbox"
import { Schema } from "effect"

const upstreamVersions = CiJob.make("check-vibelang-smthrs-versions", {
  steps: [
    {
      name: "report-upstream-versions",
      run: [
        "for pkg in vibelang vibelang-runtime vibelang-vite @smthrs/engine @smthrs/flows @smthrs/plan @smthrs/platform-node; do",
        "  latest=$(npm view \"$pkg\" dist-tags.latest 2>/dev/null || echo unavailable);",
        "  echo \"$pkg -> latest=$latest\";",
        "done",
      ].join("\n"),
      timeoutSeconds: 120,
    },
  ],
})

const rebuildAndVerify = CiJob.make("rebuild-and-verify", {
  steps: [
    {
      name: "frozen-install",
      run: "bun install --frozen-lockfile",
      timeoutSeconds: 300,
    },
    {
      name: "format-and-lint-check",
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
      name: "examples",
      run: "bun run examples",
      timeoutSeconds: 300,
    },
    {
      name: "cli-smoke",
      run: "node bin/fucorytweetlang.mjs draft --help >/dev/null",
      timeoutSeconds: 60,
    },
  ],
})

export default Flow.make("deps-rebuild", {
  description: "Daily fucorytweetlang deps-rebuild: checks vibelang/@smthrs/* npm versions and verifies format, build, check, test, examples, and CLI.",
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
    upstreamVersions: CiJob.Result,
    rebuildAndVerify: CiJob.Result,
  }),
  body: (run) =>
    Node.all({
      upstreamVersions: upstreamVersions.call(run),
      rebuildAndVerify: rebuildAndVerify.call(run),
    }),
})
