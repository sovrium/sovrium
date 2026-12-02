/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Scoped-sidebar filter (the pages access scoped sidebar requirement, P-5).
 *
 * Pure functions composed by the SSR sidebar renderer to:
 *   1. Substitute `$record.<field>` placeholders in label/href templates,
 *   2. Drop entries flagged with the configured `archivedField`,
 *   3. Mark the entry whose record id matches the resolved active
 *      assignment with `data-active="true"`.
 *
 * The active-assignment resolution itself lives in
 * `domain/models/app/auth/active-assignment-cookie.ts` (the cookie name +
 * validation contract); this module composes its outputs.
 *
 * Database access (fetching records / user_access) is intentionally NOT
 * here — those reads happen in the presentation/infrastructure layers
 * via injected callbacks. The functions below stay pure so they can be
 * unit-tested without a database.
 */

import { fillActionUrl } from '@/domain/kernel/url/action-url'
import {
  destinationOf,
  isLoneReference,
  type RecordDestination,
} from '@/domain/kernel/url/record-destination'
import { substituteRecordVars } from '@/domain/models/app/pages/substitute-record-vars'
import type { EndpointFill } from '@/domain/kernel/url/endpoint-value'

/**
 * Re-export the shared `$record.<field>` substitution helper so the
 * sidebar-filter module's public surface stays stable for existing
 * callers (and the co-located `.test.ts` file).
 */
export { substituteRecordVars }

/**
 * Single resolved sidebar entry — what the renderer turns into an `<a>`.
 */
export interface ResolvedSidebarEntry {
  readonly recordId: string
  readonly label: string
  readonly href: string
  readonly active: boolean
  /**
   * The entry's record holds an address on another site: its link opens in a
   * new tab, with no handle on the app and no referrer.
   */
  readonly apart?: true
}

/**
 * Configuration sliced from `SidebarItem` for the pure resolver — keeps
 * the function signature decoupled from the schema's optional fields.
 */
export interface SidebarTemplateConfig {
  readonly label: string
  readonly href: string
  readonly archivedField?: string
}

/**
 * Determines whether a record is archived per the configured field.
 * A missing config or missing field always returns `false`.
 *
 * Treats any truthy value as archived (booleans, non-empty strings, 1).
 * `false` / `null` / `undefined` / `0` / empty string keep the entry
 * visible.
 */
export const isArchivedRecord = (
  record: Readonly<Record<string, unknown>>,
  archivedField: string | undefined
): boolean => {
  if (!archivedField) return false
  const value = record[archivedField]
  if (value === undefined || value === null) return false
  if (typeof value === 'boolean') return value
  if (typeof value === 'number') return value !== 0
  if (typeof value === 'string') {
    // Postgres booleans deserialize as 't'/'f' from raw queries occasionally.
    return (
      value !== '' &&
      value !== '0' &&
      value.toLowerCase() !== 'f' &&
      value.toLowerCase() !== 'false'
    )
  }
  return Boolean(value)
}

/** What an entry links to when its filled address is not one a page may link to. */
const NO_ADDRESS = '#'

const asWritten = (value: string): string => value

/** One percent-decoding, or the text as written when it is not valid encoding. */
const decodedOnce = (text: string): string => {
  try {
    return decodeURIComponent(text)
  } catch {
    return text
  }
}

/** A scheme, a site, a rooted path, or a character an address parser drops. */
const LEAVES_THE_PAGE = /^[/\\]|^[a-z][\w+.-]*:|[\s\p{Cc}]/iu

/**
 * An address relative to the page the sidebar is drawn on, as written: one that
 * stays under that page — no scheme, no site, no rooted path, and no segment
 * that climbs, however it is spelled.
 */
const relativeAddress = (address: string | undefined): string | undefined => {
  if (address === undefined || address === '' || LEAVES_THE_PAGE.test(address)) return undefined
  const [path = ''] = address.split(/[?#]/, 1)
  const once = decodedOnce(path)
  const climbs = [path, once, decodedOnce(once)].some((spelling) =>
    spelling.split(/[/\\]/).some((part) => part === '.' || part === '..')
  )
  return climbs ? undefined : address
}

/**
 * Where an entry links to, once its record is filled in, under the one
 * navigation rule (`destinationOf`): a value inside a path the template writes
 * is one segment of it; a record holding the whole address names a page of this
 * app, one of its stored files, or an address on another site, which opens
 * apart from the app; `mailto:` and `tel:` are the template's to write. An
 * address relative to the page is kept as written, and anything else is no
 * address: the entry is drawn and leads nowhere.
 */
const entryLink = (template: string, fill: EndpointFill): RecordDestination => {
  const to = destinationOf(template, fill)
  if (to !== undefined) return to
  const filled = isLoneReference(template)
    ? fill(template.trim(), asWritten)
    : fillActionUrl(template.trim(), fill)
  return { href: relativeAddress(filled) ?? NO_ADDRESS }
}

/**
 * Resolve a list of records into displayable sidebar entries.
 *
 * The resolver:
 *   - drops archived records (per `template.archivedField`),
 *   - substitutes `$record.<field>` placeholders in the label/href,
 *   - links each entry only where the navigation rule leads ({@link entryLink}),
 *   - marks the entry whose `id` matches `activeRecordId`.
 *
 * `idField` defaults to `'id'`; tables with a different primary-key field
 * may pass a different name.
 */
export const resolveSidebarEntries = (
  records: readonly Readonly<Record<string, unknown>>[],
  template: SidebarTemplateConfig,
  options: { readonly activeRecordId?: string; readonly idField?: string } = {}
): readonly ResolvedSidebarEntry[] => {
  const { activeRecordId, idField = 'id' } = options
  return records
    .filter((record) => !isArchivedRecord(record, template.archivedField))
    .map((record) => {
      const rawId = record[idField]
      const recordId = rawId === undefined || rawId === null ? '' : String(rawId)
      const link = entryLink(template.href, (part, encode) =>
        substituteRecordVars(part, record, encode)
      )
      return {
        recordId,
        label: substituteRecordVars(template.label, record),
        href: link.href,
        active:
          activeRecordId !== undefined && activeRecordId !== '' && recordId === activeRecordId,
        ...(link.apart && { apart: true as const }),
      }
    })
}
