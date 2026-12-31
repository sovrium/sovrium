/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { withSharedFilter } from './shared-filter-param'

const own = JSON.stringify({ and: [{ field: 'archived', operator: 'equals', value: false }] })
const published = JSON.stringify({ and: [{ field: 'status', operator: 'equals', value: 'paid' }] })

describe('withSharedFilter', () => {
  test('keeps the own filter when nothing is published', () => {
    expect(withSharedFilter(own, {})).toEqual({ filterParam: own, extraParams: {} })
    expect(withSharedFilter(own, { filter: '' })).toEqual({ filterParam: own, extraParams: {} })
  })

  test('sends the published filter alone when there is no own filter', () => {
    expect(withSharedFilter(undefined, { filter: published }).filterParam).toBe(published)
  })

  test('narrows the own filter with the published one', () => {
    expect(JSON.parse(withSharedFilter(own, { filter: published }).filterParam ?? '')).toEqual({
      and: [JSON.parse(own), JSON.parse(published)],
    })
  })

  test('narrows the own filter with a published `field:value` shorthand too', () => {
    expect(JSON.parse(withSharedFilter(own, { filter: 'status:paid' }).filterParam ?? '')).toEqual({
      and: [JSON.parse(own), JSON.parse(published)],
    })
  })

  test('never lets a published filter replace the own one', () => {
    // An author scoping a view to `owner = <the reader>` must not see that
    // scope lifted by whatever a bar on the page publishes — the documented
    // contract is that `dataSource.filter` is always applied.
    const mine = JSON.stringify({ and: [{ field: 'owner', operator: 'equals', value: 'u1' }] })
    const theirs = JSON.stringify({ and: [{ field: 'owner', operator: 'equals', value: 'u2' }] })
    expect(JSON.parse(withSharedFilter(mine, { filter: theirs }).filterParam ?? '')).toEqual({
      and: [JSON.parse(mine), JSON.parse(theirs)],
    })
    expect(withSharedFilter(mine, { filter: 'not a filter' }).filterParam).toBe(mine)
  })

  test('passes a published `filter` key to nothing but the filter', () => {
    expect(withSharedFilter(own, { filter: published, q: 'ada' }).extraParams).toEqual({
      q: 'ada',
    })
  })

  test('forwards the other published params, empty ones dropped', () => {
    expect(withSharedFilter(undefined, { q: 'ada', period: '' }).extraParams).toEqual({ q: 'ada' })
  })

  test('ANDs each control condition with the bar and the own filter', () => {
    const tree = JSON.parse(
      withSharedFilter(own, { filter: published, '@eq:stage': 'lead', '@in:owner': 'a,b' })
        .filterParam ?? ''
    )
    expect(tree).toEqual({
      and: [
        JSON.parse(own),
        {
          and: [
            JSON.parse(published),
            { field: 'stage', operator: 'equals', value: 'lead' },
            { field: 'owner', operator: 'in', value: ['a', 'b'] },
          ],
        },
      ],
    })
  })

  test('a withdrawn condition adds nothing', () => {
    expect(withSharedFilter(undefined, { '@eq:stage': '' }).filterParam).toBeUndefined()
  })
})
