/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The frames that start a manual automation from the desktop app, as the
 * app's owner, without any credential leaving the engine.
 *
 * They ride the engine's desktop channel (its stdin and stdout, keyed by the
 * per-spawn key of `hello`), like the session frames beside this file, never
 * HTTP. The desktop asks with `automation_run_request`; the engine starts the
 * run in-process as the owner the session frames would sign in (the one
 * `email` names, else the owner the app was made with), with that account's
 * real role, exactly as if that person had pressed the automation's Run
 * button, and answers `automation_run` once the run has started, not when it
 * ends. In an app nobody signs in to, the run starts with no person, as one
 * started from the app's own folder would.
 *
 * The engine answers only under the desktop marker, after the `hello` of this
 * spawn, on a strictly local origin; otherwise `refused`, and nothing runs.
 *
 * The shared vectors are `desktop-automation-run-vectors.json`, beside this file.
 */

import { Schema } from 'effect'
import { optionalField } from '@/domain/kernel/config-parsing/optional-field'

/** The one version of the desktop channel these frames ride. */
export const DESKTOP_AUTOMATION_RUN_CHANNEL_VERSION = 1

const KEY_PATTERN = /^[0-9a-f]{64}$/
const ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/

const envelope = {
  v: Schema.Literal(DESKTOP_AUTOMATION_RUN_CHANNEL_VERSION).annotate({
    description: 'The channel version, always 1',
  }),
  k: Schema.String.annotate({
    description: 'The per-spawn key of the desktop channel: 64 lower-case hexadecimal characters',
  }).check(Schema.isPattern(KEY_PATTERN)),
}

const RequestIdSchema = Schema.String.annotate({
  description: 'The id the answer carries back: a lower-case UUID',
}).check(Schema.isPattern(ID_PATTERN))

/** The desktop asks for one manual automation to run as the app's owner. */
export const DesktopAutomationRunRequestFrameSchema = Schema.Struct({
  ...envelope,
  type: Schema.Literal('automation_run_request'),
  id: RequestIdSchema,
  automation: Schema.String.annotate({
    description: "The automation's name, as the app's configuration declares it",
  }).check(Schema.isMinLength(1), Schema.isMaxLength(200)),
  email: optionalField(
    Schema.String.annotate({
      description: 'The owner the person picked, when the app has several administrators',
    }).check(Schema.isMinLength(3), Schema.isMaxLength(320))
  ),
})

export type DesktopAutomationRunRequestFrame = Schema.Schema.Type<
  typeof DesktopAutomationRunRequestFrameSchema
>

/** The run started: its id, which the app's own run history shows. */
export const DesktopAutomationRunStartedFrameSchema = Schema.Struct({
  ...envelope,
  type: Schema.Literal('automation_run'),
  id: RequestIdSchema,
  ok: Schema.Literal(true),
  runId: Schema.String.annotate({ description: 'The run, as the app records it' }).check(
    Schema.isMinLength(1),
    Schema.isMaxLength(128)
  ),
})

/** No run: why, in a word the shell branches on. */
export const DesktopAutomationRunRefusedFrameSchema = Schema.Struct({
  ...envelope,
  type: Schema.Literal('automation_run'),
  id: RequestIdSchema,
  ok: Schema.Literal(false),
  code: Schema.Literals([
    'unknown-automation',
    'not-manual',
    'needs-input',
    'not-allowed',
    'no-owner',
    'refused',
  ]).annotate({
    description:
      '`unknown-automation`: no automation of that name; `not-manual`: it has no Run button; `needs-input`: its Run asks for values first; `not-allowed`: the owner may not run it; `no-owner`: no owner account yet; `refused`: the channel is not armed',
  }),
})

/** The engine's answer. */
export const DesktopAutomationRunAnswerFrameSchema = Schema.Union([
  DesktopAutomationRunStartedFrameSchema,
  DesktopAutomationRunRefusedFrameSchema,
])

export type DesktopAutomationRunAnswerFrame = Schema.Schema.Type<
  typeof DesktopAutomationRunAnswerFrameSchema
>

/** Decode one parsed stdin frame of this pair, or `None`. */
export const decodeDesktopAutomationRunRequestFrame = Schema.decodeUnknownOption(
  DesktopAutomationRunRequestFrameSchema
)

/** Decode one parsed stdout frame of this pair, or `None`. */
export const decodeDesktopAutomationRunAnswerFrame = Schema.decodeUnknownOption(
  DesktopAutomationRunAnswerFrameSchema
)
