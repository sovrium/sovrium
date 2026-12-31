/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Effect } from 'effect'
import { AuthRepository } from '@/application/ports/repositories/auth/auth-repository'
import { DataSourceRepository } from '@/application/ports/repositories/tables/data-source-repository'
import { TableRepository } from '@/application/ports/repositories/tables/table-repository'
import { withinReach } from '@/application/ports/services/organization-boundary'
import { NEUTRAL_REACH } from '@/domain/models/app/auth/organization-reach-service'
import {
  findUnofferedLinkField,
  findUnofferedRepeatLink,
  unplannedLinkColumns,
  unplannedRepeatLinkColumns,
} from './submit-form-offered-links'
import type { App } from '@/domain/models/app'
import type { Form } from '@/domain/models/app/forms'

/** A newsroom whose drafts no visitor may read, and a comment linked to one post. */
const newsroom = {
  name: 'newsroom',
  tables: [
    {
      id: 1,
      name: 'posts',
      fields: [
        { id: 1, name: 'title', type: 'single-line-text' },
        { id: 2, name: 'status', type: 'single-line-text' },
      ],
      permissions: { read: 'all' },
    },
    {
      id: 2,
      name: 'comments',
      fields: [
        { id: 1, name: 'body', type: 'long-text' },
        {
          id: 2,
          name: 'post',
          type: 'relationship',
          relatedTable: 'posts',
          relationType: 'many-to-one',
          displayField: 'title',
        },
      ],
    },
  ],
} as unknown as App

const formOf = (
  fields: ReadonlyArray<Record<string, unknown>>,
  mapping?: Readonly<Record<string, string>>
): Form =>
  ({
    id: 1,
    name: 'comment',
    submitTo: { table: 'comments', ...(mapping === undefined ? {} : { mapping }) },
    fields,
  }) as unknown as Form

const body = { kind: 'table-field', column: 'body' }

/**
 * Every kind of question that can write the link today. The form's own
 * writes (`judgedByForm`) skip the records API's link checks, so each of
 * them must be planned: a new kind of question, or a new road into a column,
 * that is not would fail here.
 */
const LINK_WRITERS: ReadonlyArray<{
  readonly name: string
  readonly form: Form
  readonly mapped: Readonly<Record<string, unknown>>
}> = [
  {
    name: 'a question bound to the link',
    form: formOf([body, { kind: 'table-field', column: 'post' }]),
    mapped: { body: 'Hi', post: '7' },
  },
  {
    name: 'a hidden question bound to the link',
    form: formOf([body, { kind: 'table-field', column: 'post', hidden: true }]),
    mapped: { body: 'Hi', post: '7' },
  },
  {
    name: 'a standalone question the mapping files into the link',
    form: formOf([body, { kind: 'standalone', name: 'about', inputType: 'short-text' }], {
      about: 'post',
    }),
    mapped: { body: 'Hi', post: '7' },
  },
  {
    name: 'a standalone choice with its own source the mapping files into the link',
    form: formOf(
      [
        body,
        {
          kind: 'standalone',
          name: 'about',
          inputType: 'select',
          optionsSource: { table: 'posts', displayField: 'title', valueField: 'id' },
        },
      ],
      { about: 'post' }
    ),
    mapped: { body: 'Hi', post: '7' },
  },
  {
    name: 'a calculation the mapping files into the link',
    form: formOf([body, { kind: 'calculation', name: 'picked', formula: '7' }], {
      picked: 'post',
    }),
    mapped: { body: 'Hi', post: '7' },
  },
]

describe('unplannedLinkColumns: no link column reaches a form write unjudged', () => {
  for (const writer of LINK_WRITERS) {
    test(`${writer.name} is planned`, () => {
      expect(unplannedLinkColumns(newsroom, writer.form, writer.mapped)).toEqual([])
    })
  }

  test('a link column written with no question planning it is reported', () => {
    // No question asks for the link, yet the answers carry a key for it.
    const form = formOf([body], { ghost: 'post' })
    expect(unplannedLinkColumns(newsroom, form, { body: 'Hi', post: '7' })).toEqual(['post'])
  })

  test('a link left empty, and a column that is no link, are not reported', () => {
    const form = formOf([body], { ghost: 'post' })
    expect(unplannedLinkColumns(newsroom, form, { body: 'Hi', post: '' })).toEqual([])
    expect(unplannedLinkColumns(newsroom, formOf([body]), { body: 'Hi' })).toEqual([])
  })
})

/** The published posts a visitor may read; a draft is withheld as a missing one. */
const PUBLISHED = new Set(['7'])

