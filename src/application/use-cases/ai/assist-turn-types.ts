/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The shapes of one request of the desktop builder (`assist-turn.ts`): its
 * tools and words, what the person is shown, why it pauses and how it ends.
 */

import type {
  AiProviderFailure,
  ChatMessage,
  ChatToolCall,
  ChatToolDefinition,
} from '@/application/ports/services/ai-service'
import type {
  EditOperationResult,
  OperationDone,
  OperationFound,
  OperationRefused,
} from '@/domain/models/api/config'
import type { Effect } from 'effect'

/** The tools of one window: the window form's operations, and how one is run. */
export interface AssistTools {
  readonly definitions: ReadonlyArray<ChatToolDefinition>
  /** Run the operation a served tool name stands for, in the window's app. */
  readonly run: (
    name: string,
    args: Readonly<Record<string, unknown>>,
    consentedPlanHash?: string | undefined
  ) => Effect.Effect<EditOperationResult>
  /** Whether the served tool only reads (no change card for it). */
  readonly readOnly: (name: string) => boolean
}

/** The sentences the builder writes itself, in the person's language. */
export interface AssistWords {
  /** The step shown while `call` is made. */
  readonly step: (call: ChatToolCall) => string
  /** The change card of a call the operation answered `done`. */
  readonly change: (call: ChatToolCall, result: OperationDone) => string
  /**
   * A sentence of the builder's own for an answer that changed nothing and the
   * person should hear of, refused or found, else none.
   */
  readonly unchanged: (
    call: ChatToolCall,
    result: OperationRefused | OperationFound
  ) => string | undefined
}

/** What the person is shown while a request runs; never a tool name, never markup. */
export type AssistTurnEvent =
  | {
      readonly type: 'progress'
      readonly steps: ReadonlyArray<{
        readonly text: string
        readonly state: 'done' | 'doing' | 'todo'
      }>
    }
  | { readonly type: 'change'; readonly text: string; readonly showPath: string | undefined }
  | { readonly type: 'content'; readonly text: string }

/** A refused answer of an operation. */
export type Refused = Extract<EditOperationResult, { readonly status: 'refused' }>

/**
 * Why a request paused, and what it goes on with (`choices`: the person picks
 * a reading); a give-up ends it instead.
 */
export type AssistPause =
  | { readonly kind: 'stopped'; readonly call: ChatToolCall }
  | { readonly kind: 'choices'; readonly call: ChatToolCall; readonly result: Refused }
  | { readonly kind: 'gave-up'; readonly call: ChatToolCall }
  | {
      readonly kind: 'consent'
      readonly call: ChatToolCall
      readonly result: Extract<EditOperationResult, { readonly status: 'needs-consent' }>
    }

/** How a request ended. */
export type AssistTurnOutcome =
  | { readonly kind: 'done'; readonly changes: ReadonlyArray<string> }
  /** The retries were spent: the request is over, and the caller says what it understood. */
  | { readonly kind: 'gave-up'; readonly changes: ReadonlyArray<string> }
  /**
   * The model did not say its end: no word, its calls used up, or an answer cut
   * at the provider's length limit. The request is over, and the caller says so.
   */
  | { readonly kind: 'unfinished'; readonly changes: ReadonlyArray<string> }
  | {
      readonly kind: 'paused'
      readonly pause: AssistPause
      readonly changes: ReadonlyArray<string>
      /** The conversation up to and including the call the pause holds. */
      readonly messages: ReadonlyArray<ChatMessage>
      readonly malformed: number
    }
  | { readonly kind: 'failed'; readonly error: AiProviderFailure }

/** One request, or the rest of one. */
export interface AssistTurnSpec {
  /** The conversation to go on from, the system prompt and the person's words included. */
  readonly messages: ReadonlyArray<ChatMessage>
  readonly tools: AssistTools
  readonly words: AssistWords
  readonly emit: (event: AssistTurnEvent) => Effect.Effect<void>
  /** Whether the person asked to stop; read before each call is made. */
  readonly stopRequested: Effect.Effect<boolean>
  /** Malformed calls already answered in this request. */
  readonly malformed: number
  /** What the model reads as the answer to `call`, which the request paused on and now goes on from. */
  readonly answerTo: (call: ChatToolCall, content: string) => string
  /** Note that a call made no change: refused, already so, or not one the request may make. */
  readonly unmade: Effect.Effect<void>
  /** An `out-of-reach` answer in the request, kept across its pauses: no write after it. */
  readonly outOfReach: { readonly said: Effect.Effect<boolean>; readonly note: Effect.Effect<void> }
}
