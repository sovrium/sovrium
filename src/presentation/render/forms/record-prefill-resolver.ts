/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Shared `$record.<field>` / `$parent.<field>` prefill-token resolver (plus
 * the request-side `$now` / `$user.<prop>` / `$query.<name>` tokens a record page's prefill map
 * also accepts).
 *
 * Both the embedded-form `inlinePrefill` flow (Y-5, `form-ref-resolver.ts`)
 * and the config-editor record-context channel (GAP-I2,
 * `editors/editor-context-resolver.ts`) resolve the same `InlinePrefillSchema`
 * `prefill` map against the host page's `dataSource: { mode: 'single' }`
 * (or `collection`) record. Centralising the token grammar here keeps both
 * call sites on one definition — no parallel `submitContext` grammar.
 */

import {
  nowTokenColumnsOf,
  resolveNowToken,
  type NowTokenColumn,
} from '@/domain/kernel/time/now-token'
import { renderZoneId } from '@/presentation/render/page/render-clock'
import { resolvePrefillEntry } from './form-prefill-resolver'
import type { SessionInfo } from '@/domain/models/app/auth/session-info'
import type { Tables } from '@/domain/models/app/tables'

/**
 * Prefill value supported by `inlinePrefill.prefill[<column>]`: a literal
 * scalar/array, or a `$record.<field>` / `$parent.<field>` token resolved
 * against the host record at render time.
 */
export type PrefillValue = string | number | boolean | readonly string[] | readonly number[]

/**
 * Shape of the `inlinePrefill` block (kept loose so consumers do not import
 * the schema types and accept both decoded and raw inputs).
 */
export interface InlinePrefillShape {
  readonly prefill: Readonly<Record<string, PrefillValue>>
  readonly lockPrefill?: boolean
}

/**
 * Type guard for `inlinePrefill` tolerant of both decoded schemas and bare
 * object inputs (test fixtures use `as never` to bypass typing). Validates
 * only the structural minimum: `prefill` is a non-null object. Per-key value
 * validation happens at substitution time.
 */
export function isInlinePrefill(value: unknown): value is InlinePrefillShape {
  if (typeof value !== 'object' || value === null) return false
  const candidate = value as { readonly prefill?: unknown }
  return typeof candidate.prefill === 'object' && candidate.prefill !== null
}

/**
 * The prefix-tokens that resolve a prefill value against the host page's
 * single-mode record. `$parent.<field>` is the inline-relationship token
 * (Y-5); `$record.<field>` is the platform-wide per-record token (GAP-I2) and
 * resolves identically — both look up the named segment on the same host
 * record supplied by `page-parent-resolver.ts` / the collection record.
 */
const RECORD_TOKEN_PREFIXES = ['$parent.', '$record.'] as const

/**
 * The request-side facts a record-page prefill map reads besides the host
 * record: the signed-in viewer (`$user.<prop>`) and the moment of the render
 * (`$now`, written the way each field's column reads it). All optional — with
 * no viewer a `$user` entry drops, and the field renders empty.
 */
export interface PrefillRequestTokens {
  readonly session?: SessionInfo | undefined
  readonly now?: Date
  readonly columns?: Readonly<Record<string, NowTokenColumn>>
  /**
   * The host record's own columns, keyed by name, when its table is known: a
   * `$record` value read from a `date` column is a day, copied as it is, never
   * moved to another zone's day.
   */
  readonly sourceColumns?: Readonly<Record<string, NowTokenColumn>>
  /** The host request's query string, read by `$query.<name>` (this request's only). */
  readonly query?: Readonly<Record<string, string>> | undefined
}

/** The signed-in viewer as `$user.<prop>` reads it: `id`, `email`, `name`. */
export function prefillUserOf(
  session: SessionInfo | undefined
): Readonly<Record<string, unknown>> | undefined {
  if (session === undefined) return undefined
  return {
    id: session.userId,
    ...(session.email === undefined ? {} : { email: session.email }),
    ...(session.name === undefined ? {} : { name: session.name }),
  }
}

/**
 * The columns of `tableName`, keyed by name, as `$now` needs them — so a
 * `date` column is stamped with its day (in its own zone, else the instance's)
 * and every other with the instant.
 */
export function prefillColumnsOf(
  tables: Tables | undefined,
  tableName: string | undefined,
  mapping?: Readonly<Record<string, string>>
): Readonly<Record<string, NowTokenColumn>> {
  const table = tables?.find((t) => t.name === tableName)
  return table === undefined ? {} : nowTokenColumnsOf(table.fields, mapping)
}

/** A page as {@link hostRecordTableOf} reads it. */
interface HostRecordPage {
  readonly dataSource?: unknown
  readonly collection?: { readonly table: string } | undefined
}

/**
 * The table a page's host record is read from: its `dataSource: { mode: 'single' }`
 * table, else its collection's — the two records `$record` reads, in that order.
 * A day read from that table's `date` column is then copied as the day it is.
 */
export function hostRecordTableOf(page: HostRecordPage): string | undefined {
  const { mode, table } = (page.dataSource ?? {}) as {
    readonly mode?: unknown
    readonly table?: unknown
  }
  if (mode === 'single' && typeof table === 'string') return table
  return page.collection?.table
}

/**
 * A value that is not a record token: `$now`, `$user.<prop>`, `$query.<name>` or a literal,
 * resolved exactly as a form's own `prefill` map resolves it.
 */
