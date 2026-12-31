/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import {
  belongsToOrganizations,
  isOrganizationReference,
  servesOrganizations,
} from '@/domain/models/app/auth/organizations-service'
import { isOpenToEveryone, toPermissionValue } from '@/domain/models/app/auth/permission-evaluation'
import { stripLanguagePrefix } from '@/domain/models/app/redirects'
import { placedTemplatesOf } from './component-tree-has-type'
import { engineBuiltPageKind } from './engine-built-page-service'
import { embeddedFormRefs } from './page-access-check'
import type { App } from '@/domain/models/app'
import type { Page } from '@/domain/models/app/pages'

/**
 * Which pages of an app serving customer organisations show nothing to a
 * person who works in none of them: a page naming a role inside an
 * organisation in its `access`, one holding a block about the organisation she
 * works in, and one reading or filing the records of a customer table. Pure,
 * and read once per app.
 */

/** The address of the page where a person chooses the organisation she works in. */
export const CHOOSE_ORGANIZATION_PATH = '/choose-organization'

/** The address of the page where a person opens an organisation. */
export const OPEN_ORGANIZATION_PATH = '/open-organization'

/** `path` without its language prefix and its closing slash. */
export const barePathOf = (app: App, path: string): string => {
  const languages = (app.languages?.supported ?? []).map(({ code }) => code)
  const bare = stripLanguagePrefix(path, languages).path
  return bare.length > 1 && bare.endsWith('/') ? bare.slice(0, -1) : bare
}

/** Whether `path` is one of the two addresses above, the engine's page or the app's own. */
export const isOrganizationPagePath = (path: string): boolean =>
  path === CHOOSE_ORGANIZATION_PATH || path === OPEN_ORGANIZATION_PATH

/** The blocks that are about the organisation a person works in, and empty without one. */
const ORGANIZATION_BLOCKS: ReadonlySet<unknown> = new Set([
  'organization-people',
  'organization-settings',
  'organization-api-keys',
])

/** Every object at any depth of `node`, itself included. */
const objectsIn = (node: unknown): ReadonlyArray<Readonly<Record<string, unknown>>> => {
  if (Array.isArray(node)) return node.flatMap(objectsIn)
  if (node === null || typeof node !== 'object') return []
  const holder = node as Readonly<Record<string, unknown>>
  return [holder, ...Object.values(holder).flatMap(objectsIn)]
}

/** Who `access` lets in, whichever way it is written; `undefined` when it asks for no account. */
const requiredBy = (access: Page['access']) =>
  toPermissionValue(access) ??
  toPermissionValue((access as { readonly require?: unknown } | undefined)?.require)

/** Whether something `page` draws or files is about one organisation. */
const isAboutAnOrganization = (app: App, page: Page): boolean => {
  const components = page.components ?? []
  const embedded = new Set(embeddedFormRefs(page.components, app))
  const forms = (app.forms ?? []).filter((form) => embedded.has(form.name))
  const customerTables = new Set(
    (app.tables ?? []).flatMap(({ name }) => (belongsToOrganizations(app, name) ? [name] : []))
  )
  return objectsIn([page, placedTemplatesOf(components, app.components ?? []), forms]).some(
    ({ type, table }) =>
      ORGANIZATION_BLOCKS.has(type) || (typeof table === 'string' && customerTables.has(table))
  )
}

const isNeeding = (app: App, page: Page): boolean => {
  if (engineBuiltPageKind(page) !== undefined) return false
  if (typeof page.path === 'string' && isOrganizationPagePath(page.path)) return false
  const required = requiredBy(page.access)
  if (required === undefined || isOpenToEveryone(required)) return false
  return (
    (typeof required !== 'string' && required.some(isOrganizationReference)) ||
    isAboutAnOrganization(app, page)
  )
}

/** A page's own address as written, whatever copy of the page is asked about. */
const keyOf = (page: Page): string => JSON.stringify(page.path)

/**
 * Kept beside the app's `auth` block, the one part of the configuration no
 * pass over an app rebuilds: a page drawn with an escaped `$` is asked about on
 * a copy of its app.
 */
const known = new WeakMap<object, ReadonlySet<string>>()

/** Whether `page` shows nothing to a person who works in no organisation. */
export const needsOrganization = (app: App, page: Page): boolean => {
  if (app.auth === undefined || !servesOrganizations(app)) return false
  const read = known.get(app.auth)
  if (read !== undefined) return read.has(keyOf(page))
  const needing: ReadonlySet<string> = new Set(
    (app.pages ?? []).filter((candidate) => isNeeding(app, candidate)).map(keyOf)
  )
  // eslint-disable-next-line functional/no-expression-statements -- the answer kept beside its app, so a request reads it once
  known.set(app.auth, needing)
  return needing.has(keyOf(page))
}
