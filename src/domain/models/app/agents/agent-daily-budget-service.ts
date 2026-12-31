/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * An agent's daily token budget (`limits.maxTokensPerDay`): the UTC day its
 * spending is counted in, what one model call reserves of it before it starts,
 * and the sentences a refused call is answered with. The figure itself is
 * stored (`system.ai_agent_daily_usage`), and the database decides whether a
 * reservation fits.
 */

import { DateTime } from 'effect'

/**
 * The whole seconds from `instant` to the next midnight UTC, when the agent's
 * day starts again: at least 1, so a refusal never says "now".
 */
export const secondsUntilNextUtcDay = (instant: Readonly<DateTime.DateTime>): number => {
  const nextDay = DateTime.startOf(DateTime.add(DateTime.toUtc(instant), { days: 1 }), 'day')
  const millis = DateTime.toEpochMillis(nextDay) - DateTime.toEpochMillis(instant)
  return Math.max(1, Math.ceil(millis / 1000))
}

/**
 * The UTC calendar day (`YYYY-MM-DD`) an instant counts in. Deliberately not
 * the operator's time zone: the budget resets at midnight UTC.
 */
export const agentBudgetDay = (instant: Readonly<DateTime.DateTime>): string =>
  DateTime.formatIsoDateUtc(instant)

/** What one image a call sends is counted, in tokens. */
export const IMAGE_ESTIMATE_TOKENS = 1600

/** How much of the attached files one call may quote, in characters. */
export interface QuotableFileCharacters {
  /** At most this much of any one file (`AI_CHAT_MAX_FILE_CHARS`). */
  readonly perFile: number
  /** At most this much of all the files one call carries, together (`AI_CHAT_MAX_TURN_FILE_CHARS`). */
  readonly perTurn: number
}

/** The file bounds when the operator sets none. */
export const DEFAULT_QUOTABLE_FILE_CHARACTERS: QuotableFileCharacters = {
  perFile: 20_000,
  perTurn: 50_000,
}

/** What a model call sends, as the estimate counts it. */
export interface CallSent {
  /** Characters of its messages' text and of the tool definitions it offers, serialised. */
  readonly characters: number
  /** The files it attaches. */
  readonly files: number
  /** The images it attaches. */
  readonly images: number
}

/** The characters a call's files may quote: each file's bound, all of them together at most the call's. */
export const quotableFileCharacters = (files: number, bounds: QuotableFileCharacters): number =>
  Math.min(Math.max(0, files) * bounds.perFile, bounds.perTurn)

/**
 * What a model call reserves of the day before it starts: one token per four
 * characters of everything it sends (its messages, the definitions of the
 * tools it offers, what it may quote of each attached file), rounded up once
 * over the whole, {@link IMAGE_ESTIMATE_TOKENS} per image, plus the longest
 * answer the call allows (its answer cap).
 */
export const callEstimate = (
  sent: CallSent,
  bounds: { readonly files: QuotableFileCharacters; readonly answerCap: number }
): number =>
  Math.ceil((Math.max(0, sent.characters) + quotableFileCharacters(sent.files, bounds.files)) / 4) +
  Math.max(0, sent.images) * IMAGE_ESTIMATE_TOKENS +
  bounds.answerCap

/**
 * Why a model call of an agent was refused before the model was asked: the
 * agent is disabled (`enabled: false`), or its day cannot hold the call, or
 * cannot be read.
 */
export type AgentCallRefusalReason = 'disabled' | 'budget-exhausted' | 'budget-unreadable'

/** The sentence a refused call is answered with. */
export const agentCallRefusalSentence = (
  agentName: string,
  reason: AgentCallRefusalReason
): string => {
  if (reason === 'disabled') return `Agent '${agentName}' is disabled and cannot execute actions.`
  return reason === 'budget-exhausted'
    ? `Daily token budget exhausted for agent '${agentName}'.`
    : "The agent's daily token budget could not be read, so the agent was not asked. Try again in a moment."
}
