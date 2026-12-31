/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { readdirSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, test } from 'bun:test'
import { ALWAYS_ON_ASSETS } from '../drift/check-generated-assets-drift'
import { FIX_COMMAND as SCHEMA_FIX_COMMAND } from '../drift/check-schema-drift'
import { REPO_ROOT } from '../lib/drift/walk'
import {
  QUALITY_QUEUE_DIRNAME,
  acquireQualityLock,
  makeQualityLockTicket,
  parseQualityLockHolder,
  tryAcquireQualityLock,
} from '../lib/quality-lock'
import {
  conflictPlan,
  generatedFixCommand,
  mergeLockLabels,
  parseIntegrateArgs,
  parseMergeTreeConflicts,
  shellWords,
  takeMergeLock,
} from './integrate-lanes'
import type { QualityLockDeps } from '../lib/quality-lock'

describe('parseIntegrateArgs', () => {
  test('merge is a dry run until --apply', () => {
    expect(parseIntegrateArgs(['merge', 'chore/x'])).toEqual({
      kind: 'merge',
      branch: 'chore/x',
      apply: false,
      wait: false,
    })
    expect(parseIntegrateArgs(['--', 'merge', 'chore/x', '--apply'])).toEqual({
      kind: 'merge',
      branch: 'chore/x',
      apply: true,
      wait: false,
    })
    expect(parseIntegrateArgs(['merge', 'chore/x', '--apply', '--wait'])).toMatchObject({
      apply: true,
      wait: true,
    })
  })

  test('new takes a kebab slug, status takes nothing', () => {
    expect(parseIntegrateArgs(['new', 'harness', '--dry-run'])).toEqual({
      kind: 'new',
      slug: 'harness',
      dryRun: true,
    })
    expect(parseIntegrateArgs(['status'])).toEqual({ kind: 'status', dryRun: false })
    expect(typeof parseIntegrateArgs(['new', 'Bad_Slug'])).toBe('string')
  })

  test('gates takes no branch, and --wait only', () => {
    expect(parseIntegrateArgs(['gates'])).toEqual({ kind: 'gates', wait: false })
    expect(parseIntegrateArgs(['gates', '--wait'])).toEqual({ kind: 'gates', wait: true })
    expect(typeof parseIntegrateArgs(['gates', 'chore/x'])).toBe('string')
    expect(typeof parseIntegrateArgs(['gates', '--apply'])).toBe('string')
  })

  test('usage errors are strings', () => {
    expect(typeof parseIntegrateArgs([])).toBe('string')
    expect(typeof parseIntegrateArgs(['new', 'x', '--apply'])).toBe('string')
    expect(typeof parseIntegrateArgs(['merge', 'x', '--apply', '--dry-run'])).toBe('string')
    expect(typeof parseIntegrateArgs(['status', 'extra'])).toBe('string')
    // A dry run never takes the lock, so it has nothing to wait for.
    expect(parseIntegrateArgs(['merge', 'x', '--wait'])).toContain('--wait needs --apply')
    expect(typeof parseIntegrateArgs(['status', '--wait'])).toBe('string')
  })
})

describe('generatedFixCommand', () => {
  test('every Generated Assets Drift row is generated, with its own fix command', () => {
    expect(ALWAYS_ON_ASSETS.length).toBeGreaterThan(5)
    for (const asset of ALWAYS_ON_ASSETS)
      expect(generatedFixCommand(asset.file)).toBe(asset.fixCommand)
  })

  test('the payloads outside that registry name their generator', () => {
    expect(generatedFixCommand('schemas/app.json')).toContain('schema --output schemas/app.json')
    expect(generatedFixCommand('SPEC-PROGRESS.md')).toBe('bun run progress')
    expect(generatedFixCommand('src/templates/airtable/app.yaml')).toBe('bun run build:templates')
  })

  test('the split schema snapshot regenerates with the schema drift check own fix command', () => {
    const split = readdirSync(join(REPO_ROOT, 'schemas/app'))
      .filter((name) => name.endsWith('.json'))
      .map((name) => `schemas/app/${name}`)
    // A floor, so an emptied or moved directory cannot pass vacuously.
    expect(split.length).toBeGreaterThan(10)
    expect(split).toContain('schemas/app/_defs.json')
    for (const file of ['schemas/app.json', 'schemas/app.index.json', ...split])
      expect({ file, fix: generatedFixCommand(file) }).toEqual({ file, fix: SCHEMA_FIX_COMMAND })
    expect(conflictPlan(['schemas/app/tables.json', 'schemas/app.index.json']).fixCommands).toEqual(
      [SCHEMA_FIX_COMMAND]
    )
    // Only the snapshot tree: a nested path or another schema file is not this generator's.
    expect(generatedFixCommand('schemas/app/nested/x.json')).toBeUndefined()
    expect(generatedFixCommand('schemas/other.json')).toBeUndefined()
  })

  test('hand-written files are never generated', () => {
    expect(generatedFixCommand('README.md')).toBeUndefined()
    expect(generatedFixCommand('src/templates/hello-world/app.yaml')).toBeUndefined()
    expect(generatedFixCommand('scripts/dev/e2e-run.ts')).toBeUndefined()
    expect(generatedFixCommand('eslint-suppressions.json')).toBeUndefined()
  })
})

