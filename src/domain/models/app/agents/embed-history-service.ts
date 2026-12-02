/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The earlier turns of an embedded agent's widget the model receives: the
 * widget keeps the conversation and sends at most 20 turns, each held to
 * `AI_CHAT_MAX_MESSAGE_LENGTH`; of them the model reads the latest ones whose
 * text fits {@link EMBED_HISTORY_MAX_CHARACTERS} together, the earliest left
 * out without an error.
 */

/** The characters of earlier turns the model receives with a visitor's message, at most. */
export const EMBED_HISTORY_MAX_CHARACTERS = 20_000

/** One earlier turn, as far as the window reads it. */
interface WrittenTurn {
  readonly text: string
}

/** The latest of `turns` (oldest first) whose texts fit `maxCharacters` together, in order. */
export const latestTurnsWithin = <T extends WrittenTurn>(
  turns: readonly T[],
  maxCharacters: number
): readonly T[] => {
  const kept = turns.reduceRight<{
    readonly turns: readonly T[]
    readonly used: number
    readonly full: boolean
  }>(
    (window, turn) =>
      window.full || window.used + turn.text.length > maxCharacters
        ? { ...window, full: true }
        : { turns: [turn, ...window.turns], used: window.used + turn.text.length, full: false },
    { turns: [], used: 0, full: false }
  )
  return kept.turns
}
