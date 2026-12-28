/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Data, Effect } from 'effect'
import { disabledActionsRefusal } from '@/application/use-cases/automations/disabled-action-kinds'
import { shortRelayTokenRefusal } from '@/domain/models/app/automations/trigger/email-trigger-validation'
import { fileFieldNames } from '@/domain/models/app/forms/form-access-link-service'
import { resolveInterpreterString } from '@/domain/models/app/languages/translation-resolver'
import { withBuiltInOrganizationPages } from '@/domain/models/app/pages/built-in-organization-pages-service'
import { withBuiltInSignInPage } from '@/domain/models/app/pages/built-in-sign-in-page-service'
import { withRowRuleExemptions } from '@/domain/models/app/tables/row-rule-exemption-service'
import { parseApiKeysSwitch } from '@/domain/models/process-env/api-keys-switch'
import {
  FORM_FILE_UPLOADS_VAR,
  parseFormFileUploads,
} from '@/domain/models/process-env/form-file-uploads'
import { parseSecurityEventsConfig } from '@/domain/models/process-env/telemetry/security-events'
import type { App } from '@/domain/models/app'

/**
 * Raised when what the operator's environment turns off is something the app
 * declares: a form asking for a file on a machine that takes none
 * (`SOVRIUM_FORM_FILE_UPLOADS=off`), an action kind the machine does not run
 * (`SOVRIUM_AUTOMATION_DISABLED_ACTIONS`), or a value of such a switch that
 * cannot be read (`SOVRIUM_API_KEYS` and the security-event destinations
 * included, whose refusals name the variable and never a secret it carries). The message names what to remove and the variable, never a value
 * the operator set as a secret.
 *
 * Exported because the boot's declared error channel names it; an operator
 * reads it, no caller catches it.
 */
export class AppOperatorEnvError extends Data.TaggedError('AppOperatorEnvError')<{
  readonly message: string
}> {}

/** The first form of `app` asking for a file, and that question's name. */
const firstFileQuestion = (
  app: App
): { readonly form: string; readonly question: string } | undefined =>
  (app.forms ?? []).flatMap((form) =>
    [...fileFieldNames(form, app.tables)].map((question) => ({ form: form.name, question }))
  )[0]

/** The refusal of `SOVRIUM_FORM_FILE_UPLOADS` for this app, or `undefined`. */
export const formFileUploadsRefusal = (
  app: App,
  env: Readonly<Record<string, string | undefined>>
): string | undefined => {
  const reading = parseFormFileUploads(env[FORM_FILE_UPLOADS_VAR])
  if (!reading.ok) return reading.refusal
  if (reading.on) return undefined
  const asked = firstFileQuestion(app)
  return asked === undefined
    ? undefined
    : `${FORM_FILE_UPLOADS_VAR}=off: the form "${asked.form}" asks for a file in its question "${asked.question}". Remove that question, or set ${FORM_FILE_UPLOADS_VAR}=on.`
}

/**
 * Refuse the boot when the operator's environment turns off something the
 * app declares, before anything is built or bound — so an app never runs
 * half of what its author wrote.
 */
export const validateAppOperatorEnv = (app: App): Effect.Effect<void, AppOperatorEnvError> =>
  Effect.suspend(() => {
    const refusal = appOperatorEnvRefusal(app, process.env)
    return refusal === undefined
      ? Effect.void
      : Effect.fail(new AppOperatorEnvError({ message: refusal }))
  })

/**
 * Why the operator's environment refuses this app, or `undefined`: the one
 * check a boot, a restart's pre-flight and a hot reload all run, so a save is
 * refused under the same switches as a start.
 */
export const appOperatorEnvRefusal = (
  app: App,
  env: Readonly<Record<string, string | undefined>>
): string | undefined => {
  const keys = parseApiKeysSwitch(env['SOVRIUM_API_KEYS'])
  const siem = parseSecurityEventsConfig(env)
  return (
    formFileUploadsRefusal(app, env) ??
    disabledActionsRefusal(app, env) ??
    shortRelayTokenRefusal(app, env) ??
    (keys.ok ? undefined : keys.refusal) ??
    (siem.ok ? undefined : siem.refusal)
  )
}

/**
 * The app as this machine runs it, under the operator's switches: with
 * `SOVRIUM_API_KEYS=off` the API-key credential is off whatever `auth.apiKeys`
 * says — a key sent is ignored and answered as the same request without it,
 * the key endpoints answer 404 as on an app that enables no keys, and the keys
 * already made are kept, so `on` (or unsetting it) brings them back.
 */
const withOperatorSwitches = <A extends App>(
  app: A,
  env: Readonly<Record<string, string | undefined>>
): A => {
  const keys = parseApiKeysSwitch(env['SOVRIUM_API_KEYS'])
  if (!keys.ok || keys.on || app.auth?.apiKeys === undefined) return app
  const { apiKeys: _off, ...auth } = app.auth
  return { ...app, auth }
}

/**
 * `app` with the pages the engine draws itself, each where the app needs it and
 * declares none at its address, worded in the app's default language: the
 * sign-in page (`built-in-sign-in-page-service.ts`), and the two pages of an
 * app serving organisations (`built-in-organization-pages-service.ts`).
 */
const withEnginePages = <A extends App>(app: A): A => {
  const words = (key: string): string =>
    resolveInterpreterString(key, app.languages?.default, app.languages)
  return withBuiltInOrganizationPages(withBuiltInSignInPage(app, words), words)
}

/**
 * The app a listener runs: the operator's switches applied
 * ({@link withOperatorSwitches}), each row rule carrying the roles it
 * exempts, and the engine's own pages where the app declares none. ONE
 * derivation for every path that hands an app to a listener — a boot, a
 * restart, a static build's render and a `--watch` hot swap — so none can
 * serve the configuration without them.
 */
export const operatorRunnableApp = <A extends App>(
  app: A,
  env: Readonly<Record<string, string | undefined>>
): A => withEnginePages(withRowRuleExemptions(withOperatorSwitches(app, env)))
