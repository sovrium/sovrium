/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The sentences of the cards only the person may answer
 * (`assist-consent.ts`), written by the builder from the plan, in the window's
 * language; in French the person is "tu".
 */

import { frenchOf, type LossWords } from '@/domain/models/app/edit-operation-loss-words-service'
import type { BuilderLocale } from './assist-provider'
import type { HeldFindings } from './mcp-config-write-hold-findings'

/** What a card asks about. */
export type ConsentKind =
  'data-loss' | 'open-to-anyone' | 'restore' | 'remove-sample-data' | 'send-outside'

/** One counted loss, in business words; `null` when it could not be counted. */
interface CountedLoss extends LossWords {
  readonly count: number | null
  /** Set for values the nearest of which stands in their place. */
  readonly inPart?: true | undefined
}

type Losses = readonly CountedLoss[]

/** What the card of a going back says beside its losses. */
export interface GoingBackWords {
  /** How many later changes go too. */
  readonly later: number
  /** The values the changes gone over took that nothing can bring back whole. */
  readonly missing: Losses
  /** What the app would open, send or do by itself again, on a card about that. */
  readonly found?: HeldFindings | undefined
}

/** `losses` as the window's language names them. */
export const lossesIn = (locale: BuilderLocale, losses: Losses): Losses =>
  locale === 'fr'
    ? losses.map((loss) => ({
        what: frenchOf(loss),
        count: loss.count,
        ...(loss.inPart === true ? { inPart: true } : {}),
      }))
    : losses

/** What a going back says beside its losses, in the window's language. */
export const goingBackIn = (
  locale: BuilderLocale,
  words: GoingBackWords | undefined
): GoingBackWords | undefined =>
  words && {
    later: words.later,
    missing: lossesIn(locale, words.missing),
    found: words.found && {
      sent: lossesIn(locale, words.found.sent),
      run: lossesIn(locale, words.found.run),
      opened: lossesIn(locale, words.found.opened),
    },
  }

/** The card sentences of one interface language. */
interface ConfirmPhrases {
  readonly unknown: string
  readonly addsKinds: string
  readonly nothingYet: (what: string) => string
  readonly opens: (list: string) => string
  readonly allow: string
  readonly removeSample: (n: string, what: string) => string
  readonly sendOutside: string
  readonly loss: (what: string) => string
  readonly emptied: (what: string) => string
  readonly back: {
    readonly question: string
    readonly later: (count: number) => string
    readonly nothingLost: string
    readonly stay: (list: string) => string
    readonly deletes: (list: string) => string
    readonly othersStay: string
    readonly cannotComeBack: (list: string) => string
    readonly go: string
    readonly sends: (what: string) => string
    readonly runs: (what: string) => string
  }
}

const CONFIRM: Readonly<Record<BuilderLocale, ConfirmPhrases>> = {
  en: {
    unknown: 'an unknown number of',
    addsKinds:
      'Anyone can get in to this app by themselves, so every record added to it later can be seen and changed by anyone. Add it anyway?',
    nothingYet: (what) =>
      `Nothing is recorded yet in ${what}, but every record added later will be open to anyone, signed in or not.`,
    opens: (list) => `This opens ${list} to anyone, signed in or not.`,
    allow: 'Allow it?',
    removeSample: (n, what) => `This removes ${n} ${what}. Remove them?`,
    sendOutside:
      'This automation would email details of your records to an address outside your app, each time it runs. It starts only once you say yes.',
    loss: (what) =>
      `This change deletes data: ${what}. Asking again does not bring them back. Allow it?`,
    emptied: (what) => `This change removes ${what}. Allow it?`,
    back: {
      question: 'Go back to how your app was before this change?',
      later: (count) =>
        count === 1
          ? 'The change made after it goes too.'
          : `The ${String(count)} changes made after it go too.`,
      nothingLost: 'No record is lost.',
      stay: (list) =>
        `Going back puts your app back as it was before this change, and does not touch your records. What was recorded since stays: ${list}.`,
      deletes: (list) => `Going back deletes data: ${list}.`,
      othersStay: 'Your records stay.',
      cannotComeBack: (list) => `Values that cannot come back: ${list}.`,
      go: 'Go back?',
      sends: (what) =>
        `This brings back an automation that sends outside your app each time it runs: ${what}.`,
      runs: (what) => `This brings back an automation that acts by itself: ${what}.`,
    },
  },
  fr: {
    unknown: 'un nombre inconnu de',
    addsKinds:
      'N’importe qui peut entrer dans cette app de lui-même, donc tout ce que tu y ajouteras pourra être vu et modifié par n’importe qui. L’ajouter quand même ?',
    nothingYet: (what) =>
      `Rien n’est encore enregistré dans ${what}, mais tout ce que tu y ajouteras sera ouvert à tout le monde, connecté ou non.`,
    opens: (list) => `Ceci ouvre ${list} à tout le monde, connecté ou non.`,
    allow: 'L’autoriser ?',
    removeSample: (n, what) => `Ceci supprime ${n} ${what}. Les supprimer ?`,
    sendOutside:
      'Cette automatisation enverrait par e-mail des informations de tes fiches à une adresse hors de ton app, à chaque fois qu’elle tourne. Elle ne démarre qu’une fois que tu as dit oui.',
    loss: (what) =>
      `Cette modification supprime des données : ${what}. Le redemander ne les fera pas revenir. Autoriser ?`,
    emptied: (what) => `Cette modification retire ${what}. Autoriser ?`,
    back: {
      question: 'Revenir à ton app telle qu’elle était avant ce changement ?',
      later: (count) =>
        count === 1
          ? 'Le changement fait après part aussi.'
          : `Les ${String(count)} changements faits après partent aussi.`,
      nothingLost: 'Aucune fiche n’est perdue.',
      stay: (list) =>
        `Revenir en arrière remet ton app telle qu’elle était avant ce changement, sans toucher à tes fiches. Ce qui a été enregistré depuis reste : ${list}.`,
      deletes: (list) => `Revenir en arrière supprime des données : ${list}.`,
      othersStay: 'Tes fiches restent.',
      cannotComeBack: (list) => `Valeurs qui ne peuvent pas revenir : ${list}.`,
      go: 'Revenir en arrière ?',
      sends: (what) =>
        `Cela remet une automatisation qui envoie hors de ton app à chaque fois qu’elle tourne : ${what}.`,
      runs: (what) => `Cela remet une automatisation qui agit d’elle-même : ${what}.`,
    },
  },
}

