/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { UNATTRIBUTED_BUCKET } from '@/application/ports/services/storage-service'
import {
  classifyStepRead,
  type StepAction,
} from '@/domain/models/app/automations/step-read-service'
import { isRecord, type Raw } from '../document/run'
import type { RunWrittenFiles } from '../run-written-files'
import type { ActionRunContext, AutomationContext } from '../shared'
import type { App } from '@/domain/models/app'

/**
 * WHAT THIS RUN PRODUCED: the steps of an automation that write a file, and
 * the files they wrote — by their outputs, and by the run's ledger.
 *
 * A file reference from run data may only name one of these (`ref-origin.ts`
 * decides who chose a reference; this module answers what it may then name).
 */

/** The kind of reference a value is, as far as its shape decides what it reaches. */
export const formOf = (value: unknown): string => {
  if (typeof value === 'string') return 'key'
  if (!isRecord(value)) return 'none'
  if (typeof value['step'] === 'string') return 'step'
  if (typeof value['asset'] === 'string') return 'asset'
  if (isRecord(value['record'])) return 'record'
  if (typeof value['url'] === 'string') return 'url'
  if (typeof value['key'] === 'string') return 'keyed'
  return 'file' in value ? `input:${formOf(value['file'])}` : 'keyed'
}

/** What a reference reads: the `file` of a `{ file, pages }` input, else the reference itself. */
const readBy = (ref: unknown): unknown =>
  isRecord(ref) && formOf(ref).startsWith('input:') ? ref['file'] : ref

const FILE_STEP_TYPES: ReadonlySet<unknown> = new Set(['document', 'pdf', 'file'])

/** Operators of another family that write a file, returned as their output's `file`. */
const FILE_WRITING_OPERATORS: ReadonlySet<string> = new Set(['calendar/exportIcs'])

/** A `file` operator that removes a file: it reads none, and it writes none either. */
const REMOVES_A_FILE: ReadonlySet<string> = new Set(['file/delete'])

/** Whether a declared step is an operator of another family that returns its file as `file`. */
const returnsFileBeside = (action: Raw): boolean =>
  FILE_WRITING_OPERATORS.has(`${String(action['type'])}/${String(action['operator'])}`)

/**
 * Whether a declared step writes a file: a document, PDF or file operator the
 * step-read classification says reads no stored file (`none`). What a writer
 * hands on is a file it just wrote. An operator that reads stored files —
 * `list`, `getMetadata`, `signUrl`, `download`, `inspect`, the parsers — is
 * classified as a read (`unknown`), and the keys its output carries name files
 * this run did NOT produce: counting them would let run data name any file
 * they list. An operator no classification knows does not count either.
 */
const writesFile = (app: App, action: Raw): boolean => {
  if (returnsFileBeside(action)) return true
  if (!FILE_STEP_TYPES.has(action['type'])) return false
  if (REMOVES_A_FILE.has(`${String(action['type'])}/${String(action['operator'])}`)) return false
  return classifyStepRead(app, action as StepAction).kind === 'none'
}

/**
 * Whether the step `step` of the automation is an operator of another family
 * that returns its file beside its own fields, as `file` (`calendar/exportIcs`).
 */
export const stepReturnsFileBeside = (
  app: App,
  automation: AutomationContext,
  step: string
): boolean => stepNamesWhere(app, automation, returnsFileBeside).has(step)

/** The names of every step of the automation `keeps`, nested ones included. */
const stepNamesWhere = (
  app: App,
  automation: AutomationContext,
  keeps: (action: Raw) => boolean
): ReadonlySet<string> => {
  const declared = app.automations?.find((candidate) => candidate.name === automation.name)
  const walk = (value: unknown): readonly string[] => {
    if (Array.isArray(value)) return value.flatMap(walk)
    if (!isRecord(value)) return []
    const own = typeof value['name'] === 'string' && keeps(value) ? [value['name']] : []
    return [...own, ...Object.values(value).flatMap(walk)]
  }
  return new Set(walk(declared?.actions))
}

const isWrittenFile = (value: unknown): value is Raw =>
  isRecord(value) && typeof value['key'] === 'string' && value['key'] !== ''

/**
 * The files a writing step's output says it wrote: the output itself (`key`,
 * with its `bucket` when attached), each part of a split (`files`), and — for
 * an operator of another family that returns its file beside its own fields
 * (`calendar/exportIcs`), and for no other step — its `file`. Nothing else it
 * carries: a source it read from is not a file it wrote.
 */
