/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * `SOVRIUM_FORMS_AUDIENCE` — who the operator lets answer the forms of this
 * instance: `everyone` (the default, each form's own `access` decides) or
 * `signed-in` (a form everyone may answer is refused when the config is read).
 *
 * An operator posture, so it lives in the environment and never in the config:
 * the author of the config cannot lift it. A value it does not take is a
 * refusal rather than a fallback, since an operator who meant to lock the
 * instance and mistyped would otherwise serve every open form, without a word.
 *
 * Pure: the environment is a parameter, read uncached (an in-process test
 * harness boots many servers per worker).
 */

/** The variable's name, so a caller can quote it without spelling it again. */
export const SOVRIUM_FORMS_AUDIENCE_VAR = 'SOVRIUM_FORMS_AUDIENCE'

/** The two audiences the variable takes. */
export type FormsAudience = 'everyone' | 'signed-in'

/** The audience, or the sentence refusing the value. */
export type FormsAudienceReading =
  | { readonly ok: true; readonly audience: FormsAudience }
  | { readonly ok: false; readonly refusal: string }

/**
 * Read the variable: unset or blank is `everyone`; `everyone` and `signed-in`
 * are themselves; anything else is refused, naming the variable and its two
 * values (never the value itself beyond quoting it back).
 */
export const readFormsAudience = (
  env: Readonly<Record<string, string | undefined>>
): FormsAudienceReading => {
  const raw = env[SOVRIUM_FORMS_AUDIENCE_VAR]?.trim() ?? ''
  if (raw === '' || raw === 'everyone') return { ok: true, audience: 'everyone' }
  if (raw === 'signed-in') return { ok: true, audience: 'signed-in' }
  return {
    ok: false,
    refusal: `${SOVRIUM_FORMS_AUDIENCE_VAR} must be everyone or signed-in; "${raw}" is not accepted.`,
  }
}

/**
 * Why the operator's audience refuses a config, or `undefined`: a value the
 * variable does not take, or, under `signed-in`, the forms everyone may answer
 * (`openForms`, as `describeOpenForms` lists them), all named in one sentence
 * so the operator sees them at once. Pages are not covered.
 *
 * One function for the three places a config is read for serving or shipping:
 * the boot, a watched reload, and `sovrium validate` (in its own environment).
 */
export const formsAudienceRefusal = (
  env: Readonly<Record<string, string | undefined>>,
  openForms: readonly string[]
): string | undefined => {
  const reading = readFormsAudience(env)
  if (!reading.ok) return reading.refusal
  if (reading.audience === 'everyone' || openForms.length === 0) return undefined
  return (
    `${SOVRIUM_FORMS_AUDIENCE_VAR}=signed-in refuses every form everyone may answer; ` +
    `ask for a sign-in, roles or email domains in each one's access: ${openForms.join(', ')}.`
  )
}
