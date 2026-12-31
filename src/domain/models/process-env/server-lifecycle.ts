/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Schema } from 'effect'
import { isLoopbackHostname } from '@/domain/kernel/url/loopback-host'
import { parseUrl } from '@/domain/kernel/url/parse-url'
import { isDesktopEnv } from './browser'

/**
 * How a server binds and lives under a supervisor.
 *
 * A developer machine and a supervised host want opposite things from the same
 * situation, and every variable here exists to tell them apart:
 *
 * - `SOVRIUM_STRICT_PORT` — a busy port refuses the boot instead of falling
 *   back to an OS-assigned one. Implied by a non-empty `PORT` and by systemd's
 *   `INVOCATION_ID`, so a unit file is strict without saying so.
 * - `SOVRIUM_BIND_HOST` — the interface to bind, `localhost` when unset. It
 *   replaced `HOSTNAME`, a name bash sets for every interactive shell and
 *   Docker exports as the container id, which moved servers onto addresses
 *   nobody chose; `HOSTNAME` is no longer read. Under the desktop app's marker
 *   only a loopback value is accepted.
 * - `SOVRIUM_LISTEN_UNIX` — serve HTTP on a Unix socket instead of a TCP port,
 *   for a socket-activation proxy in front. There is one listener, so it
 *   refuses to share the boot with a `PORT`.
 * - `SOVRIUM_IDLE_EXIT_SECONDS` — exit cleanly once idle that long, so the
 *   proxy can start the app again on the next connection.
 * - `SOVRIUM_LOG_FORMAT` — `text` (the default) or `json`, one object per line
 *   for a log collector.
 * - `SOVRIUM_REQUEST_IDLE_TIMEOUT_S` — how long a request may go without an
 *   answer before the listener gives up on it and answers `503` (10 s).
 *
 * Plain functions over a `process.env`-shaped record, like their siblings in
 * this directory: a parser throws an `Error` naming the variable and the value,
 * and the boot gate (`validate-boot-environment.ts`) turns that into a refusal
 * before anything binds. A resolver never throws — it runs after the gate.
 */

/** A read-only `process.env`-shaped map, the only input this module reads. */
type EnvRecord = Readonly<Record<string, string | undefined>>

/** The strict-port opt-in. */
export const SOVRIUM_STRICT_PORT_VAR = 'SOVRIUM_STRICT_PORT'

/** The interface to bind. */
export const SOVRIUM_BIND_HOST_VAR = 'SOVRIUM_BIND_HOST'

/** The Unix-socket listener. */
export const SOVRIUM_LISTEN_UNIX_VAR = 'SOVRIUM_LISTEN_UNIX'

/** The idle window after which a server exits by itself. */
export const SOVRIUM_IDLE_EXIT_SECONDS_VAR = 'SOVRIUM_IDLE_EXIT_SECONDS'

/** The shortest idle window accepted: anything shorter restarts the app between visits. */
export const MIN_IDLE_EXIT_SECONDS = 30

/** How long the server may stay silent on a request before the listener cuts it. */
export const SOVRIUM_REQUEST_IDLE_TIMEOUT_S_VAR = 'SOVRIUM_REQUEST_IDLE_TIMEOUT_S'

/** The listener's idle guard when nothing widens it: Bun's own default. */
export const DEFAULT_REQUEST_IDLE_TIMEOUT_SECONDS = 10

/** The widest idle guard Bun can hold: its listener refuses anything above. */
export const MAX_REQUEST_IDLE_TIMEOUT_SECONDS = 255

/**
 * The longest the server keeps a request silent and still answers it itself:
 * Bun's widest timeout, 255 s, closes no earlier than 252 s, so the server's own
 * answer comes at 251 s at the latest, a guard above it included.
 */
export const MAX_SILENT_ANSWER_SECONDS = 251

/** The shape of every line the server writes. */
export const SOVRIUM_LOG_FORMAT_VAR = 'SOVRIUM_LOG_FORMAT'

