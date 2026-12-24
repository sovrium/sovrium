/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The words of a held write (`mcp-config-write-hold.ts`), as a model and a
 * card read them, within the answer's 500 bytes: what the change's
 * automations would send outside, delete, change in bulk or shut out when
 * they run, then what it would open to anyone.
 *
 * A whole file that adds or changes what runs by itself names each automation
 * and reusable action added or changed first, then what was found of what it
 * does. It says that nothing leaves the app only when nothing can, says nothing
 * of it when that cannot be told, and still asks.
 */

import { NOTHING_WRITTEN } from '@/domain/models/app/edit-operation-consent-words-service'
import type { OutsideSend } from '@/domain/models/app/automations/outside-sending-service'
import type { RunEffect } from '@/domain/models/app/automations/run-deletion-service'

/** A counted loss, as a card and a model read it. */
export interface HeldLoss {
  readonly what: string
  readonly count: number | null
}

/** An outside send, counted, with the words its summary reads. */
export interface CountedSend extends HeldLoss {
  readonly way: OutsideSend['way']
  /** Where it goes outside the app, as named. */
  readonly places: readonly string[]
  readonly label: string
  /** The details it carries, as the person names them. */
  readonly details: readonly string[]
  /** The type of the step that sends. */
  readonly step: string
  /** Set when its words are the same at every run: it carries no record to count. */
  readonly fixed?: boolean | undefined
}

/** A deletion, a change in bulk or a shutting out, counted where it can be. */
export interface CountedRun extends HeldLoss {
  readonly does: RunEffect
  readonly label: string
  /** Whether it reaches records of a table, which a count speaks of. */
  readonly records: boolean
}

/** An automation or a reusable action a whole file adds or changes. */
export interface ChangedRunner {
  readonly name: string
  readonly added: boolean
}

/** What a whole file adds or changes of what runs by itself. */
export interface ChangedRunners {
  readonly automations: readonly ChangedRunner[]
  readonly reusableActions: readonly ChangedRunner[]
}

const MAX_BYTES = 500

/** The longest text of the file a card shows, in characters. */
const MAX_SHOWN = 48

/** A text of the file on one line, without control characters, cut short. */
export const plainText = (text: string, max = MAX_SHOWN): string => {
  // eslint-disable-next-line no-control-regex -- every control character goes, line breaks first
  const flat = text.replace(/[\u0000-\u001F\u007F\u2028\u2029]+/g, ' ').replace(/\s+/g, ' ')
  const trimmed = flat.trim()
  return trimmed.length > max ? `${trimmed.slice(0, max - 1).trimEnd()}…` : trimmed
}

/** A text of the file, plain and quoted. */
export const quoted = (text: string, max = MAX_SHOWN): string =>
  `"${plainText(text, max).replaceAll('"', "'")}"`

const bytesOf = (text: string): number => new TextEncoder().encode(text).length

/** How each way of sending reads in a summary. */
const SEND_VERBS: Readonly<Record<OutsideSend['way'], string>> = {
  email: 'email',
  text: 'text',
  web: 'send',
  step: 'pass',
}

const nowOf = (count: number | null): string =>
  count === null ? 'an unknown number' : String(count)

const article = (word: string): string => (/^[aeiou]/i.test(word) ? 'an' : 'a')

/** The words a model reads for one thing an automation would delete, change or shut out. */
const runSentence = ({ does, label, count, records }: CountedRun): string => {
  if (does === 'ban') return `An automation would ${label} each time it runs.`
  if (does === 'change')
    return records
      ? `An automation would change ${label} in bulk each time it runs: ${nowOf(count)} recorded now would be changed.`
      : `An automation would change ${label} in bulk each time it runs.`
  return records
    ? `An automation would delete ${label} each time it runs: ${nowOf(count)} recorded now would be deleted.`
    : `An automation would delete ${label} each time it runs.`
}

/** How a loss names a send: the records that leave, or the fixed message or request. */
export const sentWhat = (send: Pick<CountedSend, 'fixed' | 'way' | 'label' | 'places'>): string => {
  const fixed = send.way === 'web' ? 'the same request' : 'the same message'
  return `${send.fixed === true ? fixed : send.label} sent to ${send.places.join(', ')}`
}

/** The words a model reads for what an automation would send outside the app. */
const sendSentence = (send: CountedSend): string => {
  if (send.fixed === true) {
    const to = send.places.map((place) => plainText(place, 60)).join(', ')
    return `An automation would send ${send.way === 'web' ? 'a request' : `${article(send.way)} ${send.way}`} to ${to}, outside the app, each time it runs.`
  }
  const details = send.details.map((detail) => plainText(detail))
  const carried = details.length === 0 ? '' : ` (${details.join(', ')})`
  const through = send.way === 'step' ? ` through ${article(send.step)} ${send.step} step` : ''
  const places = send.places.map((place) => plainText(place, 60)).join(', ')
  return `An automation would ${SEND_VERBS[send.way]} ${plainText(send.label)}${carried} to ${places}${through}, outside the app: ${nowOf(send.count)} recorded now, and each one it reaches later.`
}

