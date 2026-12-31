/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The builder's own end of a request, in the person's language. A give-up, once
 * its retries are spent: what was understood, or what was done, what could not
 * be made, and one request to try. A request its AI left before the end: that
 * it stopped, and what was done. In French the person is "tu".
 */

import { joined } from './assist-change-words'
import type { BuilderLocale } from './assist-provider'

interface GiveUpPhrases {
  /** A request that made no change: what was understood, and that nothing changed. */
  readonly nothing: (request: string) => string
  /** A request that wrote before its retries were spent: what was done, then the rest. */
  readonly partial: (done: string) => string
  /** A request the AI left before its end, having changed nothing. */
  readonly leftUnchanged: string
  /** The same, once it changed something: what was done. */
  readonly left: (done: string) => string
  readonly list: (words: readonly string[]) => string
}

const GIVE_UP: Readonly<Record<BuilderLocale, GiveUpPhrases>> = {
  en: {
    nothing: (request) =>
      `I understood this request: “${request}”. I could not make it with what this app has now, so nothing changed. You can ask for one thing at a time, for example: “Add a list of suppliers”.`,
    partial: (done) =>
      `I made part of this request: ${done}. I could not make the rest with what this app has now. You can ask for one thing at a time, for example: “Add a list of suppliers”.`,
    leftUnchanged:
      'I stopped before the end of this request. Nothing was changed in your app. Send your message again, or ask for one thing at a time.',
    left: (done) =>
      `I stopped before the end of this request. What was done: ${done}. If something is missing, ask only for that.`,
    list: joined('and'),
  },
  fr: {
    nothing: (request) =>
      `J’ai compris ta demande : « ${request} ». Je n’ai pas pu la faire avec ce que ton app contient aujourd’hui : rien n’a changé. Tu peux demander une chose à la fois, par exemple : « Ajoute une liste de fournisseurs ».`,
    partial: (done) =>
      `J’ai fait une partie de ta demande : ${done}. Je n’ai pas pu faire le reste avec ce que ton app contient aujourd’hui. Tu peux demander une chose à la fois, par exemple : « Ajoute une liste de fournisseurs ».`,
    leftUnchanged:
      'Je n’ai pas terminé cette demande. Rien n’a été modifié dans ton app. Renvoie ton message, ou demande une chose à la fois.',
    left: (done) =>
      `Je n’ai pas terminé cette demande. Voici ce qui est fait : ${done}. S’il manque quelque chose, demande seulement ça.`,
    list: joined('et'),
  },
}

/** The first line of a change card: a card of two lines (a word remembered) is quoted by its first. */
export const firstLine = (card: string): string => (card.split('\n')[0] ?? '').trim()

/** The first sentence of a change card, its final full stop removed. */
export const firstSentence = (card: string): string =>
  (firstLine(card).split(/(?<=[.!?])\s+/)[0] ?? '').trim().replace(/\.$/, '')

/** The first sentence of each change card that has one. */
const sentencesOf = (cards: readonly string[]): readonly string[] =>
  cards.map(firstSentence).filter((sentence) => sentence !== '')

/** The end of a request the AI left unsaid: that it stopped before the end, and what `cards` say was done. */
export const unfinishedWords = (locale: BuilderLocale, cards: readonly string[]): string => {
  const phrases = GIVE_UP[locale]
  const done = sentencesOf(cards)
  return done.length === 0 ? phrases.leftUnchanged : phrases.left(phrases.list(done))
}

/**
 * The give-up that ends a request. One that made no change quotes `request`
 * (redacted) to 120 characters and says nothing changed; one that did says
 * what was done, the first sentence of each change card, then that the rest
 * could not be made.
 */
export const giveUpWords = (
  locale: BuilderLocale,
  request: string,
  cards: readonly string[] = []
): string => {
  const phrases = GIVE_UP[locale]
  const done = sentencesOf(cards)
  if (done.length > 0) return phrases.partial(phrases.list(done))
  const said = request.replace(/\s+/g, ' ').trim()
  return phrases.nothing(said.length > 120 ? `${said.slice(0, 120).trimEnd()}…` : said)
}
