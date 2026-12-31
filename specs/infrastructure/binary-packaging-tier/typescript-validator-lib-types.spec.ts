/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { join } from 'node:path'
import { test, expect } from '@playwright/test'
import { requireExecutableBinary, spawnBinaryInTempDir } from '@/specs/fixtures/cli'

/**
 * E2E Tests for Binary Packaging Tier — TypeScript validator standard-library reachability (@packaging)
 *
 * Source: docs/user-stories/as-developer/infrastructure/binary-packaging-tier.md
 * US: US-INFRASTRUCTURE-BINARY-PACKAGING-TIER-005
 *
 * Why this story lives in the @packaging tier rather than under
 * specs/automations/actions/code.spec.ts:
 *
 *   What this story locks is unobservable from source. From `bun run start` the in-process
 *   TypeScript CompilerHost reads `lib.es5.d.ts` and its siblings off
 *   `node_modules/typescript/lib/` on disk — every automation that mentions `Record<K, V>` or
 *   `Partial<T>` validates cleanly. The compiled standalone binary does NOT ship `node_modules/`,
 *   so it has to embed the `lib.*.d.ts` files: without them its CompilerHost cannot resolve any
 *   standard-library generic, and an automation referencing `Record<string, unknown>` throws
 *   `TSValidationError: Cannot find name 'Record'` at boot.
 *
 *   To make that observable, each row in this file exercises the compiled binary in a fresh
 *   `mkdtemp` cwd via `spawnBinaryInTempDir` — the same harness CLI-PACKAGING-RUNTIME-007..009 use
 *   to prove the clean-cwd contract. The binary must accept an `app.yaml` whose `runTypescript`
 *   action body references the relevant standard-library generic and bind its HTTP listener within
 *   the timeout. If the matching `lib.*.d.ts` is not embedded, `sovrium start` exits 1 with the
 *   TSValidationError before the listener binds and the URL probe fails.
 *
 *   Source-mode sibling assertions for the `Record` + `Partial`/`Pick`/`Omit` cluster live in
 *   specs/automations/actions/code.spec.ts under APP-AUTOMATION-ACTION-CODE-LIB-001..002. Both rest
 *   on the `lib.*.d.ts` corpus embedded into the binary's CompilerHost `readFile` path
 *   (`buildVirtualHost` in `src/infrastructure/automations/typescript-validator/layer.ts`).
 */

const PROJECT_ROOT = process.cwd()
const BINARY_NAME = 'sovrium'
const BINARY_PATH = join(PROJECT_ROOT, BINARY_NAME)

/**
 * Hard-fail when the guaranteed-built binary is absent; return false (→ skip)
 * only on a host that cannot execute it (e.g. unsigned Mach-O on macOS 26.x).
 */
async function binaryRunnable(): Promise<boolean> {
  return requireExecutableBinary(BINARY_PATH)
}

/**
 * Build an `app.yaml` whose `runTypescript` action's `execute()` body
 * exercises a specific standard-library generic. The shared shape keeps
 * the harness assertions identical across rows — only the body changes.
 *
 * `name:` is required so the app boots with a slug. `auth` is omitted
 * (no `/api/auth/*` routes needed). Each automation exposes a POST
 * webhook so the test can probe the bound listener after `sovrium start`
 * advertises its URL.
 */
function buildAppYaml(automationName: string, executeBody: string): string {
  // The body is indented by 12 spaces because YAML block scalars under a
  // `code: |` key keep the relative indentation of the first non-empty
  // line as the baseline. The indentation here matches the existing
  // CLI-PACKAGING-RUNTIME-* fixtures.
  const indentedBody = executeBody
    .split('\n')
    .map((line) => `            ${line}`)
    .join('\n')
  return [
    `name: lib-${automationName}-binary-app`,
    'automations:',
    `  - name: ${automationName}`,
    '    trigger:',
    '      type: webhook',
    '      method: POST',
    '    actions:',
    '      - name: run',
    '        type: code',
    '        operator: runTypescript',
    '        props:',
    '          code: |',
    indentedBody,
    '',
  ].join('\n')
}

/**
 * An execute() body whose return type is `Promise<Record<string, unknown>>`
 * AND whose local variable is typed as `Record<string, unknown>`. Both
 * annotations require `lib.es5.d.ts` to be embedded and resolvable from the
 * binary's CompilerHost.
 */