function resolveRequestToken(
  key: string,
  value: string,
  tokens: PrefillRequestTokens
): PrefillValue | undefined {
  const user = prefillUserOf(tokens.session)
  return resolvePrefillEntry(key, value, {
    query: tokens.query ?? {},
    ...(user === undefined ? {} : { user }),
    ...(tokens.now === undefined ? {} : { now: tokens.now }),
    ...(tokens.columns === undefined ? {} : { columns: tokens.columns }),
  })
}

/**
 * Resolve a single prefill value against the host page's record.
 *
 * - String tokens `'$parent.<segment>'` / `'$record.<segment>'` look up the
 *   segment on the host record; a missing segment resolves to `undefined`.
 * - `$now` and `$user.<prop>` resolve against the request, exactly as they
 *   do in a form's own `prefill` map (`resolvePrefillEntry`); a `$user`
 *   token with no signed-in viewer drops.
 * - Any other literal (a plain string, number, boolean, or array) passes
 *   through unchanged — useful for static defaults sitting alongside
 *   record-derived values.
 *
 * Kept synchronous and pure: the host record is supplied by the caller, so
 * this helper has no I/O concerns.
 */
function resolveRecordPrefillValue(
  key: string,
  value: PrefillValue,
  parentRecord: Readonly<Record<string, unknown>> | undefined,
  tokens: PrefillRequestTokens
): PrefillValue | undefined {
  if (typeof value !== 'string') return value
  const prefix = RECORD_TOKEN_PREFIXES.find((p) => value.startsWith(p))
  if (prefix === undefined) return resolveRequestToken(key, value, tokens)
  if (parentRecord === undefined) return undefined
  const segment = value.slice(prefix.length)
  const resolved = parentRecord[segment]
  if (resolved === undefined || resolved === null) return undefined
  if (Array.isArray(resolved)) {
    // Multi-relationship arrays come back as Postgres TEXT[] (string[]).
    return resolved.filter((item): item is string => typeof item === 'string')
  }
  if (typeof resolved === 'number' || typeof resolved === 'boolean') return resolved
  return recordText(key, segment, resolved, tokens)
}

/** A calendar day as a `date` column stores it, with nothing after it. */
const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/

/** A text value that spells an instant: a day followed by a time. */
const ISO_INSTANT = /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}/

/** An offset or `Z` ending an instant's text. */
const ZONE_SUFFIX = /(?:Z|[+-]\d{2}:?\d{2})$/

/**
 * The instant a record value holds, when it holds one: a `Date`, or text spelling a
 * moment. Text with no offset (SQLite's `YYYY-MM-DD HH:MM:SS`) is UTC, as SQLite
 * writes it, never the host's zone.
 */
function instantOf(resolved: unknown): Date | undefined {
  if (resolved instanceof Date) return resolved
  if (typeof resolved !== 'string' || !ISO_INSTANT.test(resolved)) return undefined
  const at = new Date(ZONE_SUFFIX.test(resolved) ? resolved : `${resolved.replace(' ', 'T')}Z`)
  return isNaN(at.getTime()) ? undefined : at
}

/**
 * A value read from a `date` column: the day it stores, as a `Date` at its UTC
 * midnight or as text. Text holding an instant (older SQLite rows) is the day it
 * opens with, as PostgreSQL's `date` reads the same text.
 */
function storedDayText(resolved: unknown): string {
  if (resolved instanceof Date) return resolved.toISOString().slice(0, 10)
  const text = String(resolved)
  return ISO_INSTANT.test(text) ? text.slice(0, 10) : text
}

/**
 * A record value as text, written as the field's column reads it, as `$now` is:
 * an instant landing in a `date` field is the day it falls on in that field's
 * zone (else the instance's); a day read from a `date` column stays that day.
 */
function recordText(
  key: string,
  segment: string,
  resolved: unknown,
  tokens: PrefillRequestTokens
): string {
  const column = tokens.columns?.[key]
  if (column?.type !== 'date') {
    return resolved instanceof Date ? resolveNowToken(resolved, column) : String(resolved)
  }
  if (tokens.sourceColumns?.[segment]?.type === 'date') return storedDayText(resolved)
  return dayText(resolved, column)
}

/** A value landing in a `date` field: a day as written, an instant as its day in the field's zone. */
function dayText(resolved: unknown, column: NowTokenColumn): string {
  if (typeof resolved === 'string' && ISO_DAY.test(resolved)) return resolved
  const at = instantOf(resolved)
  return at === undefined ? String(resolved) : resolveNowToken(at, column, renderZoneId())
}

/**
 * Resolve every prefill entry against the host record.
 *
 * Returns an empty map when `inlinePrefill` is missing, when the host page
 * has no parent record (e.g. a list-mode dataSource), or when every value
 * resolved to `undefined`. Filtering empties here keeps callers simple.
 */
export function resolveRecordPrefillMap(
  inlinePrefill: InlinePrefillShape | undefined,
  parentRecord: Readonly<Record<string, unknown>> | undefined,
  tokens: PrefillRequestTokens = {}
): Readonly<Record<string, PrefillValue>> {
  if (inlinePrefill === undefined) return {}
  const entries = Object.entries(inlinePrefill.prefill)
    .map(([key, raw]): readonly [string, PrefillValue | undefined] => [
      key,
      resolveRecordPrefillValue(key, raw, parentRecord, tokens),
    ])
    .filter((entry): entry is readonly [string, PrefillValue] => entry[1] !== undefined)
  return Object.fromEntries(entries)
}
