/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { collectPageBindingViolations } from './page-binding-validation'

/** A choice control contributing one param to a shared-filter channel. */
const publisher = (param: string, bindTo = 'runs-filter') => ({
  type: 'select',
  props: { id: `${param}-filter` },
  options: [{ value: 'x' }],
  publishes: { bindTo, param },
})

/** A grid merging a channel's bag — the whole bag, or a named subset. */
const subscriber = (params?: readonly string[], bindTo = 'runs-filter') => ({
  type: 'table',
  dataSource: {
    system: {
      endpoint: '/api/admin/automations/runs',
      bindTo,
      sharedFilter: params === undefined ? {} : { params },
    },
  },
})

describe('collectPageBindingViolations — shared-filter channels', () => {
  test('accepts two publishers contributing different params to one channel', () => {
    expect(
      collectPageBindingViolations({
        name: 'runs',
        path: '/runs',
        components: [publisher('automationName'), publisher('status'), subscriber()],
      })
    ).toEqual([])
  })

  test('accepts a subscriber consuming a subset of what its channel publishes', () => {
    expect(
      collectPageBindingViolations({
        name: 'runs',
        path: '/runs',
        components: [publisher('automationName'), publisher('status'), subscriber(['status'])],
      })
    ).toEqual([])
  })

  test('rejects two publishers contributing the SAME param to one channel', () => {
    const [violation] = collectPageBindingViolations({
      name: 'runs',
      path: '/runs',
      components: [publisher('status'), { ...publisher('status'), props: { id: 'other' } }],
    })
    expect(violation).toContain('two shared-filter publishers contributing "status"')
    expect(violation).toContain('runs-filter')
  })

  test('accepts the same param on two DIFFERENT channels', () => {
    expect(
      collectPageBindingViolations({
        name: 'runs',
        path: '/runs',
        components: [publisher('status'), publisher('status', 'other-filter')],
      })
    ).toEqual([])
  })

  test('rejects a subscriber consuming a param its channel never publishes', () => {
    const [violation] = collectPageBindingViolations({
      name: 'runs',
      path: '/runs',
      components: [publisher('automationName'), subscriber(['from', 'to'])],
    })
    expect(violation).toContain('consuming "from"')
    expect(violation).toContain('publishes only "automationName"')
  })

  test('skips a channel no publisher on this page claims', () => {
    // A `bindTo` naming a `search-input` is a SCALAR publisher whose params the
    // subscriber itself names, and a publisher may legitimately live outside
    // the page. Neither may be refused.
    expect(
      collectPageBindingViolations({
        name: 'runs',
        path: '/runs',
        components: [{ type: 'search-input', props: { id: 'q' } }, subscriber(['search'], 'q')],
      })
    ).toEqual([])
  })

  test('never reads a bindTo carrying no sharedFilter — the legacy search binding', () => {
    expect(
      collectPageBindingViolations({
        name: 'runs',
        path: '/runs',
        components: [
          publisher('automationName'),
          {
            type: 'table',
            dataSource: { system: { endpoint: '/api/x', bindTo: 'runs-filter' } },
          },
        ],
      })
    ).toEqual([])
  })

  test("counts a range picker's `params` as the keys it publishes", () => {
    const picker = {
      type: 'date-range-picker',
      publishes: { bindTo: 'runs-filter', params: { from: 'from', to: 'to' } },
    }
    expect(
      collectPageBindingViolations({
        name: 'runs',
        path: '/runs',
        components: [publisher('q'), picker, subscriber(['q', 'from', 'to'])],
      })
    ).toEqual([])
    const [violation] = collectPageBindingViolations({
      name: 'runs',
      path: '/runs',
      components: [publisher('q'), picker, subscriber(['q', 'stage'])],
    })
    expect(violation).toContain('consuming "stage"')
    expect(violation).toContain('publishes only "q", "from", "to"')
  })
})
