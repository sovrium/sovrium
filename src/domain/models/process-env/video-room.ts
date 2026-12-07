/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The video service a `call` button opens a record's room on.
 *
 * - `VIDEO_ROOM_URL`: the service's address (a Jitsi Meet server, for
 *   instance); a room is `{VIDEO_ROOM_URL}/{room}`. `https`, or `http` on this
 *   host (loopback). Unset or blank, no call link is drawn and the call route
 *   answers 404.
 *
 * The service is infrastructure the operator configures, like SMTP for mail,
 * so it lives in the environment and never in the app config. A malformed
 * value refuses the boot naming the variable, rather than sending a reader to
 * an address nobody meant. Pure: the environment is a parameter.
 */

import { parseUrl } from '@/domain/kernel/url/parse-url'

type Env = Readonly<Record<string, string | undefined>>

/** The variable naming the video service. */
export const VIDEO_ROOM_URL_VAR = 'VIDEO_ROOM_URL'

const refuse = (message: string): never => {
  // eslint-disable-next-line functional/no-throw-statements -- a boot-time refusal: the caller turns it into a startup failure before the port binds.
  throw new Error(message)
}

/** A loopback host: `localhost`, `127.0.0.0/8` or `::1`. */
const isLoopbackHost = (hostname: string): boolean =>
  hostname === 'localhost' ||
  hostname === '[::1]' ||
  /^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(hostname)

/** What the boot judges of an address. */
interface ReadAddress {
  readonly protocol: string
  readonly hostname: string
  readonly userinfo: boolean
  readonly extras: boolean
}

const readAddress = (raw: string): ReadAddress | undefined => {
  const url = parseUrl(raw)
  return url === undefined
    ? undefined
    : {
        protocol: url.protocol,
        hostname: url.hostname,
        userinfo: url.username !== '' || url.password !== '',
        extras: url.search !== '' || url.hash !== '',
      }
}

/** Why the address cannot be a video service, or `undefined` when it can. */
const videoRoomRefusal = (url: ReadAddress | undefined): string | undefined => {
  if (url === undefined || (url.protocol !== 'https:' && url.protocol !== 'http:')) {
    return `${VIDEO_ROOM_URL_VAR} must be an https address (or http on this host).`
  }
  if (url.userinfo || url.extras) {
    return `${VIDEO_ROOM_URL_VAR} must not carry a user, a password, a query or a fragment.`
  }
  return url.protocol === 'http:' && !isLoopbackHost(url.hostname)
    ? `${VIDEO_ROOM_URL_VAR} is an http address off this host; use https.`
    : undefined
}

/**
 * Read the video service at boot and on each call: its address without a
 * trailing slash, or `undefined` when unset.
 *
 * @throws Error naming the variable when the address is not `https` (or `http`
 *   on loopback), names no host, or carries a user, a password, a query or a
 *   fragment. The refusal never quotes the value.
 */
export const parseVideoRoomUrl = (env: Env): string | undefined => {
  const raw = env[VIDEO_ROOM_URL_VAR]?.trim()
  if (raw === undefined || raw === '') return undefined
  const refusal = videoRoomRefusal(readAddress(raw))
  return refusal === undefined ? raw.replace(/\/+$/, '') : refuse(refusal)
}

/** The address of `room` on the service at `base`. */
export const videoRoomAddress = (base: string, room: string): string =>
  `${base}/${encodeURIComponent(room)}`
