/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Server-side `$t:` resolution for the form runtime config.
 *
 * `buildFormRuntimeConfig` serializes `onSuccess` / `onError` into the SSR
 * `data-form-config` block that the client runtime reads. Any `$t:` token must
 * be resolved to the active locale BEFORE serialization (the client runtime has
 * no translation catalog), so an embedded form's success/error strings match
 * the host page's locale. Sliced out of `form-runtime.tsx` so that file stays
 * under the project's max-lines cap.
 */

import { resolveInterpreterStringOverrides } from '@/domain/models/app/languages/translation-resolver'
import { resolveDocumentLang } from './form-document-lang'
import { resolveText } from './form-field-resolver'
import type { FormOnError, FormOnSuccess } from '@/domain/models/app/forms'
import type { Languages } from '@/domain/models/app/languages'

/** The texts of a success resolved for the page language, beside its actions and its toast. */
const ON_SUCCESS_TEXT_KEYS = ['title', 'message', 'url', 'buttonLabel', 'buttonHref'] as const

/**
 * Resolve any `$t:` tokens inside an `onSuccess` payload against the active
 * locale. The user-facing string surfaces are resolved (`title` / `message`,
 * the redirect / navigate `url`, a success page's `buttonLabel` / `buttonHref`,
 * and each `actions[].label` / `actions[].url`);
 * every other field is copied through verbatim. Returns the payload unchanged
 * when the app has no `languages` block so a monolingual form pays no cost.
 *
 * The `url` surfaces let a per-locale form redirect to a
 * locale-specific path — the `$t:` key is resolved here, server-side, BEFORE
 * the runtime config is serialized (the client runtime has no catalog). The
 * submit-time template variables (`$submission.id` / `$record.*`) are
 * interpolated LATER, client-side, against the submission response.
 */
export function resolveOnSuccessText(
  onSuccess: FormOnSuccess,
  languages: Languages | undefined,
  activeLang: string | undefined
): FormOnSuccess {
  if (languages === undefined) return onSuccess
  const actions = 'actions' in onSuccess ? onSuccess.actions : undefined
  const toast = 'toast' in onSuccess ? onSuccess.toast : undefined
  // Widened, not cast: each text key lives on some branches of the union only.
  const fields: Readonly<Record<string, unknown>> = onSuccess
  const toastMessage = toast?.message
  return {
    ...onSuccess,
    ...(typeof toastMessage === 'string'
      ? {
          toast: {
            ...toast,
            message: resolveText(toastMessage, languages, '', activeLang),
          },
        }
      : {}),
    ...Object.fromEntries(
      ON_SUCCESS_TEXT_KEYS.flatMap((key) => {
        const text = fields[key]
        return typeof text === 'string' ? [[key, resolveText(text, languages, '', activeLang)]] : []
      })
    ),
    ...(Array.isArray(actions)
      ? {
          actions: actions.map((action) => {
            const { label, url: actionUrl } = action
            return {
              ...action,
              ...(typeof label === 'string'
                ? { label: resolveText(label, languages, '', activeLang) }
                : {}),
              ...(typeof actionUrl === 'string'
                ? { url: resolveText(actionUrl, languages, '', activeLang) }
                : {}),
            }
          }),
        }
      : {}),
  } as FormOnSuccess
}

/**
 * Resolve any `$t:` token in an `onError` payload's `message` against the
 * active locale. Returns the payload unchanged when the app has no `languages`
 * block.
 */
export function resolveOnErrorText(
  onError: FormOnError,
  languages: Languages | undefined,
  activeLang: string | undefined
): FormOnError {
  if (languages === undefined) return onError
  const { message } = onError
  return {
    ...onError,
    ...(typeof message === 'string'
      ? { message: resolveText(message, languages, '', activeLang) }
      : {}),
  } as FormOnError
}

/**
 * The submit button's in-flight word (`display.pendingLabel`), its `$t:` key
 * resolved for the active locale, or nothing when the form declares none — the
 * runtime then reads the built-in `form.sending` word.
 */
export function resolvePendingLabel(
  form: { readonly display?: { readonly pendingLabel?: string | undefined } | undefined },
  languages: Languages | undefined,
  activeLang: string | undefined
): { readonly pendingLabel?: string } {
  const label = form.display?.pendingLabel
  if (label === undefined) return {}
  return { pendingLabel: resolveText(label, languages, '', activeLang) }
}

/**
 * The engine words the runtime writes itself — a missing field's reason, a
 * refused submission, the edit link, the in-flight word, the Stop button of a
 * recorder, the refusal of a picked file (`form.file*`) and the name of its remove button and the refusals the
 * server names by slug (`forms.*`) — in the page
 * language, present only where they differ from the English it is written in.
 */
const RUNTIME_STRING_PREFIXES = [
  'form.required',
  'form.rankingUnset',
  'form.matrixUnanswered',
  'form.invalidEmailNamed',
  'form.invalidUrlNamed',
  'form.submissionFailed',
  'form.editAnswers',
  'form.seeResults',
  'form.sending',
  'form.stopRecording',
  'form.file',
  // The button that takes away a file she chose.
  'fileUpload.removeNamed',
  'form.unsavedChange',
  'form.noUnsavedChanges',
  'form.submitted',
  'form.optionsChanged',
  'form.maskRefused',
  'form.aboveMaxNamed',
  'form.belowMinNamed',
  'form.invalidNumberNamed',
  'form.notYetOpen',
  'form.otherEmpty',
  'form.answerCopyNote',
  // A quiz's score and the link to her result page, on the confirmation.
  'form.quizScore',
  'form.quizSeeAnswers',
  // A success page's link declaring an address and no words.
  'form.successContinue',
  'forms.',
  // The dismiss name of the toasts it raises: a page that declares no
  // `page.toasts` has no server-drawn container to carry that name.
  'toast.dismiss',
] as const

/** The runtime's own words for the page language (its `strings` map). */
export const resolveRuntimeStrings = (
  languages: Languages | undefined,
  activeLang: string | undefined
): Readonly<Record<string, string>> | undefined =>
  resolveInterpreterStringOverrides(
    RUNTIME_STRING_PREFIXES,
    resolveDocumentLang(languages, activeLang),
    languages
  )
