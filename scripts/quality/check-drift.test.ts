/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { describe, expect, test } from 'bun:test'
import * as Duration from 'effect/Duration'
import { DEFAULT_CHECK_TIMEOUT, deadlineFor, timeoutFor } from '../lib/drift/deadlines'
import { DRIFT_GATES, DRIFT_SKIP_FLAGS } from '../lib/drift/registry-names'
import { loadReading } from '../lib/load-aware-budget'
import { IDLE_BUDGET_MS } from '../lib/quality-budgets'
import {
  KNOWN_SKIP_FLAGS,
  REGISTERED_CHECK_NAMES,
  deadlineCensus,
  runAllDrift,
  type DriftCheck,
} from './check-drift'

const ROOT = resolve(import.meta.dir, '..', '..')

/**
 * Where the Tier-1 flag paragraph lives. The root `CLAUDE.md`, loaded into
 * every session, points here.
 */
const FLAG_DOC = 'docs/architecture/claude-md/quality-pipeline.md'

/** The `--skip-*` flags spelled in the Tier-1 flag paragraph of FLAG_DOC. */
const documentedFlags = async (): Promise<ReadonlySet<string>> => {
  const doc = await Bun.file(resolve(ROOT, FLAG_DOC)).text()
  const line = doc.split('\n').find((l) => l.startsWith('**Tier 1 flags**'))
  expect(line, `${FLAG_DOC} has no "**Tier 1 flags**" paragraph to read`).toBeDefined()
  return new Set([...(line ?? '').matchAll(/`(--skip-[a-z0-9-]+)`/g)].map((m) => m[1] ?? ''))
}

/** A check that always passes, recording its name in `log` when it runs. */
const passing = (
  name: string,
  log: string[],
  skipFlag?: string,
  mutating?: boolean
): DriftCheck => ({
  name,
  skipFlag,
  mutating,
  run: () => {
    log.push(name)
    return { ok: true, report: `${name} ok` }
  },
})

// Pinned to an idle reading so a deadline assertion does not depend on how busy
// the machine running the suite is.
const BASE = { skip: new Set<string>(), skipAll: false, load: loadReading({ load1: 0, cores: 1 }) }

describe('runAllDrift', () => {
  test('--skip-drift (skipAll) runs nothing and returns []', async () => {
    const log: string[] = []
    const results = await runAllDrift({ ...BASE, skipAll: true }, [passing('A', log)])
    expect(results).toEqual([])
    expect(log).toEqual([])
  })

  test('a check whose skipFlag is in the skip set is excluded', async () => {
    const log: string[] = []
    const results = await runAllDrift({ ...BASE, skip: new Set(['--skip-a']) }, [
      passing('A', log, '--skip-a'),
      passing('B', log, '--skip-b'),
    ])
    expect(results.map((r) => r.name)).toEqual(['B'])
    expect(log).toEqual(['B'])
  })

  test('an unskippable check (no skipFlag) always runs', async () => {
    const log: string[] = []
    // Even if a flag that looks related is passed, the flagless check still runs.
    const results = await runAllDrift({ ...BASE, skip: new Set(['--skip-anything']) }, [
      passing('Unskippable', log),
    ])
    expect(results.map((r) => r.name)).toEqual(['Unskippable'])
  })

  test('aggregates ok/failed outcomes per check', async () => {
    const results = await runAllDrift(BASE, [
      { name: 'Pass', run: () => ({ ok: true, report: 'fine' }) },
      { name: 'Fail', run: () => ({ ok: false, report: '✗ stale — run the fix command' }) },
    ])
    const byName = Object.fromEntries(results.map((r) => [r.name, r]))
    expect(byName['Pass']?.ok).toBe(true)
    expect(byName['Fail']?.ok).toBe(false)
    expect(byName['Fail']?.report).toContain('run the fix command')
  })

  test('a check that throws is surfaced as a failed result, not a rejection', async () => {
    const results = await runAllDrift(BASE, [
      {
        name: 'Boom',
        run: () => {
          throw new Error('kaboom')
        },
      },
    ])
    expect(results).toHaveLength(1)
    expect(results[0]?.ok).toBe(false)
    expect(results[0]?.report).toContain('Boom threw while running')
    expect(results[0]?.report).toContain('kaboom')
  })

  test('pure-read checks run CONCURRENTLY (a barrier only both starting can release)', async () => {
    // Two checks each await a barrier that resolves only once BOTH have started.
    // If the orchestrator ran them serially, the first would wait forever for the
    // second to start → this test would time out. Completing proves concurrency.
    let started = 0
    let release!: () => void
    const barrier = new Promise<void>((r) => {
      release = r
    })
    const gated = (name: string): DriftCheck => ({
      name,
      run: async () => {
        started += 1
        if (started === 2) release()
        await barrier
        return { ok: true, report: `${name} ok` }
      },
    })

    const results = await runAllDrift(BASE, [gated('A'), gated('B')])
    expect(results.map((r) => r.name).sort()).toEqual(['A', 'B'])
    expect(started).toBe(2)
  })

  test('the mutating check runs STRICTLY AFTER all pure-read checks finish', async () => {
    const log: string[] = []
    const results = await runAllDrift(BASE, [
      passing('PureA', log),
      passing('PureB', log),
      // Mutating check records its start; it must be last.
      {
        name: 'Mutating',
        mutating: true,
        run: () => {
          log.push('Mutating')
          return { ok: true, report: 'ok' }
        },
      },
    ])
    // Mutating is appended after the concurrent pure-read group settles.
    expect(log[log.length - 1]).toBe('Mutating')
    expect(log.slice(0, 2).sort()).toEqual(['PureA', 'PureB'])
    // Result ordering: pure-read results first, mutating last.
    expect(results.map((r) => r.name)).toEqual(['PureA', 'PureB', 'Mutating'])
  })
})

