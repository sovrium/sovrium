/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The keys removed from an automation (`automations[]`, its trigger, its
 * actions and every node under them) and from the AI agents an automation
 * calls (`agents[]`), and what replaces each: the area the upgrade guide calls
 * "Automations and AI".
 *
 * Each entry is the pattern of the node that held the key (`automations[N]`,
 * `automations[N].actions[M]`, `automations[N].actions[M].props`, `agents[N]`…)
 * and, for each key removed there, the sentence that names its replacement. The
 * decoder refuses the key as excess; this module only supplies the sentence
 * appended to that refusal.
 *
 * A step's `props` node carries no operator in its path, so a message for a
 * key removed from one operator's `props` names that operator and stays true
 * on any other step that never took the key.
 *
 * - `delay/queue` `props.maxQueueSize` was never enforced: a run waits its
 *   `interval` inside itself, and nothing is queued between runs.
 * - An AI step's `provider` was a label the engine never read, and its `model`,
 *   an agent's `model` and an agent's knowledge-retrieval tuning are the
 *   operator's: `AI_PROVIDER`, `AI_MODEL` (`STT_MODEL` for a transcription),
 *   `AI_RAG_MAX_RESULTS` and `AI_RAG_SIMILARITY`.
 * - A `retry`'s `delayMs` and `strategy` gave way to one policy, exponential
 *   backoff with full jitter that waits a busy service's `Retry-After`; a step
 *   that runs in memory takes neither `retry` nor `timeout`, since it cannot
 *   fail transiently.
 * - A classify or extract step no longer takes `temperature` or `maxTokens`:
 *   a structured answer is always asked with temperature 0 and a budget sized
 *   from what it asks for. Only `ai/generate` keeps both.
 * - An email trigger's `limits` keeps only `attachments`: the largest message
 *   and attachment are the operator's (`SOVRIUM_EMAIL_INBOUND_MAX_BYTES`,
 *   `SOVRIUM_EMAIL_INBOUND_ATTACHMENT_MAX_BYTES`), and a sender starts at most
 *   20 runs an hour and an automation 500 a day.
 * - `aiAccess` offered a manual automation to AI clients over MCP: every
 *   automation with a manual trigger is now a tool for exactly the accounts
 *   its trigger admits.
 * - An `instance/health` step's `timeoutMs` is the operator's
 *   `SOVRIUM_INSTANCE_HEALTH_TIMEOUT_MS`.
 */

/** One node shape and the keys removed from it, each with its migration sentence. */
type RemovedOnNode = readonly [node: RegExp, removed: ReadonlyMap<string, string>]

/**
 * The `props` of one step, at any depth of an automation's actions: a step
 * nested under a `path/branch` path or a loop is still a step
 * (`automations[0].actions[1].props.paths[0].actions[0].props`).
 */
const STEP_PROPS_PATH = /^automations\[\d+\]\.(?:.*\.)?actions\[\d+\]\.props$/

/** One agent. */
const AGENT_PATH = /^agents\[\d+\]$/

/** The knowledge memory of one agent. */
const AGENT_KNOWLEDGE_MEMORY_PATH = /^agents\[\d+\]\.memory\.knowledge$/

/**
 * The `retry` of an automation or of one of its steps, at any depth
 * (`automations[0].retry`, `automations[0].actions[1].retry`).
 */
const RETRY_PATH = /^automations\[\d+\](?:\.(?:.*\.)?actions\[\d+\])?\.retry$/

/** One step, at any depth of an automation's actions. */
const STEP_PATH = /^automations\[\d+\]\.(?:.*\.)?actions\[\d+\]$/

/** The steps that run in memory, named the same way in both of their sentences. */
const IN_MEMORY_STEPS =
  'a `date`, `data`, `crypto` or `flow` operator, `filter/continue`, `path/branch` or `automation/return`'

/** One automation. */
const AUTOMATION_PATH = /^automations\[\d+\]$/

