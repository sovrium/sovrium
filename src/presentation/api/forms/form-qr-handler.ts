/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Effect } from 'effect'
import { qrCodeOrigin } from '@/presentation/api/runtime/qr-code-origin'
import { answerNotFound } from '@/presentation/api/runtime/run-effect'
import { evaluateFormAccessForRequest } from './access-gate'
import { servedFormOf } from './draft-form-gate'
import { runFormProgram } from './form-program'
import { formQrCodes } from './form-qr-codes'
import type { App } from '@/domain/models/app'
import type { Context } from 'hono'

/**
 * `GET /forms/:name/qr.svg`: a QR code of the form's address, for printing,
 * drawn once per form and language for the life of the config (`formQrCodes`).
 *
 * It answers as the form's own doorways do: a name nothing declares, a draft
 * (but for its admin's preview), and a form whose access gate turns this
 * caller away (a role, an email domain, or no sign-in) all get the app's own
 * not-found answer, with no sign-in redirect, so the code tells nothing about
 * a form its reader could not open. So does every form of an instance with no
 * address to print (`qrCodeOrigin`: no `BASE_URL`, listening on every
 * address). A form behind its shared password and a closed form draw theirs:
 * the password guards the answers, and a code is printed before a form opens.
 * It writes nothing (no cookie, no visit, no event).
 */
export const formQrCodeHandler = (app: App): ((c: Context) => Promise<Response>) => {
  const codes = formQrCodes(app)
  return (c) =>
    runFormProgram(
      c,
      Effect.gen(function* () {
        const form = yield* servedFormOf(c, app, c.req.param('name') ?? '')
        if (form === undefined) return yield* answerNotFound(c)
        const { decision } = yield* evaluateFormAccessForRequest(c, form, app)
        if (decision.kind !== 'allow' && decision.kind !== 'locked') return yield* answerNotFound(c)
        const origin = yield* qrCodeOrigin
        if (origin === undefined) return yield* answerNotFound(c)
        const svg = codes.codeOf(form, c.req.query('lang'), origin)
        // A declared address fits a symbol; one that does not is no code to print.
        if (!svg.ok) return yield* answerNotFound(c)
        return c.body(svg.value, 200, {
          'Content-Type': 'image/svg+xml; charset=utf-8',
          'Content-Disposition': `inline; filename="${form.name}-qr.svg"`,
          'Cache-Control': 'no-store',
        })
      })
    )
}
