/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * `reuseIfSame`: when a `startServerWithSchema` call may hand back the server
 * that is already running instead of booting an identical one.
 *
 * Folded `@regression` tests call `startServerWithSchema` once per step, very often
 * with the same config. Each one costs a full boot (over a second spawned from source)
 * and buys nothing the step can observe — the database is shared across calls in a test
 * either way.
 *
 * It is OPT-IN, per call, and never the default, because one class of step
 * cannot tolerate it: a step whose subject IS the restart (persistence across a
 * reboot, boot-time catch-up, a migration, a scheduler re-arming, an in-memory
 * counter that must start at zero). Reusing there turns the step into a no-op
 * that passes. Rule: **restart or boot-time behaviour under test, never reuse.**
 *
 * Kept pure and separate from the fixture so the key and the refusal reasons
 * are pinned by `server-reuse.test.ts` instead of by reading the fixture.
 */

/** What one successful boot looked like, kept by the fixture between calls. */
export interface BootRecord {
  readonly key: string
  /**
   * The mutation marker. Set when the server this record describes can no
   * longer be assumed to be the one a fresh identical boot would produce: its
   * process exited, or it was stopped by `stopPreviousFirst`.
   */
  readonly invalidated: boolean
}

/** Options that change what `startServerWithSchema` does but not WHAT it boots. */
const NOT_PART_OF_THE_KEY = new Set(['reuseIfSame'])

/**
 * JSON with object keys sorted at every depth, so two option bags written in a
 * different order produce one key. `undefined` members are dropped, exactly as
 * `JSON.stringify` drops them, so `{ env: undefined }` equals `{}`.
 */
const canonical = (value: unknown): unknown => {
  if (Array.isArray(value)) return value.map(canonical)
  if (value !== null && typeof value === 'object') {
    return Object.fromEntries(
      Object.keys(value)
        .toSorted()
        .flatMap((key) => {
          const member = (value as Record<string, unknown>)[key]
          return member === undefined ? [] : [[key, canonical(member)]]
        })
    )
  }
  return value
}

/**
 * The identity of a boot: the serialised schema, every option except
 * `reuseIfSame` itself, and the runtime that would run it (`inprocess`, or the
 * spawned argv prefix). Two calls with equal keys would boot the same server.
 */
export function serverReuseKey(input: {
  readonly schema: unknown
  readonly options: Readonly<Record<string, unknown>> | undefined
  readonly runtime: string
}): string {
  const options = Object.fromEntries(
    Object.entries(input.options ?? {}).filter(([key]) => !NOT_PART_OF_THE_KEY.has(key))
  )
  return JSON.stringify(canonical({ schema: input.schema, options, runtime: input.runtime }))
}

/**
 * Why `reuseIfSame` was set yet this call boots anyway, or `undefined` when it
 * may reuse. The reason is recorded as a test annotation, so a step that never
 * reuses is visible rather than silently paying the boot it asked to skip.
 */
export function reuseRefusal(previous: BootRecord | undefined, key: string): string | undefined {
  if (previous === undefined) return 'no server is running in this test yet'
  if (previous.invalidated) return 'the running server exited or was stopped since its boot'
  if (previous.key !== key) return 'the schema, options or runtime differ from the running server'
  return undefined
}

/**
 * `reuseIfSame` contradicts the two options that exist to force a real boot.
 * Throwing beats picking a winner: either reading is a silent surprise.
 */
export function assertReuseCompatible(
  options: { readonly freshDatabase?: boolean; readonly stopPreviousFirst?: boolean } | undefined
): void {
  const conflicting = [
    ...(options?.freshDatabase ? ['freshDatabase'] : []),
    ...(options?.stopPreviousFirst ? ['stopPreviousFirst'] : []),
  ]
  if (conflicting.length > 0) {
    throw new Error(
      `reuseIfSame cannot be combined with ${conflicting.join(' or ')}: that option exists to ` +
        'force a real boot. Drop reuseIfSame from this call.'
    )
  }
}
