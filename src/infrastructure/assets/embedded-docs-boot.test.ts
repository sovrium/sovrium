/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The manual is NOT on the boot path (ADR-035).
 *
 * `sovrium start` must load neither the fragment manifest, nor the behaviour
 * payload, nor the section manifests, nor the markdown projection. None of it
 * is needed to serve a request, and all of it is a real cost: the behaviour
 * payload grows with every article, the section manifests import the domain
 * schemas their directives expand, and the fragments are embedded files the
 * binary would otherwise map for nothing.
 *
 * ## What would break it
 *
 * The one line that would break this invariant is a STATIC import at the top of
 * `src/cli/commands/docs.ts` instead of an `await import()` inside its handler.
 * Both spellings typecheck, both lint clean, both work. The difference is
 * invisible until something measures it.
 *
 * ## Why a child process, and what the positive control is for
 *
 * The assertion is about a COLD module registry, and the parent `bun test`
 * process has already imported half the codebase. The child therefore prints
 * TWO counts: the measurement, and a positive control that imports the payload
 * directly. If the control is zero the matcher is broken and the measurement
 * would have read zero for the wrong reason — the failure mode that makes a
 * probe look like an invariant while asserting nothing.
 *
 * Skips cleanly where `require.cache` is unavailable. Bun exposes no
 * `Loader.registry`, so that is the only module registry there is, and a future
 * Bun could remove it. A skip is the honest answer there: the invariant becomes
 * unmeasurable, not false.
 */

import { spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, test } from 'bun:test'

/**
 * Module paths that mean the manual was loaded.
 *
 * Three families, because they can regress independently: the generated
 * payload, the typed manifests naming the fragments, and the projection that
 * renders them. Matching on `src/docs/` rather than on a file name is what
 * keeps a manifest added later covered without editing this list.
 */
const DOCS_MODULE_RE = String.raw`(?:embedded-docs|[/\\]src[/\\]docs[/\\]|docs-markdown)`

const PROBE_SOURCE = `
const DOCS_RE = new RegExp(${JSON.stringify(DOCS_MODULE_RE)})
if (typeof require === 'undefined' || typeof require.cache !== 'object') {
  console.log(JSON.stringify({ skipped: true }))
  process.exit(0)
}
const count = () => Object.keys(require.cache).filter((k) => DOCS_RE.test(k)).length
const app = {
  name: 'docs-boot-probe',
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
// Serve a real request as well as booting: \`createServer\` resolves the whole
// domain context before the socket binds, so a count taken against a runtime
// nobody forced would be measuring a promise rather than a program.
await fetch(server.url).catch(() => {})
const loaded = count()
await server.stop()
// Positive control: prove the matcher can see these modules at all.
await import(${JSON.stringify(`${import.meta.dir}/embedded-docs.ts`)})
console.log(JSON.stringify({ skipped: false, loaded, afterControl: count() }))
process.exit(0)
`

describe('the manual is off the boot path', () => {
  test('Given a plain app When the server boots Then no docs module is loaded', () => {
    // A fresh data dir per run: a shared, persistent one keeps whatever schema an
    // earlier (possibly unreleased) build migrated it to, and the boot then fails on
    // that stale database rather than on the invariant this test measures.
    const scratch = mkdtempSync(join(tmpdir(), 'sovrium-docs-boot-probe-'))
    const probe = spawnSync(process.execPath, ['--eval', PROBE_SOURCE], {
      encoding: 'utf8',
      timeout: 60_000,
      cwd: `${import.meta.dir}/../../..`,
      env: {
        ...process.env,
        DATABASE_URL: undefined,
        SOVRIUM_ENCRYPTION_KEY: 'docs-boot-probe-key-0123456789abcdef',
        SOVRIUM_DATA_DIR: scratch,
        SOVRIUM_LOCK_DIR: scratch,
      } as NodeJS.ProcessEnv,
    })
    rmSync(scratch, { recursive: true, force: true })

    const line = (probe.stdout ?? '')
      .split('\n')
      .reverse()
      .find((l) => l.trim().startsWith('{'))

    // A probe that could not run at all is a test-infrastructure failure, not a
    // silent pass: say so, with the child's stderr attached.
    expect(line, `probe produced no JSON. stderr:\n${probe.stderr}`).toBeDefined()

    const result = JSON.parse(line as string) as {
      readonly skipped: boolean
      readonly loaded?: number
      readonly afterControl?: number
    }

    if (result.skipped) return

    expect(result.afterControl).toBeGreaterThan(0)
    expect(result.loaded).toBe(0)
  }, 70_000)
})
