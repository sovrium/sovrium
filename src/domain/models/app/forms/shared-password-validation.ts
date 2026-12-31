/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Shared passwords (`access.password` on a form or a page), checked against the
 * whole app.
 *
 * 1. The variable a password names may not declare a `default`: a default is
 *    written in the config, and a config file is committed, so the password
 *    would be published with it. (An undeclared variable is refused by the
 *    app-wide `$env` check.)
 * 2. A page password guards the page, not the records it draws: a page with a
 *    password that names a table everyone may read is refused, because those
 *    records stay readable from the records API without it. A table any
 *    signed-in account may read counts as one everyone may read, since anyone
 *    can open an account; a table whose `read` names roles does not. A
 *    table's `read` is the one it resolves to after `inherit` and `override`,
 *    as the records API reads it. Every
 *    table the page names counts, wherever it is named, its placed templates
 *    included.
 * 3. A form behind a password opens at its own address only: a page placing
 *    one with `formRef` is refused, since the placed form has no prompt of its
 *    own and the page could only ever answer `404`.
 * 4. A table's `readPassword` opens it to a visitor who unlocked a page asking
 *    the same password, so it must name one a page asks for, its variable may
 *    not declare a default (as rule 1), and a table anyone may read cannot take
 *    one: it would admit nobody new. Checked ahead of rule 2, so a page drawing
 *    such a table is told about the table's `readPassword` first.
 */

import {
  isOpenToEveryone,
  requiresOnlyASession,
} from '@/domain/models/app/auth/permission-evaluation'
import { resolveInheritedPermissions } from '@/domain/models/app/auth/permission-inheritance-service'
import type { PermissionValue } from '@/domain/models/app/auth/permissions'

/** The shapes this rule reads, kept structural so it costs no schema import. */
interface SharedPasswordApp {
  readonly env?: readonly { readonly key: string; readonly default?: unknown }[]
  readonly forms?: readonly {
    readonly name: string
    readonly access?: { readonly password?: string }
  }[]
  readonly pages?: readonly {
    readonly name: string
    readonly access?: unknown
    readonly components?: readonly unknown[]
  }[]
  /** The templates a `$ref` / `component` reference places. */
  readonly components?: readonly unknown[]
  readonly tables?: readonly {
    readonly name: string
    readonly permissions?: unknown
  }[]
}

/** A table's `readPassword`, when its permissions declare one. */
const readPasswordOf = (table: { readonly permissions?: unknown }): string | undefined => {
  const { permissions } = table
  if (permissions === null || typeof permissions !== 'object') return undefined
  const { readPassword } = permissions as { readonly readPassword?: unknown }
  return typeof readPassword === 'string' ? readPassword : undefined
}

/** The variable a `$env.NAME` password names. */
const variableOf = (password: string): string => password.replace(/^\$env\./, '')

/** A page's password, when its extended `access` names one. */
const pagePasswordOf = (page: { readonly access?: unknown }): string | undefined => {
  const { access } = page
  if (access === null || typeof access !== 'object') return undefined
  const { password } = access as { readonly password?: unknown }
  return typeof password === 'string' ? password : undefined
}

/** The template a `$ref` / `component` reference names, when the node is one. */
const referencedTemplateName = (record: Readonly<Record<string, unknown>>): string | undefined => {
  if (typeof record['$ref'] === 'string') return record['$ref']
  return typeof record['component'] === 'string' ? record['component'] : undefined
}

/** The strings a node names under `key`, and the templates it references, not followed. */
const ownNames = (
  key: string,
  node: unknown
): { readonly names: readonly string[]; readonly references: readonly string[] } => {
  if (Array.isArray(node)) {
    const parts = node.map((item) => ownNames(key, item))
    return {
      names: parts.flatMap((part) => part.names),
      references: parts.flatMap((part) => part.references),
    }
  }
  if (node === null || typeof node !== 'object') return { names: [], references: [] }
  const record = node as Readonly<Record<string, unknown>>
  const reference = referencedTemplateName(record)
  const inner = ownNames(key, Object.values(record))
  return {
    names: typeof record[key] === 'string' ? [record[key], ...inner.names] : inner.names,
    references: reference === undefined ? inner.references : [reference, ...inner.references],
  }
}

const templatesNamed = (templates: readonly unknown[], names: ReadonlySet<string>) =>
  templates.filter((template) => {
    const name = (template as { readonly name?: unknown } | null)?.name
    return typeof name === 'string' && names.has(name)
  })

/** Every template name reachable from `references`, each followed once, cycles included. */
const reachableTemplates = (
  key: string,
  references: readonly string[],
  templates: readonly unknown[],
  reached: ReadonlySet<string>
): ReadonlySet<string> => {
  const fresh = new Set(references.filter((name) => !reached.has(name)))
  if (fresh.size === 0) return reached
  const next = templatesNamed(templates, fresh).flatMap(
    (template) => ownNames(key, template).references
  )
  return reachableTemplates(key, next, templates, new Set([...reached, ...fresh]))
}

/**
 * Every string a page names under `key` (`table`, `formRef`), at any depth,
 * failing closed: anywhere in the page (a component's `dataSource`, the page's
 * own `dataSource` or `collection`, a layout's sidebar, a graph, an option
 * source, an action, a placed form), and the same in every template a `$ref`
 * or `component` reference places, through references of references. A walk
 * that stopped at the component list, or at a reference node, would let a
 * public table or a locked form be drawn from where it does not look. Each
 * template is read once however often it is placed, so a template placing
 * another twice at every level costs its size, not two to the power of its
 * depth.
 */
