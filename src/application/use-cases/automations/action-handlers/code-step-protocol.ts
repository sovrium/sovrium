/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { isRecord } from '@/domain/kernel/config-parsing/plain-object'
import { readCallRejection, type CallRejection } from './call-rejection'
import type { StepLogEntry } from './shared'

/**
 * The messages a code step and the server exchange across the worker thread
 * the step runs on (ADR-050 D3). Pure: no worker, no clock, no I/O, so every
 * shape is unit-tested.
 *
 * - The server starts the worker with a `CodeStepStart` as its `workerData`:
 *   the JavaScript to run (already transpiled) and the step's DATA context —
 *   `inputData`, `env`, `run` — copied by structured clone. It is never a
 *   message: the worker runs what it was CREATED with, and treats the message
 *   channel as answers to its own calls, so nothing posted to it later can
 *   become code.
 * - The step's FUNCTION members cross as messages: an `action` call is
 *   answered by an `action-result` with the same id; `log` entries and
 *   `console` output are one-way.
 * - The step ends with `done`. When what ended it is the very error one of its
 *   calls was answered with, `done` names that call (`failedCall`). The server
 *   alone knows why the call failed, and reads the id against the calls it
 *   answered itself, so an id it does not know says nothing.
 */

/** The data half of a code step's `context`, copied into the worker. */
export interface CodeStepData {
  readonly inputData: Readonly<Record<string, unknown>>
  readonly env: Readonly<Record<string, string>>
  readonly run: { readonly attempt: number }
  /** A read model's checked params (`context.params`); absent for a code step. */
  readonly params?: Readonly<Record<string, unknown>>
}

/**
 * What a worker is created with (`workerData`): the code to run and its data
 * context. `sealed` runs it in the sealed realm a read model's code runs in
 * (`code-step-sealed-realm.ts`), where its context is its params and its
 * action calls, and nothing of the host's.
 */
export interface CodeStepStart {
  readonly source: string
  readonly data: CodeStepData
  readonly sealed?: boolean
  /** The code only computes: its context has no `actions`. */
  readonly computesOnly?: boolean
}

/**
 * Server → worker: the answer to one `action` call. A failed call carries its
 * message and, for a request that did not succeed, why in fields
 * (`rejection`), which the worker sets on the `Error` the script catches.
 */
export type ToWorker = {
  readonly type: 'action-result'
  readonly id: string
  readonly ok: boolean
  readonly value?: unknown
  readonly error?: string
  readonly rejection?: CallRejection
}

/** Which action a step called: a template by name, or a native type and operator. */
export type ActionTarget =
  | { readonly kind: 'ref'; readonly name: string }
  | { readonly kind: 'native'; readonly type: string; readonly operator: string }

/** Worker → server. */
export type FromWorker =
  | {
      readonly type: 'action'
      readonly id: string
      readonly target: ActionTarget
      readonly props: Readonly<Record<string, unknown>> | undefined
    }
  | {
      readonly type: 'log'
      readonly level: StepLogEntry['level']
      readonly args: readonly unknown[]
    }
  | {
      readonly type: 'console'
      readonly level: 'log' | 'info' | 'warn' | 'error' | 'debug'
      readonly text: string
    }
  | {
      readonly type: 'done'
      readonly ok: boolean
      readonly output?: Readonly<Record<string, unknown>>
      readonly error?: string
      /** The id of the `action` call whose own error ended the step, uncaught or thrown again. */
      readonly failedCall?: string
      /**
       * The whole of an error the script never handled, one text per entry,
       * for the server's log alone: the run keeps `error`.
       */
      readonly unhandled?: readonly string[]
    }

const LOG_LEVELS: ReadonlySet<unknown> = new Set(['debug', 'info', 'warn', 'error'])
const CONSOLE_LEVELS: ReadonlySet<unknown> = new Set(['log', 'info', 'warn', 'error', 'debug'])

const decodeTarget = (value: unknown): ActionTarget | undefined => {
  if (!isRecord(value)) return undefined
  if (value['kind'] === 'ref' && typeof value['name'] === 'string') {
    return { kind: 'ref', name: value['name'] }
  }
  if (
    value['kind'] === 'native' &&
    typeof value['type'] === 'string' &&
    typeof value['operator'] === 'string'
  ) {
    return { kind: 'native', type: value['type'], operator: value['operator'] }
  }
  return undefined
}

const decodeAction = (message: Readonly<Record<string, unknown>>): FromWorker | undefined => {
  const target = decodeTarget(message['target'])
  const { id, props } = message
  if (typeof id !== 'string' || target === undefined) return undefined
  if (props !== undefined && !isRecord(props)) return undefined
  return { type: 'action', id, target, props }
}