const APP_YAML_RECORD = buildAppYaml(
  'use-record',
  [
    'async function execute(context: CodeContext): Promise<Record<string, unknown>> {',
    '  const out: Record<string, unknown> = { ok: true }',
    '  return out',
    '}',
  ].join('\n')
)

/**
 * Promise<T> as an explicit return-type annotation — the second-most-
 * common user idiom after Record. Requires lib.es2015.promise.d.ts.
 */
const APP_YAML_PROMISE = buildAppYaml(
  'use-promise',
  [
    'async function execute(context: CodeContext): Promise<{ doubled: number }> {',
    '  const n = 21',
    '  return { doubled: n * 2 }',
    '}',
  ].join('\n')
)

/**
 * Map<K, V> and Set<T> as annotated locals — requires
 * lib.es2015.collection.d.ts. If the embedded lib corpus only ships
 * lib.es5 the generics resolve to `any` and these annotations fail.
 */
const APP_YAML_COLLECTIONS = buildAppYaml(
  'use-collections',
  [
    'async function execute(context: CodeContext) {',
    '  const m: Map<string, number> = new Map([["a", 1], ["b", 2]])',
    '  const s: Set<string> = new Set(["x", "y", "z"])',
    '  return { mapSize: m.size, setSize: s.size }',
    '}',
  ].join('\n')
)

