/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { APPROVAL_EMAIL_PATH } from '@/application/use-cases/automations/approval-email'
import { decodeSegment } from '@/domain/kernel/url/parse-url'
import { carriesToken, emailRelayOf } from './inbound-email-handler'
import { findWebhookAutomation } from './webhook-handler'
import { allowedMethodsFor, isMethod } from './webhook-methods'
import type {
  ScreenedAdmission,
  ScreenedAdmissionVerdict,
} from '@/application/ports/contracts/screened-admission'
import type { App } from '@/domain/models/app'
import type { Context } from 'hono'

const WEBHOOK_PATH = /^\/api\/automations\/([^/]+)\/webhook$/
const RELAY_PATH = /^\/api\/automations\/([^/]+)\/email$/

/** Nothing is read ahead of the line: a pause lives in the database, so none is known here. */
const NO_PAUSES: ReadonlySet<string> = new Set()

/** Ranked like a request carrying no credential: with page loads, and never a write. */
const UNDECLARED: ScreenedAdmissionVerdict = { _tag: 'ranked', place: 'page-load', write: false }

/** The automation name a path segment spells, decoded as the route decodes it. */
const nameOf = (segment: string | undefined): string | undefined =>
  segment === undefined ? undefined : decodeSegment(segment)

/**
 * A webhook call the app declares: an automation of that name, not switched
 * off, whose webhook entry answers at this path and accepts this method. A
 * paused one is declared too: its pause is stored, and admission reads nothing.
 */
const declaresWebhook = (app: App, c: Context, name: string | undefined): boolean => {
  const trigger = name === undefined ? undefined : findWebhookAutomation(app, name, NO_PAUSES)
  const method = c.req.method.toUpperCase()
  return trigger !== undefined && isMethod(method) && allowedMethodsFor(trigger).includes(method)
}

/**
 * A relay hand-over the app declares: an enabled automation of that name with
 * a relay email trigger, carrying that relay's own token, compared as the
 * relay's door compares it.
 */
const declaresRelay = (app: App, c: Context, name: string | undefined): boolean => {
  const relay = emailRelayOf(app, name)
  return relay !== undefined && carriesToken(c, app, relay.trigger)
}

/** Whether `c` is a hand-over at a relay's address (the approval links' path is not one). */
const isRelayCall = (c: Context): boolean =>
  c.req.method.toUpperCase() === 'POST' &&
  c.req.path !== APPROVAL_EMAIL_PATH &&
  RELAY_PATH.test(c.req.path)

/** The standing of a request {@link automationAdmissionScreenFor} matches. */
const verdictOf = (app: App, c: Context): ScreenedAdmissionVerdict => {
  const webhook = WEBHOOK_PATH.exec(c.req.path)
  if (webhook !== null) {
    return declaresWebhook(app, c, nameOf(webhook[1]))
      ? { _tag: 'ranked', place: 'export', write: true }
      : UNDECLARED
  }
  return declaresRelay(app, c, nameOf(RELAY_PATH.exec(c.req.path)?.[1]))
    ? { _tag: 'ranked', place: 'own-action', write: true }
    : UNDECLARED
}

/**
 * Where an automation's webhook call or a mail relay's hand-over waits in the
 * instance's admission line. Each is the only delivery of what it brings, so
 * it keeps a write's place, never given up to a newcomer, but only when the
 * app declares it: decided in memory from the configuration, reading no
 * database. A webhook keeps the class of the work nobody watches; a relay the
 * reader's own action. Anything else at those addresses (an unknown name, a
 * switched-off automation, a method the webhook does not accept, an
 * automation with no relay, a wrong or missing relay token) ranks as a
 * request with no credential. What each is answered is the handler's, unchanged.
 */
export const automationAdmissionScreenFor = (app: App): ScreenedAdmission<Context> => ({
  matches: (c) => WEBHOOK_PATH.test(c.req.path) || isRelayCall(c),
  screen: (c) => Promise.resolve(verdictOf(app, c)),
})