describe('per-check deadlines', () => {
  test('a check that overruns its deadline fails BY NAME, and says it is UNKNOWN', async () => {
    // Before per-check deadlines existed, this hung the whole gate until
    // `check-quality.ts` killed the child at its own budget — and the report
    // named the GATE, so which of forty-nine checks was stuck was unrecoverable.
    const results = await runAllDrift(BASE, [
      {
        name: 'Wedged',
        timeout: Duration.millis(50),
        run: async () => {
          await new Promise(() => {})
          return { ok: true, report: 'never reached' }
        },
      },
      { name: 'Healthy', run: () => ({ ok: true, report: '' }) },
    ])

    const byName = Object.fromEntries(results.map((r) => [r.name, r]))
    expect(byName['Wedged']?.ok).toBe(false)
    expect(byName['Wedged']?.report).toContain('Wedged did not finish within')
    // A cut-off check reported NOTHING. Reporting it as clean would be the
    // exact false green the deadline exists to prevent.
    expect(byName['Wedged']?.report).toContain('UNKNOWN, not clean')
    // The deadline must not take the rest of the run down with it.
    expect(byName['Healthy']?.ok).toBe(true)
  }, 20_000)

  test('POSITIVE CONTROL: the same check UNDER its deadline passes', async () => {
    const results = await runAllDrift(BASE, [
      {
        name: 'Slowish',
        timeout: Duration.seconds(5),
        run: async () => {
          await Bun.sleep(30)
          return { ok: true, report: '' }
        },
      },
    ])

    expect(results[0]?.ok).toBe(true)
  })

  test('the census names every deadline in force', () => {
    const census = deadlineCensus([
      { name: 'Cheap', run: () => ({ ok: true, report: '' }) },
      {
        name: 'Expensive',
        timeout: Duration.seconds(190),
        run: () => ({ ok: true, report: '' }),
      },
    ])

    expect(census).toContain('Cheap')
    expect(census).toContain('Expensive')
    expect(census).toContain('3.2m')
  })

  test('the deadlines stretch with machine load, capped like the enclosing step', () => {
    const checks: DriftCheck[] = [{ name: 'Cheap', run: () => ({ ok: true, report: '' }) }]
    // Load 28 on 14 cores = factor 2: the 240 s default becomes 480 s.
    const loaded = deadlineCensus(checks, { load1: 28, cores: 14 })
    expect(loaded).toContain('8.0m')
    expect(loaded).toContain('stretched ×2.0')
    // Load 140 on 14 cores = factor 10, capped at 3: 720 s, never 2400 s.
    expect(deadlineCensus(checks, { load1: 140, cores: 14 })).toContain('12.0m')
    // An idle machine keeps the declared deadline and says nothing about load.
    const idle = deadlineCensus(checks, { load1: 1, cores: 14 })
    expect(idle).toContain('4.0m')
    expect(idle).not.toContain('stretched')
  })

  test('a check that would time out idle survives the same wait under load', async () => {
    const slow: DriftCheck = {
      name: 'Slow',
      timeout: Duration.millis(400),
      run: async () => {
        await Bun.sleep(700)
        return { ok: true, report: '' }
      },
    }
    const idle = await runAllDrift({ ...BASE, load: loadReading({ load1: 0, cores: 4 }) }, [slow])
    expect(idle[0]?.ok).toBe(false)
    // Factor 3 → 1.2 s, rounded up to the second: 2 s.
    const loaded = await runAllDrift({ ...BASE, load: loadReading({ load1: 12, cores: 4 }) }, [
      slow,
    ])
    expect(loaded[0]?.ok).toBe(true)
  }, 20_000)

  test('the deadline is re-read at expiry, so load that arrives AFTER the start still stretches it', () => {
    // A gate that reads the load while its CI siblings are still installing takes
    // factor 1. A check on the default deadline, so the arithmetic below is the
    // default's.
    const check = { name: 'Some Default-Deadline Check' }
    const atStart = timeoutFor(check, { load1: 2, cores: 8 })
    expect(Duration.toMillis(atStart)).toBe(240_000)
    const loads = [{ load1: 20, cores: 8 }]
    const { rearm } = deadlineFor(check, {
      atStart: { load1: 2, cores: 8 },
      reread: () => loads[0] ?? { load1: 0, cores: 8 },
    })
    // Load 20 on 8 cores = factor 2.5 at expiry: 600 s, which the runner adopts.
    expect(Duration.toMillis(rearm())).toBe(600_000)
    // Bounded by the cap however high the load climbs, so a hang still ends.
    loads[0] = { load1: 400, cores: 8 }
    expect(Duration.toMillis(rearm())).toBe(720_000)
  })

  test('no check of the concurrent group has less room than the wait behind the others', () => {
    // They share one process, so a check that works for a fraction of a second
    // can last as long as the group. A deadline below the default would cut it
    // off for waiting. The mutating check runs alone and never waits.
    expect(Duration.toMillis(DEFAULT_CHECK_TIMEOUT)).toBe(240_000)
    const idle = { load1: 0, cores: 14 }
    const capped = { load1: 140, cores: 14 }
    const concurrent = REGISTERED_CHECK_NAMES.filter((name) => name !== 'Generated Assets Drift')
    expect(concurrent.length).toBe(REGISTERED_CHECK_NAMES.length - 1)
    for (const name of concurrent) {
      const ms = Duration.toMillis(timeoutFor({ name }, idle))
      expect(ms, name).toBeGreaterThanOrEqual(240_000)
      // Still finite, and inside the enclosing step's own budget: a hang ends.
      expect(ms, name).toBeLessThan(IDLE_BUDGET_MS.drift)
      expect(Duration.toMillis(timeoutFor({ name }, capped)), name).toBe(ms * 3)
    }
  })
})

