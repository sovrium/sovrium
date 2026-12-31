/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The caller's AI footprint, read for the export. Each list is scoped exactly
 * as erasure scopes the same table, and every column is named: `metadata`,
 * tool-call `input`/`output`/`error_message` and the caller's own identifiers
 * are never selected. Timestamps stay dialect-native; ordering is the export's
 * (newest first, ties by id descending; messages oldest first).
 */
export interface AccountAiFootprint {
  readonly conversations: readonly {
    readonly id: string
    readonly sessionId: string | null
    readonly agentName: string | null
    readonly title: string | null
    readonly createdAt: Date
    readonly updatedAt: Date
  }[]
  /** Every message of those conversations; `toolCalls` is the raw stored JSON. */
  readonly messages: readonly {
    readonly id: string
    readonly conversationId: string
    readonly role: string
    readonly content: string
    readonly status: string
    readonly model: string | null
    readonly toolCalls: unknown
    readonly createdAt: Date
  }[]
  readonly facts: readonly {
    readonly id: string
    readonly namespace: string
    readonly agentName: string
    readonly fact: string
    readonly createdAt: Date
  }[]
  /** What the caller spent with each agent, per allowance period. */
  readonly memberUsage: readonly {
    readonly agentName: string
    readonly periodStart: Date
    readonly tokens: number
  }[]
  /** `agentName` is the actor when an agent acted, `null` when the caller did. */
  readonly activity: readonly {
    readonly action: string
    readonly targetTable: string | null
    readonly agentName: string | null
    /** Where the agent ran (`chat`, `automation`, `schedule`), when the feed recorded it. */
    readonly surface: string | null
    readonly createdAt: Date
  }[]
  /** `failed` is `1`/`true` when the call recorded an error (dialect-native). */
  readonly toolCalls: readonly {
    readonly id: string
    readonly toolName: string
    readonly callerRole: string
    readonly transport: string
    readonly sessionId: string | null
    readonly failed: boolean | number
    readonly errorCode: number | null
    readonly latencyMs: number
    readonly createdAt: Date
  }[]
}
