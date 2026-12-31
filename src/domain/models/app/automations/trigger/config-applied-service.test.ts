/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  changedKeys,
  configAppliedTriggerData,
  planConfigApply,
  type ConfigApplyState,
  type RecordedConfigApply,
} from './config-applied-service'

const AT = new Date('2026-11-12T09:00:00.000Z')
const start = { source: 'start' as const, appliedAt: AT }
const reload = { source: 'reload' as const, appliedAt: AT }

const state = (version: string, pages: Record<string, string> = {}): ConfigApplyState => ({
  version,
  pageHashes: pages,
  fileHashes: undefined,
})

/** Apply `next` after `latest` and return what the ledger would then hold as latest. */
const applyAfter = (latest: RecordedConfigApply | undefined, next: ConfigApplyState) =>
  planConfigApply(latest, next, start)

describe('changedKeys', () => {
  test('lists the keys added, removed or changed, sorted, and not the unchanged ones', () => {
    expect(
      changedKeys(
        { '/': 'a', '/about': 'b', '/old': 'c' },
        { '/': 'a', '/about': 'x', '/new': 'd' }
      )
    ).toEqual(['/about', '/new', '/old'])
  })
})

describe('planConfigApply', () => {
  test('the first apply claims generation 1 with no previous version', () => {
    const claim = planConfigApply(undefined, state('aaa'), start)
    expect(claim).toMatchObject({
      version: 'aaa',
      previousVersion: '',
      generation: 1,
      source: 'start',
    })
  })

  test('a restart on the same configuration claims nothing', () => {
    const first = planConfigApply(undefined, state('aaa'), start)
    expect(planConfigApply(first, state('aaa'), start)).toBeUndefined()
  })

  test('a configuration other than the latest is planned after it; the ledger refuses one it recorded before', () => {
    const a1 = applyAfter(undefined, state('A'))
    const b1 = applyAfter(a1, state('B'))
    const back = applyAfter(b1, state('A'))
    // Planned with the version it would replace; the database keeps one row per version
    expect([back?.version, back?.previousVersion]).toEqual(['A', 'B'])
  })

  test('two processes applying the same configuration after the same apply claim the same key', () => {
    const latest = applyAfter(undefined, state('A'))
    const left = planConfigApply(latest, state('B'), start)
    const right = planConfigApply(latest, state('B'), reload)
    expect([left?.version, left?.previousVersion, left?.generation]).toEqual([
      right?.version,
      right?.previousVersion,
      right?.generation,
    ])
  })

  test('a reload is the same apply, with source reload', () => {
    const latest = applyAfter(undefined, state('A'))
    expect(planConfigApply(latest, state('B'), reload)?.source).toBe('reload')
    // A reload whose edit changes nothing a checksum sees claims nothing.
    expect(planConfigApply(latest, state('A'), reload)).toBeUndefined()
  })
})

describe('configAppliedTriggerData', () => {
  test('names the versions, the source and the changed paths, and no content', () => {
    const first = applyAfter(undefined, state('A', { '/': 'h1', '/about': 'h2' }))
    const claim = planConfigApply(
      first,
      {
        version: 'B',
        pageHashes: { '/': 'h1', '/about': 'h3' },
        fileHashes: { 'app.yaml': 'f1', 'pages/about.yaml': 'f2' },
      },
      reload
    )
    expect(claim).toBeDefined()
    if (claim === undefined) return
    expect(configAppliedTriggerData(claim, first)).toEqual({
      type: 'config-applied',
      version: 'B',
      previousVersion: 'A',
      source: 'reload',
      // The first apply read no files, so every file present now is listed.
      files: ['app.yaml', 'pages/about.yaml'],
      pages: ['/about'],
      appliedAt: AT.toISOString(),
    })
  })

  test('the first apply has no previous version and lists every page', () => {
    const claim = applyAfter(undefined, state('A', { '/': 'h1' }))
    expect(claim).toBeDefined()
    if (claim === undefined) return
    const data = configAppliedTriggerData(claim, undefined)
    expect('previousVersion' in data).toBe(false)
    expect(data.pages).toEqual(['/'])
    expect(data.files).toEqual([])
  })
})