describe('conflictPlan', () => {
  test('splits generated from hand-written and dedupes the fix commands', () => {
    const plan = conflictPlan(['SPEC-PROGRESS.md', 'SPEC-WARNINGS.md', 'CLAUDE.md'])
    expect(plan.generated.map((g) => g.file)).toEqual(['SPEC-PROGRESS.md', 'SPEC-WARNINGS.md'])
    expect(plan.handWritten).toEqual(['CLAUDE.md'])
    expect(plan.fixCommands).toEqual(['bun run progress'])
  })

  test('a declared append-only log is neither generated nor plain hand-written', () => {
    const plan = conflictPlan(['docs/user-stories/decisions.md', 'CLAUDE.md'])
    expect(plan.appendOnly).toEqual(['docs/user-stories/decisions.md'])
    expect(plan.handWritten).toEqual(['CLAUDE.md'])
    expect(plan.generated).toEqual([])
  })

  test('a file with generated columns is merged on its text, then its regenerator runs', () => {
    const plan = conflictPlan(['docs/user-stories/FEATURES.md'])
    expect(plan.tables).toEqual(['docs/user-stories/FEATURES.md'])
    expect(plan.handWritten).toEqual([])
    expect(plan.fixCommands).toEqual(['bun run progress --no-error'])
  })
})

describe('parseMergeTreeConflicts', () => {
  test('reads the paths after the tree id', () => {
    expect(parseMergeTreeConflicts('3d7209e3f8fe7945c5fd3096eacff979ee1c3357\nf\ng\n')).toEqual([
      'f',
      'g',
    ])
    expect(parseMergeTreeConflicts('3d7209e3f8fe7945c5fd3096eacff979ee1c3357\n')).toEqual([])
  })
})

describe('shellWords', () => {
  test('quotes a word with a space or a quote, and nothing else', () => {
    expect(shellWords(['/bin/sh', '-c', 'bun run progress'])).toBe("/bin/sh -c 'bun run progress'")
    expect(shellWords(['git', 'commit', '-m', "it's"])).toBe("git commit -m 'it'\\''s'")
  })
})

// ─── merge --apply [--wait]: the machine lock, injected ──────────────────────

const LOCK = '/repo/.git/sovrium-quality.lock'
const QUEUE = `/repo/.git/${QUALITY_QUEUE_DIRNAME}`

/** An in-memory filesystem shared by fake processes; nothing here really waits. */
const makeWorld = () => {
  const dirs = new Set<string>()
  const files = new Map<string, string>()
  const alive = new Set<number>()
  const keep = (predicate: (path: string) => boolean): void => {
    const kept = [...files].filter(([path]) => predicate(path))
    files.clear()
    for (const [path, data] of kept) files.set(path, data)
  }
  const proc = (pid: number, command = 'bun run quality'): QualityLockDeps => ({
    mkdir: (path) => {
      if (dirs.has(path)) throw Object.assign(new Error('exists'), { code: 'EEXIST' })
      dirs.add(path)
    },
    writeFile: (path, data) => void files.set(path, data),
    readFile: (path) => files.get(path),
    removeDir: (path) => {
      const kept = [...dirs].filter((dir) => dir !== path)
      dirs.clear()
      for (const dir of kept) dirs.add(dir)
      keep((file) => !file.startsWith(`${path}/`))
    },
    ensureDir: (path) => void dirs.add(path),
    listDir: (path) =>
      [...files.keys()]
        .filter((file) => file.startsWith(`${path}/`))
        .map((file) => file.slice(path.length + 1)),
    removeFile: (path) => keep((file) => file !== path),
    ageMs: (path) => (dirs.has(path) || files.has(path) ? 0 : undefined),
    isAlive: (candidate) => alive.has(candidate),
    pid,
    worktree: `/worktree-${pid}`,
    now: () => new Date('2026-12-08T12:00:00Z'),
    command,
  })
  /** A peer gate holding the lock, as `holdMachineLock` would leave it. */
  const hold = async (pid: number) => {
    alive.add(pid)
    const attempt = await acquireQualityLock(LOCK, proc(pid), {
      wait: false,
      sleep: async () => {},
    })
    expect(attempt.kind).toBe('acquired')
  }
  /** The holder releases, as `releaseQualityLock` does, and exits. */
  const free = (pid: number): void => {
    proc(pid).removeDir(LOCK)
    const kept = [...alive].filter((candidate) => candidate !== pid)
    alive.clear()
    for (const candidate of kept) alive.add(candidate)
  }
  const holder = () => parseQualityLockHolder(files.get(`${LOCK}/holder.json`))
  const tickets = () => [...files.keys()].filter((file) => file.startsWith(`${QUEUE}/`))
  return { dirs, files, alive, proc, hold, free, holder, tickets }
}