/** The bind host when nothing names one. */
export const DEFAULT_BIND_HOST = 'localhost'

/**
 * The raw shape of the variables, for documentation and tooling. The parsers
 * below are what the boot actually applies.
 */
export const ServerLifecycleEnvSchema = Schema.Struct({
  bindHost: Schema.optional(
    Schema.String.pipe(
      Schema.annotate({
        description:
          'Network interface to bind (SOVRIUM_BIND_HOST), localhost when unset: localhost or an IP literal such as 127.0.0.1, 0.0.0.0 or ::; loopback only under the desktop app',
        examples: ['0.0.0.0'],
      })
    )
  ),
  listenUnix: Schema.optional(
    Schema.String.pipe(
      Schema.annotate({
        description:
          'Path of a Unix socket to serve HTTP on instead of a TCP port (SOVRIUM_LISTEN_UNIX); refused alongside PORT',
        examples: ['/run/sovrium/app.sock'],
      })
    )
  ),
  idleExitSeconds: Schema.optional(
    Schema.String.pipe(
      Schema.annotate({
        description:
          'Exit cleanly after this many idle seconds, at least 30 (SOVRIUM_IDLE_EXIT_SECONDS)',
        examples: ['900'],
      })
    )
  ),
  requestIdleTimeoutSeconds: Schema.optional(
    Schema.String.pipe(
      Schema.annotate({
        description:
          'Seconds the server may stay silent on a request before it answers 503, 1 to 255, default 10 (SOVRIUM_REQUEST_IDLE_TIMEOUT_S)',
        examples: ['60'],
      })
    )
  ),
  logFormat: Schema.optional(
    Schema.Literals(['text', 'json']).pipe(
      Schema.annotate({
        description: 'Shape of every line the server writes (SOVRIUM_LOG_FORMAT): text or json',
        examples: ['json'],
      })
    )
  ),
  strictPort: Schema.optional(
    Schema.String.pipe(
      Schema.annotate({
        description:
          'Refuse to start on a busy port instead of falling back to a free one (SOVRIUM_STRICT_PORT): 1 or true',
        examples: ['1'],
      })
    )
  ),
})

/** Trim a value and treat empty (or unset) as "not provided". */
const clean = (value: string | undefined): string | undefined => {
  const trimmed = value?.trim() ?? ''
  return trimmed === '' ? undefined : trimmed
}

/**
 * Resolve `SOVRIUM_STRICT_PORT` for the boot gate: `1` or `true` (any case) is
 * on; unset, empty, `0` or `false` is off.
 *
 * @throws Error naming the variable and the value for anything else, so a
 *   `yes` meant as "on" is found at the first boot rather than at the first
 *   port conflict.
 */
export const parseSovriumStrictPort = (env: EnvRecord): boolean => {
  const raw = clean(env[SOVRIUM_STRICT_PORT_VAR])
  if (raw === undefined || /^(?:0|false)$/i.test(raw)) return false
  if (/^(?:1|true)$/i.test(raw)) return true
  // eslint-disable-next-line functional/no-throw-statements -- a boot-time refusal: the caller turns it into a startup failure before the port binds.
  throw new Error(
    `${SOVRIUM_STRICT_PORT_VAR} must be 1 or true, or unset; "${raw}" is not accepted.`
  )
}

/**
 * Whether a busy port must refuse the boot rather than fall back to an
 * OS-assigned port.
 *
 * The port was chosen on purpose when `PORT` is non-empty, when the operator
 * said so with `SOVRIUM_STRICT_PORT`, or when the process runs under systemd —
 * which exports `INVOCATION_ID` to every unit it starts. Only an unset `PORT`
 * with none of those keeps the development fallback, where two apps started by
 * hand side by side should both just run. Never throws: an unparseable
 * `SOVRIUM_STRICT_PORT` was already refused at boot, and reads as off here.
 */
