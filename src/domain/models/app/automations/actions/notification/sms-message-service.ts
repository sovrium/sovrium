/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { MAX_SMS_RECIPIENTS } from './sms'
import type { SmsGateway } from '@/domain/models/process-env/sms-gateway'

/**
 * What a `notification/sms` step sends, read and refused before anything
 * leaves: the recipients (at most 10, each `+` and 8 to 15 digits), the text
 * (1 to 1600 characters, line feeds allowed, no other control character), and
 * the one request per recipient the operator's gateway takes.
 *
 * A refusal names the position or the bound, never a number or the text: both
 * belong to a person, and a confidential run keeps neither. Pure.
 */

/** The longest text one message may carry, in characters. */
export const MAX_SMS_BODY_CHARACTERS = 1600

/** A phone number in international form: `+` and 8 to 15 digits. */
const INTERNATIONAL_NUMBER = /^\+[0-9]{8,15}$/

/** The recipients, in the order written, or why the step sends none. */
export type SmsRecipients =
  | { readonly ok: true; readonly numbers: readonly string[] }
  | { readonly ok: false; readonly reason: string }

/** The entries a `to` value names: a list, a JSON list, or comma-separated text. */
const entriesOf = (raw: unknown): readonly unknown[] => {
  if (Array.isArray(raw)) return raw
  if (typeof raw !== 'string') return raw === undefined || raw === null ? [] : [raw]
  const text = raw.trim()
  if (text.startsWith('[')) {
    try {
      const parsed: unknown = JSON.parse(text)
      if (Array.isArray(parsed)) return parsed
    } catch {
      // Not a JSON list: read it as comma-separated text below.
    }
  }
  return text === '' ? [] : text.split(',')
}

/**
 * Read `to` into the numbers to text. More than {@link MAX_SMS_RECIPIENTS}
 * is refused before any entry is looked at, so a long list costs nothing.
 */
export const smsRecipientsOf = (raw: unknown): SmsRecipients => {
  const entries = entriesOf(raw)
  if (entries.length === 0) return { ok: false, reason: 'no recipient to text' }
  if (entries.length > MAX_SMS_RECIPIENTS) {
    return {
      ok: false,
      reason: `${String(entries.length)} recipients is more than ${String(MAX_SMS_RECIPIENTS)}`,
    }
  }
  const numbers = entries.map((entry) => (typeof entry === 'string' ? entry.trim() : ''))
  const bad = numbers.findIndex((number) => !INTERNATIONAL_NUMBER.test(number))
  return bad === -1
    ? { ok: true, numbers }
    : {
        ok: false,
        reason: `recipient ${String(bad + 1)} is not a phone number in international form (+ and 8 to 15 digits)`,
      }
}

/** A control character other than a line feed: C0, DEL and C1. */
const isRefusedControl = (code: number): boolean =>
  (code < 0x20 && code !== 0x0a) || (code >= 0x7f && code <= 0x9f)

/** Why the text cannot be sent, or `undefined` when it can. Never quotes it. */
export const smsBodyRefusal = (body: string): string | undefined => {
  const characters = [...body]
  if (characters.length === 0) {
    return `the message is empty; it must be 1 to ${String(MAX_SMS_BODY_CHARACTERS)} characters`
  }
  if (characters.length > MAX_SMS_BODY_CHARACTERS) {
    return `the message is longer than ${String(MAX_SMS_BODY_CHARACTERS)} characters`
  }
  const at = characters.findIndex((character) => isRefusedControl(character.codePointAt(0) ?? 0))
  if (at === -1) return undefined
  const code = (characters[at]?.codePointAt(0) ?? 0).toString(16).toUpperCase().padStart(4, '0')
  return `the message holds the control character U+${code} at character ${String(at + 1)}`
}

/** The request one message is, for the gateway's format. */
export interface SmsGatewayRequest {
  readonly url: string
  readonly headers: Readonly<Record<string, string>>
  readonly body: string
}

/**
 * The gateway request texting `body` to `to`: `json`, a POST of
 * `{ to, from, body }` with a bearer token when one is set; `twilio`, a form
 * POST of `To`, `From`, `Body` with HTTP Basic `<user>:<token>`.
 */
export const smsGatewayRequest = (
  gateway: SmsGateway,
  to: string,
  body: string
): SmsGatewayRequest => {
  if (gateway.format === 'twilio') {
    const form = new URLSearchParams({ To: to, From: gateway.from ?? '', Body: body })
    const basic = btoa(
      String.fromCodePoint(
        ...new TextEncoder().encode(`${gateway.user ?? ''}:${gateway.token ?? ''}`)
      )
    )
    return {
      url: gateway.url,
      headers: {
        Authorization: `Basic ${basic}`,
        'Content-Type': 'application/x-www-form-urlencoded',
        Accept: 'application/json',
      },
      body: form.toString(),
    }
  }
  return {
    url: gateway.url,
    headers: {
      ...(gateway.token === undefined ? {} : { Authorization: `Bearer ${gateway.token}` }),
      'Content-Type': 'application/json',
      Accept: 'application/json',
    },
    body: JSON.stringify({
      to,
      ...(gateway.from === undefined ? {} : { from: gateway.from }),
      body,
    }),
  }
}

/** A message id the step may answer: printable, short, never a number of the request. */
const SAFE_ID = /^[A-Za-z0-9._:-]{1,128}$/

/**
 * The gateway's id for the message it accepted (`id`, or Twilio's `sid`), or
 * `undefined` when its answer names none it is safe to keep.
 */
export const smsMessageIdOf = (text: string): string | undefined => {
  const parsed = ((): unknown => {
    try {
      return JSON.parse(text) as unknown
    } catch {
      return undefined
    }
  })()
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return undefined
  const answer = parsed as Readonly<Record<string, unknown>>
  const id = Object.hasOwn(answer, 'id') ? answer['id'] : answer['sid']
  const shown = typeof id === 'number' ? String(id) : id
  return typeof shown === 'string' && SAFE_ID.test(shown) ? shown : undefined
}
