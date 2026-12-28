import { readFileSync } from "node:fs"
import { expect, it } from "vitest"

it("keeps the runtime, build plugins and test adapters on matching versions", () => {
  const manifest = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"))
  const { dependencies, devDependencies, overrides, resolutions } = manifest
  // Equality alone would pass if an entire family of pins disappeared.
  expect(dependencies.vibelang).toMatch(/^\d+\.\d+\.\d+(?:-[\w.-]+)?$/)
  expect(dependencies.effect).toMatch(/^\d+\.\d+\.\d+(?:-[\w.-]+)?$/)
  expect(dependencies["vibelang-runtime"]).toBe(dependencies.vibelang)
  expect(devDependencies["vibelang-vite"]).toBe(dependencies.vibelang)
  expect(dependencies["@effect/platform-node"]).toBe(dependencies.effect)
  expect(devDependencies["@effect/vitest"]).toBe(dependencies.effect)
  for (const pins of [overrides, resolutions]) {
    expect(pins.effect).toBe(dependencies.effect)
    expect(pins["@effect/platform-node-shared"]).toBe(dependencies.effect)
  }
})
