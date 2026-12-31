/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { diffLandmarks, verdictOf, type Landmarks } from './dom-diff'
import type { SignalReason } from './action-signals'

const base: Landmarks = {
  url: 'http://h/_admin/users',
  dialogs: [],
  menus: 0,
  alerts: [],
  toasts: [],
  rows: 3,
  forms: 1,
  invalidFields: [],
  activeElement: 'body',
  expanded: 0,
  open: 0,
  hidden: 4,
  nodes: 500,
}

const verdict = (
  after: Partial<Landmarks>,
  traffic: Partial<{
    requests: number
    serverErrors: number
    pageErrors: number
    reasons: readonly SignalReason[]
  }> = {}
) =>
  verdictOf({
    diff: diffLandmarks(base, { ...base, ...after }),
    requests: 0,
    serverErrors: 0,
    pageErrors: 0,
    ...traffic,
  })

describe('verdictOf', () => {
  test('a page that did not move is `nothing`', () => {
    expect(verdict({})).toBe('nothing')
    expect(verdict({ activeElement: 'button' })).toBe('nothing')
  })

  test('each kind of movement has its word, errors first', () => {
    expect(verdict({ url: 'http://h/_admin/users/a@x' })).toBe('nav')
    expect(verdict({ dialogs: ['Invite a teammate'] })).toBe('dialog')
    expect(verdict({ menus: 1 })).toBe('dialog')
    expect(verdict({ toasts: [{ text: 'Saved', variant: 'success' }] })).toBe('toast')
    expect(verdict({ invalidFields: ['email'] })).toBe('inline')
    expect(verdict({}, { requests: 1 })).toBe('inline')
    expect(verdict({ url: 'http://h/x' }, { serverErrors: 1 })).toBe('error')
  })

  test('a disclosure opening in place is inline, not nothing', () => {
    expect(verdict({ expanded: 1 })).toBe('inline')
    expect(verdict({ open: 1 })).toBe('inline')
    expect(verdict({ hidden: 3 })).toBe('inline')
    expect(verdict({ nodes: 540 })).toBe('inline')
  })

  test('a signal the DOM cannot see is never nothing', () => {
    // The theme toggle: a class on <html>, nothing else — the pixels moved.
    expect(verdict({}, { reasons: ['pixels'] })).toBe('inline')
    expect(verdict({}, { reasons: ['requests'] })).toBe('inline')
    expect(verdict({}, { reasons: ['clipboard'] })).toBe('clipboard')
    expect(verdict({}, { reasons: ['popup'] })).toBe('popup')
    expect(verdict({}, { reasons: ['file-chooser'] })).toBe('file-chooser')
    expect(verdict({}, { reasons: ['download'] })).toBe('download')
    expect(verdict({}, { reasons: ['focus'] })).toBe('focus')
    // A same-URL link that reloads the document navigated.
    expect(verdict({}, { reasons: ['document'] })).toBe('nav')
    expect(verdict({}, { reasons: ['url'] })).toBe('nav')
  })

  test('the strongest movement wins; errors first', () => {
    expect(verdict({ dialogs: ['Copied'] }, { reasons: ['clipboard', 'pixels'] })).toBe('dialog')
    expect(verdict({}, { reasons: ['popup', 'clipboard', 'requests'] })).toBe('popup')
    expect(verdict({}, { reasons: ['focus', 'pixels'] })).toBe('focus')
    expect(verdict({}, { reasons: ['popup'], pageErrors: 1 })).toBe('error')
  })

  test('a fragment change is in place, not a navigation', () => {
    const diff = diffLandmarks(base, { ...base, url: `${base.url}#main-content` })
    expect(diff.navigated).toBe(false)
    expect(diff.fragmentChanged).toBe(true)
    expect(verdict({ url: `${base.url}#main-content` })).toBe('inline')
  })

  test('the three URL cases: path is nav, search-only and fragment-only are inline', () => {
    const mcp = 'http://h/_admin/mcp'
    const from = { ...base, url: mcp }
    const v = (url: string, reasons: readonly SignalReason[]) =>
      verdictOf({
        diff: diffLandmarks(from, { ...from, url }),
        requests: 0,
        serverErrors: 0,
        pageErrors: 0,
        reasons,
      })
    expect(diffLandmarks(from, { ...from, url: `${mcp}?tab=clients` }).searchChanged).toBe(true)
    expect(v(`${mcp}?tab=clients`, ['url-search'])).toBe('inline')
    expect(v(`${mcp}#clients`, [])).toBe('inline')
    expect(v('http://h/_admin/mcp/clients', ['url'])).toBe('nav')
  })

  test('the diff names what opened, closed and the new toast', () => {
    const diff = diffLandmarks(
      { ...base, dialogs: ['Search'], toasts: [{ text: 'Old', variant: 'success' }] },
      {
        ...base,
        dialogs: ['Invite'],
        toasts: [
          { text: 'Old', variant: 'success' },
          { text: 'Sent', variant: 'success' },
        ],
      }
    )
    expect(diff.opened).toEqual(['Invite'])
    expect(diff.closed).toEqual(['Search'])
    expect(diff.toast).toEqual({ text: 'Sent', variant: 'success' })
  })
})
