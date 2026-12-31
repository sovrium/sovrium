/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { typedPassArgv } from '../lib/lint-passes'
import { parseLintArgs } from '../quality/check-lint'
import {
  type CacheContext,
  MANIFEST,
  WORKSPACE_TOKEN,
  cacheRoot,
  configHash,
  entryDir,
  keyInputs,
  policyFor,
  prune,
  restore,
  save,
} from './ci-tool-cache'

let scratch = ''

const write = (root: string, rel: string, text: string): void => {
  mkdirSync(join(root, rel, '..'), { recursive: true })
  writeFileSync(join(root, rel), text)
}

/** A workspace with the config files the key reads. */
const workspace = (name: string): string => {
  const root = join(scratch, name)
  write(root, 'package.json', JSON.stringify({ packageManager: 'bun@1.4.3' }))
  write(root, 'bun.lock', 'lock-v1')
  write(root, 'eslint.config.ts', 'export default []')
  write(root, 'eslint/rules.ts', 'export const rules = 1')
  write(root, '.prettierrc.json', '{}')
  write(root, 'tsconfig.json', '{}')
  write(root, 'tsconfig.build.json', '{}')
  return root
}

const context = (
  ws: string,
  event: string,
  ref = 'refs/heads/main'
): CacheContext & {
  readonly lines: string[]
} => {
  const lines: string[] = []
  return {
    workspace: ws,
    root: join(scratch, 'cache'),
    event,
    ref,
    log: (l) => lines.push(l),
    lines,
  }
}

beforeEach(() => {
  scratch = mkdtempSync(join(tmpdir(), 'sovrium-ci-tool-cache-'))
})

afterEach(() => {
  rmSync(scratch, { recursive: true, force: true })
})

describe('policyFor', () => {
  test('only a push to main writes back, and it restores nothing: the cold backstop', () => {
    for (const tool of ['eslint', 'tsc'] as const) {
      expect(policyFor(tool, 'push', 'refs/heads/main')).toMatchObject({
        restore: false,
        save: true,
      })
    }
    expect(policyFor('eslint', 'push', 'refs/heads/feature')).toMatchObject({
      restore: true,
      save: false,
    })
    expect(policyFor('tsc', 'pull_request', 'refs/pull/7/merge')).toMatchObject({
      restore: true,
      save: false,
    })
    expect(policyFor('eslint', 'workflow_dispatch', 'refs/heads/main')).toMatchObject({
      restore: true,
      save: false,
    })
  })

  test('the retired nightly event, like any other, reads and never writes', () => {
    expect(policyFor('eslint', 'schedule', 'refs/heads/main')).toMatchObject({
      restore: true,
      save: false,
    })
  })

  test('an unset event never writes', () => {
    expect(policyFor('eslint', '', '').save).toBe(false)
  })
})

describe('configHash', () => {
  test('is stable across workspaces holding the same config', () => {
    expect(configHash(workspace('a'))).toBe(configHash(workspace('b')))
  })

  test('changes with every input the key names', () => {
    const base = configHash(workspace('a'))
    for (const [rel, text] of [
      ['eslint/rules.ts', 'export const rules = 2'],
      ['eslint.config.ts', 'export default [1]'],
      ['.prettierrc.json', '{"semi":false}'],
      ['tsconfig.build.json', '{"x":1}'],
      ['bun.lock', 'lock-v2'],
      ['package.json', JSON.stringify({ packageManager: 'bun@1.4.4' })],
    ] as const) {
      const ws = workspace(`changed-${rel.replace(/\W/g, '_')}`)
      write(ws, rel, text)
      expect(configHash(ws)).not.toBe(base)
    }
  })

  test('a new tsconfig is an input, an unrelated file is not', () => {
    const ws = workspace('a')
    const base = configHash(ws)
    write(ws, 'src/index.ts', 'export {}')
    expect(configHash(ws)).toBe(base)
    write(ws, 'tsconfig.extra.json', '{}')
    expect(configHash(ws)).not.toBe(base)
    expect(keyInputs(ws)).toContain('tsconfig.extra.json')
  })
})

