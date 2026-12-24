/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The days of the period on screen whose "+N more" a reader opened.
 *
 * One day at a time is OPEN: its list is shown, its read is observed, and it
 * reads its next page as the list scrolls. Closing the list, or opening
 * another day, leaves it: its read is no longer observed, so a page still in
 * flight is aborted and nothing reads it on. What it read is KEPT for the
 * period, so its "+N more" does not count again what the calendar already
 * holds, until a write makes that read stale (`keptPages`) or the query cache
 * collects the unobserved read (TanStack's `gcTime`, five minutes by default),
 * after which the day counts again. Moving to another period starts afresh:
 * the kept days are never more than the days on screen.
 */

/** The days a reader opened in one period. */
export interface OpenedDays<W> {
  /** The period they were opened in. */
  readonly window: W
  /** The day whose list is open, if any. */
  readonly open: string | undefined
  /** Every day opened in the period, in the order they were opened. */
  readonly read: readonly string[]
}

/** The opened days of `window`: none when they were opened in another period. */
export const openedIn = <W>(state: OpenedDays<W> | undefined, window: W): OpenedDays<W> =>
  state !== undefined && state.window === window ? state : { window, open: undefined, read: [] }

/** `day` opened in `window`: it is the open one, and joins the days read. */
export const openDayIn = <W>(
  state: OpenedDays<W> | undefined,
  window: W,
  day: string
): OpenedDays<W> => {
  const { read } = openedIn(state, window)
  return { window, open: day, read: read.includes(day) ? read : [...read, day] }
}

/** The open day closed (only `day`, when named, so a later day's opening stands). */
export const closeDayIn = <W>(
  state: OpenedDays<W> | undefined,
  day?: string
): OpenedDays<W> | undefined =>
  state === undefined || state.open === undefined || (day !== undefined && state.open !== day)
    ? state
    : { ...state, open: undefined }

/** The days of `window` read before and no longer open: what is kept, not observed. */
export const keptDaysIn = <W>(state: OpenedDays<W> | undefined, window: W): readonly string[] => {
  const { open, read } = openedIn(state, window)
  return read.filter((day) => day !== open)
}

/** What these read of a cached read: its pages, whether it holds them, whether a write staled it. */
interface HeldRead {
  readonly status: string
  readonly isInvalidated: boolean
  readonly data?: unknown
}

/**
 * The pages a kept day's read holds: none when it never answered, was
 * cancelled, or a write has made it stale since (its day counts again, and is
 * read again when opened).
 */
export const keptPages = <P>(held: HeldRead | undefined): readonly P[] =>
  held === undefined || held.status !== 'success' || held.isInvalidated
    ? []
    : ((held.data as { readonly pages?: readonly P[] } | undefined)?.pages ?? [])
