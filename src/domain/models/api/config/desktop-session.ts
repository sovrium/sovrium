/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The frames that open the desktop app's pane already signed in.
 *
 * They ride the engine's desktop channel (its stdin and stdout, keyed by the
 * per-spawn key of `hello`), never HTTP: no route of the engine turns a token
 * into a session. The desktop asks with `session_request`; the engine answers
 * `session` with the cookie the desktop's native side puts into that app's own
 * cookie store, host-only on `127.0.0.1`, `HttpOnly`, `SameSite=Lax`, `Path=/`,
 * no `Domain` and no `Max-Age`.
 *
 * The engine makes a session only under the desktop marker, after the `hello`
 * of this spawn, on a strictly local origin, for an administrator who is not
 * banned. An app nobody signs in to answers `no-sign-in`, and one with no owner
 * account yet answers `no-owner`. Whenever else the engine will not make the
 * session (the channel is not armed, the account is not an administrator or is
 * banned, a session rule of the app refused it, or the engine failed making
 * it) it answers `refused`, and says no more.
 *
 * After `no-owner`, the desktop asks `first_account_request` on the same
 * channel, armed the same way; the engine answers `first_account` with a
 * one-time address of the app's own first-account page, the claim token after
 * `#token=` (a fragment, so it is never sent to the server), or with
 * `no-sign-in`, `has-owner` (an administrator exists: ask for a session) or
 * `refused`. No HTTP route hands that address out.
 *
 * The shared vectors are `desktop-session-vectors.json`, beside this file.
 */

import { Schema } from 'effect'
import { optionalField } from '@/domain/kernel/config-parsing/optional-field'

/** The one version of the desktop channel these frames ride. */
export const DESKTOP_SESSION_CHANNEL_VERSION = 1

/** The longest a desktop session lives on the server without being extended. */
export const DESKTOP_SESSION_MAX_AGE_MS = 12 * 60 * 60 * 1000

