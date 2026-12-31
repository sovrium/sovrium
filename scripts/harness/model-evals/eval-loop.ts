/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The agent loop the harness measures a model with: a plain OpenAI-compatible
 * tool-calling loop, deliberately NAIVE. It adds no repair, no retry and no
 * hidden prompt the product does not ship, so a score is the model's and the
 * engine's, not the harness's cleverness.
 *
 * - The model gets the system text, the person's request and the tool list.
 * - Each tool call it makes is ONE action, executed against the live stdio
 *   verb, malformed ones included (a call whose arguments do not parse, that
 *   names an unoffered tool, or has no id is answered with an error and still
 *   costs an action: a weak model pays for its mistakes in budget).
 * - A call to a tool the model was not offered is answered as the engine
 *   answers one (`answerUnoffered`: the verb's own refusal where it serves the
 *   call, the same shape built by the harness where the harness hid the tool),
 *   and the conversation goes on. That holds when the PROVIDER refuses the
 *   call too: Ollama checks a generated call against the request's `tools` and
 *   answers the whole turn `HTTP 500 {"error":"tool '<name>' not found"}`
 *   (seen on its native and its OpenAI-compatible endpoint, on the first turn
 *   of a run, so it is the daemon reading the model's OUTPUT, not the message
 *   history). The harness then records the call it was told of (arguments
 *   unknown, `rejectedBy: 'provider'`), answers it in the engine's shape, and
 *   asks for the next turn: one action, like any unoffered call. The failed
 *   turn's tokens are not counted (the daemon reported none).
 * - With `remind` (the builder context's default), a reply with words and no
 *   call after an answer that handed a ready call is answered ONCE with the
 *   builder's reminder, exactly as the desktop builder does
 *   (`eval-reminder.ts` calls the product's `builderModelCall`). The
 *   reminder's model call is not a turn, as it is not a step in the builder.
 * - With `answers`, a reply that ends on a question is answered once by the
 *   person, in those words, and the model goes on; a second question is not
 *   answered. Outside the builder the answer follows in the same chat. With
 *   `followUp` (the builder context, DEC-1982 point 9) the question ended the
 *   request, so the answer opens a new one as the builder opens it: the
 *   opening `followUp` gives (the app as it now stands, the earlier exchange,
 *   the answer), a fresh step budget, reminder, out-of-reach flag and record
 *   of changes.
 * - With a `person` (the builder context), a call refused with `choices`
 *   pauses the conversation as the builder pauses its request: the scripted
 *   person taps the choice the scenario means, its call is made by the
 *   builder and told to the model in the answer to its own call, on a fresh
 *   step budget and reminder, or the person answers in words
 *   (`eval-guided.ts`). The step's calls after the one that paused are not
 *   made, and answered so. A request that changed
 *   nothing once an operation refused ends with the builder's own sentence
 *   before the model's words (DEC-1981 point 7), so the reply checks read
 *   what the person reads.
 * - The conversation ends when the model answers with text and no call, the
 *   action budget is spent, the turn cap is hit, one request outlives its
 *   timeout, the provider fails, or the run's spend ceiling is reached. Each
 *   is its own stop reason, so a report says which limit decided a result.
 * - An assistant turn is kept, and sent back, as its words and its calls. A
 *   reasoning model's reasoning parts are neither words nor kept, because the
 *   builder drops them between its steps too (`agent-runtime.ts` keeps a
 *   reply's `content` and `toolCalls`); their tokens are in the provider's count.
 * - An answer the provider cut at the answer limit is read as it came, as the
 *   builder reads it, and counted (`cutAnswers`).
 * - What reaches the model on the wire (context size, thinking, temperature,
 *   answer limit) is `eval-wire.ts`'s.
 */

import * as Data from 'effect/Data'
import * as Effect from 'effect/Effect'
import { NOT_RUN_CONTENT } from '@/application/use-cases/agents/agent-turn-calls'
import { rejectedToolOf } from '@/domain/models/process-env/ai/local-model-settings'
import {
  PERSON_ANSWERS_MAX,
  answerOfTaps,
  choicesIn,
  isRefusal,
  madeAChange,
  saidWords,
  withNothingChanged,
  type MadeTap,
  type OfferedChoice,
  type ScriptedPerson,
} from './eval-guided'
import { costUsd, type CostMeter } from './eval-providers'
import { builderReminder, newRequestFlag } from './eval-reminder'
import { unofferedToolAnswer } from './eval-tools'
import { QUESTION_TAIL } from './eval-verdict'
import {
  DEFAULT_SETTINGS,
  answerText,
  endpointOf,
  readAnswer,
  requestBody,
  type ChatMessage,
  type ModelSettings,
  type Wire,
} from './eval-wire'
import type { EndedRequest, RequestCall } from './eval-builder'
import type { McpTool, McpToolResult } from './eval-mcp-session'

export class ProviderError extends Data.TaggedError('ProviderError')<{
  readonly message: string
  /** The request outlived `requestTimeoutMs`: a harness limit, not a provider fault. */
  readonly timedOut: boolean
  /** The tool the provider refused the model's call to, when that is why the turn failed. */
  readonly rejectedTool?: string
}> {}

/** Read from the one module the shipped builder reads too (`local-model-settings.ts`). */
export { rejectedToolOf }

/** At most this many bytes of each tool answer are kept in the outcome. */
export const ANSWER_KEPT_BYTES = 2048

/** `text` cut to at most {@link ANSWER_KEPT_BYTES} bytes, on a character, marked when cut. */
export const keptAnswer = (text: string): string => {
  const bytes = Buffer.from(text, 'utf-8')
  if (bytes.length <= ANSWER_KEPT_BYTES) return text
  // Decoding a cut that splits a character drops the broken tail into U+FFFD: trim it.
  const cut = bytes
    .subarray(0, ANSWER_KEPT_BYTES)
    .toString('utf-8')
    .replace(/\uFFFD+$/u, '')
  return `${cut}… [${String(bytes.length)} bytes, cut]`
}

/** Why a conversation stopped. Only `answered` can pass. */
export type StopReason =
  'answered' | 'action-budget' | 'turn-cap' | 'request-timeout' | 'provider-error' | 'cost-cap'

export type { ChatMessage }

/** The request timeout when none is given, in milliseconds. */
export const DEFAULT_REQUEST_TIMEOUT_MS = 180_000

/** The turn cap for an action budget: each action is a turn, plus the answer and one spare. */
export const turnCapFor = (maxActions: number): number => maxActions * 2 + 2

export interface ToolCallRecord {
  readonly name: string
  /** Parsed arguments, or `undefined` when they did not parse. */
  readonly arguments: Readonly<Record<string, unknown>> | undefined
  readonly malformed: 'arguments-not-json' | 'unknown-tool' | 'missing-call-id' | undefined
  readonly isError: boolean
  /** What the model was answered, cut to {@link ANSWER_KEPT_BYTES} (`keptAnswer`). */
  readonly answer: string
  /** Set when the provider refused the call before the harness saw it: its arguments are unknown. */
  readonly rejectedBy?: 'provider'
  /** Set when the builder made the call for the person's tap on this label, not the model. */
  readonly tappedBy?: string
}

/** What the scripted person did in a `builder` conversation. */
export interface PersonOutcome {
  /** Questions with choices the builder paused on. */
  readonly asked: number
  /** The labels the person tapped, in order. */
  readonly tapped: ReadonlyArray<string>
  /** Questions answered in words: no choice was the one meant. */
  readonly said: number
  /** Whether the builder said its "nothing was changed" sentence, before the model's words. */
  readonly nothingChanged: boolean
}

export interface ConversationOutcome {
  readonly stop: StopReason
  readonly actions: number
  readonly turns: number
  readonly promptTokens: number
  readonly completionTokens: number
  /** True when at least one answer carried no `usage` and was estimated. */
  readonly tokensEstimated: boolean
  readonly costUsd: number
  readonly toolCalls: ReadonlyArray<ToolCallRecord>
  /** Text answers that were a tool call written as JSON instead of made. */
  readonly callsWrittenAsText: number
  /** Answers the provider said it cut at the answer limit. */
  readonly cutAnswers: number
  readonly finalText: string
  /** How often the builder's reminder was sent (at most once), and whether a call followed it. */
  readonly reminder: { readonly sent: number; readonly callFollowed: boolean }
  readonly transcript: ReadonlyArray<ChatMessage>
  readonly providerError: string | undefined
  /** Only in a conversation with a `person`. */
  readonly person?: PersonOutcome
  /**
   * Only in a conversation given `answers`: whether the person answered the
   * model's question with them (at most once).
   */
  readonly answeredQuestion?: boolean
}

export interface ConversationInput {
  readonly baseUrl: string
  /** Which endpoint and body shape; default `openai`. */
  readonly wire?: Wire
  /** Context size, thinking and temperature; default {@link DEFAULT_SETTINGS}. */
  readonly settings?: ModelSettings
  readonly model: string
  readonly headers: () => Record<string, string>
  readonly price: readonly [number, number]
  readonly meter: CostMeter
  readonly system: string
  readonly request: string
  /**
   * The messages the conversation opens with, when the context builds its own
   * (the builder's system prompt, the app digest, the request); default: the
   * system text, then the request.
   */
  readonly opening?: ReadonlyArray<ChatMessage>
  /** Send the builder's one-time reminder (`eval-reminder.ts`); default off. */
  readonly remind?: boolean
  /** The builder's person: taps choices, and is told when nothing changed (`eval-guided.ts`). */
  readonly person?: ScriptedPerson
  /**
   * What the person answers, once, when the model ends its turn on a question
   * (a question mark in its last {@link QUESTION_TAIL} characters). The
   * conversation goes on from their answer on a fresh turn budget, as a new
   * message in a chat does (DEC-1981 point 8, DEC-1982 point 9).
   */
  readonly answers?: string
  /**
   * The builder context: the messages the request the answer starts opens
   * with, given the request that ended (`builderFollowUp`, `eval-builder.ts`).
   * Without it the answer is added to the same conversation.
   */
  readonly followUp?: (ended: EndedRequest) => Effect.Effect<ReadonlyArray<ChatMessage>>
  /**
   * The builder context: the tool caller of a new request (`stopAfterOutOfReach`
   * wraps it afresh, as the builder keeps its flag per request). Default:
   * `callTool` again.
   */
  readonly nextCallTool?: () => ConversationInput['callTool']
  readonly tools: ReadonlyArray<McpTool>
  readonly callTool: (
    name: string,
    args: Readonly<Record<string, unknown>>
  ) => Effect.Effect<McpToolResult, unknown>
  /**
   * The answer to a call naming a tool the model was not offered. Default: the
   * engine's refusal shape built over the offered tools (`unofferedToolAnswer`).
   */
  readonly answerUnoffered?: (
    name: string,
    args: Readonly<Record<string, unknown>>
  ) => Effect.Effect<McpToolResult, unknown>
  readonly maxActions: number
  /** Model calls the conversation may make; default {@link turnCapFor} the action budget. */
  readonly turnCap?: number
  readonly requestTimeoutMs?: number
}

const asRecord = (value: unknown): Readonly<Record<string, unknown>> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {}

const isTimeout = (error: unknown): boolean =>
  error instanceof Error && (error.name === 'TimeoutError' || error.name === 'AbortError')

const parseObject = (raw: unknown): Readonly<Record<string, unknown>> | undefined => {
  if (typeof raw !== 'string') return undefined
  try {
    const value: unknown = JSON.parse(raw.length === 0 ? '{}' : raw)
    return typeof value === 'object' && value !== null && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : undefined
  } catch {
    return undefined
  }
}

/** Whether a reply ends on a question, as `endingOf` reads one (`eval-verdict.ts`). */
const asksThePerson = (text: string): boolean => /[?？]/u.test(text.trim().slice(-QUESTION_TAIL))

const estimate = (text: string): number => Math.ceil(Buffer.byteLength(text, 'utf-8') / 4)

/** A text answer that is really a call: `{ "name": <offered tool>, "arguments": {...} }`. */
const isCallWrittenAsText = (content: string, offered: ReadonlySet<string>): boolean => {
  const parsed = parseObject(content.trim())
  return parsed !== undefined && typeof parsed['name'] === 'string' && offered.has(parsed['name'])
}

const toOpenAiTools = (tools: ReadonlyArray<McpTool>) =>
  tools.map((tool) => ({
    type: 'function',
    function: { name: tool.name, description: tool.description, parameters: tool.inputSchema },
  }))

interface Completion {
  readonly message: Readonly<Record<string, unknown>>
  readonly promptTokens: number
  readonly completionTokens: number
  readonly estimated: boolean
  readonly cut: boolean
}

const complete = (
  input: ConversationInput,
  messages: ReadonlyArray<ChatMessage>,
  turn: number
): Effect.Effect<Completion, ProviderError> =>
  Effect.gen(function* () {
    const wire = input.wire ?? 'openai'
    const timeoutMs = input.requestTimeoutMs ?? DEFAULT_REQUEST_TIMEOUT_MS
    const body = requestBody({
      wire,
      model: input.model,
      messages,
      tools: toOpenAiTools(input.tools),
      settings: input.settings ?? DEFAULT_SETTINGS,
    })
    // One signal for the request AND its body: a slow stream is the same limit.
    const signal = AbortSignal.timeout(timeoutMs)
    const failure = (error: unknown, fallback: string) =>
      isTimeout(error)
        ? new ProviderError({
            message: `no answer within ${String(timeoutMs / 1000)} s`,
            timedOut: true,
          })
        : new ProviderError({
            message: error instanceof Error ? error.message : fallback,
            timedOut: false,
          })
    const response = yield* Effect.tryPromise({
      try: () =>
        fetch(endpointOf(wire, input.baseUrl), {
          method: 'POST',
          headers: input.headers(),
          body,
          signal,
        }),
      catch: (error) => failure(error, String(error)),
    })
    const text = yield* Effect.tryPromise({
      try: () => response.text(),
      catch: (error) => failure(error, 'the answer body could not be read'),
    })
    if (!response.ok) {
      const rejectedTool = rejectedToolOf(response.status, text)
      return yield* new ProviderError({
        message: `HTTP ${String(response.status)}: ${text.slice(0, 200)}`,
        timedOut: false,
        ...(rejectedTool === undefined ? {} : { rejectedTool }),
      })
    }
    const parsed = parseObject(text)
    const answer =
      parsed === undefined ? undefined : readAnswer(wire, parsed, `harness_${String(turn)}`)
    if (answer === undefined) {
      return yield* new ProviderError({
        message: `malformed answer: ${text.slice(0, 200)}`,
        timedOut: false,
      })
    }
    const stated = answer.promptTokens !== undefined && answer.completionTokens !== undefined
    return {
      message: answer.message,
      promptTokens: answer.promptTokens ?? estimate(body),
      completionTokens: answer.completionTokens ?? estimate(JSON.stringify(answer.message)),
      estimated: !stated,
      cut: answer.cut === true,
    }
  })

/** Run one conversation to its end. Never fails: a provider failure is a stop reason. */
export const runConversation = (input: ConversationInput): Effect.Effect<ConversationOutcome> =>
  Effect.gen(function* () {
    const offered = new Set(input.tools.map((tool) => tool.name))
    const offeredNames = [...offered]
    const answerUnoffered =
      input.answerUnoffered ??
      ((name: string) => Effect.succeed(unofferedToolAnswer(name, offeredNames)))
    const unofferedAnswer = (name: string, args: Readonly<Record<string, unknown>>) =>
      answerUnoffered(name, args).pipe(
        Effect.catch((error: unknown) =>
          Effect.succeed({ text: `error: ${String(error)}`, isError: true })
        )
      )
    const messages: ChatMessage[] = [
      ...(input.opening ?? [
        { role: 'system', content: input.system },
        { role: 'user', content: input.request },
      ]),
    ]
    // The messages of requests that ended before the one running: kept for the transcript.
    const ended: ChatMessage[] = []
    // The calls of the request running, with their whole answers: its change cards (`followUp`).
    const requestCalls: RequestCall[] = []
    let { callTool } = input
    // The reminder goes once per request: a tapped choice resumes the request afresh.
    let reminded = yield* newRequestFlag
    const reminder = { sent: 0, callFollowed: false }
    // Turns and reminders since the request last started or resumed: the step budget is per resume.
    const phase = { start: 0, reminders: 0 }
    const { person } = input
    const guided = {
      asked: 0,
      tapped: [] as string[],
      said: 0,
      changed: false,
      refused: false,
      leftAsked: false,
    }
    const question = { answered: false }
    const toolCalls: ToolCallRecord[] = []
    // The model's own calls: a call the builder made for the person's tap is not one.
    const modelCalls = () => toolCalls.filter((call) => call.tappedBy === undefined).length
    /** The builder's record of the request: a change made, an operation that refused. */
    const note = (name: string, text: string) => {
      guided.changed ||= madeAChange(name, text)
      guided.refused ||= isRefusal(text)
    }
    const totals = { prompt: 0, completion: 0, cost: 0, estimated: false, asText: 0, cut: 0 }
    const turnCap = input.turnCap ?? turnCapFor(input.maxActions)
    let turns = 0
    let finalText = ''
    let providerError: string | undefined
    let stop: StopReason = 'turn-cap'

    // The reminder's call is not a turn: the cap grows by the reminders sent.
    while (turns - phase.start < turnCap + phase.reminders) {
      if (input.meter.exhausted()) {
        stop = 'cost-cap'
        break
      }
      turns += 1
      const result = yield* Effect.result(complete(input, messages, turns))
      if (result._tag === 'Failure') {
        const rejected = result.failure.rejectedTool
        if (rejected !== undefined && !offered.has(rejected)) {
          // The daemon refused a call to a tool the model was not offered: answer it and go on.
          if (modelCalls() >= input.maxActions) {
            stop = 'action-budget'
            break
          }
          const id = `harness_${String(turns)}_0`
          messages.push({
            role: 'assistant',
            content: null,
            tool_calls: [{ id, type: 'function', function: { name: rejected, arguments: '{}' } }],
          })
          const answer = yield* unofferedAnswer(rejected, {})
          toolCalls.push({
            name: rejected,
            arguments: undefined,
            malformed: 'unknown-tool',
            isError: answer.isError,
            answer: keptAnswer(answer.text),
            rejectedBy: 'provider',
          })
          messages.push({ role: 'tool', tool_call_id: id, content: answer.text })
          continue
        }
        providerError = result.failure.message
        stop = result.failure.timedOut ? 'request-timeout' : 'provider-error'
        break
      }
      const completion = result.success
      totals.prompt += completion.promptTokens
      totals.completion += completion.completionTokens
      totals.estimated ||= completion.estimated
      if (completion.cut) totals.cut += 1
      const spend = costUsd(input.price, completion.promptTokens, completion.completionTokens)
      totals.cost += spend
      input.meter.add(spend)

      const { message } = completion
      const calls = Array.isArray(message['tool_calls']) ? message['tool_calls'].map(asRecord) : []
      const content = answerText(message['content'])
      const remindedLast = reminder.sent > 0 && messages.at(-1)?.role === 'user'
      if (remindedLast && calls.length > 0) reminder.callFollowed = true
      if (calls.length === 0 && input.remind === true) {
        const words = yield* builderReminder(reminded, messages.at(-1))
        if (words !== undefined) {
          messages.push({ role: 'assistant', content })
          messages.push({ role: 'user', content: words })
          reminder.sent += 1
          phase.reminders += 1
          continue
        }
      }
      if (calls.length === 0) {
        finalText = content
        if (isCallWrittenAsText(content, offered)) totals.asText += 1
        messages.push({ role: 'assistant', content })
        if (input.answers !== undefined && !question.answered && asksThePerson(content)) {
          // The person answers the question in the chat: a new message, a fresh turn budget.
          question.answered = true
          phase.start = turns
          phase.reminders = 0
          if (input.followUp === undefined) {
            messages.push({ role: 'user', content: input.answers })
            continue
          }
          // In the builder the question ended the request: the answer starts a new one.
          const opening = yield* input.followUp({ said: content, calls: [...requestCalls] })
          ended.push(...messages)
          messages.splice(0, messages.length, ...opening)
          requestCalls.splice(0)
          callTool = input.nextCallTool?.() ?? input.callTool
          reminded = yield* newRequestFlag
          guided.changed = false
          guided.refused = false
          continue
        }
        stop = 'answered'
        break
      }

      const withIds = calls.map((call, index) => ({
        call,
        id: typeof call['id'] === 'string' && call['id'].length > 0 ? call['id'] : undefined,
        fallbackId: `harness_${String(turns)}_${String(index)}`,
      }))
      messages.push({
        role: 'assistant',
        content: content.length > 0 ? content : null,
        tool_calls: withIds.map(({ call, id, fallbackId }) => ({ ...call, id: id ?? fallbackId })),
      })

      // The call of the step refused with choices: the request pauses on it, as the builder's.
      let held:
        { readonly index: number; readonly choices: ReadonlyArray<OfferedChoice> } | undefined
      for (const { call, id, fallbackId } of withIds) {
        if (modelCalls() >= input.maxActions) {
          stop = 'action-budget'
          break
        }
        const fn = asRecord(call['function'])
        const name = typeof fn['name'] === 'string' ? fn['name'] : ''
        const args = parseObject(fn['arguments'] ?? '{}')
        if (held !== undefined) {
          // The builder makes no call of the step after the one that paused it (`callEvents`).
          toolCalls.push({
            name,
            arguments: args,
            malformed: undefined,
            isError: true,
            answer: NOT_RUN_CONTENT,
          })
          messages.push({
            role: 'tool',
            tool_call_id: id ?? fallbackId,
            content: NOT_RUN_CONTENT,
          })
          continue
        }
        const malformed: ToolCallRecord['malformed'] =
          args === undefined
            ? 'arguments-not-json'
            : !offered.has(name)
              ? 'unknown-tool'
              : id === undefined
                ? 'missing-call-id'
                : undefined
        const answer: McpToolResult =
          malformed === 'arguments-not-json'
            ? { text: 'error: the tool arguments were not valid JSON', isError: true }
            : malformed === 'unknown-tool'
              ? yield* unofferedAnswer(name, args ?? {})
              : yield* callTool(name, args ?? {}).pipe(
                  Effect.catch((error: unknown) =>
                    Effect.succeed({ text: `error: ${String(error)}`, isError: true })
                  )
                )
        toolCalls.push({
          name,
          arguments: args,
          malformed,
          isError: answer.isError,
          answer: keptAnswer(answer.text),
        })
        messages.push({ role: 'tool', tool_call_id: id ?? fallbackId, content: answer.text })
        const made = malformed === undefined || malformed === 'missing-call-id'
        if (made) requestCalls.push({ name, args: args ?? {}, answer: answer.text })
        if (person !== undefined && made) {
          note(name, answer.text)
          const choices = choicesIn(answer.text)
          if (choices.length > 0) held = { index: messages.length - 1, choices }
        }
      }
      if (stop === 'action-budget') break

      if (person === undefined || held === undefined) continue
      // The person answers the builder's question: a tap makes the call the choice stands for.
      let pause: typeof held | undefined = held
      const taps: MadeTap[] = []
      while (pause !== undefined && guided.asked < PERSON_ANSWERS_MAX) {
        guided.asked += 1
        const tap = person.tap(pause.choices)
        const served =
          tap === undefined
            ? undefined
            : offeredNames.find(
                (name) => name === tap.call.name || name.endsWith(`_${tap.call.name}`)
              )
        const answered = messages[pause.index]
        if (tap === undefined || served === undefined || answered === undefined) {
          guided.said += 1
          messages[pause.index] = {
            ...answered,
            content: answerOfTaps(taps, saidWords(person.words)),
          }
          pause = undefined
          break
        }
        guided.tapped.push(tap.label)
        taps.push({ label: tap.label, name: served, args: tap.call.args })
        const answer = yield* callTool(served, tap.call.args).pipe(
          Effect.catch((error: unknown) =>
            Effect.succeed({ text: `error: ${String(error)}`, isError: true })
          )
        )
        note(served, answer.text)
        requestCalls.push({ name: served, args: tap.call.args, answer: answer.text })
        toolCalls.push({
          name: served,
          arguments: tap.call.args,
          malformed: undefined,
          isError: answer.isError,
          answer: keptAnswer(answer.text),
          tappedBy: tap.label,
        })
        // Told in the answer to the call the model made: no call is written in its name.
        messages[pause.index] = { ...answered, content: answerOfTaps(taps, answer.text) }
        const again = choicesIn(answer.text)
        pause = again.length > 0 ? { index: pause.index, choices: again } : undefined
      }
      if (pause !== undefined) {
        // Past the questions the person answers, they leave the request on the builder's question.
        finalText = person.question
        stop = 'answered'
        guided.leftAsked = true
        break
      }
      // The request resumes as `resumeAssistTurn` does: a fresh step budget and reminder.
      phase.start = turns
      phase.reminders = 0
      reminded = yield* newRequestFlag
    }

    // Said only at a request's end, never while it waits on the person (`settle` in assist-session.ts).
    const nothingChanged =
      person !== undefined &&
      stop === 'answered' &&
      !guided.leftAsked &&
      guided.refused &&
      !guided.changed
    if (person !== undefined && nothingChanged)
      finalText = withNothingChanged(finalText, person.nothingChanged)

    return {
      stop,
      actions: modelCalls(),
      turns,
      promptTokens: totals.prompt,
      completionTokens: totals.completion,
      tokensEstimated: totals.estimated,
      costUsd: totals.cost,
      toolCalls,
      callsWrittenAsText: totals.asText,
      cutAnswers: totals.cut,
      finalText,
      reminder,
      transcript: [...ended, ...messages],
      providerError,
      ...(input.answers === undefined ? {} : { answeredQuestion: question.answered }),
      ...(person === undefined
        ? {}
        : {
            person: {
              asked: guided.asked,
              tapped: guided.tapped,
              said: guided.said,
              nothingChanged,
            },
          }),
    }
  })
