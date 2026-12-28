/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { isRecord } from '@/domain/kernel/config-parsing/plain-object'
import { holdsTemplate } from './open-trigger-service'
import {
  ENVIRONMENT_IN_COMMAND_ADVICE,
  programPropOf,
  unfixedPartOf,
} from './program-props-service'
import {
  describeThrough,
  substituteVarsInString,
  type ReachedStep,
} from './reachable-steps-service'
import { stepRootsOf, type StepRoot } from './step-roots-service'

/**
 * What the program of a step may not hold, refused at validation
 * (`program-props-service` lists the steps that hold one):
 *
 *   - a code step in a loop or a branch whose source names a value of the run
 *     (`{{…}}`): no `{{…}}` is filled in inside a source, wherever the step is,
 *     so the value goes through `inputData`. The comment lines a source opens
 *     with are not read. At the top level the braces are plain text, and stay;
 *   - an ssh command reading a variable of its named action that the run or the
 *     environment fills: a command is fixed in the config.
 *
 * The program judged is the one the author wrote, before any variable is written
 * in it: a `$ref` that hands a code action a value of the run puts no `{{…}}` in
 * its source. Every step a root can run is judged as part of it, and every named
 * action on its own, so one nothing runs yet is refused too. Runs over the
 * config as written. Pure.
 */

type RawRecord = Readonly<Record<string, unknown>>

/** The program `step` holds as its author wrote it, or `undefined`. */
const programOf = (step: RawRecord) => {
  const declared = programPropOf(step['type'], step['operator'])
  if (declared === undefined) return undefined
  const text = isRecord(step['props']) ? step['props'][declared.prop] : undefined
  return typeof text === 'string' ? { kind: declared.kind, text } : undefined
}

/** Where a step is written, and the owners the walk went through to reach it. */
const whereOf = (root: StepRoot, step: RawRecord, through: ReachedStep['through']): string => {
  const owner = root.label.replace(/^action template/, 'action')
  return `Step '${String(step['name'] ?? '(unnamed)')}' of ${owner}${describeThrough(through)}`
}

/**
 * The lines a source opens with that are blank or only a `//` comment, up to its
 * first other line. No string or template can be open there, so they are comments
 * whatever follows; further down, a line starting with `//` may stand inside one,
 * and is read. A line ends where the language ends it, a lone `\r` included.
 */
const OPENING_COMMENT_LINES = /^(?:[ \t]*(?:\/\/.*)?(?:[\n\r\u2028\u2029]|$))+/

/** Why a nested source is refused, or nothing. */
const sourceRefusals = (where: string, source: string): readonly string[] => {
  const read = source.replace(OPENING_COMMENT_LINES, '')
  const reference = /\{\{[\s\S]*?\}\}/.exec(read)?.[0]
  return reference === undefined
    ? []
    : [
        `${where} names ${reference} in its code. Pass it in inputData, and read context.inputData in the code.`,
      ]
}

/** What fills a variable a command reads, when it is not the configuration's own word, and what to do. */
const fillerOf = (
  value: unknown
): { readonly filler: string; readonly advice: string } | undefined => {
  const text = value === undefined || value === null ? '' : String(value)
  const environment = /\$env\.\w*/.exec(text)?.[0]
  if (environment !== undefined) {
    return { filler: `from ${environment}`, advice: ENVIRONMENT_IN_COMMAND_ADVICE }
  }
  const advice = 'pass the value in args or stdin'
  if (holdsTemplate(value)) return { filler: 'from the run', advice }
  return unfixedPartOf(text) === undefined
    ? undefined
    : { filler: 'with a control character', advice }
}

/** Why a command that reads variables is refused: one message per variable it may not read. */
const commandRefusals = (
  where: string,
  command: string,
  scope: ReachedStep['scope']
): readonly string[] =>
  Object.entries(scope?.vars ?? {}).flatMap(([name, value]) => {
    const reads = substituteVarsInString(command, { [name]: '' }) !== command
    const filled = reads ? fillerOf(value) : undefined
    return filled === undefined
      ? []
      : [
          `${where} fills the variable '${name}' of the action '${scope?.action ?? ''}' ${filled.filler}, and its command reads $${name}. An ssh command is fixed in the config: ${filled.advice}.`,
        ]
  })

const stepRefusals = (root: StepRoot, reached: ReachedStep): readonly string[] => {
  const program = programOf(reached.step)
  if (program === undefined) return []
  const { step, through, scope, nested } = reached
  if (program.kind === 'command') {
    // The last owner is the action the message names on its own.
    return commandRefusals(whereOf(root, step, through.slice(0, -1)), program.text, scope)
  }
  return nested ? sourceRefusals(whereOf(root, step, through), program.text) : []
}

/**
 * Refuse every step whose program holds what only a value may.
 *
 * @returns one message per refusal, empty when every program is sound
 */
export function validateStepPrograms(config: unknown): readonly string[] {
  if (!isRecord(config)) return []
  const messages = stepRootsOf(config, (step) => programOf(step) !== undefined).flatMap((root) =>
    root.steps.flatMap((reached) => stepRefusals(root, reached))
  )
  return [...new Set(messages)]
}
