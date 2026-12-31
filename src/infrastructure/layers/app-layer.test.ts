/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, test } from 'bun:test'
import { Context, Effect, Layer } from 'effect'
import { Auth } from '@/infrastructure/auth/better-auth/auth-service'
import { createAppLayer, runEachInLayer } from '@/infrastructure/layers/app-layer'

/**
 * `createAppLayer` composes the Auth service lazily: with no `auth:` block it
 * provides `NoAuthLayer`, and only an auth-enabled config loads the Better Auth
 * package. These tests pin both halves of that — the no-auth SHAPE (the service
 * is present and fails cleanly) and the no-auth PAYLOAD (the package is not
 * loaded at all).
 *
 * `mock.module` is deliberately not used anywhere here: it contaminates Bun's
 * process-global module cache for every subsequent test file (see
 * `@docs/infrastructure/testing/bun-test.md`). The laziness probe needs a cold
 * module registry anyway, which is exactly why it runs in a CHILD process.
 */
describe('createAppLayer', () => {
  describe('Given an app config with no `auth:` block', () => {
    test('When the layer is built Then the Auth service is provided', async () => {
      // The service must be PRESENT even with no auth config — `startServer`
      // declares `Auth` in its `R`, so an absent service would make
      // `createAppLayer`'s type conditional on the config. Yielding the tag
      // without touching a method proves it resolves.
      const program = Effect.gen(function* () {
        const auth = yield* Auth
        return typeof auth.getSession
      }).pipe(Effect.provide(createAppLayer(undefined)))

      expect(await Effect.runPromise(program)).toBe('function')
    })

    test('When `getSession` is called Then it fails with AuthError', async () => {
      const program = Effect.gen(function* () {
        const auth = yield* Auth
        return yield* auth.getSession(new Headers())
      }).pipe(Effect.provide(createAppLayer(undefined)), Effect.result)

      const result = await Effect.runPromise(program)

      expect(result._tag).toBe('Failure')
      // `AuthError` — the same error channel the real layer fails on, so a
      // caller that somehow reached this degrades identically instead of
      // crashing on `undefined`. The reason travels in `cause` (the tagged-error
      // factory's only field); the error itself has no `message` and does not
      // stringify, so assert on the field rather than on `String(...)`.
      if (result._tag === 'Failure') {
        expect(result.failure._tag).toBe('AuthError')
        expect(result.failure.cause).toContain('Auth is not configured')
      }
    })

    test('When `requireSession` is called Then it fails with AuthError', async () => {
      const program = Effect.gen(function* () {
        const auth = yield* Auth
        return yield* auth.requireSession(new Headers())
      }).pipe(Effect.provide(createAppLayer(undefined)), Effect.result)

      const result = await Effect.runPromise(program)

      expect(result._tag).toBe('Failure')
    })
  })
})

/** A one-service stand-in for the app layer, so the runner's rules run without a database. */
class Greeting extends Context.Service<Greeting, { readonly word: string }>()('Greeting') {}
const greetingLayer = () => Layer.succeed(Greeting, { word: 'hello' })
const throwingLayer = (): Layer.Layer<never> => {
  throw new Error('cannot build')
}
const failure = {
  noAuth: 'no auth',
  item: (item: string, message: string, error?: unknown) => ({ item, message, error }),
}

describe('runEachInLayer', () => {
  test('Given no layer When run Then every item fails with the no-auth message', async () => {
    const program = Effect.succeed(['unused'])

    expect(await runEachInLayer(undefined, ['a', 'b'], program, failure)).toEqual([
      { item: 'a', message: 'no auth', error: undefined },
      { item: 'b', message: 'no auth', error: undefined },
    ])
  })

  test('Given no items When run Then nothing is built and nothing is answered', async () => {
    expect(await runEachInLayer(throwingLayer, [], Effect.succeed([]), failure)).toEqual([])
  })

  test('Given a layer When the program succeeds Then its outcomes are answered', async () => {
    const program = Effect.gen(function* () {
      const { word } = yield* Greeting
      return [`${word} a`, `${word} b`]
    })

    expect(await runEachInLayer(greetingLayer, ['a', 'b'], program, failure)).toEqual([
      'hello a',
      'hello b',
    ])
  })

  test('Given a run that rejects When run Then every item fails with the error kept', async () => {
    const boom = new Error('database is down')
    const outcomes = await runEachInLayer(greetingLayer, ['a', 'b'], Effect.fail(boom), failure)

    expect(outcomes).toHaveLength(2)
    expect(outcomes.map((outcome) => (outcome as { item: string }).item)).toEqual(['a', 'b'])
    expect(outcomes.every((outcome) => (outcome as { error: unknown }).error === boom)).toBe(true)
  })

  test('Given a layer that throws while built When run Then the throw is reported per item', async () => {
    const outcomes = await runEachInLayer(throwingLayer, ['a'], Effect.succeed(['x']), failure)

    expect(outcomes).toHaveLength(1)
    expect((outcomes[0] as { message: string }).message).toContain('cannot build')
  })
})

