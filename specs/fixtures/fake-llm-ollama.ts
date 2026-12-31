/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { createHash } from 'node:crypto'
import type { ServerResponse } from 'node:http'

/**
 * Ollama's NATIVE wire, for the fake model server in `./fake-llm-server.ts`.
 *
 * Not a second server: `startFakeLlmServer` answers both wires from one script,
 * and this module only encodes Ollama's bodies and runs its model-store routes.
 * The desktop builder talks to a local model on `POST /api/chat` because the
 * OpenAI-compatible `/v1` cannot set the context size (`options.num_ctx`), and
 * the guided install needs `/api/tags`, `/api/show`, `/api/pull` and
 * `/api/version`.
 *
 * Every shape below was OBSERVED on Ollama 0.40.24 (`ministral-3:3b`), not read off
 * documentation:
 *
 *  - `POST /api/chat` streams by DEFAULT (`stream` absent means true):
 *    `content-type: application/x-ndjson`, one JSON object per line. Text
 *    comes as several `done: false` lines (`message.content` a word or so,
 *    leading space kept); tool calls come in ONE `done: false` line whose
 *    `content` is `""`; the last line is `done: true` with `done_reason`
 *    (`"stop"`, even after tool calls; `"length"` at the answer cap) and the
 *    counts `prompt_eval_count` / `eval_count` and durations in nanoseconds.
 *  - With `stream: false`: one object, `done: true`, the whole message,
 *    `content-type: application/json; charset=utf-8`.
 *  - A tool call is `{ id: "call_61xhq0em", function: { index: 0, name,
 *    arguments: { path: "app.yaml" } } }`: `arguments` is an OBJECT, never a
 *    JSON string as on the OpenAI wire, and Ollama now assigns an `id`.
 *  - A model that calls a tool the request did not offer: HTTP 500 and the
 *    body `{"error":"tool 'delete_table' not found"}`, before any NDJSON line,
 *    in both stream modes. {@link ollamaUnknownToolBody} builds it.
 *  - A model that is not installed: HTTP 404,
 *    `{"error":"model 'no-such-model:1b' not found"}`, on `/api/chat` and
 *    `/api/show` alike.
 *  - `POST /api/pull` of a name the registry does not have, streamed: HTTP
 *    200 NDJSON, `{"status":"pulling manifest"}` then
 *    `{"error":"pull model manifest: file does not exist"}` — the failure is a
 *    LINE, not a status. With `stream: false`: HTTP 500 and the same error.
 *  - `GET /api/version`: `{"version":"0.40.24"}`.
 *  - `/api/show`: `details`, `capabilities` (`["completion","vision","tools"]`),
 *    and the context length under `model_info["<architecture>.context_length"]`.
 *
 * Not observed, and so marked where they are built: a successful pull's
 * progress lines (pulling a real model downloads gigabytes; the shape follows
 * Ollama's API documentation), a tool call whose `arguments` is not an object,
 * and an `{"error":…}` line in the middle of a CHAT stream (seen on `/api/pull`
 * only). They exist because a client must survive them, not because this
 * daemon was caught sending them.
 */

/** The Ollama version the fake reports, and the one whose wire it reproduces. */
export const FAKE_OLLAMA_VERSION = '0.40.24'

/** A fixed timestamp: recordings and snapshots stay byte-stable. */
const CREATED_AT = '2026-01-01T00:00:00Z'

/** How a scripted answer is delivered, on either wire. */
export interface FakeLlmPacing {
  /** Wait this long before every line (and before a non-streamed body): a slow model. */
  readonly chunkDelayMs?: number
  /** Drop the connection after this many lines, with no final line: a crashed daemon. */
  readonly abortAfterChunks?: number
}

/** A model the fake daemon has installed (`/api/tags`, `/api/show`). */
export interface FakeOllamaModel {
  readonly name: string
  /** `model_info["<family>.context_length"]` and `details.context_length`. Default 32768. */
  readonly contextLength?: number
  /** Default `['completion', 'tools']`. */
  readonly capabilities?: ReadonlyArray<string>
  /** The architecture; default `'fake'`. */
  readonly family?: string
  /** Default `'3.8B'`. */
  readonly parameterSize?: string
  /** On-disk size in bytes; default 2_953_840_808 (what `ministral-3:3b` weighs). */
  readonly sizeBytes?: number
}