export const namedBy = (
  key: string,
  node: unknown,
  templates: readonly unknown[]
): readonly string[] => {
  const own = ownNames(key, node)
  const reached = reachableTemplates(key, own.references, templates, new Set())
  return [
    ...own.names,
    ...templatesNamed(templates, reached).flatMap((template) => ownNames(key, template).names),
  ]
}

/** The first password variable that declares a default, worded as the refusal. */
const defaultedPassword = (app: SharedPasswordApp): string | undefined => {
  const owners = [
    ...(app.forms ?? []).map((form) => ({
      owner: `Form "${form.name}"`,
      password: form.access?.password,
    })),
    ...(app.pages ?? []).map((page) => ({
      owner: `Page "${page.name}"`,
      password: pagePasswordOf(page),
    })),
    ...(app.tables ?? []).map((table) => ({
      owner: `Table "${table.name}"`,
      password: readPasswordOf(table),
      key: 'readPassword',
    })),
  ]
  const defaulted = owners.find(({ password }) => {
    if (password === undefined) return false
    const declared = (app.env ?? []).find((entry) => entry.key === variableOf(password))
    return declared?.default !== undefined
  })
  if (defaulted?.password === undefined) return undefined
  const name = variableOf(defaulted.password)
  const key = 'key' in defaulted ? defaulted.key : 'access.password'
  return `${defaulted.owner}: ${key} reads $env.${name}, which declares a default; a default is written in the config and would publish the password. Remove the default of ${name} and set the value in the environment`
}

/** A `read` grant everyone reaches: everyone, or any signed-in account (anyone can open one). */
const isReadableByAnyone = (read: unknown): boolean =>
  isOpenToEveryone(read as PermissionValue | undefined) ||
  requiresOnlyASession(read as PermissionValue | undefined)

/** A table as the permission resolution reads it. */
type GrantTable = Parameters<typeof resolveInheritedPermissions>[1][number]

/**
 * A table's `read` grant as the records API resolves it: after `inherit` and
 * `override` (`resolveInheritedPermissions`, the resolution the records route
 * uses), so a table inheriting `read: all` counts as the parent does.
 */
const resolvedReadOf = (table: GrantTable, tables: readonly GrantTable[]): unknown =>
  resolveInheritedPermissions(table, tables)?.read

/**
 * The tables anyone may read once `inherit` and `override` are resolved:
 * everyone, or any signed-in account (anyone can open one).
 */
export const tablesReadableByAnyone = (tables: readonly GrantTable[]): ReadonlySet<string> =>
  new Set(
    tables
      .filter((table) => isReadableByAnyone(resolvedReadOf(table, tables)))
      .map((table) => table.name)
  )

/** The first page with a password drawing a table anyone may read, worded as the refusal. */
const publicTableBehindPassword = (app: SharedPasswordApp): string | undefined => {
  const publicTables = tablesReadableByAnyone((app.tables ?? []) as readonly GrantTable[])
  const refusals = (app.pages ?? []).flatMap((page) => {
    if (pagePasswordOf(page) === undefined) return []
    const table = namedBy('table', page, app.components ?? []).find((name) =>
      publicTables.has(name)
    )
    return table === undefined
      ? []
      : [
          `Page "${page.name}": access.password guards the page, not its records, and the page names table "${table}", which everyone, or any signed-in account, may read from the records API without the password. Narrow the read permission of "${table}" or remove the password`,
        ]
  })
  return refusals[0]
}

/**
 * The first table whose `readPassword` can open it to nobody, worded as the
 * refusal: a table anyone may read already admits every visitor, and a
 * password no page asks for can never be typed.
 */
const idleReadPassword = (app: SharedPasswordApp): string | undefined => {
  const tables = (app.tables ?? []) as readonly GrantTable[]
  const publicTables = tablesReadableByAnyone(tables)
  const asked = new Set((app.pages ?? []).flatMap((page) => pagePasswordOf(page) ?? []))
  const refusals = (app.tables ?? []).flatMap((table) => {
    const password = readPasswordOf(table)
    if (password === undefined) return []
    if (publicTables.has(table.name))
      return [
        `Table "${table.name}" lets everyone read it, so its readPassword admits nobody new: remove readPassword or narrow read.`,
      ]
    if (asked.has(password)) return []
    return [
      `Table "${table.name}" reads its password from ${password}, but no page asks for that password, so nobody could ever unlock it: guard a page with access.password: ${password} or remove readPassword.`,
    ]
  })
  return refusals[0]
}

/** The first page placing a form behind a password, worded as the refusal. */
const lockedFormOnPage = (app: SharedPasswordApp): string | undefined => {
  const lockedForms = new Set(
    (app.forms ?? []).filter((form) => form.access?.password !== undefined).map((form) => form.name)
  )
  if (lockedForms.size === 0) return undefined
  const refusals = (app.pages ?? []).flatMap((page) => {
    const form = namedBy('formRef', page, app.components ?? []).find((name) =>
      lockedForms.has(name)
    )
    return form === undefined
      ? []
      : [
          `Page "${page.name}": places form "${form}", whose access.password opens it at its own address only; a placed form has no password prompt. Link to the form's address instead of placing it`,
        ]
  })
  return refusals[0]
}

/** Every shared password of the app keeps its secret: `true`, or the first refusal. */
export const validateSharedPasswords = (app: SharedPasswordApp): true | string =>
  defaultedPassword(app) ??
  idleReadPassword(app) ??
  publicTableBehindPassword(app) ??
  lockedFormOnPage(app) ??
  true