const howMany = (losses: readonly HeldLoss[]): string =>
  losses.some((loss) => loss.count === null)
    ? 'an unknown number of'
    : String(losses.reduce((sum, loss) => sum + (loss.count ?? 0), 0))

/** The sentence of an opening, without what follows it. */
const openingSentence = (losses: readonly HeldLoss[]): string => {
  const what = losses.map((loss) => loss.what).join(', ')
  return howMany(losses) === '0'
    ? `Nothing is recorded yet in ${what}, but every record added later would be open to anyone, signed in or not.`
    : `This would open ${howMany(losses)} ${what} to anyone, signed in or not.`
}

/** The words a model reads for an opening it may not make. */
export const heldSummary = (losses: readonly HeldLoss[]): string =>
  `${openingSentence(losses)} ${NOTHING_WRITTEN}`.slice(0, MAX_BYTES)

/** The summary of a held write: what would be sent outside first, then deleted, then what would open. */
export const heldWords = (
  sends: readonly CountedSend[],
  runs: readonly CountedRun[],
  opened: readonly HeldLoss[]
): string => {
  if (sends.length === 0 && runs.length === 0) return heldSummary(opened)
  const openings = opened.length === 0 ? '' : ` ${openingSentence(opened)}`
  const found = [...sends.map(sendSentence), ...runs.map(runSentence)].join(' ')
  return `${found}${openings} ${NOTHING_WRITTEN}`.slice(0, MAX_BYTES)
}

/** At most three names, each cut short, and how many more. */
const namesOf = (runners: readonly ChangedRunner[]): string => {
  const shown = runners.slice(0, 3).map(({ name }) => quoted(name))
  const more = runners.length > 3 ? ` and ${String(runners.length - 3)} more` : ''
  return `${shown.join(', ')}${more}`
}

/** "Automations added: a, b." */
const namedSentence = (noun: string, runners: readonly ChangedRunner[], verb: string): string =>
  runners.length === 0
    ? ''
    : `${noun}${runners.length > 1 ? 's' : ''} ${verb}: ${namesOf(runners)}.`

/** The sentences naming what a whole file adds or changes of what runs by itself. */
const runnerSentences = (runners: ChangedRunners): readonly string[] =>
  [
    namedSentence(
      'Automation',
      runners.automations.filter((runner) => runner.added),
      'added'
    ),
    namedSentence(
      'Automation',
      runners.automations.filter((runner) => !runner.added),
      'changed'
    ),
    namedSentence(
      'Reusable action',
      runners.reusableActions.filter((runner) => runner.added),
      'added'
    ),
    namedSentence(
      'Reusable action',
      runners.reusableActions.filter((runner) => !runner.added),
      'changed'
    ),
  ].filter((sentence) => sentence !== '')

/**
 * The card of a whole file changing what runs or sends by itself: what was
 * found first (what its automations would send outside, delete, change or
 * shut out, then what its other places would reach, start, turn on or stop,
 * or that nothing was found to leave the app, only where nothing can), then
 * what it would open to anyone, then the names of what changed. A sentence that does not fit is
 * left out, its count still in the losses, so what was found is kept ahead
 * of the names; the last sentence always fits.
 */
export const changesCard = (
  runners: ChangedRunners,
  found: {
    readonly sends: readonly CountedSend[]
    readonly runs: readonly CountedRun[]
    readonly opened: readonly HeldLoss[]
    /** What the places other than automations were found to do, and their names. */
    readonly places: readonly string[]
    readonly names: readonly string[]
    /** Whether nothing of the change can leave the app; false when it cannot be told. */
    readonly staysInside: boolean
  }
): string => {
  const reading = [
    ...found.sends.map(sendSentence),
    ...found.runs.map(runSentence),
    ...found.places,
  ]
  const said =
    reading.length === 0 && found.staysInside
      ? ['Nothing it does was found to leave the app.']
      : reading
  const ordered = [
    ...said,
    ...(found.opened.length > 0 ? [openingSentence(found.opened)] : []),
    ...runnerSentences(runners),
    ...found.names,
  ]
  const kept = ordered.reduce(
    (text, sentence) =>
      bytesOf(`${text} ${sentence} ${NOTHING_WRITTEN}`.trim()) <= MAX_BYTES
        ? `${text} ${sentence}`.trim()
        : text,
    ''
  )
  return `${kept} ${NOTHING_WRITTEN}`.trim()
}
