/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The desktop builder's one-time reminder, as the eval loop applies it.
 *
 * The builder (`assist-turn.ts`) calls its model through `builderModelCall`
 * (`src/application/use-cases/ai/assist-model-call.ts`): when the last answer
 * the model read handed it a ready call and the model replied with words and
 * no call, it is reminded once per request to make that call or say why not.
 *
 * The harness does not restate that rule. It CALLS `builderModelCall` itself,
 * over a stand-in `AiService` whose first answer is the reply the harness's
 * model already gave (words, no call): the product function decides whether
 * to remind, and if it does, the stand-in sees the second request and reads
 * the reminder off it. So the decision, the once-per-request limit (the
 * `Ref`) and the reminder's words are the product's, and the two cannot drift.
 * The harness then sends that reminder to the real model on its own wire.
 *
 * Only what `builderModelCall` reads is handed to it: the last message of the
 * conversation, a tool answer's text when it is one.
 */

import { Effect, Ref, Stream } from 'effect'
import { AiService, type ChatInput, type ChatReply } from '@/application/ports/services/ai-service'
import { builderModelCall } from '@/application/use-cases/ai/assist-model-call'

/** The last message the model read, as the harness keeps it. */
export interface LastMessage {
  readonly role?: unknown
  readonly content?: unknown
}

/** A reply with words and no call: what the harness's model answered. */
const wordsOnly: ChatReply = { content: '', model: 'harness', toolCalls: [] }

/**
 * A stand-in for the model behind `builderModelCall`: it answers every call
 * with words and no call, and keeps the messages of each request it saw.
 */
const standIn = (seen: ChatInput[]): (typeof AiService)['Service'] => ({
  chat: (input) => {
    seen.push(input)
    return Effect.succeed(wordsOnly)
  },
  chatStream: () => Stream.die(new Error('the reminder stand-in streams nothing')),
  embed: () => Effect.die(new Error('the reminder stand-in embeds nothing')),
  embeddingModel: () => 'none',
  isConfigured: () => true,
})

/**
 * The reminder the builder sends after the model answered `last` with words
 * and no call, or `undefined` when it sends none: `last` handed no ready call,
 * or `reminded` already holds (the reminder goes once per request).
 */
export const builderReminder = (
  reminded: Ref.Ref<boolean>,
  last: LastMessage | undefined
): Effect.Effect<string | undefined> =>
  Effect.gen(function* () {
    if (last === undefined) return undefined
    const content = typeof last.content === 'string' ? last.content : ''
    const role = last.role === 'tool' ? 'tool' : last.role === 'user' ? 'user' : 'assistant'
    const seen: ChatInput[] = []
    const call = builderModelCall(reminded)({ messages: [{ role, content }] }).pipe(
      Effect.provideService(AiService, standIn(seen))
    )
    // The stand-in never fails: a failure here is a defect of the harness, not a model's.
    yield* Effect.orDie(call)
    const second = seen[1]
    if (second === undefined) return undefined
    const reminder = second.messages.at(-1)
    return typeof reminder?.content === 'string' ? reminder.content : undefined
  })

/** Makes a fresh once-per-request flag, as `assist-turn.ts` makes one per request. */
export const newRequestFlag: Effect.Effect<Ref.Ref<boolean>> = Ref.make(false)
