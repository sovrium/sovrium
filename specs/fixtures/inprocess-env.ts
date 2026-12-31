/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The worker's `process.env` overlays written by `serverMode: 'inprocess'`, and
 * the clean base every CLI child is built from.
 *
 * WHY --- An in-process boot cannot hand its server an environment of its own: the
 * `src/` graph reads `process.env`, so `startInProcessServer` writes the server's
 * environment onto the Playwright worker (`applyInProcessEnv`) and the fixture unwinds
 * it at teardown (`restoreInProcessEnv`). While that overlay is live, every helper that
 * spawns a CLI child from `{ ...process.env }` hands the child the IN-PROCESS server's
 * `SOVRIUM_LOCK_DIR` and `SOVRIUM_DATA_DIR` — and `startCliWithConfigFile` even honours
 * an ambient `SOVRIUM_LOCK_DIR` as an explicit choice. The child would then find the
 * in-process server's lock held and refuse with "Server already running".
 *
 * THE RULE
 * --------
 * A CLI child starts from {@link childBaseEnv}: `process.env` with every live
 * in-process overlay reverted, i.e. the environment the worker had before any
 * in-process server booted. It is a revert by snapshot, not a strip by prefix,
 * so it is exact in both directions:
 *
 * - every key an overlay wrote goes back to the worker's own value, or away if
 *   the worker had none — the lock dir, the data dir, `DATABASE_URL`,
 *   `APP_SCHEMA`, `PORT`, `AUTH_SECRET`, the SMTP/AI/storage endpoints, and any
 *   `options.env` key of the spec;
 * - every key the worker had for itself survives untouched — `PATH`, `HOME`,
 *   `TEST_PRECOMPILED_CSS_PATH` (from which each helper derives
 *   `SOVRIUM_CSS_FILE`), `SOVRIUM_E2E_BINARY`, `SOVRIUM_TAILWIND_CACHE_DIR`,
 *   `TEST_DATABASE_CONTAINER_URL`, the Chrome sandbox opt-outs. A keep-list would
 *   have to be maintained against both the overlay and the runner; the snapshot
 *   already knows which is which.
 *
 * The caller's explicit `env` still layers on top. With no in-process server live the
 * base IS `process.env`, so spawn-mode files see no change.
 *
 * PER-BOOT RESETS --------------- An overlay writes only the keys its boot carries, and
 * the fixture unwinds the overlays at TEARDOWN, not between boots. Left there, a second
 * boot in one test would inherit every key of the first that it did not name itself: a
 * test booting on MinIO and then on `useStorage: false` would keep
 * `STORAGE_PROVIDER=s3` and the S3 credentials, and silently run against the wrong
 * provider. {@link withPerBootResets} makes each boot start from the worker's baseline
 * — {@link childBaseEnv} — plus that boot's own keys: EVERY key a live overlay of this
 * test wrote ({@link liveOverlayKeys}) that this boot does not name goes back to the
 * baseline value, or away. That is what a spawned server gets, since a child process
 * inherits nothing a previous boot wrote, so the two modes agree. The reset covers
 * every key rather than a list of key families, which would only ever cover the leaks
 * already found. A key the worker set for itself, or that a spec wrote on `process.env`
 * by hand, is no overlay's and is left alone. The reset is itself recorded in the
 * boot's snapshot, so teardown still unwinds to the pristine worker.
 *
 * THE COMPILE CACHE
 * -----------------
 * The engine keys its on-disk Tailwind cache on a fingerprint it computes ONCE
 * per process (`engineCssFingerprint`), from the env of that moment
 * (`ECO_DESIGN_LAYER`, `SOVRIUM_FORCE_NATIVE_FREE_CSS`). A deployment is one
 * boot per process, so that is sound there; a Playwright worker boots many
 * servers in one process, so the fingerprint stays latched on the worker's
 * FIRST boot while a later boot compiles under another env, and the run-shared
 * cache then stores (or serves) bytes under a key that does not describe them.
 * {@link withCompileCacheGuard} turns the cache off for exactly those boots: a
 * boot whose compile-relevant env differs from the one the worker's first boot
 * latched compiles fresh and writes nothing. Every entry the cache holds is
 * then the compile its key describes.
 */

/** One overlay: each key it wrote, with the value the key had just before. */
export type EnvSnapshot = ReadonlyArray<readonly [string, string | undefined]>

/** Overlays applied and not yet restored, oldest first. */
let liveOverlays: ReadonlyArray<EnvSnapshot> = []

/**
 * Write `env` onto `process.env` and record what each key held before, so
 * {@link restoreInProcessEnv} can put the worker back. `undefined` records "this
 * key did not exist" and is deleted on restore rather than set to "undefined".
 * An `undefined` VALUE in `env` deletes the key for this boot (and is recorded
 * like any other write).
 */
export const applyInProcessEnv = (
  env: Readonly<Record<string, string | undefined>>
): EnvSnapshot => {
  const snapshot: EnvSnapshot = Object.keys(env).map((key) => [key, process.env[key]] as const)
  for (const [key, value] of Object.entries(env)) {
    if (value === undefined) {
      delete process.env[key]
    } else {
      process.env[key] = value
    }
  }
  liveOverlays = [...liveOverlays, snapshot]
  return snapshot
}