const named = (losses: Losses): string => losses.map((loss) => loss.what).join(', ')

/** Each loss with its number, "2 clients, an unknown number of notes". */
const listed = (losses: Losses, phrases: ConfirmPhrases): string =>
  losses
    .map((loss) => `${loss.count === null ? phrases.unknown : String(loss.count)} ${loss.what}`)
    .join(', ')

/** Each loss with its number, or its words alone when it could not be counted. */
const listedOrNamed = (losses: Losses): string =>
  losses.map(({ count, what }) => (count === null ? what : `${String(count)} ${what}`)).join(', ')

/** How many, in words: a loss that could not be counted makes the whole an unknown number. */
const total = (losses: Losses, phrases: ConfirmPhrases): string =>
  losses.some((loss) => loss.count === null)
    ? phrases.unknown
    : String(losses.reduce((sum, loss) => sum + (loss.count ?? 0), 0))

/** What is opened to anyone, without the question: records that exist, or those to come. */
const opening = (opened: Losses, phrases: ConfirmPhrases): string => {
  const n = total(opened, phrases)
  return n === '0' ? phrases.nothingYet(named(opened)) : phrases.opens(`${n} ${named(opened)}`)
}

/** The sentences of a going back between its question or its count, and what it asks. */
const goingBackSentences = (
  phrases: ConfirmPhrases,
  kind: ConsentKind,
  losses: Losses,
  { later, missing, found }: GoingBackWords
): readonly string[] => {
  const { back } = phrases
  const laterToo = later === 0 ? [] : [back.later(later)]
  const lost = missing.length === 0 ? [] : [back.cannotComeBack(listedOrNamed(missing))]
  if (found !== undefined)
    return [
      back.question,
      ...laterToo,
      ...(found.sent.length === 0 ? [] : [back.sends(named(found.sent))]),
      ...(found.run.length === 0 ? [] : [back.runs(named(found.run))]),
      ...(found.opened.length === 0 ? [] : [opening(found.opened, phrases)]),
      ...lost,
      phrases.allow,
    ]
  if (kind === 'data-loss')
    return [back.deletes(listed(losses, phrases)), ...laterToo, back.othersStay, ...lost, back.go]
  // A record whose value comes back in part does lose something.
  const nothingLost = missing.some(({ inPart }) => inPart === true) ? [] : [back.nothingLost]
  return losses.length === 0
    ? [back.question, ...laterToo, ...nothingLost, ...lost]
    : [back.stay(listed(losses, phrases)), ...laterToo, ...lost, back.go]
}

/** The card's sentence, from the plan alone. */
export const cardText = (
  locale: BuilderLocale,
  plan: {
    readonly kind: ConsentKind
    readonly losses: Losses
    /** Whether the call adds kinds of thing: what it opens holds no record yet. */
    readonly addsKinds: boolean
    readonly goingBack?: GoingBackWords | undefined
  }
): string => {
  const phrases = CONFIRM[locale]
  const { kind, losses } = plan
  if (plan.goingBack !== undefined)
    return goingBackSentences(phrases, kind, losses, plan.goingBack).join(' ')
  switch (kind) {
    case 'open-to-anyone':
      return plan.addsKinds ? phrases.addsKinds : `${opening(losses, phrases)} ${phrases.allow}`
    case 'remove-sample-data':
      return phrases.removeSample(total(losses, phrases), named(losses))
    case 'send-outside':
      return phrases.sendOutside
    case 'restore':
    case 'data-loss':
      return losses.every((loss) => loss.count === 0)
        ? phrases.emptied(named(losses))
        : phrases.loss(named(losses))
  }
}
