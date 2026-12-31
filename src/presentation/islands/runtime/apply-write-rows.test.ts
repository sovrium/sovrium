/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { asksBy, closePatch, openPatch, rowsOf, withLabelsOf } from './apply-write-rows'
import { createIslandQueryClient } from './query-client'
import type { PlannedReads } from './planned-query'

const drawerReads: PlannedReads = {
  reads: ['rooms'],
  class: 'rows',
  rows: { table: 'rooms', shape: 'record' },
}
const gridReads: PlannedReads = { reads: ['rooms'], class: 'rows', rows: { table: 'rooms' } }

describe('the saved record laid over the lists holding it', () => {
  test('a field read in every language keeps its map, whether the edit sent it or the answer computed it', () => {
    const client = createIslandQueryClient()
    client.getQueryCache().build(client, { queryKey: ['drawer'], meta: drawerReads })
    client.setQueryData(['drawer'], {
      record: { id: 4, title: { en: 'Oak room', fr: 'Salle du chêne' }, seats: 6, total: 6 },
      notFound: false,
    })
    client.getQueryCache().build(client, { queryKey: ['grid'], meta: gridReads })
    client.setQueryData(['grid'], { records: [{ id: 4, title: 'Oak room', seats: 6, total: 6 }] })
    const patch = openPatch(client, 'rooms', '4', { title: 'Oak hall', seats: 8 })
    // The answer is in one language: its title is a plain value, and the formula moved.
    closePatch(client, {
      table: 'rooms',
      id: '4',
      patch,
      saved: { id: 4, title: 'Oak hall', seats: 8, total: 8 },
    })
    expect(rowsOf(client.getQueryData(['drawer']), 'record')).toEqual([
      { id: 4, title: { en: 'Oak room', fr: 'Salle du chêne' }, seats: 8, total: 8 },
    ])
    expect(rowsOf(client.getQueryData(['grid']), 'records')).toEqual([
      { id: 4, title: 'Oak hall', seats: 8, total: 8 },
    ])
  })
})

describe('a refused change over lists carrying different fields of one record', () => {
  test('puts back each field from the row that held it, and writes nothing over a field a list never held', () => {
    const client = createIslandQueryClient()
    const listReads: PlannedReads = { reads: ['rooms'], class: 'rows', rows: { table: 'rooms' } }
    // The list carries only the title it draws; the grid carries the title and the seats.
    client.getQueryCache().build(client, { queryKey: ['list'], meta: listReads })
    client.setQueryData(['list'], { records: [{ id: 4, title: 'Oak room' }] })
    client.getQueryCache().build(client, { queryKey: ['grid'], meta: gridReads })
    client.setQueryData(['grid'], { records: [{ id: 4, title: 'Oak room', seats: 6 }] })
    const patch = openPatch(client, 'rooms', '4', { title: 'Oak hall', seats: 8 })
    closePatch(client, { table: 'rooms', id: '4', patch, saved: undefined })
    expect(rowsOf(client.getQueryData(['grid']), 'records')).toEqual([
      { id: 4, title: 'Oak room', seats: 6 },
    ])
    expect(rowsOf(client.getQueryData(['list']), 'records')).toEqual([
      { id: 4, title: 'Oak room', seats: 6 },
    ])
  })
})

/** A cached list of `rooms` under `queryKey`. */
const listKeyed = (queryKey: readonly unknown[]) => {
  const client = createIslandQueryClient()
  return client.getQueryCache().build(client, { queryKey, meta: gridReads })
}

describe('whether a list’s question names a field a write moved', () => {
  test('the fields a list asks each row to carry are no part of its question', () => {
    const projected = { fields: 'status,title', envelope: 'lean' }
    expect(
      asksBy(
        listKeyed(['list-records', 'rooms', undefined, undefined, undefined, 100, projected]),
        ['title']
      )
    ).toBe(false)
    expect(
      asksBy(listKeyed(['table-records', 'rooms', { fields: 'title,seats' }]), ['title'])
    ).toBe(false)
  })

  test('a filter or an order naming the field still is', () => {
    const projected = { fields: 'status,title', envelope: 'lean' }
    expect(
      asksBy(
        listKeyed(['list-records', 'rooms', undefined, 'title:eq:Oak', undefined, 100, projected]),
        ['title']
      )
    ).toBe(true)
    expect(asksBy(listKeyed(['table-records', 'rooms', 'title:asc']), ['title'])).toBe(true)
    expect(asksBy(listKeyed(['table-records', 'rooms', 'title:asc']), ['seats'])).toBe(false)
  })
})

describe('the labels a saved record carries for its keys', () => {
  test('a written key takes the label the answer gave it, and the labels of untouched fields stay', () => {
    const client = createIslandQueryClient()
    client.getQueryCache().build(client, { queryKey: ['grid'], meta: gridReads })
    client.setQueryData(['grid'], {
      records: [
        { id: 4, host: 101, wing: 7, _display: { host: 'Atelier Morel', wing: 'East wing' } },
      ],
    })
    const patch = openPatch(client, 'rooms', '4', { host: 102 })
    const saved = withLabelsOf({ id: 4, host: 102, _display: { host: 'Brasserie Caron' } }, [
      'host',
    ])
    closePatch(client, { table: 'rooms', id: '4', patch, saved })
    expect(rowsOf(client.getQueryData(['grid']), 'records')).toEqual([
      { id: 4, host: 102, wing: 7, _display: { host: 'Brasserie Caron', wing: 'East wing' } },
    ])
  })

  test('a written key the answer gave no label loses the label it held before', () => {
    const client = createIslandQueryClient()
    client.getQueryCache().build(client, { queryKey: ['grid'], meta: gridReads })
    client.setQueryData(['grid'], { records: [{ id: 4, host: 101, _display: { host: 'Morel' } }] })
    const patch = openPatch(client, 'rooms', '4', { host: null })
    closePatch(client, {
      table: 'rooms',
      id: '4',
      patch,
      saved: withLabelsOf({ id: 4, host: null }, ['host']),
    })
    expect(rowsOf(client.getQueryData(['grid']), 'records')).toEqual([{ id: 4, host: null }])
  })
})
