/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Schema } from 'effect'
import { optionalField } from '@/domain/kernel/config-parsing/optional-field'

/**
 * AI agent API contract schemas.
 *
 * These mirror the runtime presenter shapes in `src/presentation/api/agents/`.
 * They back the OpenAPI documentation for the agent route group.
 */

/** Approval lifecycle status. */
export const approvalStatusSchema = Schema.Literals(['pending', 'approved', 'rejected', 'expired'])

/** A serialized AI agent configuration. */
export const serializedAgentSchema = Schema.Struct({
  name: Schema.String,
  role: Schema.String,
  systemPrompt: Schema.String,
  enabled: Schema.Boolean,
  model: optionalField(Schema.String),
  temperature: optionalField(Schema.Finite),
  maxTokens: optionalField(Schema.Finite),
  instructions: optionalField(Schema.Array(Schema.String)),
  approval: optionalField(
    Schema.Struct({
      mode: optionalField(Schema.Literals(['none', 'all', 'selective'])),
      required: optionalField(Schema.Array(Schema.String)),
      timeout: optionalField(Schema.Finite),
      escalation: optionalField(
        Schema.Struct({
          after: Schema.Finite,
          to: Schema.String,
        })
      ),
    })
  ),
  tools: optionalField(
    Schema.Struct({
      tables: Schema.Array(Schema.String),
      actions: Schema.Array(Schema.String),
      browser: optionalField(
        Schema.Struct({
          allowedHosts: Schema.Array(Schema.String).annotate({
            description: 'Hosts the agent may open',
          }),
          sessions: optionalField(
            Schema.Array(Schema.String).annotate({
              description: 'Stored browser sessions the agent may use',
            })
          ),
        })
      ),
    })
  ),
  limits: Schema.Struct({
    maxActionsPerMinute: Schema.Finite,
    maxTokensPerDay: Schema.Finite,
    maxConcurrentTasks: Schema.Finite,
  }),
})

/** The agents the caller may trigger, as `GET /api/agents` lists them. */
export const agentListResponseSchema = Schema.Array(serializedAgentSchema)

/** Where a held call came from: its run, its automation, and the message that started a mail run. */
export const approvalOriginSchema = Schema.Struct({
  kind: Schema.Literals(['mail', 'automation', 'schedule', 'chat', 'execute']).annotate({
    description:
      'What set the agent in motion: a run started from received mail, another automation run, its schedule, a chat turn, or the execute endpoint',
  }),
  runId: optionalField(
    Schema.String.annotate({ description: 'The automation run, when there is one' })
  ),
  automation: optionalField(
    Schema.String.annotate({ description: 'The automation of that run, when there is one' })
  ),
  messageId: optionalField(
    Schema.String.annotate({ description: 'The received message that started a mail run' })
  ),
}).annotate({ identifier: 'AgentApprovalOrigin', description: 'Where a held call came from' })

/** What happened when an approved call ran. */
export const approvalExecutionSchema = Schema.Struct({
  outcome: Schema.Literals(['succeeded', 'failed', 'not-run']).annotate({
    description:
      'succeeded: the call ran and did what it asked. failed: it ran and failed. not-run: it could no longer run (the agent was removed or disabled, or no longer holds the action or the table)',
  }),
  code: optionalField(
    Schema.String.annotate({ description: 'The failure code, when it did not succeed' })
  ),
  message: optionalField(
    Schema.String.annotate({ description: 'Why it did not succeed, in words safe to show' })
  ),
}).annotate({
  identifier: 'AgentApprovalExecution',
  description: 'What happened when the approved call ran, reported after it ran',
})

/** A serialized agent approval request. */
export const serializedApprovalSchema = Schema.Struct({
  approvalId: Schema.String,
  id: Schema.String,
  agent: Schema.String,
  action: Schema.String,
  status: approvalStatusSchema,
  timeout: Schema.Finite,
  actionExecuted: Schema.Boolean,
  executedAs: optionalField(Schema.String),
  escalated: Schema.Boolean,
  escalatedTo: optionalField(Schema.String),
  createdAt: Schema.String,
  expiresAt: Schema.String,
  // Optional until the presenter writes them: the published contract never
  // promises a field the binary does not return.
  arguments: optionalField(
    Schema.Record(Schema.String, Schema.Unknown).annotate({
      description:
        'The arguments of the held call, as the agent wrote them. Shown only to whoever may decide the request.',
    })
  ),
  origin: optionalField(approvalOriginSchema),
  execution: optionalField(approvalExecutionSchema),
})

