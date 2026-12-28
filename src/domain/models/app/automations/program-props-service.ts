/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { isRecord } from '@/domain/kernel/config-parsing/plain-object'

/**
 * The props of a step that hold a PROGRAM: a text handed to an interpreter,
 * where a value would be read as part of the program.
 *
 * This table is the one place a program is declared. Everything that fills in
 * a step reads it: a program is set apart before any value is written in the
 * step, no general pass reads it, and one function writes it
 * (`application/use-cases/automations/step-program.ts`). A new kind of step
 * holding a program gets its row here, and nothing else to remember.
 *
 * Pure.
 */

type RawRecord = Readonly<Record<string, unknown>>

/** What reads the program: the JavaScript engine, or the shell of a host. */
export type ProgramKind = 'source' | 'command'

/** The prop of a step that holds its program, and what reads it. */
export interface ProgramProp {
  readonly prop: string
  readonly kind: ProgramKind
}

/** Every step holding a program, by `type/operator`. */
export const PROGRAM_PROPS: Readonly<Record<string, ProgramProp>> = {
  'code/runTypescript': { prop: 'code', kind: 'source' },
  'ssh/command': { prop: 'command', kind: 'command' },
}

/** The program prop of a step of this type and operator, or `undefined`. */
export const programPropOf = (type: unknown, operator: unknown): ProgramProp | undefined => {
  const key = `${String(type)}/${String(operator)}`
  return Object.hasOwn(PROGRAM_PROPS, key) ? PROGRAM_PROPS[key] : undefined
}

/**
 * `step` with each program it holds replaced by what `map` answers: its own, and
 * those of the steps of its loop body or of its branches, at any depth. A `$ref`
 * is not followed.
 */
export const mapPrograms = (
  step: RawRecord,
  map: (program: unknown, declared: ProgramProp) => unknown
): RawRecord => {
  const { type, operator, props } = step
  if (!isRecord(props)) return step
  const declared = programPropOf(type, operator)
  if (declared !== undefined) {
    const { prop } = declared
    return prop in props
      ? { ...step, props: { ...props, [prop]: map(props[prop], declared) } }
      : step
  }
  const within = (holder: RawRecord): RawRecord => {
    const { actions } = holder
    if (!Array.isArray(actions)) return holder
    const mapped = actions.map((child) => (isRecord(child) ? mapPrograms(child, map) : child))
    return { ...holder, actions: mapped }
  }
  if (type === 'loop') return { ...step, props: within(props) }
  const { paths } = props
  if (type !== 'path' || !Array.isArray(paths)) return step
  const branches = paths.map((path) => (isRecord(path) ? within(path) : path))
  return { ...step, props: { ...props, paths: branches } }
}

/**
 * What `command` holds that a command fixed in the config may not. `$env` is named
 * first, braces around it or not: it alone is refused in args and stdin too.
 */
export const unfixedPartOf = (
  command: string
): 'template' | 'environment' | 'control character' | undefined => {
  if (command.includes('$env.')) return 'environment'
  if (command.includes('{{')) return 'template'
  // eslint-disable-next-line no-control-regex -- the refusal is exactly the control characters
  return /[\u0000-\u001f\u007f]/.test(command) ? 'control character' : undefined
}

/** Where a value `$env` fills goes instead: args and stdin refuse it as the command does. */
export const ENVIRONMENT_IN_COMMAND_ADVICE =
  'write the word in the config, or keep the value on the host'
