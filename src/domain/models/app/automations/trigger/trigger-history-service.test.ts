/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  dropsRunHistory,
  dropsRunRow,
  hasRunEnded,
  hasRunSucceeded,
  isRunPaused,
  keepsMinimalHistory,
  storesBodyOnPause,
  triggerDataUnderWay,
} from './trigger-history-service'

describe('hasRunEnded', () => {
  test('a final status has ended, a queued, running or waiting one has not', () => {
    for (const status of ['completed', 'failed', 'success', 'failure', 'rejected', 'cancelled']) {
      expect(hasRunEnded(status)).toBe(true)
    }
    for (const status of ['pending', 'queued', 'running', 'waiting-approval', 'waiting-delay']) {
      expect(hasRunEnded(status)).toBe(false)
    }
  })
})

describe('hasRunSucceeded', () => {
  test('a run that succeeded, in either spelling; never one that failed, ended otherwise or goes on', () => {
    for (const status of ['success', 'completed', 'completed-with-errors']) {
      expect(hasRunSucceeded(status)).toBe(true)
    }
    for (const status of [
      'failed',
      'failure',
      'rejected',
      'cancelled',
      'running',
      'waiting-delay',
    ]) {
      expect(hasRunSucceeded(status)).toBe(false)
    }
  })
})

describe('keepsMinimalHistory', () => {
  test('a minimal or none trigger keeps minimal history', () => {
    expect(keepsMinimalHistory({ history: 'minimal' })).toBe(true)
    expect(keepsMinimalHistory({ history: 'none' })).toBe(true)
    expect(keepsMinimalHistory({ history: 'full' })).toBe(false)
    expect(keepsMinimalHistory({})).toBe(false)
    expect(keepsMinimalHistory(undefined)).toBe(false)
  })
})

describe('dropsRunHistory', () => {
  test('a minimal run drops its history once it ended, not while paused', () => {
    expect(dropsRunHistory({ history: 'minimal' }, 'success')).toBe(true)
    expect(dropsRunHistory({ history: 'minimal' }, 'waiting-approval')).toBe(false)
    expect(dropsRunHistory({ history: 'full' }, 'success')).toBe(false)
  })
})

describe('dropsRunRow', () => {
  test('a none run that succeeded keeps no row', () => {
    for (const status of ['success', 'completed', 'completed-with-errors']) {
      expect(dropsRunRow({ history: 'none' }, status)).toBe(true)
    }
  })

  test('a none run that did not succeed, or has not ended, keeps its row', () => {
    for (const status of [
      'failure',
      'failed',
      'timed-out',
      'exhausted',
      'cancelled',
      'rejected',
      'waiting-approval',
      'waiting-delay',
      'running',
    ]) {
      expect(dropsRunRow({ history: 'none' }, status)).toBe(false)
    }
  })

  test('a minimal or full run always keeps its row', () => {
    expect(dropsRunRow({ history: 'minimal' }, 'success')).toBe(false)
    expect(dropsRunRow({ history: 'full' }, 'success')).toBe(false)
    expect(dropsRunRow(undefined, 'success')).toBe(false)
  })
})

describe('isRunPaused', () => {
  test('a run waiting on an approval or a long delay is paused; a running or ended one is not', () => {
    expect(isRunPaused('waiting-approval')).toBe(true)
    expect(isRunPaused('waiting-delay')).toBe(true)
    for (const status of ['queued', 'running', 'success', 'failure', 'cancelled']) {
      expect(isRunPaused(status)).toBe(false)
    }
  })
})

describe('storesBodyOnPause', () => {
  test('a minimal or none run stores its body when it pauses; a full run or a running one does not', () => {
    expect(storesBodyOnPause({ history: 'minimal' }, 'waiting-approval')).toBe(true)
    expect(storesBodyOnPause({ history: 'none' }, 'waiting-delay')).toBe(true)
    expect(storesBodyOnPause({ history: 'minimal' }, 'running')).toBe(false)
    expect(storesBodyOnPause({ history: 'minimal' }, 'success')).toBe(false)
    expect(storesBodyOnPause({ history: 'full' }, 'waiting-approval')).toBe(false)
    expect(storesBodyOnPause(undefined, 'waiting-approval')).toBe(false)
  })
})

describe('triggerDataUnderWay', () => {
  const data = { method: 'POST', path: '/hook', body: { iban: 'FR76' }, query: { a: '1' } }

  test('a minimal or none trigger keeps everything but the body', () => {
    expect(triggerDataUnderWay({ history: 'minimal' }, data) as unknown).toEqual({
      method: 'POST',
      path: '/hook',
      query: { a: '1' },
    })
    expect(triggerDataUnderWay({ history: 'none' }, data)).not.toHaveProperty('body')
  })

  test('a minimal trigger keeps no input either: a run started by name or a page button copies its body there', () => {
    const pressed = { body: { iban: 'FR76' }, input: { iban: 'FR76' }, path: '/run' }
    expect(triggerDataUnderWay({ history: 'minimal' }, pressed) as unknown).toEqual({
      path: '/run',
    })
    const called = { input: { iban: 'FR76' }, caller: 'intake', depth: 1 }
    expect(triggerDataUnderWay({ history: 'none' }, called) as unknown).toEqual({
      caller: 'intake',
      depth: 1,
    })
  })

  test('a full trigger, or data without a body, is kept as it is', () => {
    expect(triggerDataUnderWay({ history: 'full' }, data)).toBe(data)
    expect(triggerDataUnderWay(undefined, data)).toBe(data)
    const noBody = { record: { id: 1 } }
    expect(triggerDataUnderWay({ history: 'minimal' }, noBody)).toBe(noBody)
  })
})