export const isStrictPortBoot = (env: EnvRecord): boolean =>
  clean(env['PORT']) !== undefined ||
  /^(?:1|true)$/i.test(clean(env[SOVRIUM_STRICT_PORT_VAR]) ?? '') ||
  clean(env['INVOCATION_ID']) !== undefined

/** An IPv4 dotted quad with every octet in range. */
const isIpv4Literal = (value: string): boolean => {
  const octets = value.split('.')
  return (
    octets.length === 4 && octets.every((octet) => /^\d{1,3}$/.test(octet) && Number(octet) <= 255)
  )
}

/** An IPv6 literal, bare or in brackets, as a URL host would accept it. */
const isIpv6Literal = (value: string): boolean => {
  const bare = value.replace(/^\[(.*)\]$/, '$1')
  if (!bare.includes(':') || !/^[0-9a-f:.]+$/i.test(bare)) return false
  return (parseUrl(`http://[${bare}]/`)?.hostname ?? '') !== ''
}

/** Whether a bind host is one `SOVRIUM_BIND_HOST` accepts: `localhost` or an IP literal. */
export const isAcceptedBindHost = (value: string): boolean =>
  value.toLowerCase() === DEFAULT_BIND_HOST || isIpv4Literal(value) || isIpv6Literal(value)

/** Remove the brackets an IPv6 literal may carry. */
const unbracketed = (value: string): string => value.replace(/^\[(.*)\]$/, '$1')

/**
 * Whether a bind host is one the desktop app's engine accepts: `localhost`, an
 * address of `127.0.0.0/8` or `::1`. The engine the desktop app starts is
 * reached by that app alone, on this machine, so it listens on loopback only.
 */
const isLoopbackBindHost = (value: string): boolean =>
  isAcceptedBindHost(value) && isLoopbackHostname(value)

/**
 * Resolve `SOVRIUM_BIND_HOST` for the boot gate: unset or empty is `undefined`,
 * `localhost` or an IP literal is that value, brackets removed. Under the
 * desktop app's marker (`SOVRIUM_INSTALL_METHOD=desktop`) only a loopback value
 * is accepted.
 *
 * @throws Error naming the variable and the value for anything else — a machine
 *   name pasted from `hostname` above all, which binds wherever that name
 *   happens to resolve, if it resolves at all — and, under the desktop app's
 *   marker, for any value outside loopback.
 */
export const parseSovriumBindHost = (env: EnvRecord): string | undefined => {
  const raw = clean(env[SOVRIUM_BIND_HOST_VAR])
  if (raw === undefined) return undefined
  if (isDesktopEnv(env)) {
    if (isLoopbackBindHost(raw)) return unbracketed(raw)
    // eslint-disable-next-line functional/no-throw-statements -- a boot-time refusal: the caller turns it into a startup failure before the port binds.
    throw new Error(
      `${SOVRIUM_BIND_HOST_VAR} must be a loopback address under the desktop app (localhost, 127.0.0.0/8 or ::1): its engine listens on loopback only; "${raw}" is not one.`
    )
  }
  if (isAcceptedBindHost(raw)) return unbracketed(raw)
  // eslint-disable-next-line functional/no-throw-statements -- a boot-time refusal: the caller turns it into a startup failure before the port binds.
  throw new Error(
    `${SOVRIUM_BIND_HOST_VAR} must be localhost or an IP address such as 127.0.0.1, 0.0.0.0 or ::; "${raw}" is not one.`
  )
}

/** The interface a server binds, and the `HOSTNAME` address the boot names once, if any. */
export interface BindHost {
  readonly host: string
  /**
   * The IP literal `HOSTNAME` holds while `SOVRIUM_BIND_HOST` is unset, outside
   * the desktop app: a value written as a bind address before `HOSTNAME` was
   * retired, which the boot names once as the `SOVRIUM_BIND_HOST` to set.
   * `undefined` for anything else, a machine name above all: a line naming it
   * would recommend a value the boot refuses.
   */
  readonly retiredHostname: string | undefined
}

