/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/** What the picker does around its form: a send stopped without a time, a time taken meanwhile, a move. */

import { useCallback, useEffect, useState } from 'react'
import { toSafeRedirectPath } from '@/domain/kernel/url/redirect-safety'
import { isoOf, zoneDateOf, type PickerSlot } from './booking-picker-words'

/**
 * A form sent without a time is stopped before its runtime sends it, the
 * question saying what is missing: its capture listener runs first.
 */
export function useRequiredPick(
  host: { readonly current: HTMLElement | null },
  picked: boolean,
  refuse: (refused: boolean) => void
) {
  useEffect(() => {
    const check = (event: Event): void => {
      const form = host.current?.closest('form')
      if (form === null || form === undefined || event.target !== form) return
      refuse(!picked)
      if (picked) return
      event.preventDefault()
      event.stopImmediatePropagation()
    }
    // On the document, in the capture phase: before any listener of the form itself.
    document.addEventListener('submit', check, true)
    return () => document.removeEventListener('submit', check, true)
  }, [host, picked, refuse])
}

/** The move a private link's page posts: the new link answered, or the refusal's words. */
export const postMove = async (url: string, slot: PickerSlot, zone: string) => {
  const response = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({ start: slot.start, timezone: zone }),
  })
  const body = (await response.json().catch(() => ({}))) as { readonly manageUrl?: unknown }
  const next = typeof body.manageUrl === 'string' ? body.manageUrl : ''
  // Only a path of the shape the server issues is followed.
  return response.ok && MANAGE_PATH.test(next)
    ? { ok: true as const, manageUrl: next }
    : { ok: false as const }
}

/** A booking's private link, as the server answers it. */
const MANAGE_PATH = /^\/forms\/[a-z][a-z0-9-]*\/booking\/[A-Za-z0-9_-]{43}$/

/** What the form's runtime tells the page of a refused send. */
interface Refusal {
  readonly status?: number
  readonly body?: {
    readonly error?: unknown
    readonly fieldErrors?: ReadonlyArray<{ readonly name?: unknown }>
  }
  readonly claim?: (name: string) => void
}

/** Whether a refusal names the question as unanswered (the 400 of a send without a time). */
const namesUnanswered = (refusal: Refusal | undefined, name: string): boolean =>
  refusal?.status === 400 && (refusal.body?.fieldErrors ?? []).some((entry) => entry.name === name)

/**
 * A booking refused at submit (the form's runtime tells the page
 * `sovrium:form-refused`): its time taken meanwhile (`slot_taken`), said above
 * the picker with the times read again, or sent without one (a 400 naming the
 * question), said on the question in the page's language. Either way the
 * picker claims the refusal, so the form draws no second notice for it. Any
 * other refusal says nothing of the time: it stays chosen.
 */
export function useRefusedAtSubmit(
  host: { readonly current: HTMLElement | null },
  name: string,
  on: {
    readonly retry: () => void
    readonly unpick: (slot: undefined) => void
    readonly missing: (missing: boolean) => void
  }
): boolean {
  const [taken, setTaken] = useState(false)
  const { retry, unpick, missing } = on
  useEffect(() => {
    const form = host.current?.closest('form')
    if (form === null || form === undefined) return undefined
    const refused = (event: Event): void => {
      const { detail } = event as CustomEvent<Refusal | undefined>
      const unanswered = namesUnanswered(detail, name)
      if (detail?.body?.error !== 'slot_taken' && !unanswered) return
      detail?.claim?.(name)
      if (unanswered) return missing(true)
      setTaken(true)
      unpick(undefined)
      retry()
    }
    form.addEventListener('sovrium:form-refused', refused)
    return () => form.removeEventListener('sovrium:form-refused', refused)
  }, [host, name, retry, unpick, missing])
  return taken
}

/** A move made: the page goes to the new link, which says where the booking went. */
export const followNewLink = (manageUrl: string): boolean => {
  const target = toSafeRedirectPath(`${manageUrl}?moved=1`)
  if (target === undefined) return false
  window.location.assign(target)
  return true
}

/** The most months « Go to the next free day » reads: a horizon is at most 365 days. */
const MAX_MONTHS_READ = 13

/** Where the next free day is looked for: the slots route, the question, the zone, the horizon. */
interface NextFreeQuery {
  readonly url: string
  readonly name: string
  readonly zone: string
  /** The last date the horizon reaches, in the zone shown. */
  readonly last: string
}

/**
 * The first free date of the month `ahead` months after `month`, or of a
 * later one up to the horizon: `none` past it, `failed` when a read fails.
 */
const nextFreeDate = async (
  query: NextFreeQuery,
  month: Date,
  ahead: number
): Promise<string | 'none' | 'failed'> => {
  const from = isoOf(new Date(month.getFullYear(), month.getMonth() + ahead, 1))
  if (from > query.last || ahead > MAX_MONTHS_READ) return 'none'
  const to = isoOf(new Date(month.getFullYear(), month.getMonth() + ahead + 1, 0))
  const search = new URLSearchParams({ question: query.name, from, to, tz: query.zone })
  const response = await fetch(`${query.url}?${search.toString()}`, {
    headers: { Accept: 'application/json' },
  }).catch(() => undefined)
  if (response === undefined || !response.ok) return 'failed'
  const body = (await response.json().catch(() => ({}))) as {
    readonly slots?: readonly PickerSlot[]
  }
  const first = body.slots?.[0]?.date
  if (first === undefined) return nextFreeDate(query, month, ahead + 1)
  return /^\d{4}-\d{2}-\d{2}$/.test(first) ? first : 'failed'
}

/**
 * « Go to the next free day »: shows the month of the next free day within
 * the horizon, picks that day so its times are listed, and puts the focus on
 * it. `undefined` once a search found none, so the button is withdrawn.
 */
export function useNextFreeDay(
  host: { readonly current: HTMLElement | null },
  query: {
    readonly url: string | undefined
    readonly name: string
    readonly zone: string
    readonly until: string | undefined
  },
  show: {
    readonly month: Date
    readonly setMonth: (month: Date) => void
    readonly pickDay: (date: string) => void
  }
): (() => void) | undefined {
  const [found, setFound] = useState<string>()
  const [none, setNone] = useState<Date>()
  const { url, name, zone, until } = query
  const { month, setMonth, pickDay } = show
  useEffect(() => {
    const day =
      found === undefined ? null : host.current?.querySelector(`button[data-day="${found}"]`)
    if (!(day instanceof HTMLElement)) return
    day.focus()
    setFound(undefined)
  })
  const next = useCallback(async () => {
    if (url === undefined || until === undefined) return
    const date = await nextFreeDate({ url, name, zone, last: zoneDateOf(until, zone) }, month, 1)
    if (date === 'failed') return
    if (date === 'none') return setNone(month)
    setMonth(new Date(Number(date.slice(0, 4)), Number(date.slice(5, 7)) - 1, 1))
    pickDay(date)
    setFound(date)
  }, [url, name, zone, until, month, setMonth, pickDay])
  return until === undefined || none === month ? undefined : () => void next()
}