/** Result of an agent action execution — completed, pending approval, or queued. */
export const executeResultSchema = Schema.Union([
  Schema.Struct({
    status: Schema.Literal('completed'),
    approvalRequired: Schema.Literal(false),
    agent: Schema.String,
  }),
  Schema.Struct({
    status: Schema.Literal('pending_approval'),
    approvalRequired: Schema.Literal(true),
    approvalId: Schema.String,
    agent: Schema.String,
  }),
  Schema.Struct({
    status: Schema.Literal('queued'),
    agent: Schema.String,
    reason: Schema.String,
  }),
])

/** An agent's token usage for the current UTC day. */
export const agentUsageResponseSchema = Schema.Struct({
  tokensUsedToday: Schema.Finite,
  maxTokensPerDay: Schema.Finite,
  day: Schema.String.annotate({ description: 'UTC date (YYYY-MM-DD)' }),
})

/**
 * The signed-in member's own allowance on one agent —
 * `GET /api/agents/{name}/usage/me`, for an agent declaring
 * `limits.perMember`. Answers the caller only; an agent without an allowance
 * per member, or one the caller may not reach, answers 404.
 */
export const agentMemberUsageResponseSchema = Schema.Struct({
  agent: Schema.String.annotate({ description: 'The agent the allowance applies to' }),
  period: Schema.Literals(['day', 'month']).annotate({
    description: 'The period the allowance covers',
  }),
  periodStart: Schema.String.annotate({
    description: 'When the current period began (ISO 8601, UTC)',
  }),
  resetsAt: Schema.String.annotate({
    description: 'When the allowance resets (ISO 8601, UTC)',
  }),
  tokensUsed: Schema.Finite.annotate({
    description: 'Tokens the member spent with the agent in the current period',
  }),
  tokensAllowed: Schema.Finite.annotate({
    description: "The member's allowance for the period: her role's, or the agent's default",
  }),
}).annotate({
  identifier: 'AgentMemberUsage',
  description: "The signed-in member's token allowance on one agent and what she has spent",
})

/** An agent's approval requests. */
export const agentApprovalListResponseSchema = Schema.Struct({
  approvals: Schema.Array(serializedApprovalSchema),
})

/** An agent's declared schedule and its next run. */
export const agentScheduleResponseSchema = Schema.Struct({
  agent: Schema.String,
  cron: Schema.String,
  timezone: Schema.String,
  taskPrompt: Schema.String,
  nextRunAt: Schema.optionalKey(Schema.String),
})

/**
 * API contract for `POST /api/agents/{name}/embed/chat`: one turn of a visitor
 * who is not signed in, talking to an agent embedded on another website
 * (`agents[].embed`).
 *
 * The server stores no conversation for a visitor: the widget keeps the
 * conversation in its own page and sends the turns before this one in
 * `history`. No session is read and none is needed.
 *
 * Refusals use the ordinary error envelope: 404 for an agent that is not
 * embedded, and the same 404 for an embedded agent that is disabled, an
 * instance with no AI provider and a request sent from another site; 415 for a
 * body that is not JSON; 400 for an empty message, a message or a history
 * entry over `AI_CHAT_MAX_MESSAGE_LENGTH`, or more than 20 history entries;
 * 429 with `Retry-After` when the visitor's address has spent
 * `AI_ANON_RATE_LIMIT` turns in the window or the agent's daily budget is spent.
 */

/** One earlier turn of the widget's conversation. */
const embedChatHistoryEntrySchema = Schema.Struct({
  role: Schema.Literals(['visitor', 'agent']).annotate({
    description: 'Who wrote the turn: the visitor, or the agent',
  }),
  text: Schema.String.annotate({
    description:
      'What was written, as plain text, at most AI_CHAT_MAX_MESSAGE_LENGTH characters (10,000 when the instance sets no cap)',
  }).pipe(Schema.check(Schema.isMinLength(1))),
})

/** Request body of `POST /api/agents/{name}/embed/chat`. @public */
export const embedChatRequestSchema = Schema.Struct({
  message: Schema.String.annotate({
    description:
      "The visitor's message, as plain text, at most AI_CHAT_MAX_MESSAGE_LENGTH characters (10,000 when the instance sets no cap)",
  }).pipe(Schema.check(Schema.isMinLength(1))),
  history: optionalField(
    Schema.Array(embedChatHistoryEntrySchema)
      .annotate({
        description:
          'The turns before this one, oldest first, at most 20; the widget sends them since the server keeps no conversation for a visitor',
      })
      .pipe(Schema.check(Schema.isMaxLength(20)))
  ),
})

/** @public */
export type EmbedChatRequest = typeof embedChatRequestSchema.Type

/** Response of `POST /api/agents/{name}/embed/chat` (HTTP 200). @public */
export const embedChatResponseSchema = Schema.Struct({
  reply: Schema.String.annotate({ description: "The agent's answer, as plain text" }),
})

/** @public */
export type EmbedChatResponse = typeof embedChatResponseSchema.Type
