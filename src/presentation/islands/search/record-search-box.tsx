/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { keepPreviousData } from '@tanstack/react-query'
import { useEffect, useId, useLayoutEffect, useState } from 'react'
import { toSafeRedirectPath } from '@/domain/kernel/url/redirect-safety'
import { cn } from '@/presentation/design/class-merge'
import { SearchLucideGlyph } from '@/presentation/design/control-glyphs'
import {
  computeInputGroupAddonClasses,
  computeInputGroupClasses,
  computeInputGroupFieldClasses,
} from '@/presentation/design/input-group-default-classes'
import {
  computeSearchInputItemTitleClasses,
  computeSearchInputRootClasses,
} from '@/presentation/design/search-input-default-classes'
import { usePlannedQuery } from '../runtime/planned-query'
import { createTableClient } from '../runtime/rpc-client'
import { fill, type PageSearchWords } from './page-search-words'
import { useUnboundQuery } from './search-query-binding'
import type { RecordSearchResponse } from '@/domain/models/api/search/record-search'
import type { ReactElement } from 'react'

/**
 * A `search-input` declaring `scope: records`: one box over several tables,
 * what it finds listed below it in one group per table, in the order the
 * author named them, each headed by the table's label in the page language.
 *
 * The page names only the tables the reader may read (`groups`); the server
 * answers only for those too. Nothing is read until she types two
 * characters; the query is sent 250 ms after the last keystroke (at once on
 * Enter or a paste), through the planned-query runtime, its abort signal
 * forwarded, the previous groups kept on screen while the next answer comes.
 * One polite status says how many records were found, or the one empty state.
 */

/** One group the page may draw: the table, and its heading. */
export interface RecordSearchBoxGroup {
  readonly table: string
  readonly label: string
}

interface RecordSearchBoxProps {
  readonly placeholder: string
  readonly words: PageSearchWords
  readonly groups: readonly RecordSearchBoxGroup[]
  /** The read notices' words in the page language: paused, retry, failed, rate limited. */
  readonly strings?: Readonly<Record<string, string>>
  readonly id?: string
  readonly className?: string
  readonly 'data-testid'?: string
}

/** The shortest query the box asks about. */
const MIN_QUERY_LENGTH = 2

/** The grouped search route, read through the islands' RPC transport. */
interface RecordSearchClient {
  readonly api: {
    readonly search: {
      readonly records: {
        readonly $get: (
          args: { readonly query: Readonly<Record<string, string>> },
          options: { readonly init: { readonly signal: AbortSignal } }
        ) => Promise<Response>
      }
    }
  }
}

/** The grouped answer for `query`; a refused or failed read answers no group. */
const askGroups = async (
  query: string,
  tables: string,
  signal: AbortSignal
): Promise<RecordSearchResponse> => {
  // eslint-disable-next-line sovrium/no-double-assertion -- the RPC proxy reads any route; this one has no client type in `api/client`
  const client = createTableClient(window.location.origin) as unknown as RecordSearchClient
  const response = await client.api.search.records.$get(
    { query: { q: query, tables } },
    { init: { signal } }
  )
  // A refused or failed read is an error, never an empty answer: the box says so.
  if (!response.ok) {
    throw new Error(`Record search failed: ${response.status}`, {
      cause: { status: response.status, retryAfter: response.headers.get('retry-after') },
    })
  }
  return (await response.json()) as RecordSearchResponse
}

/** One group: its heading, its total, and the first records, each a link when it has a page. */
function RecordGroup({
  label,
  group,
}: {
  readonly label: string
  readonly group: RecordSearchResponse['groups'][number]
}): ReactElement {
  const headingId = `${useId()}-heading`
  return (
    <section
      role="group"
      aria-labelledby={headingId}
      data-slot="search-input-group"
      className="flex flex-col gap-1"
    >
      <div className="text-muted-foreground flex items-baseline justify-between px-2 text-xs font-medium">
        <h3 id={headingId}>{label}</h3>
        <span>{group.total}</span>
      </div>
      <ul className="flex flex-col">
        {group.records.map((record) => {
          const href = record.href === undefined ? undefined : toSafeRedirectPath(record.href)
          return (
            <li
              key={record.id}
              data-slot="search-input-item"
              className="rounded-sm px-2 py-1.5 text-sm"
            >
              {href === undefined ? (
                <span className={computeSearchInputItemTitleClasses()}>{record.title}</span>
              ) : (
                <a
                  href={href}
                  className={cn(computeSearchInputItemTitleClasses(), 'hover:underline')}
                >
                  {record.title}
                </a>
              )}
            </li>
          )
        })}
      </ul>
    </section>
  )
}

