/**
 * The few host calls the CLI needs that no Effect service covers: spawning the
 * VibeLang compiler with inherited stdio, and locating this package on disk.
 */
import { Effect } from "effect"
import { spawn } from "node:child_process"
import { createRequire } from "node:module"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"

export class SpawnError extends Error {
  readonly _tag = "SpawnError"
  constructor(readonly command: string, message: string) {
    super(message)
  }
}

/**
 * The directory holding this package's package.json.
 *
 * @throws {never}
 */
export const packageRoot = (): string => join(dirname(fileURLToPath(import.meta.url)), "..", "..")

/** Path of the current Node installation. @throws {never} */
export const nodeBinary = (): string => process.execPath

/** Resolve a runtime dependency even when the package manager hoisted it.
 * @throws {Error} if the dependency is missing.
 */
export const dependencyRoot = (name: string): string =>
  dirname(createRequire(import.meta.url).resolve(name + "/package.json"))

/**
 * Absolute path of the `vibe` compiler binary this package depends on.
 *
 * @throws {Error} when the vibelang package cannot be resolved.
 */
export const vibeBinary = (): string => {
  const require = createRequire(import.meta.url)
  const manifestPath = require.resolve("vibelang/package.json")
  const manifest = require(manifestPath) as { bin?: Record<string, string> }
  const relative = manifest.bin?.["vibe"] ?? "bin/vibelang"
  return join(dirname(manifestPath), relative)
}

/** Runs a command with inherited stdio and resolves with its exit code. `env` is added to the current environment. */
export const runInherited = (
  command: string,
  args: ReadonlyArray<string>,
  env: Readonly<Record<string, string>> = {}
): Effect.Effect<number, SpawnError> =>
  Effect.callback<number, SpawnError>((resume) => {
    const child = spawn(command, [...args], { stdio: "inherit", env: { ...process.env, ...env } })
    child.on("error", (error) => resume(Effect.fail(new SpawnError(command, error.message))))
    child.on("exit", (code, signal) => resume(Effect.succeed(code ?? (signal ? 1 : 0))))
    return Effect.sync(() => {
      child.kill("SIGTERM")
    })
  })

/**
 * The command-line arguments after the script path.
 *
 * @throws {never}
 */
export const argv = (): ReadonlyArray<string> => process.argv.slice(2)

/** Sets the process exit code when non-zero so stdout/stderr flush and NodeRuntime finishes cleanly. */
export const exitWith = (code: number): Effect.Effect<void> =>
  Effect.sync(() => {
    if (code !== 0) process.exitCode = code
  })
