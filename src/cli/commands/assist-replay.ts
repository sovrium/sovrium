/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The app's previous conversation, read back from its own transcript when its
 * window opens again (the transcript's folder is the app's, named by the
 * desktop in `hello`, so another app's lines are never read).
 *
 * - **For the panel** (`conversation { entries }`): the person's messages, the
 *   builder's final words for each (its last words or question), and the
 *   change cards, each with its time, oldest first, the newest
 *   {@link BUILDER_CONVERSATION_MAX_ENTRIES} kept within
 *   {@link BUILDER_CONVERSATION_MAX_BYTES}. Nothing else a line holds: no
 *   call, plan, step, error, consent or AI.
 * - **For the model**: the same exchanges, each with where the AI that gave
 *   its final words answers, so an exchange is sent only to that same AI; an
 *   exchange whose words carry no such place is never sent.
 *
 * Every text was redacted when it was stored.
 */

import {
  BUILDER_CONVERSATION_MAX_BYTES,
  BUILDER_CONVERSATION_MAX_ENTRIES,
} from '@/domain/models/api/config/builder-channel'
import type { Exchange } from './assist-conversation'
import type { StoredLine } from './assist-transcript'

/** One entry the panel shows. */
export interface ConversationEntry {
  readonly at: string
  readonly kind: 'message' | 'answer' | 'change'
  readonly text: string
  /** A change's page, as its live card named it. */
  readonly show?: { readonly path: string }
  /** A change's checkpoint made before its request, while it is kept. */
  readonly checkpointId?: string
}

/** The longest text an entry carries, as the channel allows. */
const ENTRY_MAX_LENGTH = 8000

/** The builder's words a request ends on: its last words, or the question it asked. */
const ANSWER_TYPES: ReadonlySet<string> = new Set(['content', 'question'])

const hasText = (line: StoredLine): line is StoredLine & { readonly text: string } =>
  typeof line.text === 'string' && line.text.trim().length > 0

/** The last line of the builder's words for each request, by its turn. */
const finalAnswers = (lines: readonly StoredLine[]): ReadonlySet<StoredLine> =>
  new Set(
    [
      ...new Map(
        lines
          .filter((line) => ANSWER_TYPES.has(line.type) && hasText(line))
          .map((line) => [line.turnId ?? line.at, line] as const)
      ).values(),
    ].filter((line) => line.turnId !== undefined)
  )

const kindOf = (
  line: StoredLine,
  finals: ReadonlySet<StoredLine>
): ConversationEntry['kind'] | undefined => {
  if (line.type === 'message') return 'message'
  if (line.type === 'change') return 'change'
  return finals.has(line) ? 'answer' : undefined
}

const bytesOf = (entries: readonly ConversationEntry[]): number =>
  new TextEncoder().encode(JSON.stringify(entries)).length

/** The newest entries within both limits, in their order. */
const newestWithin = (entries: readonly ConversationEntry[]): readonly ConversationEntry[] => {
  const newest = entries.slice(-BUILDER_CONVERSATION_MAX_ENTRIES)
  const firstKept = newest.findIndex(
    (_, index) => bytesOf(newest.slice(index)) <= BUILDER_CONVERSATION_MAX_BYTES
  )
  return firstKept === -1 ? [] : newest.slice(firstKept)
}

/** What a change entry names beside its text: its page, and its checkpoint while `keeps` it. */
const changeHandles = (line: StoredLine, keeps: (checkpointId: string) => boolean) => ({
  ...(typeof line.show === 'string' ? { show: { path: line.show } } : {}),
  ...(typeof line.checkpointId === 'string' && keeps(line.checkpointId)
    ? { checkpointId: line.checkpointId }
    : {}),
})

/** What the panel shows of the app's previous conversation, oldest first. */
export const conversationEntries = (
  lines: readonly StoredLine[],
  keeps: (checkpointId: string) => boolean = () => false
): readonly ConversationEntry[] => {
  const finals = finalAnswers(lines)
  return newestWithin(
    lines.filter(hasText).flatMap((line) => {
      const kind = kindOf(line, finals)
      if (kind === undefined) return []
      const entry = { at: line.at, kind, text: line.text.slice(0, ENTRY_MAX_LENGTH) }
      return [kind === 'change' ? { ...entry, ...changeHandles(line, keeps) } : entry]
    })
  )
}

/** One exchange of the previous conversation, with where the AI that gave its final words answers. */
export interface ReplayedExchange extends Exchange {
  /** Where the AI that gave its final words answers; none when they carry no place. */
  readonly place: string | undefined
}

/** The previous conversation as the model may be reminded of it. */
export interface Replay {
  readonly exchanges: readonly ReplayedExchange[]
}

/** The exchanges of the previous conversation, oldest first, each with where its final words came from. */
export const replayOf = (lines: readonly StoredLine[]): Replay => {
  const finals = finalAnswers(lines)
  const turns = [
    ...new Set(lines.filter((line) => line.type === 'message').map((line) => line.turnId)),
  ].filter((turnId): turnId is string => turnId !== undefined)
  const exchanges = turns.flatMap((turnId) => {
    const own = lines.filter((line) => line.turnId === turnId && hasText(line))
    const person = own.find((line) => line.type === 'message')?.text
    if (person === undefined) return []
    const final = own.find((line) => finals.has(line))
    return [
      {
        person,
        said: final?.text,
        cards: own.filter((line) => line.type === 'change').flatMap((line) => line.text ?? []),
        place: final?.place,
      },
    ]
  })
  return { exchanges }
}

/**
 * The exchanges the AI at `place` may be reminded of: those whose own final
 * words it gave. One answered elsewhere, or whose words carry no place, is
 * shown to the person and never sent.
 */
export const exchangesAnsweredBy = (
  replay: Replay,
  place: string | undefined
): readonly Exchange[] =>
  place === undefined
    ? []
    : replay.exchanges
        .filter((exchange) => exchange.place === place)
        .map(({ person, said, cards }) => ({ person, said, cards }))