const KEY_PATTERN = /^[0-9a-f]{64}$/
const ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
const ISO_INSTANT_PATTERN = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/
const COOKIE_NAME_PATTERN = /^[!#$%&'*+\-.^_`|~0-9A-Za-z]{1,128}$/
const COOKIE_VALUE_PATTERN = /^[!#$%&'()*+\-./0-9:<=>?@A-Z[\]^_`a-z{|}~]{1,4096}$/

const envelope = {
  v: Schema.Literal(DESKTOP_SESSION_CHANNEL_VERSION).annotate({
    description: 'The channel version, always 1',
  }),
  k: Schema.String.annotate({
    description: 'The per-spawn key of the desktop channel: 64 lower-case hexadecimal characters',
  }).check(Schema.isPattern(KEY_PATTERN)),
}

const RequestIdSchema = Schema.String.annotate({
  description: 'The id the answer carries back: a lower-case UUID',
}).check(Schema.isPattern(ID_PATTERN))

/** The desktop asks for a session for the app's owner. */
export const DesktopSessionRequestFrameSchema = Schema.Struct({
  ...envelope,
  type: Schema.Literal('session_request'),
  id: RequestIdSchema,
  email: optionalField(
    Schema.String.annotate({
      description: 'The owner the person picked, when the app has several administrators',
    }).check(Schema.isMinLength(3), Schema.isMaxLength(320))
  ),
})

export type DesktopSessionRequestFrame = Schema.Schema.Type<typeof DesktopSessionRequestFrameSchema>

/** A session made: the cookie the native side sets in that app's own store. */
export const DesktopSessionGrantedFrameSchema = Schema.Struct({
  ...envelope,
  type: Schema.Literal('session'),
  id: RequestIdSchema,
  ok: Schema.Literal(true),
  cookie: Schema.Struct({
    name: Schema.String.annotate({ description: 'The session cookie name' }).check(
      Schema.isPattern(COOKIE_NAME_PATTERN)
    ),
    value: Schema.String.annotate({
      description: 'The signed cookie value; never logged by either side',
    }).check(Schema.isPattern(COOKIE_VALUE_PATTERN)),
  }),
  expiresAt: Schema.String.annotate({
    description: 'When the session ends on the server unless extended, an ISO 8601 instant in UTC',
  }).check(Schema.isPattern(ISO_INSTANT_PATTERN)),
})

/** No session: why, in a word the shell branches on. */
export const DesktopSessionRefusedFrameSchema = Schema.Struct({
  ...envelope,
  type: Schema.Literal('session'),
  id: RequestIdSchema,
  ok: Schema.Literal(false),
  code: Schema.Literals(['no-sign-in', 'no-owner', 'refused']).annotate({
    description:
      '`no-sign-in`: nobody signs in to this app; `no-owner`: no owner account yet; `refused`: the engine will not make this session (channel not armed, not an administrator, banned, refused by a session rule, or a failure)',
  }),
})

/** The engine's answer. */
export const DesktopSessionAnswerFrameSchema = Schema.Union([
  DesktopSessionGrantedFrameSchema,
  DesktopSessionRefusedFrameSchema,
])

export type DesktopSessionAnswerFrame = Schema.Schema.Type<typeof DesktopSessionAnswerFrameSchema>

/** Decode one parsed stdin frame of this pair, or `None`. */
export const decodeDesktopSessionRequestFrame = Schema.decodeUnknownOption(
  DesktopSessionRequestFrameSchema
)

/** Decode one parsed stdout frame of this pair, or `None`. */
export const decodeDesktopSessionAnswerFrame = Schema.decodeUnknownOption(
  DesktopSessionAnswerFrameSchema
)

// ─── The owner's first account ───────────────────────────────────────────────

/** The engine's built-in first-account page, on the app's own origin. */
export const DESKTOP_FIRST_ACCOUNT_PATH = '/auth/first-account'

/** A first-account address: a literal loopback origin, that page, no query, the token after `#token=`. */
const FIRST_ACCOUNT_URL_PATTERN =
  /^http:\/\/(?:127\.\d{1,3}\.\d{1,3}\.\d{1,3}|\[::1\]):\d{1,5}\/auth\/first-account#token=[A-Za-z0-9_-]{40,128}$/

/** After `no-owner`, the desktop asks for the address of the app's own first-account page. */
export const DesktopFirstAccountRequestFrameSchema = Schema.Struct({
  ...envelope,
  type: Schema.Literal('first_account_request'),
  id: RequestIdSchema,
})

export type DesktopFirstAccountRequestFrame = Schema.Schema.Type<
  typeof DesktopFirstAccountRequestFrameSchema
>

/** A one-time address: the app's first-account page, its token after `#`. */
export const DesktopFirstAccountGrantedFrameSchema = Schema.Struct({
  ...envelope,
  type: Schema.Literal('first_account'),
  id: RequestIdSchema,
  ok: Schema.Literal(true),
  url: Schema.String.annotate({
    description:
      "The app's first-account page on its own loopback origin, with no query and the one-time token after `#token=`: never logged by either side",
  }).check(Schema.isPattern(FIRST_ACCOUNT_URL_PATTERN)),
})

/** No address: why, in a word the shell branches on. */
export const DesktopFirstAccountRefusedFrameSchema = Schema.Struct({
  ...envelope,
  type: Schema.Literal('first_account'),
  id: RequestIdSchema,
  ok: Schema.Literal(false),
  code: Schema.Literals(['no-sign-in', 'has-owner', 'refused']).annotate({
    description:
      '`no-sign-in`: nobody signs in to this app; `has-owner`: an administrator exists, ask for a session; `refused`: the channel is not armed, or the engine failed',
  }),
})

/** The engine's answer to `first_account_request`. */
export const DesktopFirstAccountAnswerFrameSchema = Schema.Union([
  DesktopFirstAccountGrantedFrameSchema,
  DesktopFirstAccountRefusedFrameSchema,
])

export type DesktopFirstAccountAnswerFrame = Schema.Schema.Type<
  typeof DesktopFirstAccountAnswerFrameSchema
>

/** Decode one parsed stdin `first_account_request`, or `None`. */
export const decodeDesktopFirstAccountRequestFrame = Schema.decodeUnknownOption(
  DesktopFirstAccountRequestFrameSchema
)

/** Decode one parsed stdout `first_account` answer, or `None`. */
export const decodeDesktopFirstAccountAnswerFrame = Schema.decodeUnknownOption(
  DesktopFirstAccountAnswerFrameSchema
)
