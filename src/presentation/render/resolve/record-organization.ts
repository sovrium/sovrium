/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { ERASED_ORGANIZATIONS } from '@/domain/models/app/auth/erased-organizations-service'
import {
  ORGANIZATION_COLUMN,
  ORGANIZATION_RECORD_KEY,
} from '@/domain/models/app/auth/organizations-service'
import { resolveInterpreterString } from '@/domain/models/app/languages/translation-resolver'
import { resolvePageLanguage } from '@/presentation/render/page/page-lang-resolver'
import type { DataSourceDb } from './data-source-contracts'
import type { App } from '@/domain/models/app'
import type { Page } from '@/domain/models/app/pages'

/**
 * Whose the record a console page binds is: the name of its organisation, for
 * staff reading a table whose records belong to the app's customers. The page
 * reads it as any other value of its record (`$record._organization`), beside
 * the organisation's id (`_organizationId`) and, once its name is erased, a
 * mark saying so (`_organizationErased`). Any other record is left as it is:
 * the operator's reader of names is absent.
 */

/** What naming an organisation reads of the request. */
export interface OrganizationNaming {
  readonly rawPage: Page
  readonly app: App
  readonly hostApp?: App | undefined
  readonly db: DataSourceDb
  readonly detectedLanguage?: string | undefined
  readonly urlLanguage?: string | undefined
}

/** An engine word in the page's language, as the host app rewords it. */
const wordIn = (
  key: string,
  { rawPage, app, hostApp = app, detectedLanguage, urlLanguage }: OrganizationNaming
): string =>
  resolveInterpreterString(
    key,
    app.languages === undefined
      ? detectedLanguage
      : resolvePageLanguage(rawPage, app.languages, detectedLanguage, urlLanguage).lang,
    hostApp.languages
  )

/** An engine word about the organisations of records. */
const organizationWord = (
  key: 'organization' | 'all' | 'nameErased' | 'find',
  naming: OrganizationNaming
): string => wordIn(`organizations.records.${key}`, naming)

/** The record with whose it is, when its reader is told. */
export async function withOrganization(
  record: Readonly<Record<string, unknown>>,
  naming: OrganizationNaming
): Promise<Readonly<Record<string, unknown>>> {
  const read = naming.db.boundRecordOperator?.readOrganizationNames
  const id = record[ORGANIZATION_RECORD_KEY] ?? record[ORGANIZATION_COLUMN]
  if (read === undefined || typeof id !== 'string' || id === '') return record
  const names = await read([id])
  if (names === undefined) return record
  const name = names[id] ?? undefined
  return {
    ...record,
    _organization: name ?? organizationWord('nameErased', naming),
    _organizationId: id,
    ...(name === undefined ? { _organizationErased: true } : {}),
  }
}

/** The organisation a filter bar opens on, and every word its choice draws. */
export interface OrganizationFilter {
  readonly kept?: { readonly id: string; readonly name: string }
  readonly words: Readonly<
    Record<
      'organization' | 'all' | 'nameErased' | 'find' | 'searching' | 'noMatch' | 'failed',
      string
    >
  >
}

/** The end of the address param a channel keeps its organisation under. */
const KEPT_PARAM = '.organization'

/**
 * The choice of an organisation for the filter bar of each channel of the page,
 * opening on the one the page's address keeps: its name is read with the page,
 * so a page opened again on that address draws it at once. `undefined` for a
 * reader who is told of none.
 */
export async function organizationFilters(
  query: Readonly<Record<string, string>> | undefined,
  naming: OrganizationNaming
): Promise<((channel: unknown) => OrganizationFilter) | undefined> {
  const read = naming.db.boundRecordOperator?.readOrganizationNames
  if (read === undefined) return undefined
  const asked = Object.entries(query ?? {}).flatMap(([param, id]) =>
    param.endsWith(KEPT_PARAM) && id !== '' && id !== ERASED_ORGANIZATIONS ? [id] : []
  )
  const names = asked.length === 0 ? {} : await read(asked)
  const engineWord = (key: string): string => wordIn(key, naming)
  const words = {
    organization: organizationWord('organization', naming),
    all: organizationWord('all', naming),
    nameErased: organizationWord('nameErased', naming),
    find: organizationWord('find', naming),
    searching: engineWord('picker.searching'),
    noMatch: engineWord('select.noResults'),
    failed: engineWord('sidebar.loadFailed'),
  }
  return (channel) => {
    const id = query?.[`${String(channel)}${KEPT_PARAM}`]
    if (id === undefined || id === '') return { words }
    // Names that could not be read say no more than that one is kept.
    const name = names === undefined ? words.organization : (names[id] ?? words.nameErased)
    return { kept: { id, name }, words }
  }
}
