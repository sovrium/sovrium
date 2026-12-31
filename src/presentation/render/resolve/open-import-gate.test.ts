/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { mayCreate } from '@/domain/models/app/pages/record-create-offer-service'
import {
  gateMenuImportItems,
  isOpenImportAdmitted,
  menuImportButtonId,
  stampOpenImportFields,
  withMenuImportButtons,
} from './open-import-gate'
import type { App } from '@/domain/models/app'

const app = {
  name: 'pipeline',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [
    {
      id: 1,
      name: 'deals',
      fields: [{ id: 1, name: 'title', type: 'single-line-text' }],
      permissions: { read: 'all', create: ['admin'] },
    },
  ],
} as unknown as App

const menu = {
  type: 'dropdown-menu',
  menuItems: [
    { label: 'Import a file', action: { action: 'openImport', table: 'deals' } },
    { label: 'Download a copy', action: { type: 'fetch', url: '/export' } },
  ],
}

const labels = (node: object): readonly unknown[] =>
  ((node as { readonly menuItems: readonly { readonly label: string }[] }).menuItems ?? []).map(
    (item) => item.label
  )

describe('gateMenuImportItems', () => {
  test('drops an import item for a reader the table does not let create records', () => {
    const gated = gateMenuImportItems(menu, { app, session: { userId: 'u2', role: 'member' } })
    expect(labels(gated)).toEqual(['Download a copy'])
  })

  test('keeps the import item for a reader who may create, pointed at its hidden button', () => {
    const gated = gateMenuImportItems(menu, { app, session: { userId: 'u1', role: 'admin' } })
    expect(labels(gated)).toEqual(['Import a file', 'Download a copy'])
    const [item] = (gated as { readonly menuItems: readonly Record<string, unknown>[] }).menuItems
    expect((item?.['action'] as { readonly trigger?: string }).trigger).toBe(
      menuImportButtonId('deals')
    )
  })

  test('returns a menu with no import item by reference', () => {
    const plain = { type: 'dropdown-menu', menuItems: [{ label: 'Help' }] }
    expect(gateMenuImportItems(plain, { app, session: undefined })).toBe(plain)
  })

  test('a page with a menu import gains one hidden Import button per table', () => {
    const components = [menu, { ...menu, menuItems: [menu.menuItems[0]] }]
    const withButtons = withMenuImportButtons(components as never) ?? []
    expect(withButtons).toHaveLength(3)
    expect(withButtons[2]).toMatchObject({
      type: 'button',
      action: { action: 'openImport', table: 'deals' },
      props: { id: menuImportButtonId('deals'), hidden: true },
    })
  })

  test('a page with no menu import is returned by reference', () => {
    const components = [{ type: 'text', content: 'Hello' }]
    expect(withMenuImportButtons(components as never)).toBe(components as never)
  })
})

/** An address book whose contacts carry a write-only key under the field rule `rule`. */
const keyed = (rule: object) =>
  ({
    ...app,
    tables: [
      {
        id: 1,
        name: 'contacts',
        fields: [
          { id: 1, name: 'name', type: 'single-line-text' },
          { id: 2, name: 'api_key', type: 'single-line-text', label: 'Key', writeOnly: true },
        ],
        permissions: { fields: [{ field: 'api_key', ...rule }] },
      },
    ],
  }) as unknown as App

