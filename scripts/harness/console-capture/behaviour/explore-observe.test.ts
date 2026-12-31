/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { NO_REQUESTS, type SignalReason } from './action-signals'
import { diffLandmarks, type Landmarks } from './dom-diff'
import { observedVerdict, type Observation } from './explore-observe'

const page: Landmarks = {
  url: 'http://h/_admin/submissions/add-contact',
  dialogs: [],
  menus: 0,
  alerts: [],
  toasts: [],
  rows: 3,
  forms: 1,
  invalidFields: [],
  activeElement: 'button',
  expanded: 0,
  open: 0,
  hidden: 0,
  nodes: 500,
}

const observation = (after: Partial<Landmarks>, why: readonly SignalReason[]): Observation => ({
  after: { ...page, ...after },
  diff: diffLandmarks(page, { ...page, ...after }),
  signals: {
    urlAfter: after.url ?? page.url,
    documentLoads: 0,
    pixelDiff: 0,
    popups: [],
    fileChoosers: 0,
    clipboardWrites: 0,
    downloads: [],
    requestsByType: NO_REQUESTS,
    why,
  },
})

const quiet = { requests: 0, serverErrors: 0, pageErrors: 0 }

describe('observedVerdict: a form run is judged like a clicked item', () => {
  test('a submission that only moved pixels or wrote ?search is inline, never nothing', () => {
    expect(observedVerdict(observation({}, []), quiet)).toBe('nothing')
    expect(observedVerdict(observation({}, ['pixels']), quiet)).toBe('inline')
    expect(
      observedVerdict(observation({ url: `${page.url}?tab=insights` }, ['url-search']), quiet)
    ).toBe('inline')
  })

  test('a document load or a new path is nav; a tab is popup; errors first', () => {
    expect(observedVerdict(observation({}, ['document']), quiet)).toBe('nav')
    expect(observedVerdict(observation({ url: 'http://h/_admin/x' }, ['url']), quiet)).toBe('nav')
    expect(observedVerdict(observation({}, ['popup']), quiet)).toBe('popup')
    expect(observedVerdict(observation({}, ['popup']), { ...quiet, serverErrors: 1 })).toBe('error')
  })
})
