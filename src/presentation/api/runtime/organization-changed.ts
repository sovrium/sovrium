/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The `409` of what is sent from a page drawn in another customer organisation
 * than the one its reader works in now: it says so in the language the page was
 * shown in, names that one and the one the page was drawn in, and nothing ran.
 */

import { Effect } from 'effect'
import { fillPlaceholders } from '@/domain/kernel/format/placeholder-format'
import { organizationChangedResponseSchema } from '@/domain/models/api/auth/organization-surfaces'
import { ApiErrorCode } from '@/domain/models/api/error'
import { resolveInterpreterString } from '@/domain/models/app/languages/translation-resolver'
import { CHOOSE_ORGANIZATION_PATH } from '@/domain/models/app/pages/organization-page-need-service'
import {
  organizationPageAddress,
  wayBackOf,
} from '@/domain/models/app/pages/organization-page-route-service'
import { DRAWN_FOR_HEADER } from '@/presentation/api/middleware/session-mark'
import { errorBody } from './auth-helpers'
import { pageSentFrom, pageWriteLanguage } from './page-write-language'
import { answerFailures, runHandlerEffect, shapedJson } from './run-effect'
import type { App } from '@/domain/models/app'
import type { RequestServices } from '@/infrastructure/logging/request-effect'
import type { Context } from 'hono'

/** The machine word of the refusal, which the page's script reads. */
export const ORGANIZATION_CHANGED = 'organization_changed'

/** The two organisations the refusal names, each `null` when there is none to name. */
type OrganizationsOfPage = Pick<
  typeof organizationChangedResponseSchema.Type,
  'organization' | 'drawnIn'
>

type Band = (typeof organizationChangedResponseSchema.Type)['band']

/** The engine's words in the language the page was shown in, `{organization}` filled in. */
const wordingOf =
  (c: Context, app: App) =>
  (key: string, organization = ''): string =>
    fillPlaceholders(
      resolveInterpreterString(key, pageWriteLanguage(c, app) ?? 'en', app.languages),
      { organization }
    )

/** The page where she chooses, carrying the way back to the one she was on. */
const choosingAddress = (c: Context, app: App): string => {
  const page = pageSentFrom(c)
  return organizationPageAddress(app, CHOOSE_ORGANIZATION_PATH, {
    requestPath: page?.pathname ?? '/',
    callbackURL: wayBackOf(app, page && page.pathname + page.search),
  })
}

/**
 * What the page shows above a form: a way back while there is one, then a way
 * on, which is to start again where she works now or to choose where to work.
 */
const bandFor = (c: Context, app: App, { organization, drawnIn }: OrganizationsOfPage): Band => {
  const say = wordingOf(c, app)
  return {
    title:
      organization === null
        ? say('organizations.stale.none')
        : say('organizations.stale.title', organization.name),
    body: say('organizations.stale.body'),
    ...(drawnIn !== null && { back: say('organizations.stale.back', drawnIn.name) }),
    ...(organization === null
      ? {
          choose: { label: say('organizations.stale.choose'), address: choosingAddress(c, app) },
        }
      : { again: say('organizations.stale.again', organization.name) }),
  }
}

/** The sentence of a change that is not a form: where she works now. */
const sentenceFor = (
  c: Context,
  app: App,
  organization: OrganizationsOfPage['organization']
): string =>
  wordingOf(c, app)(
    organization === null ? 'organization.changed.none' : 'organization.changed',
    organization?.name
  )

const asJson = (c: Context, app: App, message: string, named: OrganizationsOfPage): Response =>
  shapedJson(
    c,
    {
      ...errorBody({ error: ORGANIZATION_CHANGED, message, code: ApiErrorCode.CONFLICT }),
      ...named,
      band: bandFor(c, app, named),
    },
    organizationChangedResponseSchema,
    409
  )

/**
 * Why a page may not go back to the organisation it was drawn in, in the
 * language it was shown in: the same words whether that one closed, no longer
 * counts her or never did. `undefined` for a request no page sent.
 */
export const noWayBackSentence = (c: Context, app: App): string | undefined =>
  c.req.header(DRAWN_FOR_HEADER) === undefined
    ? undefined
    : wordingOf(c, app)('organizations.stale.gone')

/**
 * The refusal, as JSON; or as `page` writes it from its words, for a browser
 * that posted the form itself and shows whatever it is answered. `naming` reads
 * the organisations it names.
 */
export const answerOrganizationChanged = <E>(
  c: Context,
  app: App,
  naming: Effect.Effect<OrganizationsOfPage, E, RequestServices>,
  page?: (words: string) => Promise<Response>
): Promise<Response> =>
  runHandlerEffect(
    c,
    answerFailures(
      c,
      Effect.flatMap(naming, (named) => {
        const words = sentenceFor(c, app, named.organization)
        return page === undefined
          ? Effect.succeed(asJson(c, app, words, named))
          : // effect-promise: total -- a page that cannot be drawn is a defect, and the route's boundary renders it
            Effect.promise(() => page(words))
      })
    )
  )
