/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { dispatch, subscribe, type CrudSuccessDetail, type OpenDrawerDetail } from './event-bus'

/**
 * Minimal stand-in for the browser `document` global so the bus can run
 * under bun:test (which executes in Node, not a DOM). We swap it in/out per
 * test so the production `typeof document === 'undefined'` guards stay
 * exercised elsewhere.
 */
type Listener = (event: Event) => void
type ListenerEntry = { readonly name: string; readonly listener: Listener; active: boolean }

function makeFakeDocument(): {
  readonly addEventListener: (name: string, listener: Listener) => void
  readonly removeEventListener: (name: string, listener: Listener) => void
  readonly dispatchEvent: (event: Event) => void
} {
  // Append-only list of listener registrations. Removal flips the `active`
  // flag rather than splicing (avoids any mutating array API that ESLint's
  // drizzle/enforce-delete-with-where rule would flag on `.delete()`).
  const entries: ListenerEntry[] = []
  return {
    addEventListener(name, listener) {
      entries.push({ name, listener, active: true })
    },
    removeEventListener(name, listener) {
      for (const entry of entries) {
        if (entry.name === name && entry.listener === listener) {
          entry.active = false
        }
      }
    },
    dispatchEvent(event) {
      for (const entry of entries) {
        if (entry.active && entry.name === event.type) entry.listener(event)
      }
    },
  }
}

const originalDocument = (globalThis as { document?: unknown }).document

describe('event-bus', () => {
  beforeEach(() => {
    Object.assign(globalThis, { document: makeFakeDocument() })
  })

  afterEach(() => {
    Object.assign(globalThis, { document: originalDocument })
  })

  test('dispatch + subscribe round-trip preserves the typed payload', () => {
    const received: CrudSuccessDetail[] = []
    const unsubscribe = subscribe('sovrium:crud-success', (detail) => {
      // Compile-time: detail.table is `string`, detail.operation is the union.
      received.push(detail)
    })

    dispatch('sovrium:crud-success', {
      table: 'projects',
      operation: 'update',
      recordId: '42',
    })

    expect(received).toHaveLength(1)
    expect(received[0]).toEqual({
      table: 'projects',
      operation: 'update',
      recordId: '42',
    })

    unsubscribe()
  })

  test('subscribe narrows the payload per event name', () => {
    const drawerEvents: OpenDrawerDetail[] = []
    const unsubscribe = subscribe('sovrium:open-drawer', (detail) => {
      // Compile-time: detail.id is string, detail.record is Record<string, unknown>.
      drawerEvents.push(detail)
    })

    dispatch('sovrium:open-drawer', {
      id: 'edit-project-drawer',
      record: { id: 7, name: 'Project Seven' },
    })

    expect(drawerEvents).toEqual([
      { id: 'edit-project-drawer', record: { id: 7, name: 'Project Seven' } },
    ])

    unsubscribe()
  })

  test('unsubscribe stops the handler from firing', () => {
    let calls = 0
    const unsubscribe = subscribe('sovrium:crud-success', () => {
      calls += 1
    })

    dispatch('sovrium:crud-success', { table: 't', operation: 'create' })
    expect(calls).toBe(1)

    unsubscribe()

    dispatch('sovrium:crud-success', { table: 't', operation: 'create' })
    expect(calls).toBe(1) // unchanged
  })

  test('multiple subscribers receive the same event independently', () => {
    const callsA: string[] = []
    const callsB: string[] = []
    const unsubscribeA = subscribe('sovrium:crud-success', (d) => {
      callsA.push(d.table ?? '')
    })
    const unsubscribeB = subscribe('sovrium:crud-success', (d) => {
      callsB.push(d.table ?? '')
    })

    dispatch('sovrium:crud-success', { table: 'tasks', operation: 'delete' })

    expect(callsA).toEqual(['tasks'])
    expect(callsB).toEqual(['tasks'])

    unsubscribeA()
    unsubscribeB()
  })

  test('subscribers for one event name do not receive events of another name', () => {
    const crudCalls: number[] = []
    const drawerCalls: number[] = []
    const unsubA = subscribe('sovrium:crud-success', () => {
      crudCalls.push(1)
    })
    const unsubB = subscribe('sovrium:open-drawer', () => {
      drawerCalls.push(1)
    })

    dispatch('sovrium:crud-success', { table: 'x', operation: 'create' })
    dispatch('sovrium:open-drawer', { id: 'y', record: {} })

    expect(crudCalls).toHaveLength(1)
    expect(drawerCalls).toHaveLength(1)

    unsubA()
    unsubB()
  })
})

describe('event-bus SSR safety', () => {
  test('dispatch is a no-op when document is undefined (SSR / Node)', () => {
    const original = (globalThis as { document?: unknown }).document
    const received: CrudSuccessDetail[] = []
    Object.assign(globalThis, { document: makeFakeDocument() })
    try {
      const unsubscribe = subscribe('sovrium:crud-success', (detail) => {
        received.push(detail)
      })
      const fake = (globalThis as { document?: unknown }).document

      // With no document there is nothing to dispatch on: it returns quietly
      // and the listener on the (detached) document hears nothing.
      Object.assign(globalThis, { document: undefined })
      dispatch('sovrium:crud-success', { table: 'ssr', operation: 'create' })
      expect(received).toEqual([])

      // Positive control: the same listener does hear a dispatch once a
      // document is back.
      Object.assign(globalThis, { document: fake })
      dispatch('sovrium:crud-success', { table: 'client', operation: 'create' })
      expect(received).toEqual([{ table: 'client', operation: 'create' }])
      unsubscribe()
    } finally {
      Object.assign(globalThis, { document: original })
    }
  })

  test('subscribe returns a callable unsubscribe even when document is undefined', () => {
    const original = (globalThis as { document?: unknown }).document
    Object.assign(globalThis, { document: undefined })
    try {
      const unsubscribe = subscribe('sovrium:crud-success', () => undefined)
      expect(typeof unsubscribe).toBe('function')
      // And calling it must not throw.
      unsubscribe()
    } finally {
      Object.assign(globalThis, { document: original })
    }
  })
})
