/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The one lookup every doorway to a form resolves its name through.
 *
 * A form kept as a draft (`availability.draft: true`) does not exist for a
 * visitor: each doorway that finds no form by this lookup takes the very path
 * an unknown name takes, so its status, headers and body are the unknown
 * name's own and nothing tells a draft apart from a name never declared. The
 * one caller who finds it is a signed-in administrator of the app, previewing
 * it (with a passkey where the app requires one of its administrators); even she does not find it on a doorway that
 * keeps something (a saved draft, an autosave, an edit link), since a preview
 * keeps nothing and an edit link issued while it was live waits, unused, for
 * the form to be published again. A visitor a form's country rule or role
 * expiry refuses finds no form on any doorway.
 */

import { Effect } from 'effect'
import { findFormByName } from '@/application/use-cases/forms/submit-form'
import { isDraftForm } from '@/domain/models/app/forms/form-availability-flow'
import { resolveInterpreterString } from '@/domain/models/app/languages/translation-resolver'
import { logError } from '@/infrastructure/logging/logger'
import { callerAdministers } from '@/presentation/api/runtime/administrator-door'
import { resolveDocumentLang } from '@/presentation/render/forms/form-document-lang'
import { resolveFormSession } from './access-gate'
import { admittedByFormGate } from './form-visitor-gate'
import type { App } from '@/domain/models/app'
import type { Form } from '@/domain/models/app/forms'
import type { Context } from 'hono'

/**
 * What the doorway does with the form: `answer` (draw it, step through it,
 * check a submission) admits an admin's preview; `keep` (store a draft or an
 * autosave, open or save an edit) admits nobody while the form is a draft.
 */
export type FormDoorwayUse = 'answer' | 'keep'

/** The answer of a doorway that finds no form. */
const NO_FORM: Form | undefined = undefined

/**
 * The declared form `name` names, as this caller may reach it: `undefined` for
 * an undeclared name, and for a draft unless the caller is the app's admin on
 * an `answer` doorway. The session is read only when the form is a draft.
 */
export const servedFormOf = (
  c: Context,
  app: Readonly<App>,
  name: string,
  use: FormDoorwayUse = 'answer'
) =>
  Effect.flatMap(declaredFormFor(c, app, name, use), (form) =>
    form === undefined
      ? Effect.succeed(NO_FORM)
      : // A visitor its country rule or role expiry refuses meets no form either.
        Effect.map(admittedByFormGate(c, app, form), (admitted) => (admitted ? form : NO_FORM))
  )

/** The declared form, as a draft hides it: see {@link servedFormOf}. */
const declaredFormFor = (c: Context, app: Readonly<App>, name: string, use: FormDoorwayUse) =>
  Effect.suspend(() => {
    const form = findFormByName(app, name)
    if (form === undefined || !isDraftForm(form)) return Effect.succeed(form)
    // A doorway that keeps something finds no draft, an admin's preview included.
    if (use === 'keep') return Effect.succeed(NO_FORM)
    return Effect.map(
      resolveFormSession(c, app).pipe(
        // A role that cannot be read is no admin: the draft stays hidden (fails closed).
        Effect.tapCause((cause) =>
          Effect.sync(() =>
            logError('[forms] the role of a draft form preview could not be read', cause)
          )
        ),
        Effect.orElseSucceed(() => undefined)
      ),
      (session) =>
        session !== undefined && callerAdministers(c, session.role, app) ? form : undefined
    )
  })

/**
 * A draft as its admin's preview draws it: once sent, the form says its answers
 * passed its checks and were not kept, whatever its own `onSuccess` would do (a
 * redirect or a success page would read as a stored answer). Any other form,
 * unchanged.
 */
export const asDraftPreview = (
  form: Readonly<Form>,
  app: Readonly<App>,
  lang: string | undefined
): Readonly<Form> =>
  isDraftForm(form)
    ? {
        ...form,
        onSuccess: {
          type: 'message',
          message: resolveInterpreterString(
            'form.draftPreviewSent',
            resolveDocumentLang(app.languages, lang),
            app.languages
          ),
        },
      }
    : form
