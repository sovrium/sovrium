/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The Agent Skills are NOT on the boot path, and NOT on the MCP server's
 * start-up path either (ADR-035 A2).
 *
 * Two probes, because two entry points can regress independently:
 *
 * 1. `sovrium start` — booting a plain app and serving one request must load
 *    neither the skills payload nor anything under `src/skills/`. No request
 *    needs a skill.
 * 2. `sovrium mcp` — a top-level import of `src/cli/commands/mcp.ts` must not
 *    load them either. The MCP server serves the skills as prompts, and the
 *    one line that would break this is a STATIC import of the loader at the
 *    top of that module instead of an `await import()` inside the prompts
 *    handler. Both spellings typecheck, lint and work; only a measurement
 *    tells them apart, and every MCP session would otherwise pay for a
 *    payload most sessions never ask for.
 *
 * The method is `embedded-docs-boot.test.ts`'s: a child process (the parent
 * `bun test` registry is already warm), counting `require.cache` keys, with a
 * POSITIVE CONTROL that imports the loader directly so a broken matcher cannot
 * read as a clean boot. Skips where `require.cache` is unavailable.
 */

import { spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, test } from 'bun:test'

/** Module paths that mean the skills were loaded: the payload, the loader, or a skill file. */
const SKILLS_MODULE_RE = String.raw`(?:embedded-skills|[/\\]src[/\\]skills[/\\])`

const PRELUDE = `
const SKILLS_RE = new RegExp(${JSON.stringify(SKILLS_MODULE_RE)})
if (typeof require === 'undefined' || typeof require.cache !== 'object') {
  console.log(JSON.stringify({ skipped: true }))
  process.exit(0)
}
const count = () => Object.keys(require.cache).filter((k) => SKILLS_RE.test(k)).length
const control = async () => {
  await import(${JSON.stringify(`${import.meta.dir}/embedded-skills.ts`)})
  return count()
}
`

const BOOT_PROBE = `${PRELUDE}
const app = {
  name: 'skills-boot-probe',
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
await fetch(server.url).catch(() => {})
const loaded = count()
await server.stop()
console.log(JSON.stringify({ skipped: false, loaded, afterControl: await control() }))
process.exit(0)
`

const MCP_PROBE = `${PRELUDE}
await import(${JSON.stringify(`${import.meta.dir}/../../cli/commands/mcp.ts`)})
const loaded = count()
console.log(JSON.stringify({ skipped: false, loaded, afterControl: await control() }))
process.exit(0)
`

interface ProbeResult {
  readonly skipped: boolean
  readonly loaded?: number
  readonly afterControl?: number
}

const runProbe = (source: string, label: string): ProbeResult => {
  // A fresh data dir per run: a shared, persistent one keeps whatever schema an
  // earlier (possibly unreleased) build migrated it to, and the boot then fails on
  // that stale database rather than on the invariant this test measures.
  const scratch = mkdtempSync(join(tmpdir(), `sovrium-skills-boot-probe-${label}-`))
  const probe = spawnSync(process.execPath, ['--eval', source], {
    encoding: 'utf8',
    timeout: 60_000,
    cwd: `${import.meta.dir}/../../..`,
    env: {
      ...process.env,
      DATABASE_URL: undefined,
      SOVRIUM_ENCRYPTION_KEY: 'skills-boot-probe-key-0123456789abcdef',
      SOVRIUM_DATA_DIR: scratch,
      SOVRIUM_LOCK_DIR: scratch,
    } as NodeJS.ProcessEnv,
  })
  rmSync(scratch, { recursive: true, force: true })
  const line = (probe.stdout ?? '')
    .split('\n')
    .reverse()
    .find((l) => l.trim().startsWith('{'))
  // A probe that could not run is a test-infrastructure failure, not a pass.
  expect(line, `${label} probe produced no JSON. stderr:\n${probe.stderr}`).toBeDefined()
  return JSON.parse(line as string) as ProbeResult
}

describe('the Agent Skills are off the boot path', () => {
  test('Given a plain app When the server boots Then no skills module is loaded', () => {
    const result = runProbe(BOOT_PROBE, 'boot')
    if (result.skipped) return
    expect(result.afterControl).toBeGreaterThan(0)
    expect(result.loaded).toBe(0)
  }, 70_000)

  test('Given the MCP command module When it is imported Then no skills module is loaded', () => {
    const result = runProbe(MCP_PROBE, 'mcp')
    if (result.skipped) return
    expect(result.afterControl).toBeGreaterThan(0)
    expect(result.loaded).toBe(0)
  }, 70_000)
})
