/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  addRequestCounts,
  isSkipLink,
  NO_REQUESTS,
  pagePathOf,
  PIXEL_DIFF_THRESHOLD,
  requestCountsLine,
  requestTypeOf,
  searchOf,
  signalReasonsOf,
  type ActionSignals,
} from './action-signals'

const URL_BEFORE = 'http://h/_admin/'

const quiet: ActionSignals = {
  urlAfter: URL_BEFORE,
  documentLoads: 0,
  pixelDiff: 0,
  popups: [],
  fileChoosers: 0,
  clipboardWrites: 0,
  downloads: [],
  requestsByType: NO_REQUESTS,
}

const reasons = (over: Partial<ActionSignals>, skipLink = false, focusBefore?: string) =>
  signalReasonsOf(URL_BEFORE, { ...quiet, ...over }, skipLink, focusBefore)

describe('signalReasonsOf', () => {
  test('every signal quiet gives no reason', () => {
    expect(reasons({})).toEqual([])
    expect(reasons({ pixelDiff: null })).toEqual([])
    expect(reasons({ pixelDiff: PIXEL_DIFF_THRESHOLD / 2 })).toEqual([])
  })

  test('each non-DOM signal names itself', () => {
    expect(reasons({ urlAfter: 'http://h/_admin/users' })).toEqual(['url'])
    expect(reasons({ documentLoads: 1 })).toEqual(['document'])
    expect(reasons({ popups: ['http://h/_admin/docs'] })).toEqual(['popup'])
    expect(reasons({ downloads: ['export.csv'] })).toEqual(['download'])
    expect(reasons({ fileChoosers: 1 })).toEqual(['file-chooser'])
    expect(reasons({ clipboardWrites: 1 })).toEqual(['clipboard'])
    expect(reasons({ pixelDiff: 0.4 })).toEqual(['pixels'])
    expect(reasons({ requestsByType: { ...NO_REQUESTS, other: 2 } })).toEqual(['requests'])
  })

  test('a fragment-only change is not a URL change', () => {
    expect(reasons({ urlAfter: `${URL_BEFORE}#main-content` })).toEqual([])
  })

  test('path, search and fragment: only a path change is `url`', () => {
    // The MCP page's "Clients" tab rewrites ?tab=… and stays on the page.
    const mcp = 'http://h/_admin/mcp'
    const of = (after: string) =>
      signalReasonsOf(mcp, { ...quiet, urlAfter: after }, false, undefined)
    expect(of(`${mcp}?tab=clients`)).toEqual(['url-search'])
    expect(signalReasonsOf(`${mcp}?tab=keys`, { ...quiet, urlAfter: mcp }, false)).toEqual([
      'url-search',
    ])
    expect(of(`${mcp}#clients`)).toEqual([])
    expect(of('http://h/_admin/mcp/clients')).toEqual(['url'])
    expect(of('http://h/_admin/users?tab=clients')).toEqual(['url'])
  })

  test('focus counts for a skip link only, and only when it moved', () => {
    expect(reasons({ focusTarget: 'main#main-content' }, true, 'a')).toEqual(['focus'])
    expect(reasons({ focusTarget: 'a' }, true, 'a')).toEqual([])
    expect(reasons({ focusTarget: 'main#main-content' }, false, 'a')).toEqual([])
  })
})

describe('pagePathOf / searchOf', () => {
  test('split a URL into its page, its search, and drop the fragment', () => {
    expect(pagePathOf('http://h/_admin/mcp?tab=clients#x')).toBe('http://h/_admin/mcp')
    expect(searchOf('http://h/_admin/mcp?tab=clients#x')).toBe('?tab=clients')
    expect(searchOf('http://h/_admin/mcp#x?y')).toBe('')
  })
})

describe('request buckets', () => {
  test('fetch, xhr and document keep their names; everything else is other', () => {
    expect(
      ['fetch', 'xhr', 'document', 'script', 'image', 'eventsource'].map(requestTypeOf)
    ).toEqual(['fetch', 'xhr', 'document', 'other', 'other', 'other'])
  })

  test('counts add and print in a fixed order', () => {
    const sum = addRequestCounts(
      { fetch: 1, xhr: 0, document: 1, other: 2 },
      { fetch: 2, xhr: 1, document: 0, other: 0 }
    )
    expect(requestCountsLine(sum)).toBe('fetch 3 · xhr 1 · document 1 · other 2')
  })
})

describe('isSkipLink', () => {
  test('an in-page fragment link is a skip link; a route or a bare # is not', () => {
    expect(isSkipLink({ role: 'link', href: '#main-content' })).toBe(true)
    expect(isSkipLink({ role: 'link', href: '/users' })).toBe(false)
    expect(isSkipLink({ role: 'link', href: '#' })).toBe(false)
    expect(isSkipLink({ role: 'button', href: '#main-content' })).toBe(false)
    expect(isSkipLink({ role: 'link' })).toBe(false)
  })
})
