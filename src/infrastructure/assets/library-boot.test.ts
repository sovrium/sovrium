/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The installable library is NOT on the boot path (ADR-035 A1.2).
 *
 * `src/library/` grows with every entry, and only two callers may reach it —
 * the `library` commands and the docs renderer — each through an `await
 * import()` inside the handler that needs it. `src/cli/index.ts` imports both
 * command modules EAGERLY, so a static value import of the catalogue anywhere
 * down either chain would load every entry on every `sovrium start`. Both
 * spellings typecheck and lint clean, and the boundary rules cannot tell them
 * apart, because `boundaries/dependencies` reports `import()` exactly like a
 * static import. This probe is the only thing that measures the difference.
 *
 * The child therefore does what the CLI entry does before it dispatches —
 * imports the `library` and `docs` command modules — and then boots a real
 * server and serves a request, and counts the library modules loaded. A
 * positive control then loads the catalogue for real and counts again: a
 * matcher that saw nothing would otherwise read zero for the wrong reason.
 *
 * Sibling of `embedded-docs-boot.test.ts`, and skips for the same reason it
 * does where Bun exposes no `require.cache`.
 */

import { spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, test } from 'bun:test'

const LIBRARY_MODULE_RE = String.raw`[/\\]src[/\\]library[/\\]`

const SRC = `${import.meta.dir}/../..`

const PROBE_SOURCE = `
const LIBRARY_RE = new RegExp(${JSON.stringify(LIBRARY_MODULE_RE)})
if (typeof require === 'undefined' || typeof require.cache !== 'object') {
  console.log(JSON.stringify({ skipped: true }))
  process.exit(0)
}
const count = () => Object.keys(require.cache).filter((k) => LIBRARY_RE.test(k)).length
await import(${JSON.stringify(`${SRC}/cli/commands/library.ts`)})
await import(${JSON.stringify(`${SRC}/cli/commands/docs.ts`)})
const app = {
  name: 'library-boot-probe',
  pages: [
    {
      name: 'home',
      path: '/',
      meta: { title: 'Probe' },
      components: [{ type: 'text', element: 'p', content: 'probe' }],
    },
  ],
}
const mod = await import(${JSON.stringify(`${SRC}/index.ts`)})
const server = await mod.start(app, { port: 0 })
await fetch(server.url).catch(() => {})
const loaded = count()
await server.stop()
// Positive control: prove the matcher can see the library at all.
const catalogue = await import(${JSON.stringify(`${SRC}/library/manifest/catalogue.ts`)})
await catalogue.loadCatalogue()
const afterControl = count()
// Second control: the generated operation sets. Their loader embeds one gzipped
// file per provider, so it is a SECOND path into the tree that must stay off
// the boot path too, and the matcher must be able to see it.
const operations = await import(${JSON.stringify(`${SRC}/library/manifest/operations.ts`)})
const set = await operations.loadOperationSet(operations.OPERATION_PROVIDERS[0])
console.log(JSON.stringify({ skipped: false, loaded, afterControl, afterOperations: count(), setOperations: set?.operations.length ?? 0 }))
process.exit(0)
`

describe('the library is off the boot path', () => {
  test('Given the CLI command modules loaded and a plain app booted Then no library module is loaded', () => {
    // A fresh data dir per run: a shared, persistent one keeps whatever schema an
    // earlier (possibly unreleased) build migrated it to, and the boot then fails on
    // that stale database rather than on the invariant this test measures.
    const scratch = mkdtempSync(join(tmpdir(), 'sovrium-library-boot-probe-'))
    const probe = spawnSync(process.execPath, ['--eval', PROBE_SOURCE], {
      encoding: 'utf8',
      timeout: 60_000,
      cwd: `${SRC}/..`,
      env: {
        ...process.env,
        DATABASE_URL: undefined,
        SOVRIUM_ENCRYPTION_KEY: 'library-boot-probe-key-0123456789abcd',
        SOVRIUM_DATA_DIR: scratch,
        SOVRIUM_LOCK_DIR: scratch,
      } as NodeJS.ProcessEnv,
    })
    rmSync(scratch, { recursive: true, force: true })

    const line = (probe.stdout ?? '')
      .split('\n')
      .reverse()
      .find((l) => l.trim().startsWith('{'))

    expect(line, `probe produced no JSON. stderr:\n${probe.stderr}`).toBeDefined()

    const result = JSON.parse(line as string) as {
      readonly skipped: boolean
      readonly loaded?: number
      readonly afterControl?: number
      readonly afterOperations?: number
      readonly setOperations?: number
    }

    if (result.skipped) return

    expect(result.afterControl).toBeGreaterThan(0)
    expect(result.afterOperations).toBeGreaterThan(result.afterControl ?? 0)
    expect(result.setOperations).toBeGreaterThan(0)
    expect(result.loaded).toBe(0)
  }, 70_000)
})
