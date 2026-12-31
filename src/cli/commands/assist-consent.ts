/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The plans only the person may allow (ADR-092 D5).
 *
 * A plan that loses data, opens records to anyone, sends records outside the
 * app or goes back to before a change becomes a `confirm` card, drawn from the
 * plan alone: its kind, a sentence the builder writes (`assist-consent-words.ts`),
 * the counted losses, the plan's digest and when the card stops accepting a yes. The model never writes the card.
 *
 * A yes is the `consent` frame the desktop's native side writes from the
 * person's click, with a single-use token. It is spent only when the plan is
 * held, the digest it names is the held plan's, the card has not expired
 * (five minutes) and the token was never spent. A digest that does not match
 * spends nothing and changes nothing. The token itself is kept only as a used
 * one, never written, logged or handed to the model.
 */

import { sendsOutside as markedSendsOutside } from '@/application/ports/services/config-edit-workspace'
import { BUILDER_CONSENT_TTL_MS } from '@/domain/models/api/config/builder-channel'
import {
  cardText,
  goingBackIn,
  lossesIn,
  type ConsentKind,
  type GoingBackWords,
} from './assist-consent-words'
import type { BuilderLocale } from './assist-provider'
import type { ChatToolCall } from '@/application/ports/services/ai-service'
import type { EditOperationResult } from '@/domain/models/api/config'

/** What a yes carries out. */
export type ConsentSubject =
  | { readonly source: 'call'; readonly call: ChatToolCall }
  | { readonly source: 'restore'; readonly checkpointId: string }

/** A plan waiting for the person. */
export interface HeldPlan {
  readonly planId: string
  readonly planHash: string
  readonly turnId: string | undefined
  readonly subject: ConsentSubject
  readonly expiresAt: number
}

type Losses = Extract<EditOperationResult, { status: 'needs-consent' }>['losses']

/** What a held operation asks about: its plan's digest, its losses and the writer's send mark. */
export const heldPlanOf = (result: Extract<EditOperationResult, { status: 'needs-consent' }>) => ({
  planHash: result.planHash,
  losses: result.losses,
  sendsOutside: markedSendsOutside(result),
})

/** The kind of plan a call's consent is about, from its tool. */
const kindOfCall = (call: ChatToolCall): ConsentKind =>
  /_(?:set_access|add_page|add_entities)$/.test(call.name) ? 'open-to-anyone' : 'data-loss'

/**
 * The kind of a held plan's card, whatever door it came through (a call or
 * going back). A hold the writer marked as sending records outside the app
 * is asked about on its own card, any opening it also makes listed with it; the
 * mark is data, never read from the words. Otherwise the door's own kind.
 */
const kindOfPlan = (
  subject: ConsentSubject,
  kind: ConsentKind | undefined,
  sends: boolean
): ConsentKind => {
  if (sends) return 'send-outside'
  if (kind !== undefined) return kind
  return subject.source === 'call' ? kindOfCall(subject.call) : 'restore'
}

/** Whether a call adds kinds of thing: what it opens holds no record yet. */
const addsKinds = (subject: ConsentSubject): boolean =>
  subject.source === 'call' && subject.call.name.endsWith('_add_entities')

/** The person's yes, as its frame carries it. */
export interface YesFrame {
  readonly planId: string
  readonly planHash: string
  readonly token: string
}

/** Why a yes allows nothing: its question is closed, its card expired, or it is no yes to that card. */
export type RefusedYes =
  { readonly why: 'closed' | 'other-plan' } | { readonly why: 'expired'; readonly plan: HeldPlan }

/** The plans of one window. */
export interface ConsentBook {
  /** Hold a plan and answer its card. */
  readonly open: (plan: {
    readonly turnId: string | undefined
    readonly subject: ConsentSubject
    readonly kind?: ConsentKind | undefined
    readonly planHash: string
    readonly losses: Losses
    /** The writer's mark of a held plan that sends records outside the app. */
    readonly sendsOutside?: boolean | undefined
    /** What a going back's card says beside its losses. */
    readonly goingBack?: GoingBackWords | undefined
  }) => Readonly<Record<string, unknown>> & { readonly type: 'confirm'; readonly text: string }
  /** The plan a yes allows, spending its token; nothing when the yes does not hold. */
  readonly spend: (consent: YesFrame, now: number) => HeldPlan | undefined
  /** Why `spend` did not take a yes. */
  readonly whyRefused: (consent: YesFrame, now: number) => RefusedYes
  /** Drop plan `planId`, the person having said no: the plan it was, if still held. */
  readonly decline: (planId: string) => HeldPlan | undefined
  /** Drop every plan of request `turnId`: the person stopped it. */
  readonly withdraw: (turnId: string) => void
}

const refusedYes = (plan: HeldPlan | undefined, yes: YesFrame, now: number): RefusedYes => {
  if (plan === undefined) return { why: 'closed' }
  return plan.planHash === yes.planHash && now > plan.expiresAt
    ? { why: 'expired', plan }
    : { why: 'other-plan' }
}

/** A new, empty book, whose cards are written in `locale`. */
export const createConsentBook = (locale: BuilderLocale): ConsentBook => {
  const held = new Map<string, HeldPlan>()
  const spent = new Set<string>()
  return {
    open: ({ turnId, subject, kind, planHash, losses: read, sendsOutside, goingBack }) => {
      const losses = lossesIn(locale, read)
      const planKind = kindOfPlan(subject, kind, sendsOutside === true)
      const planId = crypto.randomUUID()
      const expiresAt = Date.now() + BUILDER_CONSENT_TTL_MS
      held.set(planId, { planId, planHash, turnId, subject, expiresAt })
      return {
        type: 'confirm',
        ...(turnId === undefined ? {} : { turnId }),
        planId,
        planHash,
        kind: planKind,
        text: cardText(locale, {
          kind: planKind,
          losses,
          addsKinds: addsKinds(subject),
          goingBack:
            goingBackIn(locale, goingBack) ??
            (subject.source === 'restore' ? { later: 0, missing: [] } : undefined),
        }).slice(0, 500),
        losses: losses.map((loss) => ({ what: loss.what.slice(0, 120), count: loss.count })),
        expiresAt: new Date(expiresAt).toISOString().replace(/\.\d{3}Z$/, 'Z'),
      }
    },
    spend: (consent, now) => {
      const plan = held.get(consent.planId)
      if (plan === undefined || plan.planHash !== consent.planHash) return undefined
      if (spent.has(consent.token) || now > plan.expiresAt) return undefined
      spent.add(consent.token)
      held.delete(plan.planId)
      return plan
    },
    whyRefused: (consent, now) => refusedYes(held.get(consent.planId), consent, now),
    decline: (planId) => {
      const plan = held.get(planId)
      held.delete(planId)
      return plan
    },
    withdraw: (turnId) => {
      ;[...held.values()]
        .filter((plan) => plan.turnId === turnId)
        .forEach((plan) => held.delete(plan.planId))
    },
  }
}
