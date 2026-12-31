/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  buildRecordDisplayLabels,
  buildUserDisplayLabels,
  collectReferencedUserIds,
  getRelationshipDisplaySpecs,
  getUserDisplayFieldNames,
  parseRequestedLabels,
  withAuthorshipStamps,
} from './relationship-display-fields'
import type { App } from '@/domain/models/app'

const app = {
  name: 'labels-app',
  tables: [
    {
      id: 1,
      name: 'authors',
      fields: [
        { id: 1, name: 'name', type: 'single-line-text' },
        { id: 2, name: 'email', type: 'email' },
      ],
      permissions: {
        read: 'authenticated',
        fields: [{ field: 'email', read: ['admin'] }],
      },
    },
    {
      id: 2,
      name: 'channels',
      fields: [{ id: 1, name: 'name', type: 'single-line-text' }],
      permissions: { read: ['admin', 'group:ops'] },
    },
    {
      id: 3,
      name: 'posts',
      fields: [
        { id: 1, name: 'title', type: 'single-line-text' },
        {
          id: 2,
          name: 'author',
          type: 'relationship',
          relatedTable: 'authors',
          relationType: 'many-to-one',
          displayField: 'email',
        },
        {
          id: 3,
          name: 'editor',
          type: 'relationship',
          relatedTable: 'authors',
          relationType: 'many-to-one',
          displayField: 'name',
        },
        {
          id: 4,
          name: 'channel',
          type: 'relationship',
          relatedTable: 'channels',
          relationType: 'many-to-one',
        },
      ],
    },
  ],
} as unknown as App

const fieldsOf = (specs: ReturnType<typeof getRelationshipDisplaySpecs>) =>
  specs.map((spec) => `${spec.fieldName}:${spec.displayField}`)

describe('parseRequestedLabels', () => {
  test('reads comma-separated field:relatedField pairs', () => {
    expect(parseRequestedLabels('channel:name, author : email')).toEqual([
      { fieldName: 'channel', displayField: 'name' },
      { fieldName: 'author', displayField: 'email' },
    ])
  })

  test('drops malformed entries instead of failing', () => {
    expect(parseRequestedLabels('channel,:name,channel:,a:b:c,,ok:yes')).toEqual([
      { fieldName: 'ok', displayField: 'yes' },
    ])
  })

  test('an absent or empty parameter asks for nothing', () => {
    expect(parseRequestedLabels(undefined)).toEqual([])
    expect(parseRequestedLabels('')).toEqual([])
  })
})

describe('getRelationshipDisplaySpecs — who may see a label', () => {
  test('an admin gets every declared label', () => {
    expect(
      fieldsOf(getRelationshipDisplaySpecs(app, 'posts', { role: 'admin', signedOut: false }))
    ).toEqual(['author:email', 'editor:name'])
  })

  test('a member loses the label read from a column only admins may read', () => {
    expect(
      fieldsOf(getRelationshipDisplaySpecs(app, 'posts', { role: 'member', signedOut: false }))
    ).toEqual(['editor:name'])
  })

  test('a label from a table the reader may not read is dropped', () => {
    const requested = [{ fieldName: 'channel', displayField: 'name' }]
    expect(
      fieldsOf(
        getRelationshipDisplaySpecs(app, 'posts', { role: 'member', signedOut: false }, requested)
      )
    ).toEqual(['editor:name'])
  })

  test('a group grant on the related table admits the reader', () => {
    const requested = [{ fieldName: 'channel', displayField: 'name' }]
    expect(
      fieldsOf(
        getRelationshipDisplaySpecs(
          app,
          'posts',
          { role: 'member', groups: ['ops'], signedOut: false },
          requested
        )
      )
    ).toEqual(['editor:name', 'channel:name'])
  })

  test('an unknown table resolves no label', () => {
    expect(getRelationshipDisplaySpecs(app, 'nope', { role: 'admin', signedOut: false })).toEqual(
      []
    )
    expect(
      getRelationshipDisplaySpecs(undefined, 'posts', { role: 'admin', signedOut: false })
    ).toEqual([])
  })
})

