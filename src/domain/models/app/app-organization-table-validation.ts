/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import {
  admitsCustomers,
  belongsToOrganizations,
  ORGANIZATION_COLUMN,
  ORGANIZATION_RECORD_KEY,
} from './auth/organizations-service'
import { isOpenToEveryone, toPermissionValue } from './auth/permission-evaluation'
import { getEffectivePermissions } from './auth/permission-inheritance-service'
import { isOutsideTable } from './tables/source-service'
import { isUserListField } from './tables/user-list-field-service'
import type { App } from './app'

/**
 * What the tables of an app serving several organisations may be.
 *
 * A CUSTOMER TABLE (every table `sharedTables` does not list) holds the records
 * of each organisation apart, so nothing opens it to a visitor, who belongs to
 * none, and nothing common to all customers points into it.
 *
 * A SHARED TABLE goes one way. Either customers read what staff write there, or
 * customers and visitors add records only staff read: never both, or one
 * customer would read what another wrote. Changing and deleting a record is
 * staff's, whichever way it goes. The table says which way through its own
 * `permissions`, and a form filing into it counts as adding.
 *
 * Who counts as staff is `admitsCustomers`' to say: a role equivalent to `admin`.
 *
 * At the app root because it relates `auth`, `tables`, `forms` and `postgres`.
 */

type Table = NonNullable<App['tables']>[number]
type Form = NonNullable<App['forms']>[number]
type Operation = 'read' | 'create' | 'update' | 'delete' | 'comment'

const quoted = (name: string): string => JSON.stringify(name)

/** The grants a table resolves to, `inherit` and `override` applied. */
const grantsOf = (app: App, table: Table): Readonly<Partial<Record<Operation, unknown>>> =>
  (getEffectivePermissions(table, app) ?? {}) as Readonly<Partial<Record<Operation, unknown>>>

const formsFilingInto = (app: App, table: Table): readonly Form[] =>
  (app.forms ?? []).filter((form) => form.submitTo.table === table.name)

const isOpenForm = (form: Form): boolean =>
  form.access?.require === undefined || isOpenToEveryone(form.access.require)

/** Whether a form lets anyone but staff add a record. */
const formAdmitsCustomers = (app: App, form: Form): boolean =>
  isOpenForm(form) || admitsCustomers(app, form.access?.require)

/** The tables `auth.organizations` names that the app does not declare, or misuses. */
const namedTableRefusals = (app: App): readonly string[] => {
  const { table, sharedTables = [] } = app.auth?.organizations ?? {}
  const declared = new Map((app.tables ?? []).map((candidate) => [candidate.name, candidate]))
  const missing = [
    ...(table === undefined ? [] : [{ key: 'table', name: table }]),
    ...sharedTables.map((name) => ({ key: 'sharedTables', name })),
  ]
    .filter(({ name }) => !declared.has(name))
    .map(
      ({ key, name }) =>
        `auth.organizations.${key} names ${quoted(name)}, which is no table of this app. Name one of its tables.`
    )
  const shared =
    table !== undefined && sharedTables.includes(table)
      ? [
          `auth.organizations.table is ${quoted(table)}, which sharedTables lists too. The table describing each organisation holds one record per organisation: take it out of sharedTables.`,
        ]
      : []
  return [...missing, ...shared]
}

/** Why a customer table is refused for what opens it to a visitor. */
const openedToVisitors = (app: App, table: Table): readonly string[] => {
  const at = `Table ${quoted(table.name)} holds the records of each organisation`
  const grants = grantsOf(app, table)
  const open = (['read', 'create', 'update', 'delete', 'comment'] as const)
    .filter((operation) => isOpenToEveryone(toPermissionValue(grants[operation])))
    .map(
      (operation) =>
        `${at}, so permissions.${operation} cannot be 'all': a visitor belongs to none. Use 'authenticated' or a role list, or list the table in auth.organizations.sharedTables.`
    )
  const views = (table.views ?? [])
    .filter(
      (view) =>
        view.feed !== undefined ||
        (view.permissions !== undefined && 'public' in view.permissions) ||
        (view.permissions !== undefined &&
          'read' in view.permissions &&
          isOpenToEveryone(toPermissionValue(view.permissions.read)))
    )
    .map(
      (view) =>
        `${at}, so its view ${quoted(view.name)} can be neither public nor a feed: neither one belongs to an organisation.`
    )
  const forms = formsFilingInto(app, table)
    .filter(isOpenForm)
    .map(
      (form) =>
        `${at}, so form ${quoted(form.name)}, open to everyone, cannot file into it: a visitor belongs to none. Require a sign-in (access.require), or file into a table of auth.organizations.sharedTables.`
    )
  return [...open, ...views, ...forms]
}

