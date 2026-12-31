/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  DEFAULT_RUNS_PAGE_SIZE,
  readPageParam,
  runOriginOf,
  runsPageSizeRefusal,
} from './run-list-body'
import type { PersistedRun } from '@/application/ports/repositories/automations/automation-run-repository'

describe('readPageParam', () => {
  test('a parameter that was not sent stays unsent', () => {
    expect(readPageParam(undefined, DEFAULT_RUNS_PAGE_SIZE)).toBeUndefined()
  })

  test('a number of at least one is kept', () => {
    expect(readPageParam('25', DEFAULT_RUNS_PAGE_SIZE)).toBe(25)
  })

  test.each(['abc', '0', '-3', 'Infinity', ''])('%p answers the default', (raw) => {
    expect(readPageParam(raw, DEFAULT_RUNS_PAGE_SIZE)).toBe(DEFAULT_RUNS_PAGE_SIZE)
  })
})

const run = (fields: Partial<PersistedRun>) => ({ id: 'run-1', ...fields }) as PersistedRun

describe('runOriginOf', () => {
  test('a marked run names its root, the root naming itself', () => {
    expect(runOriginOf(run({ origin: 'mail', rootRunId: 'run-1' }))).toEqual({
      origin: { kind: 'mail', rootRunId: 'run-1' },
    })
    expect(runOriginOf(run({ origin: 'mail', rootRunId: 'run-0' }))).toEqual({
      origin: { kind: 'mail', rootRunId: 'run-0' },
    })
  })

  test('an unmarked run carries no origin', () => {
    expect(runOriginOf(run({ origin: null, rootRunId: null }))).toEqual({})
  })
})

describe('runsPageSizeRefusal', () => {
  test('refuses a page of more than 100 runs, naming the limit, and takes 100', () => {
    expect(runsPageSizeRefusal(101)).toContain('100')
    expect(runsPageSizeRefusal(100)).toBeUndefined()
    expect(runsPageSizeRefusal(1)).toBeUndefined()
  })
})
