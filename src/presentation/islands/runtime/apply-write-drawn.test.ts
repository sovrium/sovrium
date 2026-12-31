/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { refreshDrawn } from './apply-write-drawn'

const pageHolding = (drawn: boolean) => {
  const asked: unknown[] = []
  return { asked, page: { holds: () => drawn, ask: (detail: unknown) => void asked.push(detail) } }
}

const write = { receipt: { tables: [{ table: 'projects', ids: ['7'] }, { table: 'tasks' }] } }

describe('what the server drew, after a write', () => {
  test('a page drawing a part from a read asks once, naming the written tables', () => {
    const { asked, page } = pageHolding(true)
    refreshDrawn(write, page)
    expect(asked).toEqual([
      {
        quiet: true,
        wrote: { tables: write.receipt.tables, deleted: undefined, incomplete: undefined },
      },
    ])
  })

  test('a page the server drew nothing from a read on asks nothing', () => {
    const { asked, page } = pageHolding(false)
    refreshDrawn(write, page)
    expect(asked).toEqual([])
  })

  test('a write announced on the bus asks nothing here: the navigation heard it there', () => {
    const { asked, page } = pageHolding(true)
    refreshDrawn({ ...write, announced: true }, page)
    expect(asked).toEqual([])
  })

  test('a write naming no table is handed over as one: the navigation draws again what only an answer can name', () => {
    const { asked, page } = pageHolding(true)
    refreshDrawn({ receipt: { tables: [], incomplete: true } }, page)
    expect(asked).toEqual([
      { quiet: true, wrote: { tables: [], deleted: undefined, incomplete: true } },
    ])
  })

  test('a delete and a receipt that could not name every table are said', () => {
    const { asked, page } = pageHolding(true)
    refreshDrawn(
      { receipt: { tables: [{ table: 'projects' }], incomplete: true }, deleted: true },
      page
    )
    expect(asked).toEqual([
      { quiet: true, wrote: { tables: [{ table: 'projects' }], deleted: true, incomplete: true } },
    ])
  })

  test('outside a browser nothing is asked', () => {
    expect(() => refreshDrawn(write, undefined)).not.toThrow()
  })

  test('in a browser it is handed to the page’s navigation as a write, where no island listens', () => {
    type Globals = { window?: unknown; document?: unknown }
    const globals = globalThis as Globals
    const saved = { window: globals.window, document: globals.document }
    const heard: { readonly on: string; readonly type: string; readonly detail: unknown }[] = []
    const target = (on: string) => ({
      dispatchEvent: (event: CustomEvent) =>
        heard.push({ on, type: event.type, detail: event.detail }),
    })
    globals.window = target('window')
    globals.document = { ...target('document'), querySelector: () => ({}) }
    try {
      refreshDrawn(write)
    } finally {
      globals.window = saved.window
      globals.document = saved.document
    }
    // Under the name a write is announced by, never as a navigation: a navigation that
    // cannot be served loads the document again, and a write must not.
    expect(heard).toEqual([
      {
        on: 'window',
        type: 'sovrium:crud-success',
        detail: {
          quiet: true,
          wrote: { tables: write.receipt.tables, deleted: undefined, incomplete: undefined },
        },
      },
    ])
  })
})
