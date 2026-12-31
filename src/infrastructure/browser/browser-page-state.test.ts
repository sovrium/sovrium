/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  attachChromeListeners,
  newPageState,
  SHORTEST_SOUGHT_SECRET,
  withTypedSecret,
} from './browser-page-state'

describe('the secrets typed into the current document', () => {
  test('keeps each value once', () => {
    const once = withTypedSecret([], '4970 1012 3456 7890')
    expect(withTypedSecret(once, '4970 1012 3456 7890')).toEqual(['4970 1012 3456 7890'])
  })

  test('keeps a value with quotes, backslashes and line breaks as it was typed', () => {
    const value = `a"b'c\\d\nend</script>`
    expect(withTypedSecret([], value)).toEqual([value])
  })

  test(`does not look for a value shorter than ${String(SHORTEST_SOUGHT_SECRET)} characters`, () => {
    expect(withTypedSecret([], '')).toEqual([])
    expect(withTypedSecret([], '7')).toEqual([])
    expect(withTypedSecret([], ' 42 ')).toEqual([])
    expect(withTypedSecret([], '123')).toEqual(['123'])
  })

  test('counts the length once whitespace and invisible characters are removed', () => {
    expect(withTypedSecret([], '1 2')).toEqual([])
    expect(withTypedSecret([], '4\u200B2\uFEFF')).toEqual([])
    expect(withTypedSecret([], '1 2 3')).toEqual(['1 2 3'])
  })

  test('are forgotten when the top frame commits a new document', () => {
    const listeners = new Map<string, (event: Event) => void>()
    const view = {
      addEventListener: (name: string, listener: (event: Event) => void) => {
        listeners.set(name, listener)
      },
    }
    const state = newPageState(view as never, undefined, [])
    attachChromeListeners(state, () => Promise.resolve(undefined as never))
    state.sensitiveFilled = true
    state.typedSecrets = withTypedSecret(state.typedSecrets, 'hunter-two')
    listeners.get('Runtime.executionContextsCleared')?.(new Event('cleared'))
    expect(state.typedSecrets).toEqual([])
    expect(state.sensitiveFilled).toBe(false)
  })

  test('follow a gesture to a page asked for again, as far as its address carries them', async () => {
    const listeners = new Map<string, (event: Event) => void>()
    const view = {
      addEventListener: (name: string, listener: (event: Event) => void) => {
        listeners.set(name, listener)
      },
    }
    const emit = (name: string, data: unknown) => {
      listeners.get(name)?.(new MessageEvent(name, { data }))
    }
    /** The secrets the page keeps hidden once its reload to `address` committed. */
    const carriedTo = async (address: string): Promise<readonly string[]> => {
      const state = newPageState(view as never, undefined, ['203.0.113.7'])
      state.mainFrameId = 'top'
      attachChromeListeners(state, () => Promise.resolve({ body: '' } as never))
      state.typedSecrets = ['hunter-two']
      state.inputInFlight = true
      emit('Page.frameRequestedNavigation', { frameId: 'top', reason: 'formSubmissionGet' })
      state.inputInFlight = false
      // The page commits from a copy: no request of it was ever paused.
      emit('Runtime.executionContextsCleared', {})
      emit('Page.frameRequestedNavigation', { frameId: 'top', reason: 'reload' })
      emit('Fetch.requestPaused', {
        requestId: '1',
        frameId: 'top',
        resourceType: 'Document',
        request: { url: address, method: 'GET' },
      })
      await Bun.sleep(5)
      emit('Runtime.executionContextsCleared', {})
      return state.carriedSecrets
    }
    expect(await carriedTo('https://203.0.113.7/search?q=hunter-two')).toEqual(['hunter-two'])
    expect(await carriedTo('https://203.0.113.7/orders')).toEqual([])
  })
})