/** What the one status says: the records found, or the empty state; nothing before a query. */
const statusOf = (
  words: PageSearchWords,
  answer: RecordSearchResponse | undefined,
  query: string
): string => {
  if (answer === undefined || query.length < MIN_QUERY_LENGTH) return ''
  const found = answer.groups.reduce((sum, group) => sum + group.total, 0)
  if (found === 0) return fill(words.noResultsFor, 'query', answer.query)
  return fill(found === 1 ? words.resultCountOne : words.resultCount, 'count', String(found))
}

/**
 * The field of the box the server drew, which stays on screen, typed into,
 * until this island is live: found once, its text read when the island takes over.
 */
const drawnField = (id: string | undefined): HTMLInputElement | undefined => {
  if (id === undefined || typeof document === 'undefined') return undefined
  const field = document.getElementById(id)?.querySelector('input[type="search"]')
  return field instanceof HTMLInputElement ? field : undefined
}

/** The groups and status the box shows for the query typed into `box`. */
/** The HTTP status and `Retry-After` a failed read carries on its error's `cause`. */
const causeOf = (error: unknown): { readonly status?: unknown; readonly retryAfter?: unknown } =>
  (error as { readonly cause?: { readonly status?: unknown; readonly retryAfter?: unknown } })
    ?.cause ?? {}

/** The status a failed read was answered with. */
const failedStatus = (error: unknown): unknown => causeOf(error).status

/**
 * Whether a read was answered busy: `503` naming a wait. The page client asks
 * it again once, after that wait (`retryBusyOnce`, `Retry-After` honoured).
 */
const answeredBusy = (error: unknown): boolean =>
  causeOf(error).status === 503 && Boolean(causeOf(error).retryAfter)

/** Why the box shows no fresh answer: busy and waiting, busy twice, its rate spent, or a fault. */
type SearchFailure = 'waiting' | 'paused' | 'rate-limited' | 'fault'

/** The failure of the read, if its answer is not the one shown. */
const failureOf = (read: {
  readonly isError: boolean
  readonly error: unknown
  readonly failureReason: unknown
  readonly isFetching: boolean
}): SearchFailure | undefined => {
  if (!read.isError) {
    return read.isFetching && answeredBusy(read.failureReason) ? 'waiting' : undefined
  }
  if (answeredBusy(read.error)) return 'paused'
  return failedStatus(read.error) === 429 ? 'rate-limited' : 'fault'
}

/** The last answer the server gave, kept while a busy or rate-limited read waits. */
function useKeptAnswer(read: {
  readonly data: RecordSearchResponse | undefined
  readonly isSuccess: boolean
  readonly isPlaceholderData: boolean
}): RecordSearchResponse | undefined {
  const [kept, setKept] = useState<RecordSearchResponse | undefined>(undefined)
  const { data, isSuccess, isPlaceholderData } = read
  useEffect(() => {
    if (isSuccess && !isPlaceholderData && data !== undefined) setKept(data)
  }, [data, isSuccess, isPlaceholderData])
  return kept
}

function useRecordSearch(
  groups: readonly RecordSearchBoxGroup[],
  words: PageSearchWords,
  id: string | undefined
) {
  const [applied, setApplied] = useState('')
  const box = useUnboundQuery(setApplied)
  // What she typed into the server-drawn box while this code was on its way is her query.
  const [drawn] = useState(() => drawnField(id))
  const { adopt } = box
  useLayoutEffect(() => {
    if (drawn !== undefined && drawn.value !== '') adopt(drawn.value)
  }, [drawn, adopt])
  const query = applied.trim()
  const tables = groups.map((group) => group.table)
  const asked = query.length >= MIN_QUERY_LENGTH && tables.length > 0
  const read = usePlannedQuery({
    queryKey: ['record-search', tables, query],
    // The answer depends on every table it searches: a write to one reads it again.
    meta: { reads: tables, class: 'derived' },
    enabled: asked,
    placeholderData: keepPreviousData,
    // A busy answer (503 + Retry-After) is asked again once after its wait: the client's default.
    queryFn: ({ signal }) => askGroups(query, tables.join(','), signal),
  })
  const kept = useKeptAnswer(read)
  const failure = asked ? failureOf(read) : undefined
  // Busy or refused for its rate: the last answer stays on screen; any other failure replaces it.
  const answer = !asked
    ? undefined
    : failure === undefined
      ? read.data
      : failure === 'fault'
        ? undefined
        : kept
  const labels = new Map(groups.map((group) => [group.table, group.label]))
  const shown = (answer?.groups ?? []).flatMap((group) => {
    const label = labels.get(group.table)
    return label === undefined ? [] : [{ label, group }]
  })
  const status = failure === undefined ? statusOf(words, answer, query) : ''
  return { box, shown, status, failure, read }
}