describe('restore / save round trip', () => {
  test('a main push saves with the workspace path tokenised; another workspace gets it back', () => {
    const first = workspace('ws-first')
    write(first, '.eslintcache', `[{"file":"${first}/src/a.ts","hash":"h1"}]`)
    const writer = context(first, 'push')
    expect(save(writer, 'eslint', 'abc123')).toBe('saved')

    const entry = entryDir(writer, 'eslint', configHash(first))
    const stored = readFileSync(join(entry, '.eslintcache'), 'utf8')
    expect(stored).toContain(WORKSPACE_TOKEN)
    expect(stored).not.toContain(first)
    expect(JSON.parse(readFileSync(join(entry, MANIFEST), 'utf8'))).toMatchObject({
      tool: 'eslint',
      sha: 'abc123',
      files: 1,
    })

    const second = workspace('ws-second')
    const reader = context(second, 'pull_request', 'refs/pull/1/merge')
    expect(restore(reader, 'eslint')).toBe('hit')
    expect(readFileSync(join(second, '.eslintcache'), 'utf8')).toBe(
      `[{"file":"${second}/src/a.ts","hash":"h1"}]`
    )
  })

  test('the tsc target is a directory under node_modules, and still round-trips', () => {
    const first = workspace('ws-first')
    write(first, 'node_modules/.cache/tsc/tsconfig.declaration-check.tsbuildinfo', '{"v":1}')
    write(first, 'node_modules/.cache/tsc/tsconfig.tsbuildinfo', '{"v":2}')
    expect(save(context(first, 'push'), 'tsc')).toBe('saved')

    const second = workspace('ws-second')
    expect(restore(context(second, 'workflow_dispatch'), 'tsc')).toBe('hit')
    expect(
      readFileSync(
        join(second, 'node_modules/.cache/tsc/tsconfig.declaration-check.tsbuildinfo'),
        'utf8'
      )
    ).toBe('{"v":1}')
    expect(readFileSync(join(second, 'node_modules/.cache/tsc/tsconfig.tsbuildinfo'), 'utf8')).toBe(
      '{"v":2}'
    )
  })

  test('a pull request never writes back, even with a cache in its workspace', () => {
    const ws = workspace('ws')
    write(ws, '.eslintcache', 'poison')
    const pr = context(ws, 'pull_request', 'refs/pull/9/merge')
    expect(save(pr, 'eslint')).toBe('skipped')
    expect(existsSync(join(pr.root, 'eslint'))).toBe(false)
  })

  test('a changed config misses instead of reading the old entry', () => {
    const ws = workspace('ws')
    write(ws, '.eslintcache', 'cached')
    expect(save(context(ws, 'push'), 'eslint')).toBe('saved')
    write(ws, 'eslint/rules.ts', 'export const rules = 3')
    rmSync(join(ws, '.eslintcache'))
    expect(restore(context(ws, 'workflow_dispatch'), 'eslint')).toBe('miss')
    expect(existsSync(join(ws, '.eslintcache'))).toBe(false)
  })

  test('a release push skips the restore: it lints cold, then writes back', () => {
    const ws = workspace('ws')
    write(ws, '.eslintcache', 'cached')
    expect(save(context(ws, 'push'), 'eslint')).toBe('saved')
    rmSync(join(ws, '.eslintcache'))
    expect(restore(context(ws, 'push'), 'eslint')).toBe('skipped')
    expect(existsSync(join(ws, '.eslintcache'))).toBe(false)
  })

  test('saving twice replaces the entry and leaves no staging or trash behind', () => {
    const ws = workspace('ws')
    const ctx = context(ws, 'push')
    write(ws, '.eslintcache', 'one')
    expect(save(ctx, 'eslint')).toBe('saved')
    write(ws, '.eslintcache', 'two')
    expect(save(ctx, 'eslint')).toBe('saved')
    const entry = entryDir(ctx, 'eslint', configHash(ws))
    expect(readFileSync(join(entry, '.eslintcache'), 'utf8')).toBe('two')
    expect(prune(ctx, 14)).toEqual([])
  })

  test('nothing to save is reported, not an error', () => {
    expect(save(context(workspace('ws'), 'push'), 'eslint')).toBe('empty')
  })
})

describe('prune', () => {
  test('removes entries unused for longer than the window and keeps the rest', () => {
    const ws = workspace('ws')
    const ctx = context(ws, 'push')
    write(ws, '.eslintcache', 'x')
    save(ctx, 'eslint')
    const fresh = entryDir(ctx, 'eslint', configHash(ws))
    const stale = join(ctx.root, 'tsc', 'old-key')
    mkdirSync(stale, { recursive: true })
    const old = Date.now() / 1000 - 20 * 86_400
    utimesSync(stale, old, old)
    const removed = prune(ctx, 14)
    expect(removed).toEqual(['tsc/old-key'])
    expect(existsSync(fresh)).toBe(true)
  })

  test('a restore refreshes the entry so a used key is never pruned', () => {
    const ws = workspace('ws')
    const ctx = context(ws, 'push')
    write(ws, '.eslintcache', 'x')
    save(ctx, 'eslint')
    const entry = entryDir(ctx, 'eslint', configHash(ws))
    const old = Date.now() / 1000 - 20 * 86_400
    utimesSync(entry, old, old)
    expect(restore(context(ws, 'workflow_dispatch'), 'eslint')).toBe('hit')
    expect(prune(ctx, 14)).toEqual([])
  })
})