/** What `POST /api/pull` does for one model name. */
export type FakeOllamaPull =
  | {
      readonly kind: 'success'
      /** The download size the progress lines count to. Default the model's `sizeBytes`. */
      readonly totalBytes?: number
      /** How many progress lines between 0 and done. Default 4. */
      readonly steps?: number
      readonly chunkDelayMs?: number
      /** What the model looks like once installed. Default `{ name }`. */
      readonly model?: FakeOllamaModel
      /**
       * Keep what arrived when the client hangs up (a "Stop", a quit): the next
       * pull of the same name starts from the last progress step written, as
       * Ollama continues a partial download, instead of from zero.
       */
      readonly resumable?: boolean
    }
  /** The registry has no such name: the observed manifest error. */
  | { readonly kind: 'not-found' }
  /** The connection drops after this many lines; nothing is installed. */
  | { readonly kind: 'abort'; readonly afterLines: number }

export interface FakeOllamaOptions {
  /** What `/api/version` reports. Default {@link FAKE_OLLAMA_VERSION}. */
  readonly version?: string
  /**
   * The installed models. Default: one per `models` id of the server. `[]` is
   * a fresh install with nothing pulled yet; a successful pull adds to it.
   */
  readonly installed?: ReadonlyArray<FakeOllamaModel>
  /** Per model name; a name not listed pulls successfully with the defaults. */
  readonly pulls?: Readonly<Record<string, FakeOllamaPull>>
}

/** One tool call to encode, in the OpenAI shape the script is played in. */
export interface OllamaCallInput {
  readonly id?: string
  readonly name: string
  /** The JSON string the OpenAI wire carries; sent as an object when it parses. */
  readonly arguments: string
}

/** One assistant answer to encode on the native wire. */
export interface OllamaAnswer {
  readonly model: string
  readonly content: string | null
  readonly toolCalls: ReadonlyArray<OllamaCallInput> | undefined
  readonly promptTokens: number
  readonly completionTokens: number
}

const parseObject = (raw: string): Record<string, unknown> | undefined => {
  try {
    const value = JSON.parse(raw) as unknown
    return typeof value === 'object' && value !== null && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : undefined
  } catch {
    return undefined
  }
}

/**
 * The native call: arguments as an object; a string that does not parse is
 * sent VERBATIM (not observed on 0.40.24 — what a proxy or an older daemon
 * passes through, and what a client must not crash on).
 */
const toOllamaCall = (call: OllamaCallInput, index: number): Record<string, unknown> => ({
  ...(call.id === undefined ? {} : { id: call.id }),
  function: { index, name: call.name, arguments: parseObject(call.arguments) ?? call.arguments },
})

/** Text as Ollama streams it: a word per line, its leading whitespace kept. */
export const ollamaTextChunks = (content: string): ReadonlyArray<string> =>
  content.match(/\s*\S+\s*$|\s*\S+/g) ?? (content.length > 0 ? [content] : [])

const counts = (answer: OllamaAnswer): Record<string, unknown> => ({
  total_duration: 1_000_000,
  load_duration: 1000,
  prompt_eval_count: answer.promptTokens,
  prompt_eval_duration: 500_000,
  eval_count: answer.completionTokens,
  eval_duration: 500_000,
})

const line = (payload: unknown): string => `${JSON.stringify(payload)}\n`

/** The NDJSON lines of one streamed answer, final `done: true` line included. */
export const ollamaStreamLines = (answer: OllamaAnswer): ReadonlyArray<string> => {
  const head = { model: answer.model, created_at: CREATED_AT }
  const text = ollamaTextChunks(answer.content ?? '').map((chunk) =>
    line({ ...head, message: { role: 'assistant', content: chunk }, done: false })
  )
  const calls =
    answer.toolCalls === undefined
      ? []
      : [
          line({
            ...head,
            message: {
              role: 'assistant',
              content: '',
              tool_calls: answer.toolCalls.map(toOllamaCall),
            },
            done: false,
          }),
        ]
  const done = line({
    ...head,
    message: { role: 'assistant', content: '' },
    done: true,
    done_reason: 'stop',
    ...counts(answer),
  })
  return [...text, ...calls, done]
}

/** The one object of a `stream: false` answer. */
export const ollamaBufferedBody = (answer: OllamaAnswer): Record<string, unknown> => ({
  model: answer.model,
  created_at: CREATED_AT,
  message: {
    role: 'assistant',
    content: answer.content ?? '',
    ...(answer.toolCalls === undefined ? {} : { tool_calls: answer.toolCalls.map(toOllamaCall) }),
  },
  done: true,
  done_reason: 'stop',
  ...counts(answer),
})

/** Observed on 0.40.24: HTTP 500 with this body when the model calls an unoffered tool. */
export const ollamaUnknownToolBody = (name: string): { readonly error: string } => ({
  error: `tool '${name}' not found`,
})

/** Observed on 0.40.24: HTTP 404 with this body for a model that is not installed. */
export const ollamaModelNotFoundBody = (name: string): { readonly error: string } => ({
  error: `model '${name}' not found`,
})

/** Observed on 0.40.24, as the second line of a streamed pull of an unknown name. */
export const OLLAMA_PULL_NOT_FOUND_ERROR = 'pull model manifest: file does not exist'

