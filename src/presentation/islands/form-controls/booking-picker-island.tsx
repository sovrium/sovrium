/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * `booking-picker` — an appointment question's slot picker: « Choose a date »,
 * a month grid opening on the first free day, the zone the times are shown
 * in (the browser's), then the free times of the day picked as a radio group,
 * the select changing the zone, and the pick announced politely. The zone's
 * line is read before the times it qualifies; its select stays after them, so
 * the Tab order runs from the grid straight into the times. The free times are
 * read from the slots route month by month; the browser does no date
 * arithmetic beyond naming the days.
 *
 * In a form (`mode: 'form'`) the checked time is posted under the question's
 * name, and the form is told each time it changes: a time picked, let go when
 * another day is picked or the time is refused, or shown in another zone. On a
 * private link's page (`mode: 'move'`) it opens on « Choose another time » and
 * posts the move itself.
 */

import { useCallback, useEffect, useMemo, useRef, useState, type ReactElement } from 'react'
import { useAnnouncedValue } from '../hooks/use-announced-value'
import {
  followNewLink,
  postMove,
  useNextFreeDay,
  useRefusedAtSubmit,
  useRequiredPick,
} from './booking-picker-hooks'
import { DayTimes, MonthGrid } from './booking-picker-parts'
import {
  ActionButton,
  LoadState,
  PickSaid,
  PickerNotices,
  StatusNote,
  ZoneChoice,
  ZoneLine,
} from './booking-picker-states'
import { dateOf, isoOf, say, zoneDateOf, type PickerSlot, type Words } from './booking-picker-words'

interface BookingPickerProps {
  readonly mode: 'form' | 'move'
  readonly name?: string
  readonly label?: string
  readonly lang: string
  readonly words: Words
  readonly hostZone: string
  /** The first free date (host's zone): the month the grid opens on. */
  readonly firstDate?: string
  /** The server's now, an instant: the grid marks its date in the shown zone as today. */
  readonly now?: string
  /** The end of the horizon, an instant: « Go to the next free day » looks no further. */
  readonly until?: string
  /** No free time in the next three months: the picker says so, and opens on this month. */
  readonly noneSoon?: boolean
  readonly slotsUrl?: string
  readonly moveUrl?: string
}

type Load = 'loading' | 'ready' | 'failed'

/** The date a picker with no free day opens on: the server's today in the zone shown. */
const openingDate = (now: string | undefined, zone: string): string =>
  zoneDateOf(now ?? new Date().toISOString(), zone)

/** The browser's zone, else the host's. */
const browserZone = (host: string): string =>
  Intl.DateTimeFormat().resolvedOptions().timeZone || host

/** Every zone the runtime knows, the browser's first. */
const zonesOf = (first: string): readonly string[] => {
  const known = (Intl as { supportedValuesOf?: (key: string) => string[] }).supportedValuesOf
  const all = known === undefined ? [] : known('timeZone')
  return [first, ...all.filter((zone) => zone !== first)]
}

/** The slots route of the form the island sits in. */
const formSlotsUrl = (element: HTMLElement | null): string | undefined => {
  const action = element?.closest('form')?.getAttribute('action') ?? ''
  const match = /^\/api\/forms\/([a-z][a-z0-9-]*)\/submissions/.exec(action)
  return match === null ? undefined : `/api/forms/${match[1]}/slots`
}

/** The slots route: given on a private link's page, else the one of the form the island sits in. */
function useSlotsUrl(host: { readonly current: HTMLElement | null }, given: string | undefined) {
  const [url, setUrl] = useState(given)
  useEffect(() => setUrl((known) => known ?? formSlotsUrl(host.current)), [host])
  return url
}

/** The free slots of the month shown, read again when the month or the zone changes. */
function useMonthSlots(url: string | undefined, month: Date, zone: string, name: string) {
  const [slots, setSlots] = useState<readonly PickerSlot[]>([])
  const [load, setLoad] = useState<Load>('loading')
  const [attempt, setAttempt] = useState(0)
  useEffect(() => {
    if (url === undefined) return undefined
    const from = isoOf(new Date(month.getFullYear(), month.getMonth(), 1))
    const to = isoOf(new Date(month.getFullYear(), month.getMonth() + 1, 0))
    const query = new URLSearchParams({ question: name, from, to, tz: zone })
    const aborted = new AbortController()
    setLoad('loading')
    fetch(`${url}?${query.toString()}`, {
      signal: aborted.signal,
      headers: { Accept: 'application/json' },
    })
      .then(async (response) => {
        if (!response.ok) throw new Error(String(response.status))
        const body = (await response.json()) as { readonly slots?: readonly PickerSlot[] }
        setSlots(body.slots ?? [])
        setLoad('ready')
      })
      .catch(() => {
        if (!aborted.signal.aborted) setLoad('failed')
      })
    return () => aborted.abort()
  }, [url, month, zone, name, attempt])
  const retry = useCallback(() => setAttempt((count) => count + 1), [])
  return { slots, load, retry }
}

/** The time picked: required until one is, and told to the form each time it changes. */
function useFormPick(
  host: { readonly current: HTMLDivElement | null },
  pick: { readonly picked: PickerSlot | undefined; readonly zone: string; readonly name: string },
  mode: BookingPickerProps['mode'],
  setMissing: (missing: boolean) => void
): void {
  useRequiredPick(host, pick.picked !== undefined || mode === 'move', setMissing)
  useAnnouncedValue(
    host,
    pick.picked === undefined ? '' : `${pick.picked.start} ${pick.zone}`,
    mode === 'form' ? pick.name : undefined
  )
}

/** The picker's state: the month, the zone, the day and time picked, and what it reads and posts. */
function usePicker(props: BookingPickerProps, open: boolean) {
  const host = useRef<HTMLDivElement>(null)
  const [zone, setZone] = useState(() => browserZone(props.hostZone))
  const [opening] = useState(() => dateOf(props.firstDate ?? openingDate(props.now, zone)))
  const [month, setMonth] = useState(opening)
  const [day, setDay] = useState<string>()
  const [picked, setPicked] = useState<PickerSlot>()
  const [notice, setNotice] = useState<string>()
  const url = useSlotsUrl(host, props.slotsUrl)
  const name = props.name ?? 'slot'
  const [missing, setMissing] = useState(false)
  useFormPick(host, { picked, zone, name }, props.mode, setMissing)
  const read = useMonthSlots(open ? url : undefined, month, zone, name)
  const { words } = props
  const move = useCallback(async () => {
    if (picked === undefined || props.moveUrl === undefined) return
    const answer = await postMove(props.moveUrl, picked, zone)
    if (answer.ok && followNewLink(answer.manageUrl)) return
    setNotice(say(words, 'booking.slotTaken'))
    read.retry()
  }, [picked, props.moveUrl, zone, words, read])
  const taken = useRefusedAtSubmit(host, name, {
    retry: read.retry,
    unpick: setPicked,
    missing: setMissing,
  })
  const freeDates = useMemo(() => new Set(read.slots.map((slot) => slot.date)), [read.slots])
  const zones = useMemo(() => zonesOf(zone), [zone])
  const pickDay = useCallback((date: string) => {
    setDay(date)
    setPicked(undefined)
  }, [])
  const next = useNextFreeDay(
    host,
    { url, name, zone, until: props.until },
    { month, setMonth, pickDay }
  )
  return {
    ...{ freeDates, zones, host, empty: { next, opening, noneSoon: props.noneSoon === true } },
    ...{ zone, setZone, month, setMonth, day, pickDay, picked, setPicked },
    ...{ notice, name, missing, read, move, taken },
  }
}

export default function BookingPickerIsland(props: BookingPickerProps): ReactElement {
  const [open, setOpen] = useState(props.mode === 'form')
  const picker = usePicker(props, open)
  const { words, lang } = props
  const { host, zone, month, day, picked, name, read, freeDates, zones } = picker
  if (!open) {
    return (
      <div ref={host}>
        <ActionButton
          label={say(words, 'booking.chooseAnother')}
          onPress={() => setOpen(true)}
        />
      </div>
    )
  }
  return (
    <div
      ref={host}
      className="flex w-full max-w-[343px] flex-col gap-3"
    >
      <PickerNotices {...{ words, taken: picker.taken, noneSoon: picker.empty.noneSoon }} />
      <p className="text-sm font-medium">{say(words, 'booking.chooseDate')}</p>
      <MonthGrid
        {...{ words, lang, month, zone, freeDates }}
        now={props.now}
        picked={day}
        ready={read.load === 'ready'}
        onMonth={picker.setMonth}
        onDay={picker.pickDay}
      />
      <ZoneLine
        {...{ words, zone, month }}
        offset={read.slots[0]?.offset}
      />
      <LoadState {...{ words, lang, month, ...read, ...picker.empty }} />
      <DayTimes
        {...{ words, lang, name, zone }}
        date={
          read.load === 'ready' && day?.slice(0, 7) === isoOf(month).slice(0, 7) ? day : undefined
        }
        slots={read.slots.filter((slot) => slot.date === day)}
        picked={picked?.start}
        onPick={picker.setPicked}
      />
      <ZoneChoice
        {...{ words, zone, zones }}
        onZone={picker.setZone}
      />
      <PickSaid {...{ words, lang, picked, missing: picker.missing, label: props.label ?? '' }} />
      {props.mode === 'move' && (
        <ActionButton
          primary
          label={say(words, 'booking.move')}
          onPress={() => void picker.move()}
        />
      )}
      {picker.notice !== undefined && <StatusNote text={picker.notice} />}
    </div>
  )
}
