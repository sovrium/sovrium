/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The longest answer a model call allows, in tokens: what every provider
 * adapter sends with the call, and what the agent's daily budget reserves for
 * its answer before the call starts. One resolver for both, so the figure
 * reserved and the figure sent cannot differ.
 */

/** The answer cap when neither the agent nor the instance (`AI_MAX_TOKENS`) sets one. */
export const DEFAULT_ANSWER_CAP = 4096

/**
 * The cap of a STRUCTURED question on a hosted provider when the instance sets
 * none. Their models may think for thousands of tokens before one label, and a
 * call has two minutes to answer: this is about what the slowest of them writes
 * in that time, so the limit is reached before the clock and the failure can
 * name it.
 */
export const HOSTED_STRUCTURED_ANSWER_CAP = 12_288

/**
 * The cap a call is sent with: the agent's (or the step's) `maxTokens`,
 * otherwise the instance's `AI_MAX_TOKENS`, otherwise {@link DEFAULT_ANSWER_CAP}.
 */
export const resolveAnswerCap = (
  callMaxTokens: number | undefined,
  instanceMaxTokens: number | undefined
): number => callMaxTokens ?? instanceMaxTokens ?? DEFAULT_ANSWER_CAP