const destroyedByServer = new WeakSet<ServerResponse>()

/** Whether the fake itself dropped this response (`abortAfterChunks`), not the client. */
export const wasDestroyedByServer = (res: ServerResponse): boolean => destroyedByServer.has(res)

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms))

/**
 * Write lines with the pacing a turn asks for. Stops early when the client
 * hangs up (a "Stop" button), and DESTROYS the socket after
 * `abortAfterChunks` lines, so the client sees a stream that ends with no
 * final line: neither `done: true` nor `data: [DONE]`. Resolves `true` when
 * every line went out and the response ended.
 */
export const writePacedLines = async (
  res: ServerResponse,
  lines: ReadonlyArray<string>,
  pacing: FakeLlmPacing | undefined
): Promise<boolean> => {
  const delay = pacing?.chunkDelayMs ?? 0
  for (const [index, chunk] of lines.entries()) {
    if (pacing?.abortAfterChunks !== undefined && index >= pacing.abortAfterChunks) {
      destroyedByServer.add(res)
      res.destroy()
      return false
    }
    if (delay > 0) await sleep(delay)
    if (res.destroyed) return false
    res.write(chunk)
  }
  res.end()
  return true
}

/** Send an Ollama-shaped JSON body. */
export const sendOllamaJson = (
  res: ServerResponse,
  status: number,
  body: unknown,
  headers: Readonly<Record<string, string>> = {}
): void => {
  // An explicit length, as Ollama's Go server sends for a small body: without it Bun's
  // `node:http` answers chunked, and a client that reads the body up to the end of the
  // stream (the desktop shell's version check) sees the chunk framing around the JSON.
  const text = JSON.stringify(body)
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': String(Buffer.byteLength(text)),
    ...headers,
  })
  res.end(text)
}

export const ollamaStreamHeaders = { 'content-type': 'application/x-ndjson' } as const

// ---------------------------------------------------------------------------
// The model store: /api/tags, /api/show, /api/pull, /api/version
// ---------------------------------------------------------------------------

const DEFAULT_CONTEXT_LENGTH = 32_768
const DEFAULT_SIZE_BYTES = 2_953_840_808

const digestOf = (name: string): string => createHash('sha256').update(name).digest('hex')

const familyOf = (model: FakeOllamaModel): string => model.family ?? 'fake'

const detailsOf = (model: FakeOllamaModel): Record<string, unknown> => ({
  parent_model: '',
  format: 'gguf',
  family: familyOf(model),
  families: [familyOf(model)],
  parameter_size: model.parameterSize ?? '3.8B',
  quantization_level: 'Q4_K_M',
})

/** One `/api/tags` entry, as 0.40.24 lists a GGUF model. */
const tagOf = (model: FakeOllamaModel): Record<string, unknown> => ({
  name: model.name,
  model: model.name,
  modified_at: CREATED_AT,
  size: model.sizeBytes ?? DEFAULT_SIZE_BYTES,
  digest: digestOf(model.name),
  details: {
    ...detailsOf(model),
    context_length: model.contextLength ?? DEFAULT_CONTEXT_LENGTH,
  },
  capabilities: model.capabilities ?? ['completion', 'tools'],
})

/** The `/api/show` body, reduced to the fields a client reads. */
const showOf = (model: FakeOllamaModel): Record<string, unknown> => ({
  modelfile: '',
  parameters: '',
  template: '',
  details: detailsOf(model),
  model_info: {
    'general.architecture': familyOf(model),
    [`${familyOf(model)}.context_length`]: model.contextLength ?? DEFAULT_CONTEXT_LENGTH,
  },
  capabilities: model.capabilities ?? ['completion', 'tools'],
  modified_at: CREATED_AT,
})

/**
 * The progress lines of a successful pull (shape from the API documentation;
 * not observed), from progress step `from` (0 for a fresh pull, the step a
 * resumable pull stopped at otherwise).
 */
const pullSuccessLines = (
  name: string,
  pull: Extract<FakeOllamaPull, { kind: 'success' }>,
  sizeBytes: number,
  from = 0
): ReadonlyArray<string> => {
  const total = pull.totalBytes ?? sizeBytes
  const steps = Math.max(1, pull.steps ?? 4)
  const digest = `sha256:${digestOf(name)}`
  const first = Math.min(Math.max(0, from), steps)
  const progress = Array.from({ length: steps + 1 - first }, (_, index) =>
    line({
      status: `pulling ${digestOf(name).slice(0, 12)}`,
      digest,
      total,
      completed: Math.round((total * (first + index)) / steps),
    })
  )
  return [
    line({ status: 'pulling manifest' }),
    ...progress,
    line({ status: 'verifying sha256 digest' }),
    line({ status: 'writing manifest' }),
    line({ status: 'success' }),
  ]
}

