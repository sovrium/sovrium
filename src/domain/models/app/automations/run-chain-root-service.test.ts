/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { chainRootForCallee, isCalledRun, recordedChainRootOf } from './run-chain-root-service'

const formEntry = { type: 'form', name: 'newsletter-preferences' }

describe('isCalledRun', () => {
  test('a run carrying a caller or a call depth was called', () => {
    expect(isCalledRun({ input: {}, caller: 'preferences-form', depth: 1 }, 0)).toBe(true)
    expect(isCalledRun({ depth: 2 }, 0)).toBe(true)
  })

  test('a run its context places below a caller was called, whatever its data says', () => {
    expect(isCalledRun({}, 1)).toBe(true)
  })

  test('a run started by its own trigger was not', () => {
    expect(isCalledRun({ body: { caller: 'x' }, startedBy: formEntry }, 0)).toBe(false)
    expect(isCalledRun({}, undefined)).toBe(false)
  })
})

describe('recordedChainRootOf', () => {
  test('reads the root a called run recorded', () => {
    const chainRoot = { automation: 'preferences-form', ...formEntry }
    expect(recordedChainRootOf({ caller: 'list-relay', depth: 2, chainRoot })).toEqual(chainRoot)
  })

  test('a missing or malformed root reads as none', () => {
    expect(recordedChainRootOf({ caller: 'x', depth: 1 })).toBeUndefined()
    expect(recordedChainRootOf({ chainRoot: { automation: 'a', type: 'form' } })).toBeUndefined()
    expect(recordedChainRootOf({ chainRoot: 'preferences-form' })).toBeUndefined()
  })
})

describe('chainRootForCallee', () => {
  test('a run its own trigger started hands itself on as the root', () => {
    expect(chainRootForCallee('preferences-form', { startedBy: formEntry }, 0)).toEqual({
      automation: 'preferences-form',
      ...formEntry,
    })
  })

  test('a called run hands on the root it was handed, two calls deep and more', () => {
    const chainRoot = { automation: 'preferences-form', ...formEntry }
    const relay = { input: {}, caller: 'preferences-form', depth: 1, chainRoot }
    expect(
      chainRootForCallee(
        'list-relay',
        { ...relay, startedBy: { type: 'automation-call', name: 'automation-call' } },
        1
      )
    ).toEqual(chainRoot)
  })

  test('a resumed called run, placed at depth 0, still hands on its recorded root', () => {
    const chainRoot = { automation: 'office-desk', type: 'manual', name: 'manual' }
    expect(chainRootForCallee('helper', { caller: 'office-desk', depth: 1, chainRoot }, 0)).toEqual(
      chainRoot
    )
  })

  test('a called run that lost its root hands on none, never itself', () => {
    expect(
      chainRootForCallee(
        'list-relay',
        { caller: 'preferences-form', depth: 1, startedBy: { type: 'automation-call', name: 'x' } },
        1
      )
    ).toBeUndefined()
  })

  test('a root run with no recorded starting entry hands on none', () => {
    expect(chainRootForCallee('preferences-form', {}, 0)).toBeUndefined()
  })
})
