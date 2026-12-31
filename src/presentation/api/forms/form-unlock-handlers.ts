/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Effect } from 'effect'
import {
  evaluateFormAccessForRequest,
  formPasswordDoor,
} from '@/presentation/api/forms/access-gate'
import { apiGatewayTimeout } from '@/presentation/api/middleware/request-guards'
import { servedFormOf } from './draft-form-gate'
import { awaitForm, runFormProgram } from './form-program'
import { servedFormLanguage } from './form-served-language'
import { answerPasswordPrompt, answerUnlockAttempt } from './shared-password-door'
import { formNotFound } from './submission-refusals'
import type { ProcessEnvShape } from '@/application/ports/services/process-env'
import type { App } from '@/domain/models/app'
import type { Context, MiddlewareHandler } from 'hono'

/** The query the request carries (`?lang=fr`), or `''`. */
const searchOf = (c: Context): string => new URL(c.req.url).search

/**
 * The prompt of a locked form: it posts to the address it was drawn at, query
 * kept, so a wrong password or a lockout answers there in the language a
 * `?lang` asked for and the address bar keeps the form's address, and the
 * right one returns here.
 */
const formPrompt = (c: Context) => {
  const address = `${c.req.path}${searchOf(c)}`
  return { action: address, returnTo: address }
}

/** The prompt a locked form answers at one of its pages, in the language that page is read in. */
export const answerLockedForm = (
  c: Context,
  app: App,
  prompt: { readonly action: string; readonly returnTo: string } = formPrompt(c)
): Response => answerPasswordPrompt(c, app, { ...prompt, lang: servedFormLanguage(c, app) })

/**
 * What the prompt's posts outside `/api/*` (`/forms/:name`, `form.path`) carry
 * themselves, as every `/api/*` route gets it: its deadline, sized by the
 * server's environment `env`. The per-address ceiling is mounted with the
 * others (`api-ip-ceiling.ts`), and the body limit ahead of every route.
 */
export const unlockPostGuard = (env: ProcessEnvShape): MiddlewareHandler => apiGatewayTimeout(env)

/**
 * A password typed at a form's prompt: `POST /forms/:name`, `POST <form.path>`,
 * and `POST /api/forms/:name/unlock` (the same door, its own address kept for
 * clients posting there). 404 for a form with no password, else the attempt's
 * answer; every road counts against the one limit of that door. `absent` is
 * what a post that reaches no prompt is answered with (a form's own `path`
 * passes it on, as an address nothing declares does); a 404 by default.
 */
export const handlePostUnlock = (
  c: Context,
  app: App,
  name: string | undefined = c.req.param('name'),
  absent?: Response
): Promise<Response> =>
  runFormProgram(
    c,
    Effect.gen(function* () {
      const noPrompt = (): Response => absent ?? formNotFound(c)
      const form = name ? yield* servedFormOf(c, app, name) : undefined
      const door = form === undefined ? undefined : formPasswordDoor(form)
      if (form === undefined || door === undefined) return noPrompt()
      // A caller the role or email-domain gate turns away types at no prompt.
      const { decision } = yield* evaluateFormAccessForRequest(c, form, app)
      if (decision.kind !== 'allow' && decision.kind !== 'locked') return noPrompt()
      const path = c.req.path.startsWith('/api/') ? `/forms/${name}` : c.req.path
      const prompt = { action: `${path}${searchOf(c)}`, lang: servedFormLanguage(c, app) }
      return yield* awaitForm(() =>
        answerUnlockAttempt(c, app, { ...door, ...prompt, fallbackReturn: `/forms/${name}` })
      )
    })
  )