describe('getRelationshipDisplaySpecs — requested labels', () => {
  test('a requested pair overrides the declared label of the same field', () => {
    const requested = [{ fieldName: 'author', displayField: 'name' }]
    expect(
      fieldsOf(
        getRelationshipDisplaySpecs(app, 'posts', { role: 'member', signedOut: false }, requested)
      )
    ).toEqual(['author:name', 'editor:name'])
  })

  test('a pair on a non-relationship field or naming a missing column is ignored', () => {
    const requested = [
      { fieldName: 'title', displayField: 'name' },
      { fieldName: 'editor', displayField: 'nom' },
      { fieldName: 'ghost', displayField: 'name' },
    ]
    expect(
      fieldsOf(
        getRelationshipDisplaySpecs(app, 'posts', { role: 'admin', signedOut: false }, requested)
      )
    ).toEqual(['author:email', 'editor:name'])
  })

  test('asking cannot widen what the reader may see: the declared label stands', () => {
    const requested = [{ fieldName: 'editor', displayField: 'email' }]
    const asRole = (role: string) =>
      fieldsOf(getRelationshipDisplaySpecs(app, 'posts', { role, signedOut: false }, requested))
    expect(asRole('member')).toEqual(['editor:name'])
    expect(asRole('admin')).toEqual(['author:email', 'editor:email'])
  })
})

/** An app WITH auth whose `posts` are public and whose `authors` read as given. */
const withAuth = (readOfAuthors: unknown) =>
  ({
    name: 'public-app',
    auth: { strategies: [{ type: 'emailAndPassword' }] },
    tables: [
      {
        id: 1,
        name: 'authors',
        fields: [{ id: 1, name: 'name', type: 'single-line-text' }],
        ...(readOfAuthors === undefined ? {} : { permissions: { read: readOfAuthors } }),
      },
      {
        id: 2,
        name: 'posts',
        fields: [
          {
            id: 1,
            name: 'author',
            type: 'relationship',
            relatedTable: 'authors',
            relationType: 'many-to-one',
            displayField: 'name',
          },
        ],
        permissions: { read: 'all' },
      },
    ],
  }) as unknown as App

describe('getRelationshipDisplaySpecs — an anonymous reader', () => {
  test('gets a label only from a related table open to everyone', () => {
    expect(
      fieldsOf(
        getRelationshipDisplaySpecs(withAuth('all'), 'posts', { role: 'guest', signedOut: true })
      )
    ).toEqual(['author:name'])
  })

  test('gets no label from a table that needs a session, or declares no read', () => {
    expect(
      getRelationshipDisplaySpecs(withAuth('authenticated'), 'posts', {
        role: 'guest',
        signedOut: true,
      })
    ).toEqual([])
    expect(
      getRelationshipDisplaySpecs(withAuth(undefined), 'posts', { role: 'guest', signedOut: true })
    ).toEqual([])
  })

  test('a signed-in reader still gets the label a session admits', () => {
    expect(
      fieldsOf(
        getRelationshipDisplaySpecs(withAuth('authenticated'), 'posts', {
          role: 'member',
          signedOut: false,
        })
      )
    ).toEqual(['author:name'])
  })

  test('a member signed in under a role the app calls guest is a signed-in reader', () => {
    const reader = { role: 'guest', signedOut: false }
    expect(
      fieldsOf(getRelationshipDisplaySpecs(withAuth('authenticated'), 'posts', reader))
    ).toEqual(['author:name'])
  })

  test('without auth every caller is a guest, labelled only from a table whose read is all', () => {
    const guest = { role: 'guest', signedOut: true }
    expect(
      fieldsOf(getRelationshipDisplaySpecs(withoutAuth('authenticated'), 'posts', guest))
    ).toEqual([])
    expect(fieldsOf(getRelationshipDisplaySpecs(withoutAuth('all'), 'posts', guest))).toEqual([
      'author:name',
    ])
  })
})

/**
 * A workshop's order book: a customer's card is masked for everyone but
 * billing; a wallet's first text field, its record title, is the card too.
 */
