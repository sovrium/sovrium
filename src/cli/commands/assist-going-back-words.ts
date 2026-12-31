/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What a going back ends on, said to the person in their language: the line it
 * leaves in History, which also tells the window that it is done, and the
 * answer when the change it names is in History no more. In French the person
 * is "tu".
 *
 * Values that could not go back in the records stay in their copy, and the line
 * ends with them and with what to do: that part is never cut, the line quoted
 * before it is. A going back, or a change, that Sovrium did not live to list is
 * listed by the next window, and says that it did not finish.
 */

import { firstLine } from './assist-give-up-words'
import { SEEN_SENTENCES } from './assist-words'
import type { Loss } from './assist-history-losses'
import type { BuilderLocale } from './assist-provider'

/** The longest text a line of History carries, as the channel allows. */
export const LINE_MAX_LENGTH = 500

/** The most of a line the list of what is not back yet takes. */
const LIST_MAX_LENGTH = 240

interface GoingBackEndWords {
  readonly wentBack: string
  readonly notBackYet: string
  readonly onceMore: string
  readonly stoppedOnTheWay: string
  readonly bringAllBack: string
  readonly leftUnfinished: string
  readonly itTook: string
}

const WORDS: Readonly<Record<BuilderLocale, GoingBackEndWords>> = {
  en: {
    wentBack: 'Went back to before: ',
    notBackYet: ' Not back yet: ',
    onceMore: ' Go back to before that change once more to bring them.',
    stoppedOnTheWay: 'Going back stopped on the way: ',
    bringAllBack: ' Go back to before that change once more to bring everything back.',
    leftUnfinished: 'A change was left unfinished.',
    itTook: ' It took ',
  },
  fr: {
    wentBack: 'Retour à avant : ',
    notBackYet: ' Pas encore revenu : ',
    onceMore: ' Reviens encore une fois avant ce changement pour les récupérer.',
    stoppedOnTheWay: 'Retour arrêté en chemin : ',
    bringAllBack: ' Reviens encore une fois avant ce changement pour que tout soit revenu.',
    leftUnfinished: 'Une modification n’est pas allée au bout.',
    itTook: ' Elle a retiré ',
  },
}

/** A line's own words, without what it said was still to come back: that was true of it alone. */
const withoutItsEnd = (text: string): string =>
  Object.values(WORDS)
    .flatMap(({ notBackYet, bringAllBack }) => [notBackYet, bringAllBack])
    .reduce((kept, end) => kept.split(end)[0] ?? kept, text)

/** A line's own words, without when its change shows: the going back takes that change away. */
const withoutWhenItShows = (text: string): string =>
  SEEN_SENTENCES.reduce((kept, sentence) => kept.split(` ${sentence}`)[0] ?? kept, text)

/** What is not back, counted, as much of it as fits. */
const listOf = (pending: readonly Loss[]): string => {
  const list = pending
    .map(({ what, count }) => (count === null ? what : `${String(count)} ${what}`))
    .join(', ')
  return list.length <= LIST_MAX_LENGTH ? list : `${list.slice(0, LIST_MAX_LENGTH - 1).trimEnd()}…`
}

/** The line of a change as another one quotes it. */
const quotedOf = (line: string): string => withoutWhenItShows(withoutItsEnd(firstLine(line)))

/** Words that already end a sentence. */
const ENDED = /[.!?…]$/

/** `said`, cut to leave room for `end`, which is said whole. */
const endingWith = (said: string, end: string): string => {
  // One character is kept for the full stop a line may not have.
  const kept = said.slice(0, LINE_MAX_LENGTH - end.length - 1)
  return ENDED.test(kept) ? `${kept}${end}` : `${kept}.${end}`
}

/** The line of a going back on the change History lists as `line`, with what is `pending`. */
export const wentBackWords = (
  locale: BuilderLocale,
  line: string,
  pending: readonly Loss[]
): string => {
  const { wentBack, notBackYet, onceMore } = WORDS[locale]
  const said = `${wentBack}${quotedOf(line)}`
  return pending.length === 0
    ? said.slice(0, LINE_MAX_LENGTH)
    : endingWith(said, `${notBackYet}${listOf(pending)}.${onceMore}`)
}

/** The line of a going back on the change listed as `line`, which Sovrium ended on the way. */
export const stoppedOnTheWayWords = (locale: BuilderLocale, line: string): string => {
  const { stoppedOnTheWay, bringAllBack } = WORDS[locale]
  return endingWith(`${stoppedOnTheWay}${quotedOf(line)}`, bringAllBack)
}

/**
 * The line of a change that was never listed, with what it `took`: Sovrium ended
 * before, or the app refused it and its files could not be taken back.
 */
export const unfinishedChangeWords = (locale: BuilderLocale, took: readonly Loss[]): string => {
  const { leftUnfinished, itTook } = WORDS[locale]
  const list = listOf(took.filter(({ count }) => count !== 0))
  return list === '' ? leftUnfinished : `${leftUnfinished}${itTook}${list}.`
}

/** The answer to a going back on a change that History does not have. */
export const NOT_IN_HISTORY: Readonly<Record<BuilderLocale, string>> = {
  en: 'That change is no longer in History. Nothing was changed. Open History again and pick another one.',
  fr: 'Ce changement n’est plus dans l’Historique. Rien n’a changé. Rouvre l’Historique et choisis-en un autre.',
}
