/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The SMS gateway a `notification/sms` step texts through, and the hourly
 * ceiling on the messages one automation sends.
 *
 * - `SMS_GATEWAY_URL`: the gateway's endpoint, `http` or `https`. Unset, no
 *   gateway is configured and an `sms` step fails naming this variable. An
 *   `http` gateway carrying a token or a user, or a user and password written
 *   in the URL, refuses the boot unless it is on this host (loopback): a
 *   credential never crosses a network in clear.
 * - `SMS_GATEWAY_FORMAT`: `json` (default), a POST of `{ to, from, body }`
 *   with `Authorization: Bearer <token>` when a token is set; or `twilio`, a
 *   form POST of `To`, `From`, `Body` with HTTP Basic `<user>:<token>`.
 * - `SMS_GATEWAY_TOKEN`, `SMS_GATEWAY_USER`, `SMS_FROM`: the credentials and the
 *   sender. `twilio` needs all three.
 * - `SOVRIUM_AUTOMATION_SMS_PER_HOUR`: the most messages one automation sends
 *   over any 60 minutes, one per recipient, 0 to 100000; unset is 50.
 * - `SMS_ALLOWED_COUNTRY_CODES`: the calling codes an `sms` step may text,
 *   comma separated, one to four digits each and never beginning with 0
 *   (`33,32`), or `*` for every destination. A code allows every number that
 *   begins with it. Unset, a step sends nothing and fails naming it.
 *
 * The gateway is infrastructure the operator configures, like SMTP for mail,
 * so it lives in the environment and never in the app config. A malformed
 * value refuses the boot, naming the variable, rather than leaving a step to
 * discover it when a message is due. Pure: the environment is a parameter.
 */

import { parseUrl } from '@/domain/kernel/url/parse-url'

type Env = Readonly<Record<string, string | undefined>>

/** The variable naming the gateway's endpoint. */
export const SMS_GATEWAY_URL_VAR = 'SMS_GATEWAY_URL'

/** The variable bounding the messages one automation sends per hour. */
export const SOVRIUM_AUTOMATION_SMS_PER_HOUR_VAR = 'SOVRIUM_AUTOMATION_SMS_PER_HOUR'

/** The variable listing the calling codes the instance may text. */
export const SMS_ALLOWED_COUNTRY_CODES_VAR = 'SMS_ALLOWED_COUNTRY_CODES'

/** The messages one automation sends per hour when the variable is unset. */
export const DEFAULT_SMS_PER_HOUR = 50

const MAX_SMS_PER_HOUR = 100_000

/** The two request shapes a gateway may take. */
export type SmsGatewayFormat = 'json' | 'twilio'

/** A configured gateway, as the step calls it. */
export interface SmsGateway {
  readonly url: string
  readonly format: SmsGatewayFormat
  readonly token?: string
  readonly user?: string
  readonly from?: string
}

const read = (env: Env, name: string): string | undefined => {
  const value = env[name]?.trim()
  return value === undefined || value === '' ? undefined : value
}

const refuse = (message: string): never => {
  // eslint-disable-next-line functional/no-throw-statements -- a boot-time refusal: the caller turns it into a startup failure before the port binds.
  throw new Error(message)
}

const isHttpUrl = (raw: string): boolean => {
  const url = parseUrl(raw)
  return (
    url !== undefined &&
    (url.protocol === 'https:' || url.protocol === 'http:') &&
    url.hostname !== ''
  )
}

/** A loopback host: `localhost`, `127.0.0.0/8` or `::1`. */
const isLoopbackHost = (hostname: string): boolean =>
  hostname === 'localhost' ||
  hostname === '[::1]' ||
  /^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(hostname)

/** An `http` gateway off this host, which would carry a credential in clear. */
const isClearTextOffHost = (raw: string): boolean => {
  const url = new URL(raw)
  return url.protocol === 'http:' && !isLoopbackHost(url.hostname)
}

const formatOf = (env: Env): SmsGatewayFormat => {
  const raw = read(env, 'SMS_GATEWAY_FORMAT') ?? 'json'
  return raw === 'json' || raw === 'twilio'
    ? raw
    : refuse(`SMS_GATEWAY_FORMAT must be "json" or "twilio"; "${raw}" is not one.`)
}