const orderBook = {
  name: 'order-book',
  auth: {
    strategies: [{ type: 'emailAndPassword' }],
    roles: [{ name: 'billing', level: 50 }],
  },
  tables: [
    {
      id: 1,
      name: 'customers',
      fields: [
        { id: 1, name: 'company', type: 'single-line-text' },
        { id: 2, name: 'card', type: 'single-line-text' },
        { id: 3, name: 'vat', type: 'single-line-text' },
      ],
      permissions: { read: 'all', fields: [{ field: 'vat', read: ['admin'] }] },
      dataProtection: [
        { detect: 'card-number', fields: ['card'], action: 'mask', revealTo: ['billing'] },
      ],
    },
    {
      id: 2,
      name: 'wallets',
      fields: [
        { id: 1, name: 'card', type: 'single-line-text' },
        { id: 2, name: 'nickname', type: 'single-line-text' },
      ],
      permissions: { read: 'all' },
      dataProtection: [
        { detect: 'card-number', fields: ['card'], action: 'mask', revealTo: ['billing'] },
      ],
    },
    {
      id: 3,
      name: 'orders',
      fields: [
        { id: 1, name: 'reference', type: 'single-line-text' },
        {
          id: 2,
          name: 'customer',
          type: 'relationship',
          relatedTable: 'customers',
          relationType: 'many-to-one',
        },
        {
          id: 3,
          name: 'wallets',
          type: 'relationship',
          relatedTable: 'wallets',
          relationType: 'one-to-many',
        },
      ],
      permissions: { read: 'all' },
    },
  ],
} as unknown as App

const MEMBER = { role: 'member', signedOut: false }
const asked = (displayField: string) => [{ fieldName: 'customer', displayField }]

describe('getRelationshipDisplaySpecs — a field the reader reads masked', () => {
  test('a pair over a field masked for the reader is dropped, one she reads whole kept', () => {
    expect(
      fieldsOf(getRelationshipDisplaySpecs(orderBook, 'orders', MEMBER, asked('card')))
    ).not.toContain('customer:card')
    expect(
      fieldsOf(getRelationshipDisplaySpecs(orderBook, 'orders', MEMBER, asked('company')))
    ).toContain('customer:company')
  })

  test('a visitor who is not signed in gets no label over the masked field', () => {
    const visitor = { role: 'guest', signedOut: true }
    expect(
      fieldsOf(getRelationshipDisplaySpecs(orderBook, 'orders', visitor, asked('card')))
    ).toEqual([])
  })

  test('an administrator keeps the label over the masked field', () => {
    const admin = { role: 'admin', signedOut: false }
    expect(
      fieldsOf(getRelationshipDisplaySpecs(orderBook, 'orders', admin, asked('card')))
    ).toContain('customer:card')
  })

  test('a reader of a revealTo role keeps the label over the masked field', () => {
    const billing = { role: 'billing', signedOut: false }
    expect(
      fieldsOf(getRelationshipDisplaySpecs(orderBook, 'orders', billing, asked('card')))
    ).toContain('customer:card')
  })

  test('a field the reader may not read is dropped as before', () => {
    expect(
      fieldsOf(getRelationshipDisplaySpecs(orderBook, 'orders', MEMBER, asked('vat')))
    ).toEqual([])
    const admin = { role: 'admin', signedOut: false }
    expect(
      fieldsOf(getRelationshipDisplaySpecs(orderBook, 'orders', admin, asked('vat')))
    ).toContain('customer:vat')
  })

  test('the record-title fallback of a link to many records is dropped when masked', () => {
    // `wallets` declares no displayField: it falls back to the wallet's first text field, `card`
    const admin = { role: 'admin', signedOut: false }
    expect(fieldsOf(getRelationshipDisplaySpecs(orderBook, 'orders', admin))).toEqual([
      'wallets:card',
    ])
    expect(fieldsOf(getRelationshipDisplaySpecs(orderBook, 'orders', MEMBER))).toEqual([])
    const billing = { role: 'billing', signedOut: false }
    expect(fieldsOf(getRelationshipDisplaySpecs(orderBook, 'orders', billing))).toEqual([
      'wallets:card',
    ])
  })
})

