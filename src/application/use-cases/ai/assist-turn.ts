/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * One request of the desktop builder (`sovrium assist`), run on the ONE agent
 * runtime (`runAgentTurn`, ADR-046 D2): one model call per step, tool calls
 * resolved one at a time and uninterruptible once started, so a stop lands at
 * a step boundary and never leaves half a write. No second loop is written
 * here: the builder brings its tools (the window form's operations), its
 * reading of a refused or malformed call, and its pauses, and the runtime does
 * the rest.
 *
 * What the builder adds, each one a `runOther` decision:
 *
 * - a call to a tool that was not offered, or with arguments the operation
 *   refuses, is answered to the model as a tool error naming what it may call,
 *   and counts as malformed; after {@link BUILDER_MALFORMED_RETRY_LIMIT} retries
 *   the request gives up: it ends, and the caller says so;
 * - a call that carries a plan digest, a token or an acknowledgement is refused
 *   as an argument the tool does not take: only the person's click consents;
 * - an operation that answers `needs-consent` pauses the request on a card;
 * - an answer with `choices` pauses on a question whose answers are their labels;
 * - once an operation answers `out-of-reach`, each later write in the request
 *   is answered that nothing more is changed, so the model tells the person
 *   what cannot be done; reading still runs, and the next request starts clean;
 * - a stop asked for while the model was thinking pauses the request at the
 *   next call, which is then not made; the caller may also interrupt the
 *   request, which cancels the model call in flight (its connection closed)
 *   and never a write already started.
 *
 * The model is called through `builderModelCall`: Ollama's HTTP 500 for a tool
 * it was not offered is read back as that call, naming the tools that exist,
 * a reply with no call to a refusal that handed one is reminded once, and a
 * call written in words is made, or asked for again, never shown.
 *
 * The person sees no machinery: the steps, a change card per change, and the
 * model's last words as plain text. Each step and card are the caller's words
 * (`AssistWords`), in the person's language and built from the operation's
 * structured answer, never its model-facing summary. The model's own text
 * beside its calls is never shown.
 */

import { Effect, Ref, Stream } from 'effect'
import { answerUnanswered } from '@/application/use-cases/agents/agent-approval-resume'
import {
  runAgentTurn,
  type AgentTurnEvent,
  type AgentTurnRequirements,
} from '@/application/use-cases/agents/agent-runtime'
import { builderModelCall } from '@/application/use-cases/ai/assist-model-call'
import { fitOperationResult } from '@/application/use-cases/config/config-mcp-operation-answers'
import { markdownToText } from '@/domain/kernel/markdown/markdown-to-text'
import { textWithoutTags } from '@/domain/kernel/sanitize/text-without-tags'
import { BUILDER_MALFORMED_RETRY_LIMIT } from '@/domain/models/api/config/builder-channel'
import { NOBODY_BEHIND } from '@/domain/models/app/agents/administrator-act-validation'
import type {
  AiProviderFailure,
  AiService,
  ChatMessage,
  ChatToolCall,
} from '@/application/ports/services/ai-service'
import type { OtherToolResult } from '@/application/use-cases/agents/agent-tool-call'
import type {
  AssistPause,
  AssistTurnOutcome,
  AssistTurnSpec,
  Refused,
} from '@/application/use-cases/ai/assist-turn-types'
import type { EditOperationResult } from '@/domain/models/api/config'

/** Model calls one request may make. */
const MAX_STEPS = 12

/** Arguments only the person's click may carry: never accepted from a model. */
const CONSENT_ARGUMENT = /^(?:planHash|plan_hash|token|consent|acknowledge\w*)$/i

/** Plain words: no Markdown, no HTML. */
export const plainText = (text: string): string =>
  textWithoutTags(markdownToText(text))
    .replace(/[ \t]{2,}/g, ' ')
    .trim()

const PAUSED: OtherToolResult = {
  content: 'Waiting for the person.',
  denied: false,
  elicitation: {
    id: 'builder-pause',
    message: 'Waiting for the person.',
    requestedSchema: { type: 'object', properties: {}, required: [] },
  },
}

/** What a write after an out-of-reach answer reads instead of being made. */
export const NOTHING_MORE_WORDS =
  'Not done: an answer in this request said it cannot be done here, so nothing more is changed in this request. Tell the person what cannot be done.'

/** A tool error the model reads, and which counts as malformed. */
const toolError = (content: string): OtherToolResult => ({ content, denied: false, failed: true })

interface TurnBook {
  readonly malformed: number
  readonly changes: ReadonlyArray<string>
  /** The steps already over: each change card, and each refusal the builder spoke of. */
  readonly done: ReadonlyArray<string>
  readonly pause: AssistPause | undefined
  /** Whether the model stopped with its end unsaid: no word, no call left, or an answer cut short. */
  readonly unfinished: boolean
}

type Book = Ref.Ref<TurnBook>

const pauseWith = (book: Book, pause: AssistPause): Effect.Effect<OtherToolResult> =>
  Effect.as(
    Ref.update(book, (state) => ({ ...state, pause })),
    PAUSED
  )

/** A malformed call: a tool error to read, or, past the retries, the request's give-up. */
const malformedCall = (
  spec: AssistTurnSpec,
  book: Book,
  call: ChatToolCall,
  content: string
): Effect.Effect<OtherToolResult> =>
  Effect.flatMap(Effect.andThen(spec.unmade, Ref.get(book)), (state) =>
    state.malformed >= BUILDER_MALFORMED_RETRY_LIMIT
      ? pauseWith(book, { kind: 'gave-up', call })
      : Effect.as(
          Ref.update(book, (current) => ({ ...current, malformed: current.malformed + 1 })),
          toolError(content)
        )
  )

/** A refusal offering choices pauses on them; one of a malformed call is read as such. */
const heldRefusal = (spec: AssistTurnSpec, book: Book, call: ChatToolCall, result: Refused) =>
  (result.choices ?? []).length > 0
    ? pauseWith(book, { kind: 'choices', call, result })
    : result.reason === 'invalid-arguments'
      ? malformedCall(spec, book, call, JSON.stringify(fitOperationResult(result)))
      : undefined

/**
 * An answer that changed nothing (refused, or found) the person should hear
 * of, as a step over, in the builder's words; nothing for any other answer.
 */
const sayUnchanged = (
  spec: AssistTurnSpec,
  book: Book,
  call: ChatToolCall,
  result: EditOperationResult
): Effect.Effect<void> => {
  const note =
    result.status === 'refused' || result.status === 'found'
      ? spec.words.unchanged(call, result)
      : undefined
  return note === undefined
    ? Effect.void
    : Effect.flatMap(
        Ref.updateAndGet(book, (state) => ({ ...state, done: [...state.done, note] })),
        (after) => spec.emit({ type: 'progress', steps: doneSteps(after.done) })
      )
}

/** What the model reads of an operation's answer, and the change card it may make. */
const answerResult = (
  spec: AssistTurnSpec,
  book: Book,
  call: ChatToolCall,
  result: EditOperationResult
): Effect.Effect<OtherToolResult> =>
  Effect.gen(function* () {
    if (result.status === 'needs-consent')
      return yield* pauseWith(book, { kind: 'consent', call, result })
    const held = result.status === 'refused' ? heldRefusal(spec, book, call, result) : undefined
    if (held !== undefined) return yield* held
    if (result.status === 'refused' && result.reason === 'out-of-reach') yield* spec.outOfReach.note
    if (result.status === 'done' && !spec.tools.readOnly(call.name) && result.changed.length > 0) {
      const text = plainText(spec.words.change(call, result))
      yield* Ref.update(book, (state) => ({
        ...state,
        changes: [...state.changes, text],
        done: [...state.done, text],
      }))
      yield* spec.emit({ type: 'change', text, showPath: result.showMe })
    }
    yield* sayUnchanged(spec, book, call, result)
    return {
      content: JSON.stringify(fitOperationResult(result)),
      denied: false,
      failed: result.status === 'refused',
    }
  })

/**
 * Make a call the request may make: no write after an out-of-reach answer, and
 * a write once started is never cut by a stop: it finishes, and its change card is sent.
 */
const makeCall = (
  spec: AssistTurnSpec,
  book: Book,
  call: ChatToolCall,
  consent: string | undefined
): Effect.Effect<OtherToolResult> =>
  Effect.gen(function* () {
    if ((yield* spec.outOfReach.said) && !spec.tools.readOnly(call.name))
      return { content: NOTHING_MORE_WORDS, denied: false, failed: true }
    return yield* Effect.uninterruptible(
      Effect.flatMap(spec.tools.run(call.name, call.arguments, consent), (result) =>
        answerResult(spec, book, call, result)
      )
    )
  })

/** Read one call, then make it, refuse it, or pause on it. */
const runCall = (
  spec: AssistTurnSpec,
  book: Book,
  call: ChatToolCall,
  consent?: string
): Effect.Effect<OtherToolResult> =>
  Effect.gen(function* () {
    const names = spec.tools.definitions.map((definition) => definition.function.name)
    if (consent === undefined && (yield* spec.stopRequested))
      return yield* pauseWith(book, { kind: 'stopped', call })
    if (!names.includes(call.name))
      return yield* malformedCall(
        spec,
        book,
        call,
        `Error: there is no tool called "${call.name}". The tools you may call are: ${names.join(', ')}.`
      )
    const carried = Object.keys(call.arguments).find((key) => CONSENT_ARGUMENT.test(key))
    if (carried !== undefined)
      return yield* malformedCall(
        spec,
        book,
        call,
        `Error: ${call.name} does not take "${carried}". Only the person can agree to a change; call the tool without it.`
      )
    return yield* makeCall(spec, book, call, consent)
  })

/** The steps already over, as the panel draws them. */
const doneSteps = (done: ReadonlyArray<string>) =>
  done.map((text) => ({ text: text.slice(0, 300), state: 'done' as const }))

/** The steps, as a call is about to be made: the first one says what the request does. */
const saySteps = (spec: AssistTurnSpec, book: Book, call: ChatToolCall): Effect.Effect<void> =>
  Effect.gen(function* () {
    const state = yield* Ref.get(book)
    if (yield* spec.stopRequested) return
    yield* spec.emit({
      type: 'progress',
      steps: [
        ...doneSteps(state.done),
        { text: spec.words.step(call).slice(0, 300), state: 'doing' as const },
      ],
    })
  })

/**
 * The model's last words, and whether they are the end of its answer: words
 * beside a call past the last one allowed are not, and are not shown.
 */
const finalWords = (
  spec: AssistTurnSpec,
  book: Book,
  { reply, finishReason }: Extract<AgentTurnEvent, { readonly type: 'done' }>
): Effect.Effect<void> =>
  Effect.gen(function* () {
    const text = finishReason === 'tool-limit' ? '' : plainText(reply)
    if (text !== '') yield* spec.emit({ type: 'content', text: text.slice(0, 8000) })
    if (text === '' || finishReason === 'length')
      yield* Ref.update(book, (state) => ({ ...state, unfinished: true }))
  })

/** Fold one runtime event: the steps before a call, the paused conversation, the last words. */
const foldEvent =
  (spec: AssistTurnSpec, book: Book) =>
  (
    paused: ReadonlyArray<ChatMessage> | undefined,
    event: AgentTurnEvent
  ): Effect.Effect<ReadonlyArray<ChatMessage> | undefined> =>
    Effect.gen(function* () {
      if (event.type === 'tool_call')
        yield* saySteps(spec, book, { id: event.id, name: event.name, arguments: event.arguments })
      else if (event.type === 'tool_result')
        return event.elicitation?.continuation?.messages ?? paused
      else if (event.type === 'done' && paused === undefined) yield* finalWords(spec, book, event)
      return paused
    })

/** The model's part of a request, from `messages`, to its end or its pause. */
const converse = (
  spec: AssistTurnSpec,
  book: Book,
  messages: ReadonlyArray<ChatMessage>
): Effect.Effect<AssistTurnOutcome, never, AiService | AgentTurnRequirements> =>
  Effect.gen(function* () {
    const reminded = yield* Ref.make(false)
    const failure = yield* Ref.make<AiProviderFailure | undefined>(undefined)
    const askModel = builderModelCall(reminded)
    const outcome = yield* runAgentTurn({
      surface: 'chat',
      ...NOBODY_BEHIND,
      app: undefined,
      // A provider refuses a call left with no answer: the ones a pause left out say so.
      messages: [...messages, ...answerUnanswered(messages, '')],
      toolDefinitions: spec.tools.definitions,
      maxSteps: MAX_STEPS,
      callModel: (input) => Effect.tapError(askModel(input), (error) => Ref.set(failure, error)),
      tools: {
        runAction: () => Effect.succeed({ ok: false, error: 'not an action of the builder' }),
        runOther: (call) => runCall(spec, book, call),
      },
    }).pipe(
      Stream.runFoldEffect(
        (): ReadonlyArray<ChatMessage> | undefined => undefined,
        foldEvent(spec, book)
      ),
      Effect.result
    )
    const state = yield* Ref.get(book)
    if (outcome._tag === 'Failure')
      return outcome.failure._tag === 'AgentCallRefused'
        ? ({ kind: 'done', changes: state.changes } satisfies AssistTurnOutcome)
        : ({ kind: 'failed', error: outcome.failure } satisfies AssistTurnOutcome)
    // The runtime ends a turn quietly when a later step's model call fails: the person is told.
    const failed = yield* Ref.get(failure)
    if (failed !== undefined) return { kind: 'failed', error: failed } satisfies AssistTurnOutcome
    if (outcome.success === undefined || state.pause === undefined)
      return {
        kind: state.unfinished ? 'unfinished' : 'done',
        changes: state.changes,
      } satisfies AssistTurnOutcome
    if (state.pause.kind === 'gave-up')
      return { kind: 'gave-up', changes: state.changes } satisfies AssistTurnOutcome
    return {
      kind: 'paused',
      pause: state.pause,
      changes: state.changes,
      messages: outcome.success,
      malformed: state.malformed,
    } satisfies AssistTurnOutcome
  })

const newBook = (spec: AssistTurnSpec): Effect.Effect<Ref.Ref<TurnBook>> =>
  Ref.make<TurnBook>({
    malformed: spec.malformed,
    changes: [],
    done: [],
    pause: undefined,
    unfinished: false,
  })

/** Run one request of the builder to its end or its pause. */
export const runAssistTurn = (
  spec: AssistTurnSpec
): Effect.Effect<AssistTurnOutcome, never, AiService | AgentTurnRequirements> =>
  Effect.flatMap(newBook(spec), (book) => converse(spec, book, spec.messages)).pipe(
    Effect.withSpan('ai.assist-turn')
  )

/**
 * Go on with a paused request: make the call it held (a stopped request's next
 * call, which "Finish it" makes, or a plan the person agreed to, with the plan's
 * digest), hand its answer to the model, and go on from there. `spec.messages`
 * is the paused conversation, ending with the assistant message that made it.
 */
export const resumeAssistTurn = (
  spec: AssistTurnSpec,
  call: ChatToolCall,
  consentedPlanHash?: string | undefined
): Effect.Effect<AssistTurnOutcome, never, AiService | AgentTurnRequirements> =>
  Effect.gen(function* () {
    const book = yield* newBook(spec)
    const answer = yield* runCall(spec, book, call, consentedPlanHash ?? '')
    const state = yield* Ref.get(book)
    if (state.pause?.kind === 'gave-up')
      return { kind: 'gave-up', changes: state.changes } satisfies AssistTurnOutcome
    if (state.pause !== undefined)
      return {
        kind: 'paused',
        pause: state.pause,
        changes: state.changes,
        messages: spec.messages,
        malformed: state.malformed,
      } satisfies AssistTurnOutcome
    return yield* converse(spec, book, [
      ...spec.messages,
      { role: 'tool', content: spec.answerTo(call, answer.content), toolCallId: call.id },
    ])
  }).pipe(Effect.withSpan('ai.assist-resume'))
