/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The `builder` context: what the desktop builder (`sovrium assist`) sends its
 * model, so a score says what a person in the desktop window gets.
 *
 * Nothing here is retyped from the product (DEC-1981 point 8). The opening
 * messages are `openingMessages` (`src/cli/commands/assist-conversation.ts`),
 * imported and called as the builder calls it: whatever the builder puts in
 * its system message and its person's message, and in what order, this
 * context sends. DEC-1981 point 1 moves the app's description back after the
 * instructions in the system message, closed by "End of what the app holds.",
 * and leaves the person's message exactly their words: the import picks that
 * up the moment it lands, with no change here. The "nothing was changed"
 * sentence is imported too (`NOTHING_CHANGED_WORDS`, `eval-guided.ts`). The
 * reminder is
 * `builderModelCall`'s (`eval-reminder.ts`). Only the step budget is held
 * here, because `assist-turn.ts` does not export it: {@link BUILDER_MAX_STEPS}
 * is pinned to that file's `MAX_STEPS` by a unit test that reads its source.
 *
 * Driven in process rather than over `sovrium assist`'s stdio frames: the
 * frames carry the person's side (cards, consent, the History tab) and no
 * token counts, the verdict needs every call with its answer, and the window's
 * tools are the same operations `--tools operations` serves. What the
 * in-process loop does NOT reproduce of a builder request is listed in
 * `docs/architecture/patterns/model-evals.md` ("The builder context").
 */

import * as Data from 'effect/Data'
import * as Effect from 'effect/Effect'
import { NOTHING_MORE_WORDS, plainText } from '@/application/use-cases/ai/assist-turn'
import { openingMessages } from '@/cli/commands/assist-conversation'
import { redact } from '@/cli/commands/assist-transcript'
import { builderWords } from '@/cli/commands/assist-words'
import { CORE_EDIT_OPERATIONS } from '@/domain/models/api/config/edit-operations'
import { resolveAnswerCap } from '@/domain/models/app/agents/answer-cap-service'
import { parseYamlContent } from '@/domain/models/app/app-content-parsing'
import type { McpToolResult } from './eval-mcp-session'
import type { ContextMode } from './eval-run'
import type { EvalScenario } from './eval-scenario'
import type { ChatMessage, ModelSettings } from './eval-wire'
import type { OperationDone } from '@/domain/models/api/config'

/** Model calls one builder request may make: `MAX_STEPS` in `assist-turn.ts`, pinned by a test. */
export const BUILDER_MAX_STEPS = 12

/**
 * The longest answer one builder model call allows, in tokens: the builder
 * names no limit of its own, so its provider service sends the engine's
 * default (`chosen-provider-ai-service.ts`), read here from the same resolver.
 */
export const BUILDER_ANSWER_LIMIT = resolveAnswerCap(undefined, undefined)

/** The settings a context sends: the builder's add its answer limit, the others send none. */
export const contextSettings = (context: ContextMode, settings: ModelSettings): ModelSettings =>
  context === 'builder' ? { ...settings, answerLimit: BUILDER_ANSWER_LIMIT } : settings

/** The interface language the person reads the builder in: a `-fr` scenario is asked in French. */
export const builderLocaleOf = (scenario: Pick<EvalScenario, 'id'>): 'en' | 'fr' =>
  scenario.id.endsWith('-fr') ? 'fr' : 'en'

/** The app as the builder reads it for its digest: the root file parsed, or nothing. @total */
const appOf = (scenario: Pick<EvalScenario, 'project'>): unknown => {
  const text = scenario.project['app.yaml']
  if (text === undefined) return undefined
  try {
    return parseYamlContent(text, Bun.YAML)
  } catch {
    // effect-swallow: the builder sends no digest for an app it cannot parse, and neither do we
    return undefined
  }
}

/** The messages a builder request on this scenario opens with: a first request, no earlier exchange. */
export const builderOpening = (
  scenario: Pick<EvalScenario, 'id' | 'project' | 'request'>
): ReadonlyArray<ChatMessage> =>
  openingMessages({
    locale: builderLocaleOf(scenario),
    app: appOf(scenario),
    earlier: [],
    text: scenario.request,
  }).map((message) => ({ role: message.role, content: message.content }))

/** The project file could not be read for a follow-up's digest. */
class AppFileUnread extends Data.TaggedError('AppFileUnread')<{ readonly cause: unknown }> {}

/** One call a request made, with its whole answer: what the builder's change cards are read from. */
export interface RequestCall {
  readonly name: string
  readonly args: Readonly<Record<string, unknown>>
  readonly answer: string
}

/** A request that ended, as the person's next message reminds the model of it. */
export interface EndedRequest {
  /** The model's last words. */
  readonly said: string
  /** Every call made in it, the model's and the person's taps. */
  readonly calls: ReadonlyArray<RequestCall>
}

/** `sovrium_<operation>` for a served tool of any form: the name the builder's words read. */
const builderToolName = (name: string): string => {
  const operation = CORE_EDIT_OPERATIONS.find(
    (candidate) => name === candidate.name || name.endsWith(`_${candidate.name}`)
  )
  return operation === undefined ? name : `sovrium_${operation.name}`
}

