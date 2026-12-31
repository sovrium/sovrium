/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Slot placement census: a component placed in a named slot (a card's `footer`,
 * an item's `media`) goes through every page pass exactly as the same component
 * placed among `children`.
 *
 * The (type, slot) pairs are DERIVED — every type of the component union, every
 * slot `componentSlotsOf` gives it — so a type gaining a slot, or a new type
 * declaring one, is covered here with no edit. Each pass below is one that
 * judges or rewrites a page tree before it is drawn; a slot one of them skips is
 * drawn as none of them saw it.
 *
 * The TEMPLATE lists (a gallery's or a board's card template, a specimen's
 * component) are censused below the slots: the island serialises them for
 * every reader, so the gates that decide who reads the page reach them too,
 * while `visibility.record` stays for the island to judge per card.
 */

import { describe, expect, test } from 'bun:test'
import { templateListsOf } from '@/domain/models/app/pages/component-places-service'
import {
  componentSlotsOf,
  isSingleComponentSlot,
} from '@/domain/models/app/pages/components/component-types/component-type-union'
import {
  allComponents,
  ComponentTypeSchema,
} from '@/domain/models/app/pages/components/component-types/component-type-union-definitions'
import {
  applyCrudDeletePermissions,
  withholdUnofferedFormRefs,
} from '@/presentation/render/page/page-crud-gating'
import { markRelatedGuestCaller } from '@/presentation/render/props/resolve-record-drawer-related'
import { bindAuthSourcesInTree } from './auth-source-binding'
import { applyCallerCapabilityGate } from './caller-capability-gate'
import { expandMatchedPageReferences } from './component-reference-expansion'
import { collectFromComponentTree } from './component-walker'
import { resolveCurrentUserFiltersInTree } from './current-user-filter-pass'
import { UNAUTHORIZED, type DataSourceDb } from './data-source-contracts'
import { resolvePageDataSources } from './data-source-resolver'
import { stampNestedIslands } from './data-source-rows'
import { applyViewerIdentityConditions } from './viewer-identity-gate'
import { applyVisibilityToComponents } from './visibility-filter'
import type { App } from '@/domain/models/app'
import type { SessionInfo } from '@/domain/models/app/auth/session-info'
import type { Components } from '@/domain/models/app/components'
import type { Page } from '@/domain/models/app/pages'
import type { Component } from '@/domain/models/app/pages/components'

const ALL_TYPES: readonly string[] = (
  ComponentTypeSchema as unknown as { readonly members: readonly { readonly literal: string }[] }
).members.map((member) => member.literal)

const SLOTS: readonly { readonly type: string; readonly slot: string; readonly single: boolean }[] =
  ALL_TYPES.flatMap((type) =>
    componentSlotsOf(type).map((slot) => ({
      type,
      slot,
      single: isSingleComponentSlot(type, slot),
    }))
  )

const app = {
  name: 'census',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
} as unknown as App
const member: SessionInfo = { userId: 'u1', role: 'member' }
const admin: SessionInfo = { userId: 'u2', role: 'admin' }

/** A host of `type` holding `entry` in `slot`, as a one-entry list or as the single component. */
const hostWith = (type: string, slot: string, single: boolean, entry: unknown) =>
  ({ type, [slot]: single ? entry : [entry] }) as unknown

/** The slot of the first host of `components`, as the pass handed it back. */
const slotOf = (components: readonly unknown[] | undefined, slot: string): unknown =>
  ((components ?? [])[0] as Readonly<Record<string, unknown>> | undefined)?.[slot]

/** A table only an admin may read, and a list of its rows filtered on the reader. */
const ledgerApp = {
  ...app,
  tables: [
    {
      id: 1,
      name: 'ledger',
      fields: [
        { id: 1, name: 'label', type: 'single-line-text' },
        { id: 2, name: 'owner', type: 'user' },
      ],
      permissions: { read: ['admin'], create: ['admin'], update: ['admin'], delete: ['admin'] },
    },
  ],
} as unknown as App

/** A data layer that answers nothing: the gates under test decide before any read. */
const noReads = {
  fetchRecords: () => Promise.reject(new Error('no read expected')),
  countRecords: () => Promise.reject(new Error('no read expected')),
  fetchSingleRecord: () => Promise.reject(new Error('no read expected')),
} as unknown as DataSourceDb

const mineFilter = [{ field: 'owner', operator: 'eq', value: '$currentUser.id' }]

const tree = (...components: readonly unknown[]): Page['components'] =>
  components as unknown as Page['components']

const serialise = (components: Page['components']): string => JSON.stringify(components)

const text = (content: string, visibility?: object): unknown => ({
  type: 'text',
  content,
  ...(visibility !== undefined ? { visibility } : {}),
})

describe('slot placement census', () => {
  test('derives every declared slot of every type, single slots included', () => {
    expect(SLOTS.length).toBeGreaterThanOrEqual(12)
    expect(SLOTS.filter((entry) => entry.single).length).toBeGreaterThanOrEqual(2)
  })

  describe.each(SLOTS.map((entry) => [`${entry.type}.${entry.slot}`, entry] as const))(
    '%s',
    (_label, { type, slot, single }) => {
      test('the front expansion inlines a template placed in the slot', () => {
        if (single) return
        const templates = [
          { name: 'slot-note', type: 'text', content: 'Expanded note' },
        ] as unknown as Components
        const page = {
          name: 'p',
          path: '/p',
          components: tree(hostWith(type, slot, false, { component: 'slot-note' })),
        } as unknown as Page
        const expanded = expandMatchedPageReferences({ page }, templates)?.page.components
        const placed = ((expanded ?? [])[0] as unknown as Record<string, readonly unknown[]>)[slot]
        expect(placed?.[0]).toMatchObject({ type: 'text', content: 'Expanded note' })
      })

      test('the role gate withholds a gated node in the slot', () => {
        const page = tree(hostWith(type, slot, single, text('Roles only', { roles: ['admin'] })))
        expect(serialise(applyVisibilityToComponents(page, member, app))).not.toContain(
          'Roles only'
        )
        expect(serialise(applyVisibilityToComponents(page, admin, app))).toContain('Roles only')
        const host = (applyVisibilityToComponents(page, member, app) ?? [])[0] as unknown as Record<
          string,
          unknown
        >
        expect(host[slot]).toEqual(single ? undefined : [])
      })

      test('the capability gate withholds a gated node in the slot', () => {
        const page = tree(
          hostWith(type, slot, single, text('Capability only', { capability: 'admin-console' }))
        )
        expect(serialise(applyCallerCapabilityGate(page, { session: member, app }))).not.toContain(
          'Capability only'
        )
      })

      test('the viewer identity gate withholds a node whose identity condition fails', () => {
        const condition = { field: '$user.email', operator: 'eq', value: 'ada@example.com' }
        const page = tree(hostWith(type, slot, single, text('Ada only', { condition })))
        const out = applyViewerIdentityConditions(page, { id: 'u9', email: 'bo@example.com' })
        expect(serialise(out)).not.toContain('Ada only')
      })

      test('the $currentUser pass resolves a filter in the slot, and answers 401 without a session', async () => {
        const list = { type: 'list', dataSource: { table: 'ledger', filter: mineFilter } }
        const page = [hostWith(type, slot, single, list)]
        const ctx = { session: member, cookies: undefined, db: noReads, scopeTables: [] }
        const resolved = await resolveCurrentUserFiltersInTree(page, ctx)
        expect(serialise(resolved as Page['components'])).toContain('"value":"u1"')
        expect(serialise(resolved as Page['components'])).not.toContain('$currentUser')
        expect(await resolveCurrentUserFiltersInTree(page, { ...ctx, session: undefined })).toBe(
          UNAUTHORIZED
        )
      })

      test('the data-source walk withholds a grid over a table the reader may not read', async () => {
        const grid = { type: 'table', dataSource: { table: 'ledger' } }
        const page = {
          name: 'p',
          path: '/p',
          components: tree(hostWith(type, slot, single, grid)),
        } as unknown as Page
        const resolved = await resolvePageDataSources(
          page,
          ledgerApp,
          {},
          {
            session: member,
            db: noReads,
          }
        )
        // Withheld: drawn empty, naming nothing of the table it was bound to.
        const placed = JSON.stringify(slotOf((resolved as Page | undefined)?.components, slot))
        expect(placed).toContain('_dataSourceBound')
        expect(placed).not.toContain('ledger')
      })

      test('the account-list binding withholds a list the reader may not read', () => {
        const sessions = { type: 'list', dataSource: { auth: 'sessions' } }
        const out = bindAuthSourcesInTree([hostWith(type, slot, single, sessions)], app, undefined)
        expect(slotOf(out, slot)).toEqual(single ? undefined : [])
      })

      test('the island stamp reaches a list placed in the slot', () => {
        const list = {
          type: 'list',
          dataSource: { table: 'ledger' },
          listDisplay: { itemTemplate: { title: '$record.label' } },
        }
        const host = hostWith(type, slot, single, list) as Component
        const stamped = stampNestedIslands(host, { app: ledgerApp, routeParams: {} })
        expect(stamped).not.toBe(host)
      })

      test('the drawer stamp reaches a record drawer placed in the slot', () => {
        const drawer = {
          type: 'sheet',
          dataSource: { table: 'ledger' },
          related: [{ label: 'Lines', table: 'ledger', field: 'owner' }],
        }
        const out = markRelatedGuestCaller(
          [hostWith(type, slot, single, drawer) as Component],
          'guest'
        )
        expect(serialise(out as Page['components'])).toContain('"_relatedGuestCaller":"guest"')
      })

      test('the delete gate hides a delete button the reader may not press', () => {
        const remove = {
          type: 'button',
          content: 'Delete line',
          action: { type: 'crud', operation: 'delete', table: 'ledger' },
        }
        const page = tree(hostWith(type, slot, single, remove))
        const out = applyCrudDeletePermissions(page, { app: ledgerApp, session: member })
        expect(serialise(out)).toContain('"display":"none"')
      })

      test('an embedded form the reader is not offered leaves the slot', () => {
        const formApp = {
          ...ledgerApp,
          forms: [{ name: 'new-line', submitTo: { table: 'ledger' } }],
        } as unknown as App
        const embed = { type: 'form', formRef: 'new-line' }
        const page = tree(hostWith(type, slot, single, embed))
        const out = withholdUnofferedFormRefs(page, formApp, member)
        expect(serialise(out)).not.toContain('new-line')
      })

      test('the collecting walk visits a node placed in the slot', () => {
        const page = tree(hostWith(type, slot, single, text('Collected')))
        const seen = collectFromComponentTree(page, {
          visit: (node) =>
            typeof node === 'object' && node !== null && 'content' in node
              ? [(node as { readonly content: unknown }).content]
              : [],
        })
        expect(seen).toContain('Collected')
      })
    }
  )

  test('an ungated tree comes back by reference from every prune pass', () => {
    const page = tree(
      ...SLOTS.map(({ type, slot, single }) => hostWith(type, slot, single, text('Open')))
    )
    const out = applyVisibilityToComponents(page, member, app) ?? []
    page?.forEach((host, index) => expect(out[index]).toBe(host))
  })
})

/** Every type's template lists, as `{ type, path }`, from the walk's own table. */
const TEMPLATE_LISTS: readonly { readonly type: string; readonly path: readonly string[] }[] =
  ALL_TYPES.flatMap((type) => templateListsOf(type).map((path) => ({ type, path })))

/** The field names each component type declares, read off the union's definitions. */
const FIELDS_BY_TYPE: ReadonlyMap<string, readonly string[]> = new Map(
  (
    allComponents as unknown as readonly (readonly [unknown, Readonly<Record<string, unknown>>])[]
  ).map(([literal, fields]) => [
    (literal as { readonly literal: string }).literal,
    Object.keys(fields),
  ])
)

/** A host of `type` holding `entries` at `path` (a specimen's one component as the value itself). */
const hostWithTemplate = (type: string, path: readonly string[], entries: readonly unknown[]) => {
  const single = type === 'specimen'
  const leaf: unknown = single ? entries[0] : entries
  const nested = [...path].reverse().reduce<unknown>((value, key) => ({ [key]: value }), leaf)
  return { type, ...(nested as object) } as unknown
}

/** The value at `path` of the first host of `components`. */
const atPath = (components: readonly unknown[] | undefined, path: readonly string[]): unknown =>
  path.reduce<unknown>(
    (value, key) =>
      typeof value === 'object' && value !== null
        ? (value as Readonly<Record<string, unknown>>)[key]
        : undefined,
    (components ?? [])[0]
  )

describe('template list census', () => {
  test('lists the card template of every type declaring one, and the specimen component', () => {
    const declaring = ALL_TYPES.filter((type) => {
      const fields = FIELDS_BY_TYPE.get(type) ?? []
      return fields.includes('galleryCard') || (fields.includes('card') && type === 'kanban')
    })
    expect(declaring.length).toBeGreaterThanOrEqual(3)
    declaring.forEach((type) => expect(templateListsOf(type).length).toBeGreaterThan(0))
    expect(templateListsOf('specimen')).toEqual([['component']])
    const cardKeyed = ALL_TYPES.filter((type) => (FIELDS_BY_TYPE.get(type) ?? []).includes('card'))
    expect(cardKeyed).toEqual(['kanban'])
  })

  describe.each(
    TEMPLATE_LISTS.map((entry) => [`${entry.type}.${entry.path.join('.')}`, entry] as const)
  )('%s', (_label, { type, path }) => {
    const single = type === 'specimen'

    test('the role gate withholds a gated node in the template', () => {
      const page = tree(hostWithTemplate(type, path, [text('Roles only', { roles: ['admin'] })]))
      expect(serialise(applyVisibilityToComponents(page, member, app))).not.toContain('Roles only')
      expect(serialise(applyVisibilityToComponents(page, admin, app))).toContain('Roles only')
      expect(atPath(applyVisibilityToComponents(page, member, app), path)).toEqual(
        single ? undefined : []
      )
    })

    test('the role gate keeps a record gate for the island to judge per card', () => {
      const both = text('Admins, on open rows', {
        roles: ['admin'],
        record: { field: 'status', operator: 'eq', value: 'open' },
      })
      const page = tree(hostWithTemplate(type, path, [both]))
      const kept = serialise(applyVisibilityToComponents(page, admin, app))
      expect(kept).toContain('"record":{"field":"status"')
    })

    test('the capability gate withholds a gated node in the template', () => {
      const page = tree(
        hostWithTemplate(type, path, [
          text('Capability only', { capability: 'administer-accounts' }),
        ])
      )
      expect(serialise(applyCallerCapabilityGate(page, { session: member, app }))).not.toContain(
        'Capability only'
      )
      expect(serialise(applyCallerCapabilityGate(page, { session: admin, app }))).toContain(
        'Capability only'
      )
    })

    test('the viewer identity gate withholds a node whose identity condition fails', () => {
      const condition = { field: '$user.email', operator: 'eq', value: 'ada@example.com' }
      const page = tree(hostWithTemplate(type, path, [text('Ada only', { condition })]))
      const out = applyViewerIdentityConditions(page, { id: 'u9', email: 'bo@example.com' })
      expect(serialise(out)).not.toContain('Ada only')
    })

    test('a gated node nested inside a template child is withheld too', () => {
      const framed = { type: 'container', children: [text('Deep', { when: 'authenticated' })] }
      const page = tree(hostWithTemplate(type, path, [framed]))
      expect(serialise(applyVisibilityToComponents(page, undefined, app))).not.toContain('Deep')
    })
  })

  test('an ungated template comes back by reference from every prune pass', () => {
    const page = tree(
      ...TEMPLATE_LISTS.map(({ type, path }) => hostWithTemplate(type, path, [text('Open')]))
    )
    const out = applyVisibilityToComponents(page, member, app) ?? []
    page?.forEach((host, index) => expect(out[index]).toBe(host))
  })
})
