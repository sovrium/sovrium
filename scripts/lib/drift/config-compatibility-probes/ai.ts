/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/** Probe rows for removals on AI actions, AI fields, `agents[]` and the `aiAccess` offer. */

import { topLevelKey, type Json, type Probe, type ProbeEntry } from './shapes'

/** One manual automation holding one `ai` step with `operator` and `props`. */
const aiStep = (operator: string, props: Json): Json => ({
  automations: [
    {
      name: 'draft-reply',
      trigger: { type: 'manual' },
      actions: [{ name: 'ask', type: 'ai', operator, props }],
    },
  ],
})

/** A table of reviews with one `ai-sentiment` field, `extra` merged into the AI field. */
const aiField = (extra: Json): Json => ({
  tables: [
    {
      id: 1,
      name: 'reviews',
      fields: [
        { id: 1, name: 'body', type: 'long-text' },
        { id: 2, name: 'mood', type: 'ai-sentiment', sourceFields: ['body'], ...extra },
      ],
    },
  ],
})

/** One agent, `extra` merged into it, with the email sign-in an agent needs. */
const agent = (extra: Json): Json => ({
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  agents: [
    { name: 'helper', role: 'member', systemPrompt: 'Answer from the help centre.', ...extra },
  ],
})

/** One agent whose knowledge memory carries `extra`. */
const knowledgeAgent = (extra: Json): Json =>
  agent({ memory: { knowledge: { enabled: true, ...extra } } })

const GENERATE = { prompt: 'Draft a reply to {{trigger.data.message}}' }
const CLASSIFY = { input: '{{trigger.data.message}}', categories: ['billing', 'bug'] }
const EXTRACT = {
  input: '{{trigger.data.message}}',
  schema: { type: 'object', properties: { order: { type: 'string' } } },
}
const TRANSCRIBE = { source: '{{trigger.data.recording}}', bucket: 'recordings' }

/** The probe app's `deals` table, with `extra` merged into its definition. */
const deals = (extra: Json): Json => ({
  tables: [
    {
      id: 1,
      name: 'deals',
      fields: [
        { id: 1, name: 'title', type: 'single-line-text' },
        { id: 2, name: 'due', type: 'date' },
        { id: 3, name: 'stage', type: 'single-select', options: ['Open', 'Won'] },
      ],
      ...extra,
    },
  ],
})

const ADD_DEAL: Json = {
  name: 'add',
  type: 'record',
  operator: 'create',
  props: { table: 'deals', data: { title: 'Probe deal' } },
}

/** A manual automation creating one deal, with `extra` merged into it. */
const addDealAutomation = (extra: Json): Json => ({
  automations: [{ name: 'add-deal', trigger: { type: 'manual' }, actions: [ADD_DEAL], ...extra }],
})

/** An action template creating one deal, with `extra` merged into it. */
const addDealTemplate = (extra: Json): Json => ({
  actions: [{ name: 'add-deal', action: ADD_DEAL, ...extra }],
})

/** `place` without and with an `aiAccess` offer. */
const withAndWithoutAiAccess = (place: (extra: Json) => Json): Probe => ({
  place: 'app',
  valid: place({}),
  refused: place({ aiAccess: { description: 'The deals of the probe app.' } }),
})

export const AI_PROBES: readonly ProbeEntry[] = [
  [
    '`automations[].actions[].props.provider` on an `ai` step',
    [
      topLevelKey(
        aiStep('generate', GENERATE),
        aiStep('generate', { ...GENERATE, provider: 'openai' })
      ),
      topLevelKey(
        aiStep('classify', CLASSIFY),
        aiStep('classify', { ...CLASSIFY, provider: 'ollama' })
      ),
    ],
  ],
  [
    '`automations[].actions[].props.model` on an `ai` step that is not `transcribe`',
    [
      topLevelKey(
        aiStep('generate', GENERATE),
        aiStep('generate', { ...GENERATE, model: 'gpt-4o' })
      ),
      topLevelKey(
        aiStep('classify', CLASSIFY),
        aiStep('classify', { ...CLASSIFY, model: 'llama3' })
      ),
    ],
  ],
  [
    '`automations[].actions[].props.model` on an `ai` `transcribe` step',
    [
      topLevelKey(
        aiStep('transcribe', TRANSCRIBE),
        aiStep('transcribe', { ...TRANSCRIBE, model: 'whisper-large-v3' })
      ),
    ],
  ],
  [
    '`tables[].fields[].model` on an AI field',
    [topLevelKey(aiField({}), aiField({ model: 'gpt-4o' }))],
  ],
  ['`agents[].model`', [topLevelKey(agent({}), agent({ model: 'gpt-4o' }))]],
  [
    '`agents[].memory.knowledge.retrievalLimit`',
    [topLevelKey(knowledgeAgent({}), knowledgeAgent({ retrievalLimit: 3 }))],
  ],
  [
    '`agents[].memory.knowledge.similarityThreshold`',
    [topLevelKey(knowledgeAgent({}), knowledgeAgent({ similarityThreshold: 0.8 }))],
  ],
  // 0.47 → 0.48: a structured answer is asked with temperature 0 and a sized budget (DEC-1627).
  [
    '`props.temperature`, `props.maxTokens` on an `ai` `classify` or `extract` step',
    [
      topLevelKey(
        aiStep('classify', CLASSIFY),
        aiStep('classify', { ...CLASSIFY, temperature: 0.2 })
      ),
      topLevelKey(aiStep('classify', CLASSIFY), aiStep('classify', { ...CLASSIFY, maxTokens: 16 })),
      topLevelKey(aiStep('extract', EXTRACT), aiStep('extract', { ...EXTRACT, temperature: 0 })),
      topLevelKey(aiStep('extract', EXTRACT), aiStep('extract', { ...EXTRACT, maxTokens: 400 })),
    ],
  ],
  [
    '`tables[].fields[].temperature`, `tables[].fields[].maxTokens` on an `ai-categorize`, `ai-extract`, `ai-sentiment`, `ai-tag` or `ai-translate` field',
    [
      topLevelKey(aiField({}), aiField({ temperature: 0.1 })),
      topLevelKey(aiField({}), aiField({ maxTokens: 200 })),
    ],
  ],
  // 0.48 → 0.49: an AI client does what its account can do, so `aiAccess` leaves all three homes (DEC-1741).
  ['`tables[].aiAccess`', [withAndWithoutAiAccess(deals)]],
  ['`automations[].aiAccess`', [withAndWithoutAiAccess(addDealAutomation)]],
  ['`actions[].aiAccess`', [withAndWithoutAiAccess(addDealTemplate)]],
]
