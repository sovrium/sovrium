/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { deriveFindings } from './organisation-graph-findings'
import { resourceTargets, rowRuleNarrowsToCurrentUser } from './organisation-graph-projection'
import type { App } from '@/domain/models/app'
import type { RowLevelWhen } from '@/domain/models/app/tables/row-level-permissions'

const ownerIsMe: RowLevelWhen = { field: 'owner', operator: 'eq', value: '$currentUser.id' }
const editorIsMe: RowLevelWhen = {
  field: 'editor',
  operator: 'eq',
  value: { kind: 'currentUser', path: { kind: 'scalar', name: 'email' } },
}
const published: RowLevelWhen = { field: 'status', operator: 'eq', value: 'published' }
const notArchived: RowLevelWhen = { field: 'status', operator: 'neq', value: 'archived' }

/** A rule the schema would refuse, handed to the walk as if it had been decoded. */
const unknownShape = (value: unknown): RowLevelWhen => value as RowLevelWhen

describe('rowRuleNarrowsToCurrentUser', () => {
  describe('a single comparison', () => {
    test('eq on the current user, string spelling, narrows', () => {
      expect(rowRuleNarrowsToCurrentUser(ownerIsMe)).toBe(true)
    })

    test('eq on the current user, reference spelling, narrows', () => {
      expect(rowRuleNarrowsToCurrentUser(editorIsMe)).toBe(true)
    })

    test('in a list naming only the current user narrows', () => {
      expect(
        rowRuleNarrowsToCurrentUser({
          field: 'owner',
          operator: 'in',
          value: ['$currentUser.id', '$currentUser.email'],
        })
      ).toBe(true)
    })

    test('in a list that also holds a literal does not narrow', () => {
      expect(
        rowRuleNarrowsToCurrentUser({
          field: 'owner',
          operator: 'in',
          value: ['$currentUser.id', 'alice'],
        })
      ).toBe(false)
    })

    test('in an empty list does not narrow', () => {
      expect(rowRuleNarrowsToCurrentUser({ field: 'owner', operator: 'in', value: [] })).toBe(false)
    })

    test('contains the current user narrows', () => {
      expect(
        rowRuleNarrowsToCurrentUser({
          field: 'members',
          operator: 'contains',
          value: '$currentUser.id',
        })
      ).toBe(true)
    })

    test('neq on the current user does not narrow', () => {
      expect(
        rowRuleNarrowsToCurrentUser({
          field: 'recipient',
          operator: 'neq',
          value: '$currentUser.id',
        })
      ).toBe(false)
    })

    test('a comparison naming no one does not narrow', () => {
      expect(rowRuleNarrowsToCurrentUser(published)).toBe(false)
    })
  })

  describe('a group', () => {
    test('and (the default) with one narrowing condition narrows', () => {
      expect(rowRuleNarrowsToCurrentUser({ conditions: [ownerIsMe, notArchived] })).toBe(true)
      expect(
        rowRuleNarrowsToCurrentUser({ logic: 'and', conditions: [notArchived, ownerIsMe] })
      ).toBe(true)
    })

    test('and with no narrowing condition does not narrow', () => {
      expect(
        rowRuleNarrowsToCurrentUser({ logic: 'and', conditions: [published, notArchived] })
      ).toBe(false)
    })

    test('or mixing a narrowing branch with one naming no one does not narrow', () => {
      expect(rowRuleNarrowsToCurrentUser({ logic: 'or', conditions: [ownerIsMe, published] })).toBe(
        false
      )
    })

    test('or whose every branch narrows narrows', () => {
      expect(
        rowRuleNarrowsToCurrentUser({ logic: 'or', conditions: [ownerIsMe, editorIsMe] })
      ).toBe(true)
    })

    test('an empty group narrows nothing, under either logic', () => {
      expect(rowRuleNarrowsToCurrentUser({ conditions: [] })).toBe(false)
      expect(rowRuleNarrowsToCurrentUser({ logic: 'and', conditions: [] })).toBe(false)
      expect(rowRuleNarrowsToCurrentUser({ logic: 'or', conditions: [] })).toBe(false)
    })
  })

  describe('nested groups', () => {
    test('an or of two narrowing and groups narrows', () => {
      expect(
        rowRuleNarrowsToCurrentUser({
          logic: 'or',
          conditions: [
            { logic: 'and', conditions: [ownerIsMe, notArchived] },
            { logic: 'and', conditions: [editorIsMe, published] },
          ],
        })
      ).toBe(true)
    })

    test('an and holding a mixed or narrows only through its other condition', () => {
      const mixedOr: RowLevelWhen = { logic: 'or', conditions: [ownerIsMe, published] }
      expect(
        rowRuleNarrowsToCurrentUser({ logic: 'and', conditions: [mixedOr, notArchived] })
      ).toBe(false)
      expect(rowRuleNarrowsToCurrentUser({ logic: 'and', conditions: [mixedOr, editorIsMe] })).toBe(
        true
      )
    })

    test('an or holding an empty group does not narrow', () => {
      expect(
        rowRuleNarrowsToCurrentUser({ logic: 'or', conditions: [ownerIsMe, { conditions: [] }] })
      ).toBe(false)
    })

    test('a neq on the current user narrows nothing at any depth', () => {
      const ownerIsNotMe: RowLevelWhen = {
        field: 'owner',
        operator: 'neq',
        value: '$currentUser.id',
      }
      expect(
        rowRuleNarrowsToCurrentUser({ conditions: [ownerIsNotMe, { conditions: [ownerIsNotMe] }] })
      ).toBe(false)
      expect(
        rowRuleNarrowsToCurrentUser({ logic: 'or', conditions: [ownerIsMe, ownerIsNotMe] })
      ).toBe(false)
    })
  })

  // A false all clear is the costly direction: a shape the walk does not know
  // reads as not narrowing, even when it names the current user.
  describe('an unknown shape does not narrow', () => {
    test('an operator outside eq, in and contains', () => {
      expect(
        rowRuleNarrowsToCurrentUser(
          unknownShape({ field: 'owner', operator: 'nin', value: '$currentUser.id' })
        )
      ).toBe(false)
      expect(
        rowRuleNarrowsToCurrentUser(
          unknownShape({
            field: 'owner',
            operator: 'notContains',
            value: { kind: 'currentUser', path: { kind: 'scalar', name: 'id' } },
          })
        )
      ).toBe(false)
    })

    test('a logic other than and or or', () => {
      expect(
        rowRuleNarrowsToCurrentUser(unknownShape({ logic: 'xor', conditions: [ownerIsMe] }))
      ).toBe(false)
      expect(
        rowRuleNarrowsToCurrentUser(unknownShape({ logic: 'nand', conditions: [ownerIsMe] }))
      ).toBe(false)
    })

    test('a negation wrapper around a narrowing rule', () => {
      expect(rowRuleNarrowsToCurrentUser(unknownShape({ not: ownerIsMe }))).toBe(false)
      expect(rowRuleNarrowsToCurrentUser(unknownShape({ conditions: [{ not: ownerIsMe }] }))).toBe(
        false
      )
    })
  })
})