/**
 * Match a module path belonging to the `better-auth` npm package.
 *
 * Anchored to package-manager path segments (`node_modules/`, the Bun global
 * cache) and NOT to the bare string `better-auth`: the repo contains
 * `src/infrastructure/auth/better-auth/` and a checkout's own folder may carry
 * the word, so a naive `includes('better-auth')` would match thousands of repo
 * files and make the assert below vacuous.
 */
const PACKAGE_RE = String.raw`(?:node_modules|install\/cache)\/(?:@better-auth\/[^/]+|better-auth)[@\/]`

/**
 * The laziness INVARIANT: booting a no-auth app must load zero modules of the
 * `better-auth` package — INCLUDING through the domain `ManagedRuntime`.
 *
 * That clause is what keeps this probe meaningful while requests run through
 * the domain runtime. The
 * runtime is built from `createAppServicesLayer`, whose `authLayerFor` defers the
 * package behind `Layer.unwrap` + a dynamic import; `createServer` resolves the
 * whole context at boot, so by the time `start()` returns the layer has actually
 * been constructed rather than merely described. Without that, a lazily-built
 * runtime would make this assertion pass because nothing was built, which is the
 * invariant going UNTESTED rather than the invariant holding.
 *
 * Runs in a child process because the assertion is about a COLD module
 * registry, and the parent `bun test` process has already imported half the
 * codebase. The child prints two counts so a regression is legible: a positive
 * control (a direct `import('better-auth')` must be non-zero, proving the
 * matcher works) and the measurement.
 *
 * Skips cleanly if `require.cache` is unavailable — Bun exposes no
 * `Loader.registry` (checked: `undefined`), so `require.cache` is the only
 * registry available, and a future Bun could remove it. A skip is correct
 * there: the invariant is unmeasurable, not violated.
 */
const PROBE_SOURCE = `
const PACKAGE_RE = new RegExp(${JSON.stringify(PACKAGE_RE)})
const count = () => Object.keys(require.cache).filter((k) => PACKAGE_RE.test(k)).length
if (typeof require === 'undefined' || typeof require.cache !== 'object') {
  console.log(JSON.stringify({ skipped: true }))
  process.exit(0)
}
const app = {
  name: 'lazy-auth-probe',
  pages: [
    {
      name: 'home',
      path: '/',
      meta: { title: 'Probe' },
      components: [{ type: 'text', element: 'p', content: 'probe' }],
    },
  ],
}
const mod = await import(${JSON.stringify(`${import.meta.dir}/../../index.ts`)})
const server = await mod.start(app, { port: 0 })
// Serve one real request as well as booting. \`createServer\` builds the domain
// \`ManagedRuntime\` and resolves its whole context before the socket binds, so
// the count below is taken against a runtime that is fully built AND has been
// used — not against one nobody ever forced.
await fetch(server.url).catch(() => {})
const loaded = count()
await server.stop()
// Positive control: prove the matcher can see the package at all, so a broken
// regex cannot make \`loaded === 0\` pass for the wrong reason.
await import('better-auth')
console.log(JSON.stringify({ skipped: false, loaded, afterControl: count() }))
process.exit(0)
`

describe('Better Auth lazy-load invariant', () => {
  test('Given a no-auth app When the server boots Then no better-auth module is loaded', () => {
    // A fresh data dir per run: a shared, persistent one keeps whatever schema an
    // earlier (possibly unreleased) build migrated it to, and the boot then fails on
    // that stale database rather than on the invariant this test measures.
    const scratch = mkdtempSync(join(tmpdir(), 'sovrium-lazy-auth-probe-'))
    const probe = spawnSync(process.execPath, ['--eval', PROBE_SOURCE], {
      encoding: 'utf8',
      timeout: 60_000,
      cwd: `${import.meta.dir}/../../..`,
      env: {
        ...process.env,
        // SQLite (no DATABASE_URL), a supplied key so the probe provisions
        // nothing on disk, and an isolated data dir.
        DATABASE_URL: undefined,
        SOVRIUM_ENCRYPTION_KEY: 'lazy-auth-probe-key-0123456789abcdef',
        SOVRIUM_DATA_DIR: scratch,
        SOVRIUM_LOCK_DIR: scratch,
      } as NodeJS.ProcessEnv,
    })
    rmSync(scratch, { recursive: true, force: true })

    const line = (probe.stdout ?? '')
      .split('\n')
      .reverse()
      .find((l) => l.trim().startsWith('{'))

    // A probe that could not run at all is a test-infrastructure failure, not
    // a silent pass: say so with the child's stderr attached.
    expect(line, `probe produced no JSON. stderr:\n${probe.stderr}`).toBeDefined()

    const result = JSON.parse(line as string) as {
      readonly skipped: boolean
      readonly loaded?: number
      readonly afterControl?: number
    }

    if (result.skipped) return

    // Positive control first: if this is 0 the matcher is broken and the real
    // assertion below would pass vacuously.
    expect(result.afterControl).toBeGreaterThan(0)
    expect(result.loaded).toBe(0)
  }, 70_000)
})
