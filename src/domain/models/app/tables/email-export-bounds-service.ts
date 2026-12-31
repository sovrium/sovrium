/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The bounds of a view emailed from a page (Email this list), as pure rules
 * over the counts a server holds.
 *
 * Three hourly counters, each over a sliding hour: addresses per account (50),
 * addresses per instance (200), and mails per recipient address (3, whoever
 * sends them). A send reserves in all three at once, or in none: the first
 * counter it would pass refuses it, with the seconds until that counter frees
 * enough room. Each send is counted in the minute it was reserved, and a
 * minute counts for the sixty minutes after it ends, so no window is ever
 * shorter than an hour.
 *
 * The counts are the server's, in memory: they start empty at each start, and
 * each instance counts its own. A key with nothing left in the hour is
 * forgotten on the next reservation, so the counts hold at most the keys of the
 * past hour, which the instance bound itself keeps under 200 addresses and the
 * accounts that sent them. Pure: the instant is a parameter.
 */

/** The addresses one account may email a view to in an hour. */
export const EMAIL_EXPORT_ADDRESSES_PER_ACCOUNT = 50

/** The addresses every account of one instance may email views to in an hour. */
export const EMAIL_EXPORT_ADDRESSES_PER_INSTANCE = 200

/** The mails one recipient address may receive in an hour, whoever sends them. */
export const EMAIL_EXPORT_MAILS_PER_RECIPIENT = 3

/** The longest address a send may name, as the mail standards allow. */
export const EMAIL_EXPORT_MAX_ADDRESS_LENGTH = 254

/** The longest subject a mail carries, and the longest sender name in it. */
export const EMAIL_EXPORT_MAX_SUBJECT_LENGTH = 200
export const EMAIL_EXPORT_MAX_SENDER_NAME_LENGTH = 100

/** One minute's reservations: the minute (milliseconds / 60000) and how many it reserved. */
export type MinuteCount = readonly [minute: number, count: number]

/** Per counter key, the minutes of the past hour that reserved something. */
export type ReservationCounts = ReadonlyMap<string, readonly MinuteCount[]>

const MINUTE_MS = 60_000
const WINDOW_MINUTES = 60

/** The key of the instance counter. */
const INSTANCE_KEY = 'instance'

/** The key of one account's counter. */
export const accountCounterKey = (accountId: string): string => `account:${accountId}`

/** The key of one recipient's counter, from a digest of her lower-cased address. */
export const recipientCounterKey = (addressDigest: string): string => `recipient:${addressDigest}`

/** What one send asks to reserve. */
export interface EmailExportReservation {
  readonly accountId: string
  /** One digest per distinct recipient address, lower-cased before it was digested. */
  readonly recipientDigests: readonly string[]
  readonly nowMs: number
}

/** The verdict on a send: reserved, or refused with the seconds until it could be. */
export type ReservationVerdict =
  { readonly reserved: true } | { readonly reserved: false; readonly retryAfterSeconds: number }

/** The minutes still inside the window at `minute`. */
const liveAt = (minutes: readonly MinuteCount[], minute: number): readonly MinuteCount[] =>
  minutes.filter(([at]) => at >= minute - WINDOW_MINUTES)

const total = (minutes: readonly MinuteCount[]): number =>
  minutes.reduce((sum, [, count]) => sum + count, 0)

/** `minutes` with `count` more in `minute`. */
const withCount = (
  minutes: readonly MinuteCount[],
  minute: number,
  count: number
): readonly MinuteCount[] => {
  const current = minutes.find(([at]) => at === minute)?.[1] ?? 0
  return [...minutes.filter(([at]) => at !== minute), [minute, current + count]]
}

/**
 * The seconds until `minutes` hold at most `ceiling - wanted`: the oldest
 * minutes leave the window first, each sixty-one minutes after it began.
 */
const secondsUntilRoom = (
  minutes: readonly MinuteCount[],
  wanted: number,
  ceiling: number,
  nowMs: number
): number => {
  const ordered = minutes.toSorted(([a], [b]) => a - b)
  const excess = total(ordered) + wanted - ceiling
  const freedBy = ordered.reduce<{ readonly freed: number; readonly minute: number | undefined }>(
    (acc, [at, count]) => (acc.freed >= excess ? acc : { freed: acc.freed + count, minute: at }),
    { freed: 0, minute: undefined }
  ).minute
  if (freedBy === undefined) return 1
  const freesAtMs = (freedBy + WINDOW_MINUTES + 1) * MINUTE_MS
  return Math.max(1, Math.ceil((freesAtMs - nowMs) / 1000))
}

/** One counter a send passes through: its key, what it asks, and its ceiling. */
interface CounterAsk {
  readonly key: string
  readonly wanted: number
  readonly ceiling: number
}

/** The counters one send asks of, in the order a refusal is reported. */
const asksOf = (input: EmailExportReservation): readonly CounterAsk[] => [
  ...input.recipientDigests.map((digest) => ({
    key: recipientCounterKey(digest),
    wanted: 1,
    ceiling: EMAIL_EXPORT_MAILS_PER_RECIPIENT,
  })),
  {
    key: accountCounterKey(input.accountId),
    wanted: input.recipientDigests.length,
    ceiling: EMAIL_EXPORT_ADDRESSES_PER_ACCOUNT,
  },
  {
    key: INSTANCE_KEY,
    wanted: input.recipientDigests.length,
    ceiling: EMAIL_EXPORT_ADDRESSES_PER_INSTANCE,
  },
]

/**
 * Reserve one send in `counts`: the verdict, and the counts after it. All
 * three counters or none; the counts a refusal answers keep only the live
 * minutes of each key, as a reservation's do.
 */
export const reserveEmailExport = (
  counts: ReservationCounts,
  input: EmailExportReservation
): readonly [ReservationVerdict, ReservationCounts] => {
  const minute = Math.floor(input.nowMs / MINUTE_MS)
  const live = new Map(
    [...counts]
      .map(([key, minutes]) => [key, liveAt(minutes, minute)] as const)
      .filter(([, minutes]) => minutes.length > 0)
  )
  const asks = asksOf(input)
  const refused = asks.find((ask) => total(live.get(ask.key) ?? []) + ask.wanted > ask.ceiling)
  if (refused !== undefined) {
    const retryAfterSeconds = secondsUntilRoom(
      live.get(refused.key) ?? [],
      refused.wanted,
      refused.ceiling,
      input.nowMs
    )
    return [{ reserved: false, retryAfterSeconds }, live]
  }
  const reserved = new Map([
    ...live,
    ...asks.map(
      (ask) => [ask.key, withCount(live.get(ask.key) ?? [], minute, ask.wanted)] as const
    ),
  ])
  return [{ reserved: true }, reserved]
}

/**
 * The distinct addresses of a send, each as it was first written (trimmed),
 * in the order first named: an address written twice, in two cases, is one
 * recipient and one count, told apart on its lower-cased form.
 */
export const distinctRecipients = (addresses: readonly string[]): readonly string[] => {
  const trimmed = addresses.map((address) => address.trim())
  const folded = trimmed.map((address) => address.toLowerCase())
  return trimmed.filter((_, index) => folded.indexOf(folded[index] ?? '') === index)
}

/** The first address longer than the mail standards allow, if any. */
export const overlongAddress = (addresses: readonly string[]): string | undefined =>
  addresses.find((address) => address.length > EMAIL_EXPORT_MAX_ADDRESS_LENGTH)

/** `text` cut to `max` characters, never between the two halves of a surrogate pair. */
export const capCharacters = (text: string, max: number): string => [...text].slice(0, max).join('')
