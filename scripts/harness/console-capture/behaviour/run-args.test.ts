/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { parseBehaviourArgs, type BehaviourArgs } from './run-args'

const today = { today: '2026-10-13' }
const CLOCK = ['--clock', '2026-09-24T10:00:00Z']

const run = (argv: readonly string[]): BehaviourArgs => {
  const outcome = parseBehaviourArgs(argv, today)
  if (outcome.kind !== 'run') throw new Error(`expected run, got ${JSON.stringify(outcome)}`)
  return outcome.args
}

const usage = (argv: readonly string[]): string => {
  const outcome = parseBehaviourArgs(argv, today)
  if (outcome.kind !== 'usage-error') throw new Error(`expected usage-error, got ${outcome.kind}`)
  return outcome.message
}

describe('parseBehaviourArgs', () => {
  test('--clock is required, and must be an instant with an offset', () => {
    expect(usage([])).toContain('--clock <iso> is required')
    expect(usage(['--clock', '2026-09-24T10:00:00'])).toContain('offset or Z')
  })

  test('defaults: every host, both datasets, today as the run id, all faults', () => {
    const args = run(CLOCK)
    expect(args).toMatchObject({
      hosts: 'all',
      datasets: ['empty', 'seeded'],
      clock: '2026-09-24T10:00:00.000Z',
      seedDay: '2026-09-24',
      runId: '2026-10-13',
      only: [],
      force: false,
      concurrency: 1,
      faults: 'all',
      exploreRoles: ['admin', 'viewer'],
    })
    expect(args.viewports).toBeUndefined()
    expect(args.raw).toEqual(CLOCK)
  })

  test('a smoke command line', () => {
    const args = run([
      '--hosts',
      'hello-world',
      '--datasets',
      'empty',
      '--clock',
      '2026-09-24T10:00:00Z',
      '--run-id',
      '2026-10-13',
    ])
    expect(args.hosts).toEqual(['hello-world'])
    expect(args.datasets).toEqual(['empty'])
  })

  test('every flag of the runner parses, in both spellings', () => {
    const args = run([
      ...CLOCK,
      '--hosts=crm,kitchen-sink',
      '--viewports',
      'mobile,desktop',
      '--schemes=dark',
      '--dpr',
      '1',
      '--only',
      'crm/**',
      '--only=kitchen-sink/*/console/**',
      '--force',
      '--keep-data',
      '--reindex',
      'docs/x',
      '--diff-against',
      'old/manifest.json',
      '--concurrency',
      '2',
      '--smtp',
      'mailpit',
      '--ai=mock',
      '--faults',
      'source-500,source-loading',
      '--fault-matrix',
      '--explore',
      '--explore-roles',
      'admin',
      '--explore-hosts',
      'crm',
      '--explore-allow-destructive',
      '--explore-pages',
      '/users,/design-system/**',
    ])
    expect(args).toMatchObject({
      hosts: ['crm', 'kitchen-sink'],
      viewports: ['mobile', 'desktop'],
      schemes: ['dark'],
      dpr: 1,
      only: ['crm/**', 'kitchen-sink/*/console/**'],
      force: true,
      keepData: true,
      reindex: 'docs/x',
      diffAgainst: 'old/manifest.json',
      concurrency: 2,
      smtp: 'mailpit',
      ai: 'mock',
      faults: ['source-500', 'source-loading'],
      faultMatrix: true,
      explore: true,
      exploreRoles: ['admin'],
      exploreHosts: ['crm'],
      exploreAllowDestructive: true,
      explorePages: ['/users', '/design-system/**'],
    })
  })

  test('unknown, valueless and doubled flags are refused', () => {
    expect(usage([...CLOCK, '--viewport', 'mobile'])).toContain('unknown argument `--viewport`')
    expect(usage([...CLOCK, '--hosts'])).toContain('--hosts needs a value')
    expect(usage([...CLOCK, '--hosts', '--force'])).toContain('--hosts needs a value')
    expect(usage([...CLOCK, '--hosts', 'a', '--hosts', 'b'])).toContain('given twice')
    expect(usage([...CLOCK, '--force=yes'])).toContain('takes no value')
  })

  test('values are checked against their vocabulary', () => {
    expect(usage([...CLOCK, '--datasets', 'full'])).toContain('full not one of empty, seeded')
    expect(usage([...CLOCK, '--viewports', 'watch'])).toContain('watch not one of')
    expect(usage([...CLOCK, '--run-id', '2026-10-13-smoke'])).toContain('--run-id must be')
    expect(usage([...CLOCK, '--dpr', '0'])).toContain('positive number')
    expect(usage([...CLOCK, '--concurrency', '1.5'])).toContain('positive integer')
    expect(usage([...CLOCK, '--smtp', 'gmail'])).toContain('accepts only `mailpit`')
    expect(usage([...CLOCK, '--hosts', 'Hello World'])).toContain('kebab-case')
    expect(usage([...CLOCK, '--hosts', 'a,,b'])).toContain('empty item')
  })

  test('--scenarios replaces a kind of scenario file, console by default', () => {
    expect(
      run([...CLOCK, '--scenarios', '/tmp/c.json', '--scenarios=app=/tmp/a.json']).scenarios
    ).toEqual([
      { kind: 'console', path: '/tmp/c.json' },
      { kind: 'app', path: '/tmp/a.json' },
    ])
    expect(run(CLOCK).scenarios).toEqual([])
    expect(usage([...CLOCK, '--scenarios', 'auth=/x'])).toContain('app=<path> or console=<path>')
  })

  test('explore sub-flags need --explore', () => {
    expect(usage([...CLOCK, '--explore-roles', 'admin'])).toContain(
      '--explore-roles needs --explore'
    )
  })

  test('--reindex alone needs no clock; --help wins', () => {
    expect(run(['--reindex', 'docs/run']).clock).toBe('')
    expect(parseBehaviourArgs(['--nope', '--help'], today).kind).toBe('help')
  })
})