/** One link of a table to another, and whether a record can do without it. */
interface TableLink {
  readonly by: string
  readonly to: string
  readonly required: boolean
}

/** The tables a table points at: its relationship fields and its foreign keys. */
const linksOf = (table: Table): readonly TableLink[] => [
  ...table.fields.flatMap((field) =>
    'relatedTable' in field && typeof field.relatedTable === 'string'
      ? [
          {
            by: `field ${quoted(field.name)}`,
            to: field.relatedTable,
            required: field.required === true,
          },
        ]
      : []
  ),
  ...(table.foreignKeys ?? []).map((key) => ({
    by: `foreign key ${quoted(key.name)}`,
    to: key.referencedTable,
    required: key.fields.some(
      (name) => table.fields.find((field) => field.name === name)?.required === true
    ),
  })),
]

/** The fields naming one person that a record of `table` cannot leave empty: required, or in its key. */
const peopleItNeeds = (table: Table): readonly string[] => {
  const key = table.primaryKey?.type === 'composite' ? (table.primaryKey.fields ?? []) : []
  return table.fields
    .filter((field) => field.type === 'user' && !isUserListField(field))
    .filter(({ name, required }) => required === true || key.includes(name))
    .map(({ name }) => name)
}

/** Whether an erasure may delete a record of the table named `to`, and with what it goes. */
const erasedWith = (app: App, to: string): 'its organisation' | 'an account' | undefined => {
  if (app.auth?.organizations !== undefined) {
    return belongsToOrganizations(app, to) ? 'its organisation' : undefined
  }
  const target = (app.tables ?? []).find(({ name }) => name === to)
  return target === undefined || isOutsideTable(target) ? undefined : 'an account'
}

/**
 * Why a legal keep is refused: a record it holds must still stand once the rest
 * of the organisation, or the account that filed it, is erased. So it may not
 * need a record that will be gone, nor a person, whose account may go first.
 */
const legalKeepRefusals = (app: App, table: Table): readonly string[] => {
  if (table.legalKeep === undefined) return []
  const kept = new Set(
    (app.tables ?? []).filter((other) => other.legalKeep !== undefined).map(({ name }) => name)
  )
  const links = linksOf(table)
    .filter(({ to, required }) => required && !kept.has(to))
    .flatMap(({ by, to }) => {
      const owner = erasedWith(app, to)
      return owner === undefined
        ? []
        : [
            `Table ${quoted(table.name)} declares legalKeep, but ${by} requires a record of ${quoted(to)}, which is erased with ${owner}. Declare legalKeep on ${quoted(to)} too, or make the link optional.`,
          ]
    })
  const people = peopleItNeeds(table).map(
    (name) =>
      `Table ${quoted(table.name)} declares legalKeep, but field ${quoted(name)} requires a person, whose account may be erased before the record is. Let the field be empty.`
  )
  return [...links, ...people]
}

/** Why a customer table's own shape is refused. */
const customerTableRefusals = (app: App, table: Table): readonly string[] => {
  const outside = isOutsideTable(table)
    ? [
        `Table ${quoted(table.name)} reads an outside database, which does not say whose organisation a record belongs to. List it in auth.organizations.sharedTables.`,
      ]
    : []
  const reserved = table.fields
    .filter(({ name }) => name === ORGANIZATION_RECORD_KEY || name === ORGANIZATION_COLUMN)
    .map(
      ({ name }) =>
        `Table ${quoted(table.name)} declares a field named ${quoted(name)}, the name every record of an organisation already carries its own under. Rename the field.`
    )
  const described =
    table.name === app.auth?.organizations?.table
      ? formsFilingInto(app, table).map(
          (form) =>
            `Form ${quoted(form.name)} files into ${quoted(table.name)}, whose records are created with each organisation (auth.organizations.table). File into another table.`
        )
      : []
  return [
    ...outside,
    ...reserved,
    ...described,
    ...openedToVisitors(app, table),
    ...legalKeepRefusals(app, table),
  ]
}

