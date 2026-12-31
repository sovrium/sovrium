/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { regionsAskedOf, regionsRun } from './region-partial'
import type { Context } from 'hono'

const A = 'aaaaaaaaaaaaaaaa'
const B = 'bbbbbbbbbbbbbbbb'

const asked = (
  headers: Readonly<Record<string, string>>,
  query: Readonly<Record<string, string>> = {}
) =>
  regionsAskedOf({
    req: {
      header: (name: string) => headers[name],
      query: (name: string) => query[name],
    },
  } as unknown as Context)

const drawn = (id: string, text: string): string =>
  `<ul data-testid="${text}" data-sovrium-region="${id}"><li>${text}</li></ul>`

describe('what a request asks of a page’s regions', () => {
  test('any other page request asks for none', () => {
    expect(asked({})).toBeUndefined()
    expect(asked({ 'X-Sovrium-Partial': 'content' })).toBeUndefined()
    expect(asked({}, { _partial: '1' })).toBeUndefined()
  })

  test('the tables a write changed, and regions by id, each once', () => {
    expect(
      asked({ 'X-Sovrium-Partial': 'regions', 'X-Sovrium-Tables': 'projects, tasks,projects' })
    ).toEqual({ tables: ['projects', 'tasks'], ids: [] })
    expect(
      asked({
        'X-Sovrium-Partial': 'regions',
        'X-Sovrium-Regions': `${A},${B}`,
        'X-Sovrium-Tables': 'projects',
      })
    ).toEqual({ tables: ['projects'], ids: [A, B] })
  })

  test('the ask is made in headers: an address naming it asks for the page, as any other does', () => {
    expect(asked({}, { _partial: 'regions', _regions: A, _tables: 'projects' })).toBeUndefined()
    // What an address names is never read beside the header either.
    expect(asked({ 'X-Sovrium-Partial': 'regions' }, { _regions: A, _tables: 'projects' })).toEqual(
      { tables: [], ids: [] }
    )
  })

  test('more than 20 tables or ids is refused, and so is an id no page writes', () => {
    const many = Array.from({ length: 21 }, (_, index) => `t${String(index)}`).join(',')
    const regions = (ids: string) =>
      asked({ 'X-Sovrium-Partial': 'regions', 'X-Sovrium-Regions': ids })
    expect(asked({ 'X-Sovrium-Partial': 'regions', 'X-Sovrium-Tables': many })).toBe('refused')
    expect(regions('short')).toBe('refused')
    expect(regions(`${A}"><script>`)).toBe('refused')
  })

  test('a name that could be no table is ignored, never refused', () => {
    expect(
      asked({ 'X-Sovrium-Partial': 'regions', 'X-Sovrium-Tables': 'projects,<b>,../x' })
    ).toEqual({ tables: ['projects'], ids: [] })
  })
})

describe('one regions request', () => {
  const compiled = [
    { id: A, reads: ['projects'] },
    { id: B, reads: ['suppliers'] },
  ]
  const page = `<main>${drawn(A, 'projects')}<p>between</p>${drawn(B, 'suppliers')}</main>`

  test('answers the regions reading a written table, and tells the render to draw them alone', () => {
    const run = regionsRun({ tables: ['projects'], ids: [] }, true)
    expect([...(run.request.only(compiled) ?? [])]).toEqual([A])
    expect(run.answer(page)).toEqual({ body: drawn(A, 'projects'), missing: [] })
  })

  test('a visitor’s page is drawn whole and cut', () => {
    const run = regionsRun({ tables: ['suppliers'], ids: [] }, false)
    expect(run.request.only(compiled)).toBeUndefined()
    expect(run.answer(page).body).toBe(drawn(B, 'suppliers'))
  })

  test('an id the page does not compile, and one it does not draw for this reader, are missing alike', () => {
    const run = regionsRun({ tables: [], ids: [A, B, 'cccccccccccccccc'] }, true)
    run.request.only(compiled)
    expect(run.answer(`<main>${drawn(A, 'projects')}</main>`)).toEqual({
      body: drawn(A, 'projects'),
      missing: [B, 'cccccccccccccccc'],
    })
  })

  test('a region a written table concerns that the page does not draw is left out without a word', () => {
    const run = regionsRun({ tables: ['suppliers'], ids: [] }, true)
    run.request.only(compiled)
    expect(run.answer(`<main>${drawn(A, 'projects')}</main>`)).toEqual({ body: '', missing: [] })
  })

  test('an id written in a record’s text is never read as a region', () => {
    const run = regionsRun({ tables: [], ids: [A] }, true)
    run.request.only(compiled)
    const text = `<p>data-sovrium-region=&quot;${A}&quot;</p>`
    expect(run.answer(`<main>${text}</main>`).body).toBe('')
  })

  test('an id a record’s rich text spells beside a region drawn is still missing', () => {
    const run = regionsRun({ tables: [], ids: [A, B] }, true)
    run.request.only(compiled)
    // Rich text keeps its quotes: the words read as a region's attribute, in no opening tag.
    const spelled = `<ul data-sovrium-region="${A}"><li><p>see data-sovrium-region="${B}"</p></li></ul>`
    expect(run.answer(`<main>${spelled}</main>`)).toEqual({ body: spelled, missing: [B] })
  })

  test('a request that concerns no region draws none, whoever asks', () => {
    for (const alone of [true, false]) {
      const none = regionsRun({ tables: [], ids: [] }, alone)
      expect([...(none.request.only(compiled) ?? ['the whole page'])]).toEqual([])
      const unread = regionsRun({ tables: ['invoices'], ids: [] }, alone)
      expect([...(unread.request.only(compiled) ?? ['the whole page'])]).toEqual([])
    }
  })

  test('with no table asked, a region whose reads are not known is not concerned', () => {
    const run = regionsRun({ tables: [], ids: [] }, true)
    expect([...(run.request.only([{ id: A, reads: undefined }]) ?? [])]).toEqual([])
    const written = regionsRun({ tables: ['projects'], ids: [] }, true)
    expect([...(written.request.only([{ id: A, reads: undefined }]) ?? [])]).toEqual([A])
  })

  test('a region nested in an element of its own tag is cut at its own close', () => {
    const nested = `<ul data-sovrium-region="${A}"><li><ul><li>x</li></ul></li></ul>`
    const run = regionsRun({ tables: [], ids: [A] }, true)
    run.request.only(compiled)
    expect(run.answer(`<main>${nested}<ul><li>after</li></ul></main>`).body).toBe(nested)
  })
})