test.describe('US-INFRASTRUCTURE-BINARY-PACKAGING-TIER-005: TypeScript validator lib types @packaging', () => {
  test(
    'CLI-PACKAGING-TS-VALIDATOR-LIB-001: compiled binary in a clean temp dir accepts an app.yaml whose runTypescript body references Record<string, unknown>',
    { tag: ['@spec', '@domain:packaging'] },
    async () => {
      test.setTimeout(60_000)

      // GIVEN: A fresh temp dir containing only an `app.yaml` whose
      // runTypescript action body uses the `Record<string, unknown>`
      // standard-library generic. The cwd has no `node_modules/` —
      // the binary cannot fall back to disk-resident lib.*.d.ts files.
      if (!(await binaryRunnable())) {
        test.skip()
        return
      }

      const result = await spawnBinaryInTempDir(BINARY_PATH, ['start', 'app.yaml'], {
        files: { 'app.yaml': APP_YAML_RECORD },
        waitForServer: true,
        timeoutMs: 60_000,
      })

      try {
        // WHEN: The binary tries to validate the body and bind its listener
        // THEN: The startup URL is advertised — proving:
        //   1. The validator did NOT throw `TSValidationError: Cannot find
        //      name 'Record'` (which would have killed the process before
        //      `spawnBinaryInTempDir` saw the URL).
        //   2. The embedded `lib.*.d.ts` corpus is wired into the binary's
        //      CompilerHost (the only way `Record<K, V>` can resolve
        //      with no `node_modules/typescript/lib/` on disk).
        expect(result.url).toBeDefined()

        // And a downstream sanity probe — the listener really answers requests, so
        // this is not a half-bound process.
        const response = await fetch(`${result.url as string}/api/automations/use-record/webhook`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: '{}',
        })
        expect(response.status).toBeGreaterThanOrEqual(200)
        expect(response.status).toBeLessThan(500)
      } finally {
        await result.cleanup()
      }
    }
  )

  test(
    'CLI-PACKAGING-TS-VALIDATOR-LIB-002: compiled binary accepts an app.yaml whose runTypescript body uses Promise<T> as an explicit return-type annotation',
    { tag: ['@spec', '@domain:packaging'] },
    async () => {
      test.setTimeout(60_000)

      // GIVEN: A clean-cwd binary spawn against an app.yaml whose body
      // declares its return type as `Promise<{ doubled: number }>` — the
      // identifier `Promise` lives in lib.es2015.promise.d.ts and MUST
      // resolve through the embedded lib corpus.
      if (!(await binaryRunnable())) {
        test.skip()
        return
      }

      const result = await spawnBinaryInTempDir(BINARY_PATH, ['start', 'app.yaml'], {
        files: { 'app.yaml': APP_YAML_PROMISE },
        waitForServer: true,
        timeoutMs: 60_000,
      })

      try {
        // WHEN: The binary tries to validate the body and bind its listener
        // THEN: The URL is advertised AND the listener answers — proving
        // lib.es2015.promise.d.ts is reachable from the embedded corpus.
        expect(result.url).toBeDefined()
        const response = await fetch(
          `${result.url as string}/api/automations/use-promise/webhook`,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: '{}',
          }
        )
        expect(response.status).toBeGreaterThanOrEqual(200)
        expect(response.status).toBeLessThan(500)
      } finally {
        await result.cleanup()
      }
    }
  )

  test(
    'CLI-PACKAGING-TS-VALIDATOR-LIB-003: compiled binary accepts an app.yaml whose runTypescript body constructs and annotates Map<K, V> and Set<T>',
    { tag: ['@spec', '@domain:packaging'] },
    async () => {
      test.setTimeout(60_000)

      // GIVEN: A clean-cwd binary spawn against an app.yaml whose body
      // declares two locals as `Map<string, number>` and `Set<string>` —
      // both identifiers live in lib.es2015.collection.d.ts. If the
      // embedded corpus ships only lib.es5, the generic versions of
      // these constructors resolve to `any` and the explicit type
      // annotations on the locals are flagged as `Cannot find name`.
      if (!(await binaryRunnable())) {
        test.skip()
        return
      }

      const result = await spawnBinaryInTempDir(BINARY_PATH, ['start', 'app.yaml'], {
        files: { 'app.yaml': APP_YAML_COLLECTIONS },
        waitForServer: true,
        timeoutMs: 60_000,
      })

      try {
        // WHEN: The binary tries to validate the body and bind its listener
        // THEN: The URL is advertised AND the listener answers — proving
        // lib.es2015.collection.d.ts is reachable from the embedded corpus.
        expect(result.url).toBeDefined()
        const response = await fetch(
          `${result.url as string}/api/automations/use-collections/webhook`,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: '{}',
          }
        )
        expect(response.status).toBeGreaterThanOrEqual(200)
        expect(response.status).toBeLessThan(500)
      } finally {
        await result.cleanup()
      }
    }
  )

  test(
    'CLI-PACKAGING-TS-VALIDATOR-LIB-REGRESSION: full binary-mode standard-library reachability workflow @packaging',
    { tag: ['@regression', '@domain:packaging'] },
    async () => {
      test.setTimeout(180_000)

      // GIVEN/WHEN/THEN: Re-runs each @spec body as a test.step so the packaging
      // gate exercises the whole lib-reachability contract in one CI run.
      if (!(await binaryRunnable())) {
        test.skip()
        return
      }

      await test.step('CLI-PACKAGING-TS-VALIDATOR-LIB-001: binary boots with Record<K, V> in execute() body', async () => {
        const result = await spawnBinaryInTempDir(BINARY_PATH, ['start', 'app.yaml'], {
          files: { 'app.yaml': APP_YAML_RECORD },
          waitForServer: true,
          timeoutMs: 60_000,
        })
        try {
          expect(result.url).toBeDefined()
          const response = await fetch(
            `${result.url as string}/api/automations/use-record/webhook`,
            {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: '{}',
            }
          )
          expect(response.status).toBeGreaterThanOrEqual(200)
          expect(response.status).toBeLessThan(500)
        } finally {
          await result.cleanup()
        }
      })

      await test.step('CLI-PACKAGING-TS-VALIDATOR-LIB-002: binary boots with Promise<T> return annotation in execute() body', async () => {
        const result = await spawnBinaryInTempDir(BINARY_PATH, ['start', 'app.yaml'], {
          files: { 'app.yaml': APP_YAML_PROMISE },
          waitForServer: true,
          timeoutMs: 60_000,
        })
        try {
          expect(result.url).toBeDefined()
          const response = await fetch(
            `${result.url as string}/api/automations/use-promise/webhook`,
            {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: '{}',
            }
          )
          expect(response.status).toBeGreaterThanOrEqual(200)
          expect(response.status).toBeLessThan(500)
        } finally {
          await result.cleanup()
        }
      })

      await test.step('CLI-PACKAGING-TS-VALIDATOR-LIB-003: binary boots with Map<K,V> and Set<T> annotated locals in execute() body', async () => {
        const result = await spawnBinaryInTempDir(BINARY_PATH, ['start', 'app.yaml'], {
          files: { 'app.yaml': APP_YAML_COLLECTIONS },
          waitForServer: true,
          timeoutMs: 60_000,
        })
        try {
          expect(result.url).toBeDefined()
          const response = await fetch(
            `${result.url as string}/api/automations/use-collections/webhook`,
            {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: '{}',
            }
          )
          expect(response.status).toBeGreaterThanOrEqual(200)
          expect(response.status).toBeLessThan(500)
        } finally {
          await result.cleanup()
        }
      })
    }
  )
})