/**
 * The IP literal in `HOSTNAME` that the boot names once, or `undefined`. Never
 * under the desktop app, whose engine refuses every such value outside
 * loopback, and never `localhost`, which is the default already.
 */
const retiredHostnameAddress = (env: EnvRecord): string | undefined => {
  const legacy = clean(env['HOSTNAME'])
  if (legacy === undefined || isDesktopEnv(env)) return undefined
  if (legacy.toLowerCase() === DEFAULT_BIND_HOST || !isAcceptedBindHost(legacy)) return undefined
  return unbracketed(legacy)
}

/**
 * The interface to bind: `SOVRIUM_BIND_HOST`, else `localhost`. `HOSTNAME` is
 * never read as the bind address — bash, login profiles and container runtimes
 * all write it — and only an IP literal in it is reported, for the one boot line.
 * Under the desktop app's marker the result is always loopback. Never throws:
 * an invalid `SOVRIUM_BIND_HOST` was already refused at boot, and one that
 * reaches here anyway under the desktop marker reads as `localhost`.
 */
export const resolveBindHost = (env: EnvRecord): BindHost => {
  const declared = clean(env[SOVRIUM_BIND_HOST_VAR])
  const retiredHostname = declared === undefined ? retiredHostnameAddress(env) : undefined
  if (declared === undefined || (isDesktopEnv(env) && !isLoopbackBindHost(declared))) {
    return { host: DEFAULT_BIND_HOST, retiredHostname }
  }
  return { host: unbracketed(declared), retiredHostname: undefined }
}

/** The one line a boot prints when `HOSTNAME` holds an address it no longer binds. */
export const retiredHostnameNotice = (address: string): string =>
  `[server] HOSTNAME is no longer read as the bind address, so the server binds ${DEFAULT_BIND_HOST}; set ${SOVRIUM_BIND_HOST_VAR}=${address} to bind ${address}.`

/**
 * Resolve `SOVRIUM_LISTEN_UNIX` for the boot gate: unset or empty is
 * `undefined`, otherwise the socket path.
 *
 * @throws Error naming both variables when a non-empty `PORT` is set too: a
 *   server has one listener, and picking either silently would leave the
 *   proxy that expected the other pointing at nothing.
 */
export const parseSovriumListenUnix = (env: EnvRecord): string | undefined => {
  const path = clean(env[SOVRIUM_LISTEN_UNIX_VAR])
  if (path === undefined) return undefined
  if (clean(env['PORT']) !== undefined) {
    // eslint-disable-next-line functional/no-throw-statements -- a boot-time refusal: the caller turns it into a startup failure before the port binds.
    throw new Error(
      `${SOVRIUM_LISTEN_UNIX_VAR} and PORT are both set; a server has one listener. Unset PORT to serve on the socket, or ${SOVRIUM_LISTEN_UNIX_VAR} to serve on the port.`
    )
  }
  return path
}

/** The socket path to listen on, or `undefined` for a TCP port. Never throws. */
export const resolveListenUnix = (env: EnvRecord): string | undefined =>
  clean(env[SOVRIUM_LISTEN_UNIX_VAR])

/**
 * Resolve `SOVRIUM_IDLE_EXIT_SECONDS` for the boot gate: unset or empty is
 * `undefined` (never exit), otherwise a whole number of seconds.
 *
 * @throws Error naming the variable, the floor and the value for anything that
 *   is not a whole number of at least {@link MIN_IDLE_EXIT_SECONDS}.
 */
