/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The plans only the person may allow ([internal ref] D5).
 *
 * A plan that loses data, opens records to anyone, sends records outside the
 * app or goes back to a checkpoint becomes a `confirm` card, drawn from the
 * plan alone: its kind, a sentence the builder writes, the counted losses, the
 * plan's digest and when the card stops accepting a yes. The model never writes the card.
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
import type { BuilderLocale } from './assist-provider'
import type { ChatToolCall } from '@/application/ports/services/ai-service'
import type { EditOperationResult } from '@/domain/models/api/config'

/** What a card asks about. */
export type ConsentKind =
  'data-loss' | 'open-to-anyone' | 'restore' | 'remove-sample-data' | 'send-outside'

/** What a yes carries out. */
export type ConsentSubject =
  | { readonly source: 'call'; readonly call: ChatToolCall }
  | { readonly source: 'restore'; readonly checkpointId: string }
  | { readonly source: 'undo'; readonly changeId: string }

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
 * The kind of a held plan's card, whatever door it came through (a call, going
 * back, an undo). A hold the writer marked as sending records outside the app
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

/** The card sentences of one interface language; in French the person is "tu". */
interface ConfirmPhrases {
  readonly unknown: string
  readonly addsKinds: string
  readonly nothingYet: (what: string) => string
  readonly opens: (n: string, what: string) => string
  readonly restore: (n: string, what: string) => string
  readonly nothingLost: string
  readonly removeSample: (n: string, what: string) => string
  readonly sendOutside: string
  readonly lossOnRestore: (list: string) => string
  readonly loss: (what: string) => string
}

const CONFIRM: Readonly<Record<BuilderLocale, ConfirmPhrases>> = {
  en: {
    unknown: 'an unknown number of',
    addsKinds:
      'Anyone can get in to this app by themselves, so every record added to it later can be seen and changed by anyone. Add it anyway?',
    nothingYet: (what) =>
      `Nothing is recorded yet in ${what}, but every record added later will be open to anyone, signed in or not. Allow it?`,
    opens: (n, what) => `This opens ${n} ${what} to anyone, signed in or not. Allow it?`,
    restore: (n, what) =>
      `Going back puts the app's setup back as it was, and only that: the ${n} ${what} recorded since stay. Go back?`,
    nothingLost:
      'Go back to how your app was before this change? Nothing you added since will be lost.',
    removeSample: (n, what) => `This removes ${n} ${what}. Remove them?`,
    sendOutside:
      'This automation would email details of your records to an address outside your app, each time it runs. It starts only once you say yes.',
    lossOnRestore: (list) =>
      `Going back deletes for good: ${list}. It cannot be undone. Any other records recorded since stay. Go back?`,
    loss: (what) =>
      `This change would delete data: ${what}. It cannot be undone from here. Allow it?`,
  },
  fr: {
    unknown: 'un nombre inconnu de',
    addsKinds:
      'N’importe qui peut entrer dans cette app de lui-même, donc tout ce que tu y ajouteras pourra être vu et modifié par n’importe qui. L’ajouter quand même ?',
    nothingYet: (what) =>
      `Rien n’est encore enregistré dans ${what}, mais tout ce que tu y ajouteras sera ouvert à tout le monde, connecté ou non. L’autoriser ?`,
    opens: (n, what) => `Ceci ouvre ${n} ${what} à tout le monde, connecté ou non. L’autoriser ?`,
    restore: (n, what) =>
      `Revenir en arrière remet l’app telle qu’elle était, sans toucher aux données : les ${n} ${what} enregistrés depuis restent. Revenir en arrière ?`,
    nothingLost:
      'Revenir à ton app telle qu’elle était avant ce changement ? Rien de ce que tu as ajouté depuis ne sera perdu.',
    removeSample: (n, what) => `Ceci supprime ${n} ${what}. Les supprimer ?`,
    sendOutside:
      'Cette automatisation enverrait par e-mail des informations de tes fiches à une adresse hors de ton app, à chaque fois qu’elle tourne. Elle ne démarre qu’une fois que tu as dit oui.',
    lossOnRestore: (list) =>
      `Revenir en arrière supprime définitivement : ${list}. C’est irréversible. Les autres données enregistrées depuis restent. Revenir en arrière ?`,
    loss: (what) =>
      `Ce changement supprimerait des données : ${what}. C’est irréversible depuis ici. L’autoriser ?`,
  },
}

/** How many, in words: a loss that could not be counted makes the whole an unknown number. */
const total = (losses: Losses, phrases: ConfirmPhrases): string =>
  losses.some((loss) => loss.count === null)
    ? phrases.unknown
    : String(losses.reduce((sum, loss) => sum + (loss.count ?? 0), 0))

/** The card's sentence, written from the plan in the window's language. */
const cardText = (
  locale: BuilderLocale,
  kind: ConsentKind,
  losses: Losses,
  subject: ConsentSubject
): string => {
  const phrases = CONFIRM[locale]
  const what = losses.map((loss) => loss.what).join(', ')
  const n = total(losses, phrases)
  switch (kind) {
    case 'open-to-anyone':
      if (addsKinds(subject)) return phrases.addsKinds
      return n === '0' ? phrases.nothingYet(what) : phrases.opens(n, what)
    case 'restore':
      return losses.length === 0 ? phrases.nothingLost : phrases.restore(n, what)
    case 'remove-sample-data':
      return phrases.removeSample(n, what)
    case 'send-outside':
      return phrases.sendOutside
    case 'data-loss':
      return subject.source === 'restore'
        ? phrases.lossOnRestore(
            losses
              .map(
                (loss) =>
                  `${loss.count === null ? phrases.unknown : String(loss.count)} ${loss.what}`
              )
              .join(', ')
          )
        : phrases.loss(what)
  }
}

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
  }) => Readonly<Record<string, unknown>> & { readonly type: 'confirm'; readonly text: string }
  /** The plan a yes allows, spending its token; nothing when the yes does not hold. */
  readonly spend: (
    consent: { readonly planId: string; readonly planHash: string; readonly token: string },
    now: number
  ) => HeldPlan | undefined
  /** Drop plan `planId`, the person having said no: the plan it was, if still held. */
  readonly decline: (planId: string) => HeldPlan | undefined
  /** Drop every plan of request `turnId`: the person stopped it. */
  readonly withdraw: (turnId: string) => void
}

/** A new, empty book, whose cards are written in `locale`. */
export const createConsentBook = (locale: BuilderLocale): ConsentBook => {
  const held = new Map<string, HeldPlan>()
  const spent = new Set<string>()
  return {
    open: ({ turnId, subject, kind, planHash, losses, sendsOutside }) => {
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
        text: cardText(locale, planKind, losses, subject).slice(0, 500),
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
