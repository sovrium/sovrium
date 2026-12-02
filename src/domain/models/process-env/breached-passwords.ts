/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The operator's breach list, which `rejectBreachedPasswords: true` checks a
 * new password against: a file in the Pwned Passwords format
 * (`SOVRIUM_BREACHED_PASSWORDS_FILE`) or a range service
 * (`SOVRIUM_BREACHED_PASSWORDS_RANGE_URL`). The list is the operator's, like
 * SMTP; the option is the app's.
 *
 * With both set, the file is used and nothing leaves the machine. The range
 * service must be `https`, or plain `http` to this machine (a mirror the
 * operator runs beside the server): a hash prefix never crosses a network in
 * clear text.
 *
 * Pure: the environment is a parameter, read uncached.
 */

export const BREACHED_PASSWORDS_FILE_VAR = 'SOVRIUM_BREACHED_PASSWORDS_FILE'
export const BREACHED_PASSWORDS_RANGE_URL_VAR = 'SOVRIUM_BREACHED_PASSWORDS_RANGE_URL'

/** Where new passwords are looked up: a file on this machine, or a range service. */
export type BreachList =
  | { readonly kind: 'file'; readonly path: string }
  | { readonly kind: 'range'; readonly url: string }

const valueOf = (
  env: Readonly<Record<string, string | undefined>>,
  name: string
): string | undefined => {
  const value = env[name]?.trim()
  return value === undefined || value === '' ? undefined : value
}

/** The list the environment names, the file first; `undefined` when it names none. */
export const breachListOf = (
  env: Readonly<Record<string, string | undefined>>
): BreachList | undefined => {
  const path = valueOf(env, BREACHED_PASSWORDS_FILE_VAR)
  if (path !== undefined) return { kind: 'file', path }
  const url = valueOf(env, BREACHED_PASSWORDS_RANGE_URL_VAR)
  return url === undefined ? undefined : { kind: 'range', url }
}

const LOOPBACK_HOSTS: ReadonlySet<string> = new Set(['localhost', '127.0.0.1', '[::1]', '::1'])

/** Whether `url` may receive a hash prefix: `https`, or plain `http` to this machine. */
export const isAcceptableRangeUrl = (url: string): boolean => {
  if (!URL.canParse(url)) return false
  const parsed = new URL(url)
  if (parsed.username !== '' || parsed.password !== '') return false
  if (parsed.protocol === 'https:') return true
  return parsed.protocol === 'http:' && LOOPBACK_HOSTS.has(parsed.hostname.toLowerCase())
}

/**
 * The boot's refusal for an app checking breached passwords, from the
 * environment alone (the file itself is probed beside it): no list named, or
 * a range service that is neither `https` nor on this machine. `undefined`
 * lets the boot go on, and always when the app does not check.
 */
export const breachedPasswordsEnvRefusal = (
  checks: boolean,
  env: Readonly<Record<string, string | undefined>>
): string | undefined => {
  if (!checks) return undefined
  const list = breachListOf(env)
  if (list === undefined) {
    return `rejectBreachedPasswords is on, but no breach list is named: set ${BREACHED_PASSWORDS_FILE_VAR} to a Pwned Passwords file on this machine, or ${BREACHED_PASSWORDS_RANGE_URL_VAR} to a range service.`
  }
  if (list.kind === 'range' && !isAcceptableRangeUrl(list.url)) {
    return `${BREACHED_PASSWORDS_RANGE_URL_VAR} must be an https address, or plain http to this machine, with no credentials in it.`
  }
  return undefined
}
