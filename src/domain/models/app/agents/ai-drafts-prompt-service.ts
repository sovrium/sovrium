/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What a page's drafts button (`openAiDrafts`) sends to the model: the
 * agent's system prompt, how to shape the drafts (a JSON array of objects
 * keyed by the action's field names, each field's type and options), and the
 * person's own words last. The input built here has no `tools`.
 *
 * Pure.
 */

import type { SummaryAgent, SummaryChatInput } from './view-summary-prompt-service'

/** A field the drafts fill, as the model is told about it. */
export interface DraftedField {
  readonly name: string
  readonly type: string
  readonly options?: readonly string[] | undefined
}

/** One field described for the model: its name, its type, its options. */
const describeField = (field: DraftedField): string =>
  field.options === undefined || field.options.length === 0
    ? `- ${field.name} (${field.type})`
    : `- ${field.name} (${field.type}, one of: ${field.options.join(', ')})`

/** The model call of `count` drafts of records of `tableName`, from the person's `prompt`. */
export const draftsChatInput = (input: {
  readonly agent: SummaryAgent
  readonly tableName: string
  readonly fields: readonly DraftedField[]
  readonly prompt: string
  readonly count: number
}): SummaryChatInput => {
  const { agent, tableName, fields, prompt, count } = input
  const shape = [
    `Write ${String(count)} draft record(s) of the table '${tableName}'.`,
    'Answer with a JSON array only, one object per draft, keyed by these field names:',
    ...fields.map(describeField),
    'Numbers are JSON numbers, checkboxes JSON booleans, dates YYYY-MM-DD. You have no tools and write nothing yourself.',
  ].join('\n')
  return {
    messages: [
      { role: 'system', content: `${agent.systemPrompt}\n\n${shape}` },
      { role: 'user', content: prompt },
    ],
    ...(agent.temperature === undefined ? {} : { temperature: agent.temperature }),
    ...(agent.maxTokens === undefined ? {} : { maxTokens: agent.maxTokens }),
  }
}