/**
 * The skip flag a check registers reaches TWO readers, and only one of them
 * derives.
 *
 * `check-quality.ts` forwards from `DRIFT_SKIP_FLAGS` (`lib/drift/registry-names.ts`),
 * the same entries the registry binds through `driftGate` — so registering a check
 * wires its forwarding with no second edit. CLAUDE.md's
 * Tier-1 flag table is HAND-maintained prose, so it is the half that drifts,
 * and it drifts SILENTLY: the flag keeps working, and the only symptom is a
 * reader who cannot find it. That is how `--skip-desktop-version-drift` went
 * undocumented from the commit that registered it.
 *
 * Both assertions below fail CLOSED. If the heading or the backtick spelling
 * changes so the extraction finds nothing, every flag reads as missing rather
 * than as vacuously present; the registry floor covers the other direction,
 * where an empty `CHECKS` would make the containment trivially true.
 */
describe('every registry skip flag is documented and forwarded', () => {
  test('FLOOR: the registry exposes a non-trivial number of skip flags', () => {
    // Without this, an empty or broken CHECKS array would make the containment
    // test below pass by having nothing to check.
    expect(KNOWN_SKIP_FLAGS.length).toBeGreaterThan(40)
  })

  test('the quality-pipeline doc documents every skip flag the registry accepts', async () => {
    const documented = await documentedFlags()
    const missing = KNOWN_SKIP_FLAGS.filter((flag) => !documented.has(flag))
    // Named rather than counted: the failure has to say WHICH flag to add.
    expect(missing).toEqual([])
  })

  test('check-quality.ts forwards from the names module rather than restating it', async () => {
    // The forwarding half is derived TODAY. This is what notices if someone
    // replaces the import with a hand-typed array, which is the change that
    // would make the next registered check silently unforwardable.
    const source = await Bun.file(resolve(ROOT, 'scripts/quality/check-quality.ts')).text()
    expect(source).toContain('DRIFT_SKIP_FLAGS')
    expect(source).toContain("from '../lib/drift/registry-names'")
    // ...and never imports the registry, which would load every drift module.
    expect(source).not.toContain("from './check-drift'")
  })

  test('every names-module entry is bound exactly once, and nothing else is', () => {
    expect(REGISTERED_CHECK_NAMES.length).toBeGreaterThan(40)
    const bound = [...REGISTERED_CHECK_NAMES].sort()
    expect(new Set(bound).size).toBe(bound.length)
    expect(bound).toEqual(DRIFT_GATES.map((gate) => gate.name).sort())
    expect([...KNOWN_SKIP_FLAGS].sort()).toEqual([...DRIFT_SKIP_FLAGS].sort())
  })
})