/** Which way a shared table goes, and why it is refused when it goes both. */
const sharedDirectionRefusals = (app: App, table: Table): readonly string[] => {
  const at = `Table ${quoted(table.name)} is shared by every organisation`
  const grants = grantsOf(app, table)
  if (grants.read === undefined) {
    return [
      `${at}, so it must say who reads it: declare permissions.read. Customers read what staff write (read: authenticated), or only staff read what customers add (read: [admin]).`,
    ]
  }
  const addingForm = formsFilingInto(app, table).find((form) => formAdmitsCustomers(app, form))
  const adds = admitsCustomers(app, grants.create) || addingForm !== undefined
  const how = addingForm === undefined ? 'permissions.create' : `form ${quoted(addingForm.name)}`
  const both =
    adds && admitsCustomers(app, grants.read)
      ? [
          `${at} and lets customers both read it and add to it (${how}), so one customer would read what another wrote. Keep one of the two: reserve permissions.read to an admin role, or let only staff add.`,
        ]
      : []
  const changed = (['update', 'delete', 'comment'] as const)
    .filter((operation) => admitsCustomers(app, grants[operation]))
    .map(
      (operation) =>
        `${at}, so permissions.${operation} may name only an admin role: what a customer changed there would reach every other one.`
    )
  return [...both, ...changed]
}

const sharedTableRefusals = (app: App, table: Table): readonly string[] => {
  const links = linksOf(table)
    .filter(({ to }) => belongsToOrganizations(app, to))
    .map(
      ({ by, to }) =>
        `Table ${quoted(table.name)} is shared by every organisation, but ${by} links it to ${quoted(to)}, whose records each belong to one. Link from ${quoted(to)} instead, or stop sharing the table.`
    )
  const rules = (table.unique ?? [])
    .filter((rule) => rule.across !== undefined)
    .map(
      () =>
        `Table ${quoted(table.name)} is shared by every organisation, so its unique rules already hold over all of them. Remove across.`
    )
  const keep =
    table.legalKeep === undefined
      ? []
      : [
          `Table ${quoted(table.name)} is shared by every organisation, so erasing one deletes nothing of it. Remove legalKeep.`,
        ]
  return [...sharedDirectionRefusals(app, table), ...links, ...rules, ...keep]
}

/** What a table of an app serving no organisations is refused for. */
const withoutOrganizationsRefusals = (app: App, table: Table): readonly string[] => [
  ...((table.unique ?? []).some((rule) => rule.across !== undefined)
    ? [
        `Table ${quoted(table.name)} declares a unique rule across all-organizations, but the app declares no auth.organizations. Remove across: the rule already holds over the whole table.`,
      ]
    : []),
  ...(table.legalKeep !== undefined && app.auth === undefined
    ? [
        `Table ${quoted(table.name)} declares legalKeep, which holds records after the account that filed them is erased, but the app has no accounts (auth). Remove it, or use retention to delete old records.`,
      ]
    : legalKeepRefusals(app, table)),
]

/** The refusals of every table of the app, for the organisations it serves. */
export const validateOrganizationTables = (app: App): readonly string[] => {
  const tables = app.tables ?? []
  if (app.auth?.organizations === undefined) {
    return tables.flatMap((table) => withoutOrganizationsRefusals(app, table))
  }
  return [
    ...namedTableRefusals(app),
    ...tables.flatMap((table) =>
      belongsToOrganizations(app, table.name)
        ? customerTableRefusals(app, table)
        : sharedTableRefusals(app, table)
    ),
  ]
}