describe('stampOpenImportFields', () => {
  const book = {
    name: 'address-book',
    auth: { strategies: [{ type: 'emailAndPassword' }] },
    tables: [
      {
        id: 1,
        name: 'contacts',
        fields: [
          { id: 1, name: 'name', type: 'single-line-text' },
          {
            id: 2,
            name: 'company',
            type: 'relationship',
            relatedTable: 'companies',
            displayField: 'reg_no',
          },
        ],
        permissions: { fields: [] },
      },
      {
        id: 2,
        name: 'companies',
        label: 'Company',
        labelPlural: 'Companies',
        fields: [
          { id: 1, name: 'reg_no', type: 'single-line-text', label: 'Number', required: true },
          { id: 2, name: 'margin', type: 'decimal', label: 'Margin', required: true },
          { id: 3, name: 'stage', type: 'status', label: 'Stage', required: true, default: 'New' },
          { id: 4, name: 'town', type: 'single-line-text', label: 'Town' },
          { id: 5, name: 'vat', type: 'single-line-text', required: true },
        ],
        permissions: {
          read: ['member'],
          create: ['member'],
          fields: [{ field: 'margin', read: ['admin'] }],
        },
      },
    ],
  } as unknown as App
  const button = { type: 'button', action: { action: 'openImport', table: 'contacts' } }
  const metaOf = (role: string, app: App): object => {
    const stamped = stampOpenImportFields(button, { app, session: { userId: 'u1', role } })
    const { props } = stamped as {
      readonly props: { readonly _import: { readonly fieldMeta: Record<string, object> } }
    }
    expect(props._import.fieldMeta['name']).not.toHaveProperty('related')
    return props._import.fieldMeta['company'] as object
  }
  const relatedOf = (role: string, app: App = book): unknown =>
    (metaOf(role, app) as { readonly related?: unknown }).related

  test('names the table a link points at, and the labelled fields a record there needs', () => {
    expect(relatedOf('member')).toEqual({ label: 'Companies', fields: { reg_no: 'Number' } })
  })

  test('names no field of it to a reader who may read it and not add a record there', () => {
    const [contacts, companies] = book.tables!
    const permissions = { create: ['admin'], read: ['member'] }
    const app = { ...book, tables: [contacts, { ...companies, permissions }] } as unknown as App
    expect(relatedOf('member', app)).toEqual({ label: 'Companies' })
  })

  test('names nothing of it to a reader who may not read it, the field it is shown by included', () => {
    const [contacts, companies] = book.tables!
    const permissions = { create: ['member'], read: ['admin'] }
    const app = { ...book, tables: [contacts, { ...companies, permissions }] } as unknown as App
    expect(metaOf('member', app)).toEqual({ type: 'relationship', edit: {} })
    expect(metaOf('admin', app)).toMatchObject({
      edit: { relatedTable: 'companies', displayField: 'reg_no' },
      related: { label: 'Companies' },
    })
  })

  test('offers only the fields a file can fill, and says nothing of the others', () => {
    const calls = {
      ...book,
      tables: [
        {
          id: 1,
          name: 'contacts',
          fields: [
            { id: 1, name: 'first_name', type: 'single-line-text' },
            { id: 2, name: 'full_name', type: 'formula', label: 'Whole name' },
            { id: 3, name: 'margin', type: 'formula', label: 'Margin' },
            { id: 4, name: 'pause', type: 'button', label: 'Pause' },
          ],
          permissions: { fields: [{ field: 'margin', read: ['admin'] }] },
        },
      ],
    } as unknown as App
    const session = { userId: 'u1', role: 'member' }
    const stamped = stampOpenImportFields(button, { app: calls, session })
    expect(stamped).toMatchObject({
      props: {
        _import: {
          tableFields: ['first_name'],
        },
      },
    })
    expect(JSON.stringify(stamped)).not.toMatch(/argin|hole name|ause/)
  })

  const rated = {
    ...book,
    languages: {
      default: 'en',
      supported: [
        { code: 'en', locale: 'en-GB', label: 'English' },
        { code: 'fr', locale: 'fr-FR', label: 'Français' },
      ],
    },
    tables: [
      {
        id: 1,
        name: 'contacts',
        fields: [
          { id: 1, name: 'job', type: 'single-line-text' },
          { id: 2, name: 'job_rate', type: 'decimal', label: 'Job rate' },
          { id: 3, name: 'verdict', type: 'long-text', label: 'Our view', translatable: true },
          { id: 4, name: 'motto', type: 'long-text', translatable: true },
        ],
        permissions: {
          read: 'all',
          create: 'all',
          fields: [
            { field: 'job_rate', read: 'all', write: ['admin'] },
            { field: 'verdict', read: ['admin'], write: 'all' },
          ],
        },
      },
    ],
  }
  const everyField = [
    ...['job', 'job_rate', 'verdict', 'verdict.en', 'verdict.fr'],
    ...['motto', 'motto.en', 'motto.fr'],
  ]
  const importOf = (ctx: Parameters<typeof stampOpenImportFields>[1]) =>
    (
      stampOpenImportFields(button, ctx) as {
        readonly props: {
          readonly _import: {
            readonly tableFields: readonly string[]
            readonly fieldMeta: object
          }
        }
      }
    ).props._import

  test('offers a member neither a field she may not read, in any language, nor one she may not change', () => {
    const stamped = importOf({
      app: rated as unknown as App,
      session: { userId: 'u1', role: 'member' },
    })
    expect(stamped.tableFields).toEqual(['job', 'motto', 'motto.en', 'motto.fr'])
    expect(Object.keys(stamped.fieldMeta).toSorted()).toEqual(stamped.tableFields.toSorted())
    // The one she reads and may not change takes no column, so the page says nothing of it.
    expect(JSON.stringify(stamped)).not.toMatch(/verdict|Our view|job_rate|Job rate/)
  })

  test('offers an admin, and the operator of a mounted console, every field', () => {
    const app = rated as unknown as App
    expect(importOf({ app, session: { userId: 'u1', role: 'admin' } }).tableFields).toEqual(
      everyField
    )
    const granted = new Set(['edit-operations'] as const)
    expect(importOf({ app, session: undefined, granted }).tableFields).toEqual(everyField)
  })

  test('offers a write-only field to whoever may set it, and to nobody else', () => {
    const adminsSet = keyed({ write: ['admin'] })
    const offered = (role: string) => importOf({ app: adminsSet, session: { userId: 'u1', role } })
    expect(offered('admin').tableFields).toEqual(['name', 'api_key'])
    expect(offered('member').tableFields).toEqual(['name'])
    // Kept from a member by the field's own read rule, it is not said to be there.
    const adminsKnow = keyed({ read: ['admin'], write: ['admin'] })
    const member = { userId: 'u1', role: 'member' }
    expect(JSON.stringify(importOf({ app: adminsKnow, session: member }))).not.toContain('api_key')
  })

  test('reads the visitor of an app with no sign-in as the guest its records API does', () => {
    const { auth: _auth, ...open } = rated
    const stamped = importOf({ app: open as unknown as App, session: undefined })
    expect(stamped.tableFields).toEqual(['job', 'motto', 'motto.en', 'motto.fr'])
  })
})