describe('cacheRoot', () => {
  test('XDG_CACHE_HOME first, then HOME, with an explicit override above both', () => {
    expect(cacheRoot({ XDG_CACHE_HOME: '/data/runner-cache', HOME: '/h' })).toBe(
      '/data/runner-cache/sovrium-ci'
    )
    expect(cacheRoot({ XDG_CACHE_HOME: '', HOME: '/h' })).toBe('/h/.cache/sovrium-ci')
    expect(cacheRoot({ SOVRIUM_CI_CACHE_ROOT: '/x', XDG_CACHE_HOME: '/y' })).toBe('/x')
  })
})

// ---------------------------------------------------------------------------
// The Lint job's ESLint command. A flag appended to `bun run lint` once broke it:
// the script carries `--cache-strategy content`, ESLint refuses that without
// `--cache`, and it exited 2 before linting a file. These tests resolve the
// ESLint argv the job really runs, from ci.yml and package.json as committed.
// ---------------------------------------------------------------------------

const REPO = join(import.meta.dir, '..', '..')
const LAUNCH = /^\s*run: bun run (lint(?: .+)?)$/

/** The `bun run …` words the Lint job launches ESLint with. */
const launchWords = (workflow: string): readonly string[] => {
  const line = workflow.split('\n').find((l) => LAUNCH.test(l))
  if (line === undefined) throw new Error('no `run: bun run lint` step in the workflow')
  return (LAUNCH.exec(line)?.[1] ?? '').split(/\s+/).filter(Boolean)
}

/**
 * Expand `<script> extra…` through package.json until ESLint itself is reached.
 * The Lint gate's driver (ADR-159) is followed into its narrow typed ESLint
 * pass, the only pass that reads the restored cache.
 */
const eslintArgv = (
  scripts: Readonly<Record<string, string>>,
  words: readonly string[],
  depth = 0
): readonly string[] => {
  const [name, ...extra] = words
  const body = name === undefined ? undefined : scripts[name]
  if (body === undefined || depth > 5) throw new Error(`unknown package script: ${String(name)}`)
  const own = body.split(/\s+/).filter((w) => w && !/^[A-Z_]+=/.test(w))
  if (own[0] === 'bun' && own[1] === 'run' && own[2] === LINT_DRIVER) {
    const args = parseLintArgs([...own.slice(3), ...extra])
    if (typeof args === 'string') throw new TypeError(`lint driver argv: ${args}`)
    return typedPassArgv(args).slice(1)
  }
  if (own[0] === 'bun' && own[1] === 'run')
    return eslintArgv(scripts, [...own.slice(2), ...extra], depth + 1)
  if (own[0] !== 'eslint') throw new Error(`script ${name} does not run eslint: ${body}`)
  return [...own, ...extra]
}

/** The Lint gate's driver, as package.json's `lint` script names it. */
const LINT_DRIVER = 'scripts/quality/check-lint.ts'

/** ESLint's own dependency rule: --cache-location/--cache-strategy need an enabled --cache. */
const cacheFlagsParse = (argv: readonly string[]): boolean => {
  const needsCache = argv.includes('--cache-location') || argv.includes('--cache-strategy')
  const cacheOn = argv.lastIndexOf('--cache') > argv.lastIndexOf('--no-cache')
  return !needsCache || cacheOn
}

describe('Lint job ESLint command', () => {
  const workflow = readFileSync(join(REPO, '.github/workflows/ci.yml'), 'utf8')
  const { scripts } = JSON.parse(readFileSync(join(REPO, 'package.json'), 'utf8')) as {
    scripts: Record<string, string>
  }

  test('parses and writes the cache', () => {
    const argv = eslintArgv(scripts, launchWords(workflow))
    expect(cacheFlagsParse(argv)).toBe(true)
    expect(argv).toContain('--cache')
    // A warning fails through the driver's judge (`scripts/lib/lint-passes.test.ts`).
  })

  test('is one command for every event: the step has no condition', () => {
    const lines = workflow.split('\n')
    const at = lines.findIndex((l) => LAUNCH.test(l))
    expect(lines.filter((l) => LAUNCH.test(l))).toHaveLength(1)
    expect(lines[at - 1]).toMatch(/^\s*- name: Lint$/)
  })

  test('the 2026-10-17 shape — `--no-cache` appended to the cached script — is rejected', () => {
    const oldScripts = {
      lint: 'NODE_OPTIONS=--max-old-space-size=12288 eslint . --max-warnings 0 --cache --cache-location .eslintcache --cache-strategy content',
    }
    expect(cacheFlagsParse(eslintArgv(oldScripts, ['lint']))).toBe(true)
    expect(cacheFlagsParse(eslintArgv(oldScripts, ['lint', '--no-cache']))).toBe(false)
  })
})