/** The mutable model store of one fake daemon. */
export interface FakeOllamaStore {
  readonly version: string
  readonly installed: () => ReadonlyArray<FakeOllamaModel>
  readonly find: (name: string | undefined) => FakeOllamaModel | undefined
  readonly tags: (res: ServerResponse) => void
  readonly show: (res: ServerResponse, name: string | undefined) => void
  readonly pull: (res: ServerResponse, name: string | undefined, stream: boolean) => Promise<void>
}

/**
 * A name matches an installed model exactly, or with the implicit `:latest`
 * tag Ollama adds to a bare name.
 */
const sameModel = (a: string, b: string): boolean =>
  a === b || `${a}:latest` === b || a === `${b}:latest`

/**
 * A resumable pull: its lines from the step `reached` holds for `model`,
 * paced, recording each progress step as it goes out, so a client that hangs
 * up leaves the next pull to continue from there. Resolves `true` when the
 * pull went to its end (the step is then forgotten).
 */
const writeResumable = async (
  res: ServerResponse,
  model: string,
  pull: Extract<FakeOllamaPull, { kind: 'success' }>,
  state: { readonly installedModel: FakeOllamaModel; readonly reached: Map<string, number> }
): Promise<boolean> => {
  const { installedModel, reached } = state
  const from = reached.get(model) ?? 0
  const lines = pullSuccessLines(model, pull, installedModel.sizeBytes ?? DEFAULT_SIZE_BYTES, from)
  const delay = pull.chunkDelayMs ?? 0
  const steps = Math.max(1, pull.steps ?? 4)
  // Line 0 is the manifest; lines 1..(steps - from + 1) are progress steps.
  for (const [index, chunk] of lines.entries()) {
    if (delay > 0) await sleep(delay)
    if (res.destroyed) return false
    res.write(chunk)
    const step = from + index - 1
    if (index >= 1 && step <= steps) reached.set(model, step)
  }
  res.end()
  reached.delete(model)
  return true
}

export const createFakeOllamaStore = (
  options: FakeOllamaOptions | undefined,
  serverModels: ReadonlyArray<string>
): FakeOllamaStore => {
  const installed: FakeOllamaModel[] = [
    ...(options?.installed ?? serverModels.map((name) => ({ name }))),
  ]
  const find = (name: string | undefined): FakeOllamaModel | undefined =>
    name === undefined ? undefined : installed.find((model) => sameModel(model.name, name))
  // The progress step each resumable pull reached before its client hung up.
  const reached = new Map<string, number>()

  return {
    version: options?.version ?? FAKE_OLLAMA_VERSION,
    installed: () => [...installed],
    find,
    tags: (res) => sendOllamaJson(res, 200, { models: installed.map(tagOf) }),
    show: (res, name) => {
      const model = find(name)
      if (model === undefined) return sendOllamaJson(res, 404, ollamaModelNotFoundBody(name ?? ''))
      return sendOllamaJson(res, 200, showOf(model))
    },
    pull: async (res, name, stream) => {
      const model = name ?? ''
      const pull = options?.pulls?.[model] ?? { kind: 'success' }
      if (pull.kind === 'not-found') {
        if (!stream) return sendOllamaJson(res, 500, { error: OLLAMA_PULL_NOT_FOUND_ERROR })
        res.writeHead(200, ollamaStreamHeaders)
        await writePacedLines(
          res,
          [line({ status: 'pulling manifest' }), line({ error: OLLAMA_PULL_NOT_FOUND_ERROR })],
          undefined
        )
        return
      }
      const installedModel =
        pull.kind === 'success' ? (pull.model ?? { name: model }) : { name: model }
      const lines = pullSuccessLines(
        model,
        pull.kind === 'success' ? pull : { kind: 'success' },
        installedModel.sizeBytes ?? DEFAULT_SIZE_BYTES
      )
      if (pull.kind === 'abort') {
        res.writeHead(200, ollamaStreamHeaders)
        await writePacedLines(res, lines, { abortAfterChunks: pull.afterLines })
        return
      }
      const install = (): void => {
        if (find(model) === undefined) installed.push(installedModel)
      }
      if (!stream) {
        install()
        return sendOllamaJson(res, 200, { status: 'success' })
      }
      res.writeHead(200, ollamaStreamHeaders)
      if (pull.kind === 'success' && pull.resumable === true) {
        if (await writeResumable(res, model, pull, { installedModel, reached })) install()
        return
      }
      // Installed once the last line is out: `/api/tags` mid-pull does not list it yet.
      if (await writePacedLines(res, lines, { chunkDelayMs: pull.chunkDelayMs ?? 0 })) install()
    },
  }
}