const decodeDone = (message: Readonly<Record<string, unknown>>): FromWorker | undefined => {
  if (typeof message['ok'] !== 'boolean') return undefined
  const { output, error, failedCall, unhandled } = message
  return {
    type: 'done',
    ok: message['ok'],
    ...(isRecord(output) ? { output } : {}),
    ...(typeof error === 'string' ? { error } : {}),
    ...(typeof failedCall === 'string' ? { failedCall } : {}),
    ...(Array.isArray(unhandled)
      ? { unhandled: unhandled.filter((text) => typeof text === 'string') }
      : {}),
  }
}

/**
 * Read a message a worker posted, or `undefined` for anything that is not one
 * of the four shapes — the server ignores it rather than trusting it.
 */
const decodeLog = (message: Readonly<Record<string, unknown>>): FromWorker | undefined =>
  LOG_LEVELS.has(message['level']) && Array.isArray(message['args'])
    ? {
        type: 'log',
        level: message['level'] as StepLogEntry['level'],
        args: message['args'] as readonly unknown[],
      }
    : undefined

const decodeConsole = (message: Readonly<Record<string, unknown>>): FromWorker | undefined =>
  CONSOLE_LEVELS.has(message['level']) && typeof message['text'] === 'string'
    ? {
        type: 'console',
        level: message['level'] as 'log' | 'info' | 'warn' | 'error' | 'debug',
        text: message['text'],
      }
    : undefined

const DECODERS: Readonly<
  Record<string, (message: Readonly<Record<string, unknown>>) => FromWorker | undefined>
> = { action: decodeAction, log: decodeLog, console: decodeConsole, done: decodeDone }

/**
 * Read a message a worker posted, or `undefined` for anything that is not one
 * of the four shapes — the server ignores it rather than trusting it.
 */
export const decodeFromWorker = (message: unknown): FromWorker | undefined => {
  if (!isRecord(message)) return undefined
  const { type } = message
  return typeof type === 'string' && Object.hasOwn(DECODERS, type)
    ? DECODERS[type]?.(message)
    : undefined
}

/** The answer to an `action` call: its output, or the reason it failed and why in fields. */
export const actionResult = (
  id: string,
  settled:
    { readonly ok: true; readonly value: unknown } | { readonly ok: false; readonly error: unknown }
): ToWorker => {
  if (settled.ok) return { type: 'action-result', id, ok: true, value: settled.value }
  const rejection = readCallRejection(settled.error)
  return {
    type: 'action-result',
    id,
    ok: false,
    error: settled.error instanceof Error ? settled.error.message : String(settled.error),
    ...(rejection === undefined ? {} : { rejection }),
  }
}

/** The class of an object that is not plain data (a list or a plain object), or `undefined`. */
const classKind = (value: object): string | undefined => {
  const prototype: unknown = Object.getPrototypeOf(value)
  if (Array.isArray(value) || prototype === Object.prototype || prototype === null) return undefined
  return value.constructor?.name ?? 'object'
}

/** The kind of a value structured clone refuses, as the refusal names it. */
const uncloneableKind = (value: unknown): string | undefined => {
  if (typeof value === 'function' || typeof value === 'symbol') return typeof value
  if (value === null || typeof value !== 'object' || value instanceof Date) return undefined
  return classKind(value)
}

/**
 * The first path of a value structured clone cannot copy — a function, a
 * symbol, an object whose prototype is a class with methods — or `undefined`.
 * Plain data (text, numbers, booleans, `null`, lists, objects, dates) passes.
 */
const firstUncloneable = (
  value: unknown,
  path: string,
  seen: ReadonlySet<unknown>
): { readonly path: string; readonly kind: string } | undefined => {
  const kind = uncloneableKind(value)
  if (kind !== undefined) return { path, kind }
  if (value === null || typeof value !== 'object' || value instanceof Date || seen.has(value)) {
    return undefined
  }
  const next = new Set([...seen, value])
  return Object.entries(value as Record<string, unknown>)
    .map(([key, child]) => firstUncloneable(child, `${path}.${key}`, next))
    .find((found) => found !== undefined)
}

/**
 * Why the step's data context cannot be copied into the worker, naming the
 * path and the kind of value, never its content — or `undefined`.
 */
export const contextCloneRefusal = (data: CodeStepData): string | undefined => {
  const found = (['inputData', 'env', 'run'] as const)
    .map((key) => firstUncloneable(data[key], key, new Set()))
    .find((entry) => entry !== undefined)
  return found === undefined
    ? undefined
    : `code action context: ${found.path} cannot be passed to the code step (${found.kind})`
}

/** The message a step stopped at its budget fails with. */
export const timeoutMessage = (timeoutMs: number): string =>
  `code action exceeded timeout of ${String(timeoutMs)}ms`