/** Undo one {@link applyInProcessEnv}. The fixture unwinds them last-first. */
export const restoreInProcessEnv = (snapshot: EnvSnapshot): void => {
  for (const [key, previous] of snapshot) {
    if (previous === undefined) {
      delete process.env[key]
    } else {
      process.env[key] = previous
    }
  }
  liveOverlays = liveOverlays.filter((overlay) => overlay !== snapshot)
}

/**
 * `env` with `overlays` reverted, newest first — the environment as it stood
 * before the oldest of them was applied. Pure: the seam the unit tests drive.
 * `undefined` values are dropped, so the result is spawn-ready.
 */
export const revertOverlays = (
  env: Readonly<Record<string, string | undefined>>,
  overlays: ReadonlyArray<EnvSnapshot>
): Record<string, string> => {
  const reverted: Record<string, string | undefined> = { ...env }
  for (const overlay of [...overlays].reverse()) {
    for (const [key, previous] of overlay) {
      reverted[key] = previous
    }
  }
  return Object.fromEntries(
    Object.entries(reverted).filter((entry): entry is [string, string] => entry[1] !== undefined)
  )
}

/**
 * The base environment for a CLI child: `process.env` minus every live
 * in-process overlay. Layer the helper's own keys and the caller's `env` on top.
 */
export const childBaseEnv = (): Record<string, string> => revertOverlays(process.env, liveOverlays)

/** Every key a live overlay wrote: what an earlier boot of this test set. */
export const liveOverlayKeys = (): readonly string[] => [
  ...new Set(liveOverlays.flatMap((overlay) => overlay.map(([key]) => key))),
]

/**
 * `env` plus, for every key of `written` that `env` does not name and whose
 * `current` value is not its `baseline` one, that key's `baseline` value —
 * `undefined` (delete) when the baseline has none. Pure: `current` is the live
 * `process.env`, `baseline` is {@link childBaseEnv}, `written` is
 * {@link liveOverlayKeys}. Keys `env` names, and keys no earlier boot wrote,
 * pass through untouched.
 */
export const withPerBootResets = (
  env: Readonly<Record<string, string>>,
  current: Readonly<Record<string, string | undefined>>,
  baseline: Readonly<Record<string, string | undefined>>,
  written: readonly string[]
): Record<string, string | undefined> => {
  const resets = written
    .filter((key) => !(key in env) && current[key] !== baseline[key])
    .map((key) => [key, baseline[key]] as const)
  return { ...Object.fromEntries(resets), ...env }
}

/**
 * The env the engine's process-wide CSS fingerprint is computed from: the
 * design-layer posture `buildSourceCSS()` reads and the compile path
 * `cssCompilePath()` reads (`src/infrastructure/css/versioned-css-path.ts`).
 * A new env read in either joins this list.
 */
export const CSS_FINGERPRINT_ENV_KEYS: readonly string[] = [
  'ECO_DESIGN_LAYER',
  'SOVRIUM_FORCE_NATIVE_FREE_CSS',
]

/** The {@link CSS_FINGERPRINT_ENV_KEYS} slice of `env`, as one comparable string. */
export const cssFingerprintEnvOf = (env: Readonly<Record<string, string | undefined>>): string =>
  JSON.stringify(CSS_FINGERPRINT_ENV_KEYS.map((key) => env[key] ?? ''))

/** {@link cssFingerprintEnvOf} at the worker's first in-process boot. */
let latchedCssFingerprintEnv: string | undefined

/**
 * `effective` plus `SOVRIUM_TAILWIND_CACHE: 'off'` when this boot's compile
 * env differs from `latched`, the one the worker's first boot fixed the
 * engine's fingerprint under (see THE COMPILE CACHE above). A boot that names
 * `SOVRIUM_TAILWIND_CACHE` itself keeps its own value. Pure: the seam the unit
 * tests drive; `effective` is the env the boot will run under, `boot` the keys
 * it writes.
 */
export const withCompileCacheGuard = (
  boot: Readonly<Record<string, string | undefined>>,
  effective: Readonly<Record<string, string | undefined>>,
  latched: string
): Record<string, string | undefined> =>
  cssFingerprintEnvOf(effective) === latched || 'SOVRIUM_TAILWIND_CACHE' in boot
    ? { ...boot }
    : { ...boot, SOVRIUM_TAILWIND_CACHE: 'off' }

/**
 * Everything an in-process boot writes onto the worker: its own `env`, the
 * per-boot resets, and the compile-cache guard. The first boot of a worker
 * latches the compile env the guard compares every later boot against.
 */
export const bootEnvOf = (
  env: Readonly<Record<string, string>>
): Record<string, string | undefined> => {
  const withResets = withPerBootResets(env, process.env, childBaseEnv(), liveOverlayKeys())
  const effective = { ...process.env, ...withResets }
  latchedCssFingerprintEnv ??= cssFingerprintEnvOf(effective)
  return withCompileCacheGuard(withResets, effective, latchedCssFingerprintEnv)
}
