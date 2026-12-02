/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/** The words a refused page AI request is shown with: a catalogue key and its English. */
export interface RefusalWords {
  readonly key: string
  readonly english: string
}

/** The `code` of a refusal's body, when it carries one. */
const codeOf = (response: Response): Promise<unknown> =>
  response.json().then(
    (body: unknown) =>
      typeof body === 'object' && body !== null
        ? (body as { readonly code?: unknown }).code
        : undefined,
    () => undefined
  )

/**
 * What the summary panel and the drafts dialog say when the route refused
 * them, by the refusal's code: her own allowance, the agent's day, any other
 * `429`, or an assistant that is unavailable. `undefined` for any other
 * failure, which keeps the panel's own sentence.
 */
export const refusalWords = async (
  response: Response,
  prefix: 'aiSummary' | 'aiDrafts'
): Promise<RefusalWords | undefined> => {
  if (response.status === 503) {
    return { key: `${prefix}.unavailable`, english: 'The assistant is unavailable right now.' }
  }
  if (response.status !== 429) return undefined
  const code = await codeOf(response)
  if (code === 'MEMBER_AI_LIMIT') {
    return { key: `${prefix}.limit`, english: 'You have used your AI allowance for now.' }
  }
  if (code === 'AGENT_DAILY_BUDGET') {
    return {
      key: `${prefix}.dayLimit`,
      english: 'This assistant has reached its limit for today. It starts again at midnight UTC.',
    }
  }
  return { key: `${prefix}.busy`, english: 'Too many requests. Try again in a moment.' }
}