/** Whether the URL carries a user or a password of its own (`http://user:pass@host`). */
const hasUserinfo = (raw: string): boolean => {
  const url = new URL(raw)
  return url.username !== '' || url.password !== ''
}

/**
 * Why a credential would cross the network in clear: over `http` to a gateway
 * off this host, whether it is a token, a user or a user and password written
 * in the URL itself. The refusal never quotes the URL.
 */
const credentialInClear = (url: string, credential: string | undefined): string | undefined =>
  (credential !== undefined || hasUserinfo(url)) && isClearTextOffHost(url)
    ? `${SMS_GATEWAY_URL_VAR} is an http URL off this host, and SMS_GATEWAY_TOKEN, SMS_GATEWAY_USER or a user and password in the URL would cross the network in clear; use https.`
    : undefined

/** Why `twilio` cannot be used: its user, its token or its sender missing, the first named. */
const incompleteTwilio = (settings: {
  readonly user: string | undefined
  readonly token: string | undefined
  readonly from: string | undefined
}): string | undefined => {
  const missing = [
    ['SMS_GATEWAY_USER', settings.user],
    ['SMS_GATEWAY_TOKEN', settings.token],
    ['SMS_FROM', settings.from],
  ].find(([, value]) => value === undefined)
  return missing === undefined
    ? undefined
    : `SMS_GATEWAY_FORMAT=twilio needs ${String(missing[0])}.`
}

/**
 * Read the gateway at boot. Unset `SMS_GATEWAY_URL` answers `undefined`.
 *
 * @throws Error naming the variable when the URL is not an `http` or `https`
 *   URL, carries a credential over `http` off this host, the format is unknown,
 *   or `twilio` lacks its user, token or sender.
 */
export const parseSmsGateway = (env: Env): SmsGateway | undefined => {
  const url = read(env, SMS_GATEWAY_URL_VAR)
  if (url === undefined) return undefined
  if (!isHttpUrl(url)) {
    return refuse(`${SMS_GATEWAY_URL_VAR} must be an http or https URL.`)
  }
  const format = formatOf(env)
  const token = read(env, 'SMS_GATEWAY_TOKEN')
  const user = read(env, 'SMS_GATEWAY_USER')
  const from = read(env, 'SMS_FROM')
  const refusal =
    credentialInClear(url, token ?? user) ??
    (format === 'twilio' ? incompleteTwilio({ user, token, from }) : undefined)
  if (refusal !== undefined) return refuse(refusal)
  return {
    url,
    format,
    ...(token === undefined ? {} : { token }),
    ...(user === undefined ? {} : { user }),
    ...(from === undefined ? {} : { from }),
  }
}

/**
 * Read `SOVRIUM_AUTOMATION_SMS_PER_HOUR` at boot. Unset is 50.
 *
 * @throws Error naming the variable and the value when it is not a whole number
 *   from 0 to 100000.
 */
export const parseSovriumAutomationSmsPerHour = (env: Env): number => {
  const raw = read(env, SOVRIUM_AUTOMATION_SMS_PER_HOUR_VAR)
  if (raw === undefined) return DEFAULT_SMS_PER_HOUR
  const value = Number(raw)
  return /^\d+$/.test(raw) && value <= MAX_SMS_PER_HOUR
    ? value
    : refuse(
        `${SOVRIUM_AUTOMATION_SMS_PER_HOUR_VAR} must be a whole number between 0 and ${String(MAX_SMS_PER_HOUR)}; "${raw}" is not one.`
      )
}

/** The variable bounding the sign-in texts the whole instance sends per clock hour. */
export const SOVRIUM_AUTH_SMS_PER_HOUR_VAR = 'SOVRIUM_AUTH_SMS_PER_HOUR'

/** The instance's sign-in texts per clock hour when `SOVRIUM_AUTH_SMS_PER_HOUR` is unset. */
export const DEFAULT_AUTH_SMS_PER_HOUR = 200

/** The value of `SOVRIUM_AUTH_SMS_PER_HOUR` that removes the instance's ceiling. */
export const UNLIMITED_AUTH_SMS = 'unlimited'