/** The same app with no `auth` block, its authors' read set to `read`. */
const withoutAuth = (read: string): App => {
  const { auth: _dropped, ...noAuth } = withAuth(read) as unknown as Record<string, unknown>
  return noAuth as unknown as App
}

describe('buildRecordDisplayLabels', () => {
  test('labels a key and keeps a dangling one as its identifier', () => {
    const specs = [{ fieldName: 'author', relatedTable: 'authors', displayField: 'name' }]
    const labels = { 'authors.name': { '1': 'Mireille' } }
    expect(buildRecordDisplayLabels(specs, { author: 1 }, labels)).toEqual({ author: 'Mireille' })
    expect(buildRecordDisplayLabels(specs, { author: [1, 2] }, labels)).toEqual({
      author: ['Mireille', '2'],
    })
    expect(buildRecordDisplayLabels(specs, { author: null }, labels)).toBeUndefined()
  })
})

describe('user field labels (DEC-175)', () => {
  const tasksApp = {
    name: 'owned-tasks',
    tables: [
      {
        id: 1,
        name: 'tasks',
        fields: [
          { id: 1, name: 'title', type: 'single-line-text' },
          { id: 2, name: 'owner', type: 'user' },
          { id: 3, name: 'reviewers', type: 'user' },
          { id: 4, name: 'author', type: 'created-by' },
          { id: 5, name: 'editor', type: 'updated-by' },
          { id: 6, name: 'remover', type: 'deleted-by' },
        ],
      },
    ],
  } as unknown as App

  test('names every field that stores an account id, and nothing else', () => {
    expect(getUserDisplayFieldNames(tasksApp, 'tasks')).toEqual([
      'owner',
      'reviewers',
      'author',
      'editor',
      'remover',
    ])
    expect(getUserDisplayFieldNames(tasksApp, 'missing')).toEqual([])
    expect(getUserDisplayFieldNames(undefined, 'tasks')).toEqual([])
  })

  test('collects each referenced account id once across a page', () => {
    const records = [
      { fields: { owner: 'u1', reviewers: ['u2', 'u1'] } },
      { fields: { owner: 'u2', reviewers: null } },
    ]
    expect(collectReferencedUserIds(['owner', 'reviewers'], records)).toEqual(['u1', 'u2'])
  })

  test('collects the authorship stamps the transform lifted out of the fields', () => {
    const records = [
      { fields: { owner: 'u1' }, createdBy: 'u3', updatedBy: 'u4' },
      { fields: {}, deletedBy: 'u5' },
    ]
    expect(
      collectReferencedUserIds(['owner', 'created_by', 'updated_by', 'deleted_by'], records)
    ).toEqual(['u1', 'u3', 'u4', 'u5'])
  })

  test('puts the stamps back under their column names, a key the fields carry winning', () => {
    expect(
      withAuthorshipStamps({ fields: { amount: 3 }, createdBy: 'u1', updatedBy: 'u2' })
    ).toEqual({ created_by: 'u1', updated_by: 'u2', amount: 3 })
    expect(withAuthorshipStamps({ fields: { updated_by: 'u7' }, updatedBy: 'u2' })).toEqual({
      updated_by: 'u7',
    })
    expect(withAuthorshipStamps({ fields: {} })).toEqual({})
  })

  test('labels a single account as a string and several as a list, keeping unknown ids', () => {
    const labels = new Map([
      ['u1', 'Jonas Weber'],
      ['u2', 'camille@example.com'],
    ])
    expect(
      buildUserDisplayLabels(
        ['owner', 'reviewers'],
        { owner: 'u1', reviewers: ['u2', 'u9'] },
        labels
      )
    ).toEqual({ owner: 'Jonas Weber', reviewers: ['camille@example.com', 'u9'] })
  })

  test('adds no entry for a field whose ids name no account', () => {
    expect(buildUserDisplayLabels(['owner'], { owner: 'u9' }, new Map())).toBeUndefined()
    expect(buildUserDisplayLabels(['owner'], { owner: null }, new Map())).toBeUndefined()
  })
})