const judged = (form: Form, mapped: Readonly<Record<string, unknown>>) => {
  const store = {
    fetchRecords: (
      _table: string,
      options: { readonly filter?: ReadonlyArray<{ readonly value?: unknown }> }
    ) => {
      const asked = (options.filter ?? []).flatMap((leaf) =>
        Array.isArray(leaf.value) ? (leaf.value as readonly string[]) : []
      )
      return Effect.succeed(asked.filter((key) => PUBLISHED.has(key)).map((id) => ({ id })))
    },
  }
  return Effect.runPromise(
    findUnofferedLinkField({ app: newsroom, form, mapped, visitor: undefined }).pipe(
      Effect.provideService(DataSourceRepository, store as never),
      Effect.provideService(AuthRepository, {} as never),
      Effect.provideService(TableRepository, {} as never),
      withinReach(NEUTRAL_REACH)
    )
  )
}

describe('findUnofferedLinkField: an answer mapped into a link is judged as a link question', () => {
  const mappedForm = formOf(
    [body, { kind: 'standalone', name: 'about', inputType: 'short-text' }],
    { about: 'post' }
  )

  test('a mapped answer naming a row the visitor may read is accepted', async () => {
    expect(await judged(mappedForm, { body: 'Hi', post: '7' })).toBeUndefined()
  })

  test('a mapped answer naming a row she may not read is refused, as a missing one', async () => {
    expect(await judged(mappedForm, { body: 'Hi', post: '8' })).toBe('post')
    expect(await judged(mappedForm, { body: 'Hi', post: '99999' })).toBe('post')
  })

  test('a link column no question plans is refused before anything is read', async () => {
    const store = { fetchRecords: () => Effect.die('nothing should be read') }
    const verdict = await Effect.runPromise(
      findUnofferedLinkField({
        app: newsroom,
        form: formOf([body], { ghost: 'post' }),
        mapped: { body: 'Hi', post: '7' },
        visitor: undefined,
      }).pipe(
        Effect.provideService(DataSourceRepository, store as never),
        Effect.provideService(AuthRepository, {} as never),
        Effect.provideService(TableRepository, {} as never),
        withinReach(NEUTRAL_REACH)
      )
    )
    expect(verdict).toBe('post')
  })
})

/** A comment form whose group lists related posts, offered only from the featured ones. */
const groupForm = (optionsSource?: Readonly<Record<string, unknown>>): Form =>
  formOf([
    body,
    {
      kind: 'repeat',
      name: 'related',
      label: 'Related posts',
      table: 'comments',
      link: 'parent',
      fields: [
        {
          kind: 'table-field',
          column: 'post',
          ...(optionsSource === undefined ? {} : { optionsSource }),
        },
      ],
    },
  ])

/** The groups refused, and the filters each read asked the posts table for. */
const askedWith = async (form: Form) => {
  const asked: unknown[] = []
  const store = {
    fetchRecords: (
      _table: string,
      options: { readonly filter?: ReadonlyArray<{ readonly value?: unknown }> }
    ) => {
      asked.push(options.filter)
      return Effect.succeed([{ id: '7' }])
    },
  }
  const refused = await Effect.runPromise(
    findUnofferedRepeatLink({
      app: newsroom,
      form,
      mapped: { body: 'Hi', related: [{ post: '7' }] },
      visitor: undefined,
    }).pipe(
      Effect.provideService(DataSourceRepository, store as never),
      Effect.provideService(AuthRepository, {} as never),
      Effect.provideService(TableRepository, {} as never),
      withinReach(NEUTRAL_REACH)
    )
  )
  return { refused, asked: JSON.stringify(asked) }
}

describe("findUnofferedRepeatLink: a group's link question reads its own optionsSource", () => {
  test('its own source narrows the rows a row may name', async () => {
    const featured = { field: 'status', operator: 'eq', value: 'featured' }
    const { refused, asked } = await askedWith(
      groupForm({ table: 'posts', displayField: 'title', valueField: 'id', filter: [featured] })
    )
    expect(refused).toBeUndefined()
    expect(asked).toContain('featured')
  })

  test("with none, the related table's rows are read, unfiltered", async () => {
    const { asked } = await askedWith(groupForm())
    expect(asked).not.toContain('featured')
  })
})

describe("unplannedRepeatLinkColumns: no group row's link reaches the form's write unjudged", () => {
  const group = {
    kind: 'repeat' as const,
    name: 'related',
    label: 'Related posts',
    table: 'comments',
    link: 'parent',
  }

  test("a group's link question is planned", () => {
    const asked = { ...group, fields: [{ column: 'post' }] }
    expect(unplannedRepeatLinkColumns(newsroom, asked, [{ post: '7' }])).toEqual([])
  })

  test('a link column a row carries with no question asking it is reported', () => {
    const unasked = { ...group, fields: [{ column: 'body' }] }
    expect(unplannedRepeatLinkColumns(newsroom, unasked, [{ body: 'Hi', post: '7' }])).toEqual([
      'post',
    ])
    expect(unplannedRepeatLinkColumns(newsroom, unasked, [{ body: 'Hi' }])).toEqual([])
  })
})