/**
 * Every non-test `scripts/drift/*.ts` must be reached from this registry, or a
 * check written and never registered runs nowhere: no gate reads it, and its
 * green is the green of a script nobody calls. Registration is read as the
 * relative-import closure of `check-drift.ts` (a check is registered directly,
 * or through a `scripts/lib/drift/*-checks` module that groups several).
 * A drift file that is genuinely a helper, imported by no registry, goes in
 * {@link DRIFT_HELPERS} with its reason.
 */
const DRIFT_HELPERS: ReadonlyMap<string, string> = new Map<string, string>([])

const relativeImportClosure = (entry: string): ReadonlySet<string> => {
  const seen = new Set<string>()
  const pending = [entry]
  while (pending.length > 0) {
    const file = pending.pop()
    if (file === undefined || seen.has(file)) continue
    seen.add(file)
    for (const match of readFileSync(file, 'utf8').matchAll(/from\s+'(\.{1,2}\/[^']+)'/g)) {
      const base = resolve(dirname(file), match[1] ?? '')
      const target = [`${base}.ts`, `${base}/index.ts`].find((candidate) => existsSync(candidate))
      if (target !== undefined) pending.push(target)
    }
  }
  return seen
}

describe('every drift script is registered', () => {
  const driftDir = resolve(import.meta.dir, '..', 'drift')
  const scripts = readdirSync(driftDir).filter(
    (name) => name.endsWith('.ts') && !name.endsWith('.test.ts')
  )
  const reached = relativeImportClosure(resolve(import.meta.dir, 'check-drift.ts'))

  test('each non-test scripts/drift/*.ts is reached from check-drift.ts or listed as a helper', () => {
    const unregistered = scripts.filter(
      (name) => !reached.has(resolve(driftDir, name)) && !DRIFT_HELPERS.has(name)
    )
    expect(unregistered).toEqual([])
    expect(scripts.length).toBeGreaterThan(50) // the walk saw the real tree, not an empty set
  })

  test('a helper entry names a file that exists and that no registry reaches', () => {
    for (const name of DRIFT_HELPERS.keys()) {
      expect(scripts).toContain(name)
      expect(reached.has(resolve(driftDir, name))).toBe(false)
    }
  })
})