/** The box itself: the same input group the server drew, a magnifier at its start. */
function SearchField({
  box,
  placeholder,
}: {
  readonly box: ReturnType<typeof useUnboundQuery>
  readonly placeholder: string
}): ReactElement {
  return (
    <div
      role="group"
      data-slot="input-group"
      className={computeInputGroupClasses()}
    >
      <input
        type="search"
        value={box.value}
        onChange={box.onChange}
        onKeyDown={box.onKeyDown}
        placeholder={placeholder}
        aria-label={placeholder}
        data-slot="input-group-control"
        className={computeInputGroupFieldClasses()}
      />
      <div
        data-slot="input-group-addon"
        data-align="inline-start"
        className={computeInputGroupAddonClasses({ align: 'inline-start' })}
      >
        <SearchLucideGlyph />
      </div>
    </div>
  )
}

/**
 * Each failure's words, from the engine's catalogue in the page language, and
 * whether it offers Retry: a busy read waiting is asked again on its own; one
 * answered busy twice, one refused for its rate (429) and any other failure
 * are asked again by the reader. Never "no results": nothing was searched.
 */
const NOTICES: Readonly<Record<SearchFailure, readonly [key: string, offersRetry: boolean]>> = {
  waiting: ['datatable.updatingPaused', false],
  paused: ['datatable.updatingPaused', true],
  'rate-limited': ['rateLimit.message', true],
  fault: ['datatable.loadFailed', true],
}

/** No words sent: a notice then shows nothing rather than a word in another language. */
const NO_STRINGS: Readonly<Record<string, string>> = {}

/** What the box says when its read gave no fresh answer. */
function ReadNotice({
  failure,
  onRetry,
  strings,
}: {
  readonly failure: SearchFailure | undefined
  readonly onRetry: () => unknown
  readonly strings: Readonly<Record<string, string>>
}): ReactElement | null {
  if (failure === undefined) return null
  const [key, offersRetry] = NOTICES[failure]
  const refused = failure === 'fault' || failure === 'rate-limited'
  return (
    <p
      role={refused ? 'alert' : undefined}
      data-read-paused={refused ? undefined : 'true'}
      className="text-muted-foreground mt-2 flex items-center gap-3 px-2 text-sm"
    >
      {strings[key]}
      {offersRetry && (
        <button
          type="button"
          onClick={() => void onRetry()}
          className="font-medium underline"
        >
          {strings['datatable.retry']}
        </button>
      )}
    </p>
  )
}

export function RecordSearchBox({
  placeholder,
  words,
  groups,
  strings,
  id,
  className,
  'data-testid': testId,
}: RecordSearchBoxProps): ReactElement {
  const { box, shown, status, failure, read } = useRecordSearch(groups, words, id)
  return (
    <div
      id={id}
      className={cn(computeSearchInputRootClasses(), className)}
      data-testid={testId}
    >
      <SearchField
        box={box}
        placeholder={placeholder}
      />
      {shown.length > 0 && (
        <div
          data-slot="search-input-groups"
          className="mt-2 flex flex-col gap-3"
        >
          {shown.map(({ label, group }) => (
            <RecordGroup
              key={group.table}
              label={label}
              group={group}
            />
          ))}
        </div>
      )}
      <div
        role="status"
        aria-live="polite"
        className={
          shown.length > 0 || status === ''
            ? 'sr-only'
            : 'text-muted-foreground mt-2 px-2 py-1.5 text-sm'
        }
      >
        {status}
      </div>
      <ReadNotice
        failure={failure}
        onRetry={read.refetch}
        strings={strings ?? NO_STRINGS}
      />
    </div>
  )
}