const writtenFilesOf = (output: unknown, fileBeside: boolean): readonly Raw[] => {
  if (!isRecord(output)) return []
  const parts = Array.isArray(output['files']) ? output['files'].filter(isWrittenFile) : []
  const beside = fileBeside && isWrittenFile(output['file']) ? [output['file']] : []
  return [...(isWrittenFile(output) ? [output] : []), ...parts, ...beside]
}

/** What this run produced: the names of its file steps and the files they wrote. */
interface RunFiles {
  readonly steps: ReadonlySet<string>
  readonly keys: ReadonlyMap<string, string | undefined>
}

const runFilesOf = (
  app: App,
  automation: AutomationContext,
  runContext: ActionRunContext | undefined
): RunFiles => {
  const steps = fileWritingSteps(app, automation)
  const besideSteps = stepNamesWhere(app, automation, returnsFileBeside)
  const outputs = Object.entries(runContext?.previousSteps ?? {}).filter(([name]) =>
    steps.has(name)
  )
  const keys = new Map(
    outputs
      .flatMap(([name, output]) => writtenFilesOf(output, besideSteps.has(name)))
      .map((file) => [
        String(file['key']),
        typeof file['bucket'] === 'string' ? file['bucket'] : undefined,
      ])
  )
  return { steps, keys }
}

/** Whether `key` is a file this run wrote, in `bucket` (`undefined`: a temporary one). */
const wroteFile = (run: RunFiles, key: unknown, bucket: unknown): boolean =>
  typeof key === 'string' &&
  run.keys.has(key) &&
  run.keys.get(key) === (typeof bucket === 'string' ? bucket : undefined)

/** Whether a reference from run data names a file this run produced. */
const namesRunFile = (ref: unknown, run: RunFiles): boolean => {
  const inner = readBy(ref)
  if (typeof inner === 'string') return wroteFile(run, inner, undefined)
  const form = formOf(inner)
  if (form === 'step' && isRecord(inner)) return run.steps.has(String(inner['step']))
  return form === 'keyed' && isRecord(inner) && wroteFile(run, inner['key'], inner['bucket'])
}

/**
 * Whether a key-named reference (a key, or `{ key, bucket? }`, inside a
 * `{ file }` wrapper too) names a file the run's ledger says this run stored,
 * in that bucket (none named: a temporary file). It covers the file a step of
 * a code step's actions wrote, which no previous step's output carries.
 */
const namesLedgerFile = (ref: unknown, written: RunWrittenFiles | undefined): boolean => {
  const named = keyNamedBy(ref)
  return (
    named !== undefined && written?.has(named.bucket ?? UNATTRIBUTED_BUCKET, named.key) === true
  )
}

/** The key (and bucket) a key-named reference names, inside a `{ file }` wrapper too. */
const keyNamedBy = (
  ref: unknown
): { readonly key: string; readonly bucket: string | undefined } | undefined => {
  const inner = readBy(ref)
  if (typeof inner === 'string') return inner === '' ? undefined : { key: inner, bucket: undefined }
  if (formOf(inner) !== 'keyed' || !isRecord(inner)) return undefined
  const { key, bucket } = inner
  return typeof key === 'string' && key !== ''
    ? { key, bucket: typeof bucket === 'string' ? bucket : undefined }
    : undefined
}

/** The step a `{ step }` reference names (inside a `{ file }` wrapper too), or `undefined`. */
export const stepNamed = (ref: unknown): string | undefined => {
  const inner = readBy(ref)
  return isRecord(inner) && typeof inner['step'] === 'string' ? inner['step'] : undefined
}

/** The names of every step of the automation that writes a file, nested ones included. */
export const fileWritingSteps = (app: App, automation: AutomationContext): ReadonlySet<string> =>
  stepNamesWhere(app, automation, (action) => writesFile(app, action))

/**
 * Whether a reference from run data names a file this run produced: one of its
 * file steps (`{ step }`), or a key a step of this run wrote, by that step's
 * output or by the run's ledger.
 */
export const namesFileOfRun = (
  ref: unknown,
  scope: {
    readonly app: App
    readonly automation: AutomationContext
    readonly runContext: ActionRunContext | undefined
  }
): boolean =>
  namesRunFile(ref, runFilesOf(scope.app, scope.automation, scope.runContext)) ||
  namesLedgerFile(ref, scope.automation.writtenFiles)