/** Keys removed from `automations`, `agents` or a node under either. */
const REMOVED_IN_AUTOMATIONS: readonly RemovedOnNode[] = [
  [
    AUTOMATION_PATH,
    new Map([
      [
        'aiAccess',
        "`aiAccess` has been removed from automations: an AI client connected over MCP now does exactly what its signed-in user can do, so every automation with a manual trigger is a tool for exactly the accounts that may start it by name: its trigger's `requiredRole` (admins when unset), narrowed by `permissions.trigger`. Delete the key, and choose who may start the automation with `requiredRole`.",
      ],
    ]),
  ],
  [
    STEP_PROPS_PATH,
    new Map([
      [
        'maxQueueSize',
        '`maxQueueSize` has been removed from a `delay/queue` step: it was never enforced, since the step waits its `interval` inside one run and queues nothing. Delete the key.',
      ],
      [
        'waitForCompletion',
        '`waitForCompletion` has been removed from an `automation/call` step: it was never read. Choose whether the call waits with `mode` (`sync`, the default, or `async`).',
      ],
      [
        'timeout',
        '`timeout` is not a prop of this step; on an `automation/call` step `props.timeout` has been removed, as it was never read. Bound the step with its step-level `timeout`, written beside `props`.',
      ],
      [
        'provider',
        '`provider` has been removed from AI step `props`: it was a label the engine never read. Every AI step uses the provider the operator sets in `AI_PROVIDER`; delete the key.',
      ],
      [
        'model',
        '`model` has been removed from AI step `props`: every AI step calls the model the operator sets in `AI_MODEL`, and a `transcribe` step the speech model of `STT_MODEL` (or of `STT_MODEL_FAST` / `STT_MODEL_ACCURATE`, the tier its `quality` picks). Delete the key and set the variable on the server.',
      ],
    ]),
  ],
  [
    RETRY_PATH,
    new Map([
      [
        'delayMs',
        '`delayMs` has been removed from `retry`: each retry now waits a random share of one, two, four… up to sixty seconds (exponential backoff with full jitter), or exactly the `Retry-After` a busy service names. Keep `maxAttempts` and delete the key.',
      ],
      [
        'strategy',
        '`strategy` has been removed from `retry`: every retry now follows exponential backoff with full jitter (a random share of one, two, four… up to sixty seconds), or waits the `Retry-After` a busy service names. Keep `maxAttempts` and delete the key.',
      ],
    ]),
  ],
  [
    STEP_PATH,
    new Map([
      [
        'retry',
        `\`retry\` has been removed from the steps that run in memory (${IN_MEMORY_STEPS}): they cannot fail transiently. Delete the key; \`continueOnError\` still applies.`,
      ],
      [
        'timeout',
        `\`timeout\` has been removed from the steps that run in memory (${IN_MEMORY_STEPS}): they wait on nothing. Delete the key; the automation's own \`timeout\` still bounds the run.`,
      ],
    ]),
  ],
  [
    AGENT_PATH,
    new Map([
      [
        'model',
        '`model` has been removed from agents: every agent calls the model the operator sets in `AI_MODEL`. Delete the key and set the variable on the server.',
      ],
    ]),
  ],
  [
    AGENT_KNOWLEDGE_MEMORY_PATH,
    new Map([
      [
        'retrievalLimit',
        "`retrievalLimit` has been removed from an agent's `memory.knowledge`: how many passages an agent retrieves is the operator's `AI_RAG_MAX_RESULTS` (5 when unset), the same for every agent. Delete the key.",
      ],
      [
        'similarityThreshold',
        "`similarityThreshold` has been removed from an agent's `memory.knowledge`: how similar a retrieved passage must be is the operator's `AI_RAG_SIMILARITY` (0.5 when unset), the same for every agent. Delete the key.",
      ],
    ]),
  ],
  [
    STEP_PROPS_PATH,
    new Map([
      [
        'temperature',
        '`temperature` has been removed from classify and extract steps: each is always asked with temperature 0, so the same input gets the same answer. Only an `ai/generate` step takes it; delete the key.',
      ],
      [
        'maxTokens',
        '`maxTokens` has been removed from classify and extract steps: each is given an answer budget sized from what it asks for (64 tokens for a label, 128 plus 64 per property for an extraction). Only an `ai/generate` step takes it; delete the key.',
      ],
    ]),
  ],
  [
    /^automations\[\d+\]\.trigger\.limits$/,
    new Map([
      [
        'messageBytes',
        "`messageBytes` has been removed from an email trigger's `limits`: the largest message accepted is the operator's `SOVRIUM_EMAIL_INBOUND_MAX_BYTES` (10 MiB by default). Delete the key and set the variable on the server.",
      ],
      [
        'attachmentBytes',
        "`attachmentBytes` has been removed from an email trigger's `limits`: the largest attachment stored is the operator's `SOVRIUM_EMAIL_INBOUND_ATTACHMENT_MAX_BYTES` (5 MiB by default). Delete the key and set the variable on the server.",
      ],
      [
        'perSenderPerHour',
        "`perSenderPerHour` has been removed from an email trigger's `limits`: one sender starts at most 20 runs an hour, on every email trigger. Delete the key.",
      ],
      [
        'perDay',
        "`perDay` has been removed from an email trigger's `limits`: an automation starts at most 500 runs a day from mail, counted from midnight UTC. Delete the key.",
      ],
    ]),
  ],
  [
    STEP_PROPS_PATH,
    new Map([
      [
        'timeoutMs',
        "`timeoutMs` has been removed from an `instance/health` step: how long a health probe waits is the operator's `SOVRIUM_INSTANCE_HEALTH_TIMEOUT_MS` (10 seconds by default). Delete the key and set the variable on the server.",
      ],
    ]),
  ],
]

/**
 * The migration message for a key removed from `automations`, or `undefined` when
 * this module has nothing to say about it.
 *
 * @param path - Dotted path of the NODE holding the key, e.g. `automations[0].actions[1].props`.
 * @param key - The property name the author wrote.
 */
export const migrationHintForRemovedAutomationsKey = (
  path: string,
  key: string
): string | undefined =>
  REMOVED_IN_AUTOMATIONS.find(([node, removed]) => node.test(path) && removed.has(key))?.[1].get(
    key
  )

/** Every removed key with its message, for the test that pins each message. @internal */
export const REMOVED_AUTOMATIONS_HINTS: readonly (readonly [key: string, hint: string])[] =
  REMOVED_IN_AUTOMATIONS.flatMap(([, removed]) => [...removed.entries()])
