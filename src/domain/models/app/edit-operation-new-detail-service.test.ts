/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  detailPlacesWords,
  showNewDetail,
  type DetailPlace,
  type NewDetail,
} from './edit-operation-new-detail-service'

const PHONE: NewDetail = {
  table: 'clients',
  field: 'phone',
  type: 'phone-number',
  isSecret: false,
  isFilledByApp: false,
}

const LIST = {
  type: 'table',
  dataSource: { table: 'clients' },
  columns: [{ field: 'name' }, { type: 'actions', actions: [] }],
}
const SHEET = {
  type: 'sheet',
  dataSource: { table: 'clients' },
  recordFields: [{ name: 'name', type: 'single-line-text' }],
}
const FORM = {
  name: 'new-client',
  submitTo: { table: 'clients' },
  fields: [
    { kind: 'table-field', column: 'name' },
    { kind: 'standalone', name: 'how' },
  ],
}

const app = (read: unknown, more: Readonly<Record<string, unknown>> = {}) => ({
  tables: [{ name: 'clients', permissions: { read } }],
  pages: [
    { name: 'clients', access: 'authenticated', components: [LIST, { children: [SHEET] }] },
    { name: 'directory', components: [LIST] },
  ],
  forms: [
    { ...FORM, access: { require: 'authenticated' } },
    { ...FORM, name: 'enquiry' },
  ],
  ...more,
})

const named = ({ kind, screen }: DetailPlace): string => `${kind}:${screen}`

describe('showNewDetail', () => {
  test('adds it after the last detail named, before the actions of a row', () => {
    const { doc } = showNewDetail(app('authenticated'), PHONE, true)
    expect(doc).toMatchObject({
      pages: [
        {
          components: [
            { columns: [{ field: 'name' }, { field: 'phone' }, { type: 'actions' }] },
            {
              children: [
                {
                  recordFields: [
                    { name: 'name', type: 'single-line-text' },
                    { name: 'phone', type: 'phone-number' },
                  ],
                },
              ],
            },
          ],
        },
        { components: [{ columns: [{}, { field: 'phone' }, {}] }] },
      ],
      forms: [
        {
          fields: [
            { column: 'name' },
            { kind: 'table-field', column: 'phone' },
            { kind: 'standalone' },
          ],
        },
        { name: 'enquiry', fields: FORM.fields },
      ],
    })
  })

  test('leaves alone what a visitor sees: an open form, an open page of records anyone reads', () => {
    const { doc, shown, leftAlone } = showNewDetail(app('all'), PHONE, true)
    expect(shown.map(named)).toEqual(['list:clients', 'record sheet:clients', 'form:new-client'])
    expect(leftAlone.map(named)).toEqual(['list:directory', 'form:enquiry'])
    expect(doc).toMatchObject({ pages: [{}, { components: [LIST] }] })
  })

  test('shows it everywhere in an app nobody signs in to', () => {
    const { shown, leftAlone } = showNewDetail(app('all'), PHONE, false)
    expect(shown).toHaveLength(5)
    expect(leftAlone).toEqual([])
  })

  test('leaves alone a shared part an open page wears, through another part too', () => {
    const shared = {
      components: [
        { name: 'frame', children: [{ component: 'client-list' }] },
        { name: 'client-list', ...LIST },
      ],
      pages: [
        { name: 'clients', access: 'authenticated', components: [{ component: 'client-list' }] },
        { name: 'directory', components: [{ component: 'frame' }] },
      ],
      forms: [],
    }
    const open = showNewDetail(app('all', shared), PHONE, true)
    expect(open.shown).toEqual([])
    expect(open.leftAlone.map(named)).toEqual(['list:clients', 'list:directory'])
    const closed = showNewDetail(app('authenticated', shared), PHONE, true)
    expect(closed.leftAlone).toEqual([])
    expect(closed.shown).toHaveLength(2)
  })

  test('asks a secret in the forms alone, and never asks what the app fills by itself', () => {
    const secret = showNewDetail(app('authenticated'), { ...PHONE, isSecret: true }, true)
    expect(secret.shown.map(named)).toEqual(['form:new-client'])
    const filled = showNewDetail(app('authenticated'), { ...PHONE, isFilledByApp: true }, true)
    expect(filled.shown.some(({ kind }) => kind === 'form')).toBe(false)
  })

  test('joins the step and the group of the question before it', () => {
    const form = {
      ...FORM,
      access: { require: 'authenticated' },
      steps: [
        { id: 'who', fields: ['name'] },
        { id: 'how', fields: ['how'] },
      ],
      fieldGroups: [{ label: 'Who', fields: ['name'] }],
    }
    const { doc } = showNewDetail(app('authenticated', { forms: [form] }), PHONE, true)
    expect(doc).toMatchObject({
      forms: [
        {
          steps: [{ fields: ['name', 'phone'] }, { fields: ['how'] }],
          fieldGroups: [{ fields: ['name', 'phone'] }],
        },
      ],
    })
  })

  test('leaves a list that names no detail, or shows another kind of thing', () => {
    const pages = [
      {
        name: 'tasks',
        components: [
          { ...LIST, dataSource: { table: 'tasks' } },
          { type: 'table', dataSource: { table: 'clients' } },
        ],
      },
    ]
    const { doc, shown } = showNewDetail(app('all', { pages, forms: [] }), PHONE, false)
    expect(shown).toEqual([])
    expect(doc).toMatchObject({ pages })
  })
})

const at = (kind: DetailPlace['kind'], ...screens: readonly string[]): readonly DetailPlace[] =>
  screens.map((screen) => ({ kind, screen }))

const say = ({ screen }: DetailPlace): string => screen

describe('detailPlacesWords', () => {
  test('names each place, and what was left alone', () => {
    expect(
      detailPlacesWords(
        {
          shown: [...at('list', 'Clients'), ...at('form', 'New client')],
          leftAlone: at('list', 'Directory'),
        },
        say
      )
    ).toBe(
      ' It shows in the list on Clients and in the form New client. Anyone can open Directory, so it was not added there.'
    )
  })

  test('counts the places past the third, and says nothing when there is none', () => {
    const shown = at('list', 'A', 'B', 'C', 'D', 'E')
    expect(detailPlacesWords({ shown, leftAlone: [] }, say)).toBe(
      ' It shows in the list on A, B, C and 2 more.'
    )
    expect(detailPlacesWords({ shown: [], leftAlone: [] }, say)).toBe('')
  })
})
