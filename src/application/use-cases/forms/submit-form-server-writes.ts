/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Effect } from 'effect'
import { PasswordHasher } from '@/application/ports/services/password-hasher'
import {
  isPasswordAnswered,
  passwordQuestionsOf,
  withPasswordsMasked,
} from '@/domain/models/app/forms/form-password-answer-service'
import { resolveTranslationPattern } from '@/domain/models/app/languages/translation-resolver'
import type { App } from '@/domain/models/app'
import type { Form } from '@/domain/models/app/forms'

/**
 * What the server itself writes when it accepts a submission, beside the
 * answers:
 *
 * - each answered password question (`inputType: password`) hashed with
 *   Argon2id by the process's `PasswordHasher` (19 MiB, two passes, four at
 *   a time) into the
 *   write-only column it writes, the hash alone; from here on every reader
 *   of the answers (the ledger, the automations, the answer copy) gets `***`
 *   in its place, and an unanswered one writes nothing, so an edit leaving it
 *   empty keeps the stored hash;
 * - the form's classification label, resolved in the app's default language
 *   whatever language she answered in, kept on the ledger row and, with
 *   `classification.column`, written into that column of the form's row over
 *   anything the browser sent.
 */
export interface ServerWrites {
  /** The answers as every later step reads them. */
  readonly mapped: Readonly<Record<string, unknown>>
  /** Columns of the form's row the server writes, over any answer. */
  readonly columns: Readonly<Record<string, unknown>>
  /** The classification label the ledger row keeps; absent for an unlabelled form. */
  readonly classification?: string
}

/** The form's classification label in the app's default language, as an answer keeps it. */
export const classificationAtAcceptance = (
  app: Readonly<App>,
  form: Readonly<Form>
): string | undefined => {
  const label = form.classification?.label
  if (label === undefined || app.languages === undefined) return label
  return resolveTranslationPattern(label, app.languages.default, app.languages)
}

/** The hash of each answered password question, under the column it writes. */
export const passwordHashesOf = (form: Readonly<Form>, mapped: Readonly<Record<string, unknown>>) =>
  Effect.forEach(passwordQuestionsOf(form), ({ column }) =>
    Effect.gen(function* () {
      const answer = mapped[column]
      if (!isPasswordAnswered(answer)) return []
      const hasher = yield* PasswordHasher
      const hash = yield* hasher.hash(answer)
      return [[column, hash] as const]
    })
  ).pipe(
    Effect.map((hashes): Readonly<Record<string, string>> => Object.fromEntries(hashes.flat())),
    Effect.withSpan('forms.password-hashes', { attributes: { form: form.name } })
  )

/** The writes the server adds to one accepted submission of `form`. */
export const serverWritesOf = (
  app: Readonly<App>,
  form: Readonly<Form>,
  mapped: Readonly<Record<string, unknown>>
) =>
  Effect.gen(function* () {
    const hashes = yield* passwordHashesOf(form, mapped)
    const classification = classificationAtAcceptance(app, form)
    const column = form.classification?.column
    const writesColumn =
      classification !== undefined && column !== undefined && form.submitTo.table !== undefined
    return {
      mapped: withPasswordsMasked(form, mapped),
      columns: { ...hashes, ...(writesColumn ? { [column]: classification } : {}) },
      ...(classification === undefined ? {} : { classification }),
    } satisfies ServerWrites
  }).pipe(Effect.withSpan('forms.server-writes', { attributes: { form: form.name } }))