/**
 * The change cards of a request, one line each, as the builder wrote them
 * (`answerResult` in `assist-turn.ts`: `plainText(words.change(call, result))`
 * for a call that changed the app). Read from the answer the model was given,
 * which is the operation's result as `fitOperationResult` fits it. @total
 */
const cardsOf = (calls: ReadonlyArray<RequestCall>, locale: 'en' | 'fr'): ReadonlyArray<string> => {
  const words = builderWords(locale)
  return calls.flatMap((call) => {
    if (isReadOnlyTool(call.name)) return []
    try {
      const result = JSON.parse(call.answer) as OperationDone
      if (result.status !== 'done' || !Array.isArray(result.changed) || result.changed.length === 0)
        return []
      const card = plainText(
        words.change(
          { id: '', name: builderToolName(call.name), arguments: { ...call.args } },
          result
        )
      )
      return card === '' ? [] : [card]
    } catch {
      // effect-swallow: an answer the words cannot read leaves no card, as no change was shown
      return []
    }
  })
}

/**
 * The person's answer to a question the model asked in words, as the builder
 * receives it (DEC-1982 point 9). The model's words ended the request, so the
 * window sends the answer as a NEW `message` frame: the desktop mints a fresh
 * request id for a message that names none (`builder_send`), and only a reply
 * to the builder's own `question` frame carries `inReplyTo` and the `id` of
 * the request that asked, which goes on (a choice, played by `chooses`).
 * `onMessage` in `assist-session.ts` then opens a fresh request: the system
 * prompt with the app's digest AS IT NOW STANDS, the earlier exchange (the
 * request's words, the model's last words, its change cards), then the
 * answer, on a fresh step budget, reminder and out-of-reach flag. The app is
 * read from the project file; one that cannot be read sends no digest, as the
 * builder sends none.
 */
export const builderFollowUp = (
  scenario: Pick<EvalScenario, 'id' | 'request'>,
  rootFile: string,
  answer: string
) => {
  const locale = builderLocaleOf(scenario)
  return (ended: EndedRequest): Effect.Effect<ReadonlyArray<ChatMessage>> =>
    Effect.tryPromise({
      try: () => Bun.file(rootFile).text(),
      catch: (cause) => new AppFileUnread({ cause }),
    }).pipe(
      Effect.map((text) => appOf({ project: { 'app.yaml': text } })),
      Effect.tapCause(Effect.logWarning),
      // effect-swallow: an app the builder cannot read gets no digest, logged above
      Effect.orElseSucceed(() => undefined),
      Effect.map((app) =>
        openingMessages({
          locale,
          app,
          earlier: [
            {
              person: redact(scenario.request),
              said: ended.said === '' ? undefined : redact(plainText(ended.said)),
              cards: cardsOf(ended.calls, locale),
            },
          ],
          text: answer,
        }).map((message) => ({ role: message.role, content: message.content }))
      )
    )
}

/** The operations that change nothing (`readOnly` in `CORE_EDIT_OPERATIONS`), as the builder reads them. */
const READ_ONLY_OPERATIONS: ReadonlyArray<string> = CORE_EDIT_OPERATIONS.filter(
  (operation) => operation.readOnly
).map((operation) => operation.name)

/**
 * Whether a served tool is a read-only operation: `sovrium_<operation>` (the
 * window's form, the builder's `READ_ONLY` in `assist-tools.ts`) or the same
 * operation under another form's prefix. Any other tool counts as a write, as
 * in the builder, which serves nothing but the operations.
 */
export const isReadOnlyTool = (name: string): boolean =>
  READ_ONLY_OPERATIONS.some((operation) => name === operation || name.endsWith(`_${operation}`))

/** Whether an operation's answer is a refusal for `out-of-reach`. @total */
const isOutOfReach = (text: string): boolean => {
  try {
    const answer: unknown = JSON.parse(text)
    if (typeof answer !== 'object' || answer === null) return false
    const record = answer as Readonly<Record<string, unknown>>
    return record['status'] === 'refused' && record['reason'] === 'out-of-reach'
  } catch {
    // effect-swallow: an answer that is not JSON is no operation's refusal
    return false
  }
}

type CallTool = (
  name: string,
  args: Readonly<Record<string, unknown>>
) => Effect.Effect<McpToolResult, unknown>

/**
 * CLI-ASSIST-066 as the builder applies it (`runCall` and `answerResult` in
 * `assist-turn.ts`): once an operation answers `refused` for `out-of-reach`,
 * every later call that is not read-only is not made and is answered
 * {@link NOTHING_MORE_WORDS}, as a failure. The flag lives for one request:
 * wrap the tool caller afresh for each conversation, as the builder makes a
 * fresh book per request. The operations themselves do not stop (DEC-1977
 * point 7), so the skill context is never wrapped.
 */
export const stopAfterOutOfReach = (callTool: CallTool): CallTool => {
  // One flag per wrapped caller: the request's own, never shared between conversations.
  const request = { outOfReach: false }
  return (name, args) =>
    request.outOfReach && !isReadOnlyTool(name)
      ? Effect.succeed({ text: NOTHING_MORE_WORDS, isError: true })
      : Effect.tap(callTool(name, args), (result) =>
          Effect.sync(() => {
            if (isOutOfReach(result.text)) request.outOfReach = true
          })
        )
}