/**
 * Read `SOVRIUM_AUTH_SMS_PER_HOUR` at boot: the most sign-in texts the instance
 * sends in one clock hour. Unset answers {@link DEFAULT_AUTH_SMS_PER_HOUR};
 * `unlimited` answers `undefined`, no instance ceiling.
 *
 * @throws Error naming the variable and the value when it is neither
 *   `unlimited` nor a whole number from 1 to 100000.
 */
export const parseSovriumAuthSmsPerHour = (env: Env): number | undefined => {
  const raw = read(env, SOVRIUM_AUTH_SMS_PER_HOUR_VAR)
  if (raw === undefined) return DEFAULT_AUTH_SMS_PER_HOUR
  if (raw === UNLIMITED_AUTH_SMS) return undefined
  const value = Number(raw)
  return /^\d+$/.test(raw) && value >= 1 && value <= MAX_SMS_PER_HOUR
    ? value
    : refuse(
        `${SOVRIUM_AUTH_SMS_PER_HOUR_VAR} must be "${UNLIMITED_AUTH_SMS}" or a whole number between 1 and ${String(MAX_SMS_PER_HOUR)}; "${raw}" is not one.`
      )
}

/**
 * The boot refusal of a feature that texts codes (`what`, e.g. the phone
 * strategy) when the gateway or its calling codes are not set, naming the
 * missing variable; `undefined` when both are.
 */
export const smsGatewayRequiredRefusal = (env: Env, what: string): string | undefined => {
  if (read(env, SMS_GATEWAY_URL_VAR) === undefined) {
    return `${what} texts codes through the operator's SMS gateway, and ${SMS_GATEWAY_URL_VAR} is not set. Set it, with ${SMS_ALLOWED_COUNTRY_CODES_VAR}.`
  }
  return read(env, SMS_ALLOWED_COUNTRY_CODES_VAR) === undefined
    ? `${what} texts codes, and ${SMS_ALLOWED_COUNTRY_CODES_VAR} is not set, so no number could receive one. List the calling codes the instance may text (33,32).`
    : undefined
}

/** The deadline of one call to the gateway, for every text the instance sends. */
export const SMS_GATEWAY_TIMEOUT_MS = 10_000

/** How much of the gateway's answer is read: a message resource or an error, both small. */
export const SMS_GATEWAY_ANSWER_MAX_BYTES = 64 * 1024

/** The calling codes the instance may text: every destination (`*`), or a list. */
export type SmsAllowedCountryCodes = '*' | readonly string[]

/** One calling code: one to four digits, the first never 0 (no calling code begins with it). */
const CALLING_CODE = /^[1-9]\d{0,3}$/

/** Why an entry of the list is not a calling code, naming it. */
const entryRefusal = (entry: string): string =>
  /^0\d*$/.test(entry)
    ? `${SMS_ALLOWED_COUNTRY_CODES_VAR} lists "${entry}", which begins with 0: a calling code never does, and no number would match it; write it without the leading zeros (33, not 0033).`
    : `${SMS_ALLOWED_COUNTRY_CODES_VAR} must be "*" or calling codes of 1 to 4 digits separated by commas (33,32); "${entry}" is not one.`

/**
 * Read `SMS_ALLOWED_COUNTRY_CODES` at boot. Unset (or blank) answers
 * `undefined`: no destination is allowed, and an `sms` step fails naming it.
 *
 * @throws Error naming the variable and the entry when the value is neither
 *   `*` nor a comma list of calling codes of one to four digits, none
 *   beginning with 0.
 */
export const parseSmsAllowedCountryCodes = (env: Env): SmsAllowedCountryCodes | undefined => {
  const raw = read(env, SMS_ALLOWED_COUNTRY_CODES_VAR)
  if (raw === undefined) return undefined
  if (raw === '*') return '*'
  const codes = raw.split(',').map((code) => code.trim())
  const malformed = codes.find((code) => !CALLING_CODE.test(code))
  return malformed === undefined ? codes : refuse(entryRefusal(malformed))
}

/** Whether `number` (`+` and digits) begins with a calling code `allowed` lists. */
export const isAllowedSmsDestination = (allowed: SmsAllowedCountryCodes, number: string): boolean =>
  allowed === '*' || allowed.some((code) => number.startsWith(`+${code}`))