/** The pipeline app, its deals under `permissions`, with or without a sign-in. */
const withGrants = (permissions: object, auth = true) =>
  ({
    ...app,
    auth: auth ? app.auth : undefined,
    tables: [{ ...app.tables?.[0], permissions }],
  }) as unknown as App

/** A visitor of the pipeline without a sign-in, whose deals anyone adds and `read` reads. */
const openedTo = (read: unknown) => ({
  app: withGrants({ read, create: 'all' }, false),
  session: undefined,
})

describe('isOpenImportAdmitted', () => {
  const importInto = { type: 'button', action: { action: 'openImport', table: 'deals' } }
  const session = { userId: 'u1', role: 'member' }

  test('asks for both the create and the read grant, and leaves what New asks alone', () => {
    const box = { app: withGrants({ read: ['admin'], create: 'authenticated' }), session }
    expect(isOpenImportAdmitted(importInto, box)).toBe(false)
    expect(mayCreate('deals', box)).toBe(true)
    const list = { app: withGrants({ read: 'authenticated', create: 'authenticated' }), session }
    expect(isOpenImportAdmitted(importInto, list)).toBe(true)
  })

  test('a visitor of an app with no sign-in needs both opened to everyone', () => {
    expect(isOpenImportAdmitted(importInto, openedTo('all'))).toBe(true)
    expect(isOpenImportAdmitted(importInto, openedTo(['admin']))).toBe(false)
  })

  test('a mounted console’s operator reads every table, so her powers alone decide', () => {
    const box = withGrants({ read: ['admin'], create: ['admin'] })
    const at = (granted: ReadonlySet<'edit-operations'>) => ({ app: box, session, granted })
    expect(isOpenImportAdmitted(importInto, at(new Set()))).toBe(false)
    expect(
      isOpenImportAdmitted(importInto, {
        ...at(new Set(['edit-operations'])),
        session: { userId: 'u0', role: 'admin' },
      })
    ).toBe(true)
  })

  test('drops the menu item too', () => {
    const box = { app: withGrants({ read: ['admin'], create: 'authenticated' }), session }
    expect(labels(gateMenuImportItems(menu, box))).toEqual(['Download a copy'])
  })
})