const fieldIs = (value: unknown): RowLevelWhen =>
  unknownShape({ field: 'f', operator: 'eq', value })
const listOf = (value: readonly unknown[]): RowLevelWhen =>
  unknownShape({ field: 'f', operator: 'in', value })
const scalarRef = (name: string) => ({ kind: 'currentUser', path: { kind: 'scalar', name } })

describe('rowRuleNarrowsToCurrentUser: which part of the caller narrows', () => {
  test('the id and the email narrow, in either spelling', () => {
    expect(rowRuleNarrowsToCurrentUser(fieldIs('$currentUser.email'))).toBe(true)
    expect(rowRuleNarrowsToCurrentUser(fieldIs(scalarRef('id')))).toBe(true)
  })

  test('an assignment narrows, with or without a grant role, in either spelling', () => {
    expect(rowRuleNarrowsToCurrentUser(fieldIs('$currentUser.assignments.projects'))).toBe(true)
    expect(rowRuleNarrowsToCurrentUser(fieldIs('$currentUser.assignments.projects.lead'))).toBe(
      true
    )
    expect(
      rowRuleNarrowsToCurrentUser(
        fieldIs({ kind: 'currentUser', path: { kind: 'assignment', tableSlug: 'projects' } })
      )
    ).toBe(true)
  })

  test('a value many accounts share does not narrow, in either spelling', () => {
    expect(rowRuleNarrowsToCurrentUser(fieldIs('$currentUser.role'))).toBe(false)
    expect(rowRuleNarrowsToCurrentUser(fieldIs('$currentUser.isUnrestricted'))).toBe(false)
    expect(rowRuleNarrowsToCurrentUser(fieldIs('$currentUser.attributes.department'))).toBe(false)
    expect(rowRuleNarrowsToCurrentUser(fieldIs(scalarRef('role')))).toBe(false)
    expect(
      rowRuleNarrowsToCurrentUser(
        fieldIs({ kind: 'currentUser', path: { kind: 'attribute', name: 'department' } })
      )
    ).toBe(false)
  })

  test('the active assignment and an unresolved spelling do not narrow', () => {
    expect(rowRuleNarrowsToCurrentUser(fieldIs('$currentUser.activeAssignment'))).toBe(false)
    expect(rowRuleNarrowsToCurrentUser(fieldIs('$currentUser.ID'))).toBe(false)
    expect(rowRuleNarrowsToCurrentUser(fieldIs('$currentUser.assignments.'))).toBe(false)
    expect(
      rowRuleNarrowsToCurrentUser(fieldIs({ kind: 'currentUser', path: { kind: 'bogus' } }))
    ).toBe(false)
  })

  test('a list narrows only when every entry identifies one person', () => {
    expect(rowRuleNarrowsToCurrentUser(listOf(['$currentUser.id', '$currentUser.email']))).toBe(
      true
    )
    expect(rowRuleNarrowsToCurrentUser(listOf(['$currentUser.id', '$currentUser.role']))).toBe(
      false
    )
  })

  test('a shared value under an and group still lets a narrowing sibling narrow', () => {
    expect(
      rowRuleNarrowsToCurrentUser({ conditions: [fieldIs('$currentUser.role'), ownerIsMe] })
    ).toBe(true)
    expect(
      rowRuleNarrowsToCurrentUser({
        logic: 'or',
        conditions: [fieldIs('$currentUser.role'), ownerIsMe],
      })
    ).toBe(false)
  })
})