export const parseSovriumIdleExitSeconds = (env: EnvRecord): number | undefined => {
  const raw = clean(env[SOVRIUM_IDLE_EXIT_SECONDS_VAR])
  if (raw === undefined) return undefined
  const seconds = /^\d+$/.test(raw) ? Number(raw) : Number.NaN
  if (Number.isSafeInteger(seconds) && seconds >= MIN_IDLE_EXIT_SECONDS) return seconds
  // eslint-disable-next-line functional/no-throw-statements -- a boot-time refusal: the caller turns it into a startup failure before the port binds.
  throw new Error(
    `${SOVRIUM_IDLE_EXIT_SECONDS_VAR} must be a whole number of seconds of at least ${String(MIN_IDLE_EXIT_SECONDS)}; "${raw}" is not one.`
  )
}

/** The idle window in seconds, or `undefined` when the server never exits on its own. Never throws. */
export const resolveIdleExitSeconds = (env: EnvRecord): number | undefined => {
  try {
    return parseSovriumIdleExitSeconds(env)
  } catch {
    return undefined
  }
}

/**
 * Resolve `SOVRIUM_REQUEST_IDLE_TIMEOUT_S` for the boot gate: unset or empty is
 * {@link DEFAULT_REQUEST_IDLE_TIMEOUT_SECONDS}, otherwise a whole number of
 * seconds from 1 to {@link MAX_REQUEST_IDLE_TIMEOUT_SECONDS}.
 *
 * @throws Error naming the variable, the ceiling and the value for anything
 *   else: Bun refuses a listener whose guard is above 255 s, and a guard of
 *   `0` would let a stalled request hold its connection forever.
 */
export const parseSovriumRequestIdleTimeoutSeconds = (env: EnvRecord): number => {
  const raw = clean(env[SOVRIUM_REQUEST_IDLE_TIMEOUT_S_VAR])
  if (raw === undefined) return DEFAULT_REQUEST_IDLE_TIMEOUT_SECONDS
  const seconds = /^\d+$/.test(raw) ? Number(raw) : Number.NaN
  if (Number.isSafeInteger(seconds) && seconds >= 1 && seconds <= MAX_REQUEST_IDLE_TIMEOUT_SECONDS)
    return seconds
  // eslint-disable-next-line functional/no-throw-statements -- a boot-time refusal: the caller turns it into a startup failure before the port binds.
  throw new Error(
    `${SOVRIUM_REQUEST_IDLE_TIMEOUT_S_VAR} must be a whole number of seconds from 1 to ${String(MAX_REQUEST_IDLE_TIMEOUT_SECONDS)}, the most the server can hold; "${raw}" is not one.`
  )
}

/** The listener's idle guard in seconds, the default for a refused value. Never throws. */
export const resolveRequestIdleTimeoutSeconds = (env: EnvRecord): number => {
  try {
    return parseSovriumRequestIdleTimeoutSeconds(env)
  } catch {
    return DEFAULT_REQUEST_IDLE_TIMEOUT_SECONDS
  }
}

/**
 * Resolve `SOVRIUM_LOG_FORMAT` for the boot gate: unset or empty is `text`.
 *
 * @throws Error naming the variable, the accepted values and the value for
 *   anything but `text` or `json` — a collector expecting JSON would otherwise
 *   receive text it cannot read, without a word.
 */
export const parseSovriumLogFormat = (env: EnvRecord): 'text' | 'json' => {
  const raw = clean(env[SOVRIUM_LOG_FORMAT_VAR])
  if (raw === undefined || raw === 'text') return 'text'
  if (raw === 'json') return 'json'
  // eslint-disable-next-line functional/no-throw-statements -- a boot-time refusal: the caller turns it into a startup failure before the port binds.
  throw new Error(`${SOVRIUM_LOG_FORMAT_VAR} must be text or json; "${raw}" is not accepted.`)
}

/** The log format, `text` for an unset or refused value. Never throws. */
export const resolveSovriumLogFormat = (env: EnvRecord): 'text' | 'json' =>
  clean(env[SOVRIUM_LOG_FORMAT_VAR]) === 'json' ? 'json' : 'text'