const MERGE_PID = 500
const labels = mergeLockLabels('test/lane')

describe('takeMergeLock', () => {
  test('a free lock is taken under the merge own name, and released', async () => {
    const world = makeWorld()
    const release = await takeMergeLock(LOCK, world.proc(MERGE_PID, labels.command), {
      wait: false,
      labels,
      sleep: async () => {},
      print: () => {},
    })
    expect(typeof release).toBe('function')
    expect(world.holder()).toMatchObject({
      pid: MERGE_PID,
      command: 'bun run integrate:lanes merge test/lane',
    })
    if (typeof release === 'function') release()
    expect(world.dirs.has(LOCK)).toBe(false)
  })

  test('without --wait a held lock is a refusal naming the holder, and leaves no ticket', async () => {
    const world = makeWorld()
    await world.hold(100)
    const lines: string[] = []
    const result = await takeMergeLock(LOCK, world.proc(MERGE_PID, labels.command), {
      wait: false,
      labels,
      sleep: async () => {
        throw new Error('a refusal never sleeps')
      },
      print: (line) => void lines.push(line),
    })
    expect(result).toContain('pid 100 in /worktree-100')
    expect(result).toContain('Re-run with --wait')
    expect(world.tickets()).toEqual([])
    expect(world.holder()?.pid).toBe(100)
  })

  test('without --wait a free lock with queued --wait runs is refused: taking it would jump them', async () => {
    const world = makeWorld()
    world.alive.add(100)
    world.files.set(`${QUEUE}/${makeQualityLockTicket(new Date(0), 100).name}`, '{}\n')
    const result = await takeMergeLock(LOCK, world.proc(MERGE_PID, labels.command), {
      wait: false,
      labels,
      sleep: async () => {},
      print: () => {},
    })
    expect(result).toContain('would jump them')
    expect(world.dirs.has(LOCK)).toBe(false)
  })

  test('with --wait it queues, prints the holder ONCE across polls, and takes the lock on release', async () => {
    const world = makeWorld()
    await world.hold(100)
    const lines: string[] = []
    const sleeps = { count: 0 }
    const release = await takeMergeLock(LOCK, world.proc(MERGE_PID, labels.command), {
      wait: true,
      labels,
      // The peer gate finishes on the fourth poll; until then the merge only waits.
      sleep: async () => {
        sleeps.count += 1
        expect(world.tickets()).toHaveLength(1)
        expect(world.holder()?.pid).toBe(100)
        if (sleeps.count === 4) world.free(100)
      },
      print: (line) => void lines.push(line),
    })
    expect(sleeps.count).toBe(4)
    expect(lines).toHaveLength(1)
    expect(lines[0]).toContain('held by pid 100 in /worktree-100, started 2026-12-08T12:00:00.000Z')
    expect(world.holder()?.pid).toBe(MERGE_PID)
    expect(world.tickets()).toEqual([])
    if (typeof release === 'function') release()
  })

  test('with --wait the queue is oldest-first: a quality --wait queued earlier goes first', async () => {
    const world = makeWorld()
    await world.hold(100)
    // A peer `quality --wait` (pid 200) queued before the merge.
    world.alive.add(200)
    const earlier = makeQualityLockTicket(new Date('2026-12-08T11:00:00Z'), 200)
    world.files.set(`${QUEUE}/${earlier.name}`, '{}\n')
    const order: string[] = []
    const lines: string[] = []
    const release = await takeMergeLock(LOCK, world.proc(MERGE_PID, labels.command), {
      wait: true,
      labels,
      sleep: async () => {
        const pid = world.holder()?.pid
        // The first gate ends: the lock is free, but the older waiter is ahead.
        if (pid === 100) return world.free(100)
        if (pid === 200) return world.free(200)
        // The older waiter takes it and drops its ticket, as `waitInQueue` does.
        expect(tryAcquireQualityLock(LOCK, world.proc(200)).kind).toBe('acquired')
        world.proc(200).removeFile(`${QUEUE}/${earlier.name}`)
        order.push('quality')
        return undefined
      },
      print: (line) => void lines.push(line),
    })
    order.push('merge')
    expect(order).toEqual(['quality', 'merge'])
    // One line per holder: pid 100, the queue while it was free, pid 200.
    expect(lines.map((line) => line.match(/pid \d+|queued first/)?.[0])).toEqual([
      'pid 100',
      'queued first',
      'pid 200',
    ])
    if (typeof release === 'function') release()
  })
})