/** An app whose `timesheets` read is narrowed to the owner and exempts the given roles. */
const exemptingApp = (
  exemptRoles: readonly string[] | undefined,
  roles?: unknown,
  when: RowLevelWhen = ownerIsMe
): App =>
  ({
    name: 'exempt-roles',
    ...(roles === undefined ? {} : { auth: { roles } }),
    tables: [
      {
        id: 1,
        name: 'timesheets',
        permissions: { read: 'authenticated' },
        rowLevelPermissions: {
          read: {
            when,
            ...(exemptRoles === undefined ? {} : { exemptRoles }),
          },
        },
        fields: [],
      },
    ],
  }) as unknown as App

const openReadsOf = (app: App) =>
  deriveFindings(resourceTargets(app), [], []).filter(
    (finding) => finding.kind === 'open-rung-read'
  )

describe('an exempt role on a narrowed read', () => {
  test('no exempt role: the read is narrowed and raises nothing', () => {
    expect(openReadsOf(exemptingApp(undefined))).toEqual([])
  })

  test('the built-in admin exempt: nothing changes', () => {
    expect(openReadsOf(exemptingApp(['admin']))).toEqual([])
  })

  test('the app top role exempt: nothing changes', () => {
    const roles = [{ name: 'director', level: 90 }]
    expect(openReadsOf(exemptingApp(['director'], roles))).toEqual([])
  })

  test('a member exempt: the open read is raised, naming the role', () => {
    const [finding] = openReadsOf(exemptingApp(['member']))
    expect(finding?.severity).toBe('warning')
    expect(finding?.message).toBe(
      `Every account with the role "member" can read every row of the table "timesheets", not only its own rows: the table's read rule lists that role in exemptRoles.`
    )
  })

  test('several roles are each named, in config order, admin left out', () => {
    const [two] = openReadsOf(exemptingApp(['member', 'admin', 'viewer']))
    expect(two?.message).toBe(
      `Every account with the roles "member" and "viewer" can read every row of the table "timesheets", not only its own rows: the table's read rule lists those roles in exemptRoles.`
    )
    const [three] = openReadsOf(exemptingApp(['member', 'viewer', 'editor']))
    expect(three?.message).toContain('the roles "member", "viewer" and "editor"')
  })

  test('a read that does not narrow keeps the generic wording, exempt roles or not', () => {
    const [finding] = openReadsOf(exemptingApp(['member'], undefined, published))
    expect(finding?.message).toBe(
      'Anyone signed in can read the table "timesheets", not only a named role or team.'
    )
  })
})

const pageApp = (title: string | undefined, displayName?: string): App =>
  ({
    name: 'depot',
    ...(displayName === undefined ? {} : { displayName }),
    pages: [
      {
        name: 'products-board',
        path: '/products/board',
        ...(title === undefined ? {} : { meta: { lang: 'en', title } }),
        components: [],
      },
    ],
  }) as unknown as App
const pageOf = (app: App) => resourceTargets(app).find((target) => target.kind === 'page')

describe('resourceTargets — a page as its readers know it', () => {
  test('the title drops the trailing app name and its separator', () => {
    const page = pageOf(pageApp('By category · Northwind Depot', 'Northwind Depot'))
    expect(page?.label).toBe('By category')
    expect(page?.detail).toBe('/products/board')
  })

  test('a title not ending with the app name is kept whole', () => {
    expect(pageOf(pageApp('Stock by category', 'Northwind Depot'))?.label).toBe('Stock by category')
  })

  test('a title that is only the app name keeps it', () => {
    expect(pageOf(pageApp('Northwind Depot', 'Northwind Depot'))?.label).toBe('Northwind Depot')
  })

  test('the app name stands in for a missing display name', () => {
    expect(pageOf(pageApp('Home | depot'))?.label).toBe('Home')
  })

  test('a page with no title keeps its name', () => {
    expect(pageOf(pageApp(undefined))?.label).toBe('products-board')
  })
})
