/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The program a step holds: the source of a code action, the command of an ssh
 * one (`domain/models/app/automations/program-props-service.ts` lists them).
 *
 * It is set apart before anything is filled in ({@link holdPrograms}), with the
 * variables its text names and who gave each, and {@link writeStepProgram}
 * alone turns it back into text, whatever holds the step: an automation, a loop, a
 * branch, a named action, a call made from code.
 *
 * Who gave a text decides how it is written. The configuration's own words (a
 * default, a text of `$vars` without a template, `$env.NAME`) are part of the
 * program, written as they are. What a run holds is a value: in a source it is
 * written as one (`./program-text`), and a command takes none.
 */

import { holdsTemplate } from '@/domain/models/app/automations/open-trigger-service'
import {
  ENVIRONMENT_IN_COMMAND_ADVICE,
  mapPrograms,
  programPropOf,
  unfixedPartOf,
  type ProgramKind,
} from '@/domain/models/app/automations/program-props-service'
import { substituteVarsInString } from '@/domain/models/app/automations/reachable-steps-service'
import {
  ENV_TEMPLATE_ROOT,
  fillAuthoredReferences,
  referenceAuthoredValues,
} from './authored-references'
import { writeInProgram, type ProgramPlace } from './program-text'
import { resolveRunContextValue } from './resolve-trigger-data'
import type { TemplateRenderer } from '@/application/ports/services/template-engine'

type Values = Readonly<Record<string, unknown>>

/** What a variable holds, by who gave it. */
export type ProgramVariable =
  /** The configuration's own words. */
  | { readonly written: unknown }
  /** Words of the configuration that read the run, filled in when the program is written. */
  | { readonly template: unknown }
  /** What code passed. */
  | { readonly value: unknown }

/** The named action a program is written in, and the variables it may name. */
export interface ProgramScope {
  readonly action: string
  readonly variables: Readonly<Record<string, ProgramVariable>>
}

/**
 * A program set apart. Tagged, so the passes that rewrite the texts of a step
 * take it for a value and leave it whole (`mapStringsDeep` walks plain objects
 * only); shown, it is the text the configuration wrote.
 */
interface HeldProgram extends Partial<ProgramScope> {
  readonly [Symbol.toStringTag]: typeof HELD
  readonly kind: ProgramKind
  readonly source: string
  readonly toString: () => string
  readonly toJSON: () => string
}

const HELD = 'StepProgram'

/** Whether `value` is a program set apart. */
export const isHeldProgram = (value: unknown): value is HeldProgram =>
  Object.prototype.toString.call(value) === `[object ${HELD}]`

/** A reference of the configuration, or a variable: the names a program is written at. */
const REFERENCE = /\$env\.[A-Z][A-Z0-9_]*|\$([A-Za-z_][A-Za-z0-9_]*)/g

const textOf = (value: unknown): string =>
  value === undefined || value === null ? '' : String(value)

/** The program as the configuration reads: a value code passed keeps its name. */
const shownText = (source: string, variables: ProgramScope['variables']): string => {
  const shown = Object.entries(variables).flatMap(([name, variable]) => {
    if ('value' in variable) return []
    return [[name, 'written' in variable ? variable.written : variable.template] as const]
  })
  return substituteVarsInString(source, Object.fromEntries(shown))
}

const held = (source: string, kind: ProgramKind, scope: ProgramScope | undefined): HeldProgram => {
  const names = new Set([...source.matchAll(REFERENCE)].map(([, name]) => name))
  const variables = Object.fromEntries(
    Object.entries(scope?.variables ?? {}).filter(([name]) => names.has(name))
  )
  const shown = (): string => shownText(source, variables)
  return {
    [Symbol.toStringTag]: HELD,
    kind,
    source,
    ...(scope === undefined ? {} : { action: scope.action, variables }),
    toString: shown,
    toJSON: shown,
  }
}

/**
 * `step` with every program it holds set apart, a loop's and a branch's steps
 * included, read in `scope` when a named action holds it. One already set apart
 * keeps the scope it was found in.
 */
export const holdPrograms = <S extends Values>(step: S, scope?: ProgramScope): S =>
  mapPrograms(step, (program, { kind }) =>
    typeof program === 'string' ? held(program, kind, scope) : program
  ) as S

/** `step` with every program it holds shown as the configuration wrote it: for a reader, never to run. */
export const showPrograms = <S extends Values>(step: S): S =>
  mapPrograms(step, (program) => (isHeldProgram(program) ? String(program) : program)) as S

/** The variables of a named action a step runs by `$ref`: a text that reads the run is the run's. */
export const referencedScope = (action: string, vars: Values): ProgramScope => ({
  action,
  variables: Object.fromEntries(
    Object.entries(vars).map(([name, value]): readonly [string, ProgramVariable] => [
      name,
      holdsTemplate(value) ? { template: value } : { written: value },
    ])
  ),
})

/** The variables of a named action code calls: what it passed is the run's, whatever it holds. */
export const calledScope = (action: string, defaults: Values, passed: Values): ProgramScope => {
  const given = Object.entries(defaults).map(([name, written]) => [name, { written }] as const)
  const values = Object.entries(passed).map(([name, value]) => [name, { value }] as const)
  return { action, variables: Object.fromEntries([...given, ...values]) }
}

/** The program once the configuration's words are in it, and where the run's values go. */
interface Prepared {
  readonly text: string
  readonly places: readonly ProgramPlace[]
  readonly end: number
}

interface ProgramRun {
  readonly context: Values
  readonly templates: TemplateRenderer
}

const prepare = (program: HeldProgram, { context, templates }: ProgramRun): Prepared => {
  const envLookup = (context[ENV_TEMPLATE_ROOT] ?? {}) as Readonly<Record<string, string>>
  const variables = program.variables ?? {}
  /** The configuration's words: a source reads the environment, a command is refused if it does. */
  const words = (written: string): string =>
    program.kind === 'source' ? fillAuthoredReferences(written, { envLookup }) : written
  const valueOf = (variable: Exclude<ProgramVariable, { readonly written: unknown }>): unknown =>
    'value' in variable
      ? variable.value
      : resolveRunContextValue(
          referenceAuthoredValues(variable.template, { envLookup }),
          context,
          templates
        )
  const { source } = program
  const prepared = [...source.matchAll(REFERENCE)].reduce<Prepared>(
    (acc, match) => {
      const [reference, name] = match
      const before = acc.text + source.slice(acc.end, match.index)
      const end = match.index + reference.length
      if (name === undefined) return { ...acc, text: before + words(reference), end }
      const variable = Object.hasOwn(variables, name) ? variables[name] : undefined
      if (variable === undefined) return { ...acc, text: before + reference, end }
      if ('written' in variable) {
        return { ...acc, text: before + words(textOf(variable.written)), end }
      }
      const start = before.length
      const place = { start, end: start + reference.length, name, value: valueOf(variable) }
      return { text: before + reference, places: [...acc.places, place], end }
    },
    { text: '', places: [], end: 0 }
  )
  return { ...prepared, text: prepared.text + source.slice(prepared.end) }
}

/** Why a source did not take its values: never a line of the code, never the value. */
const sourceRefusal = (
  action: string,
  variable: string,
  why: 'outside-quotes' | 'unreadable'
): string =>
  why === 'outside-quotes'
    ? `the named action "${action}" did not run: its code writes $${variable} outside quotes, where only a number, true or false may go. Write it between quotes in that code, as '$${variable}', or pass it through inputData`
    : `the named action "${action}" did not run: its code cannot be read once $${variable} is written in it. Pass it through inputData`

/** Why a command is not sent, or `undefined` when it is the configuration's words alone. */
const commandRefusal = (action: string, { text, places }: Prepared): string | undefined => {
  const [passed] = places
  if (passed !== undefined) {
    return `The action '${action}' reads '${passed.name}' in its command, so code cannot pass it. Pass it in args or stdin.`
  }
  const unfixed = unfixedPartOf(text)
  if (unfixed === undefined) return undefined
  const [article, advice] =
    unfixed === 'environment'
      ? ['an', ENVIRONMENT_IN_COMMAND_ADVICE]
      : ['a', 'pass what changes in args or stdin']
  return `An ssh command is fixed in the config, and this one holds ${article} ${unfixed}: ${advice}.`
}

/** `program` for the run it is about to run in, or why the step does not run. */
const written = (
  program: HeldProgram,
  run: ProgramRun
): { readonly text: string } | { readonly refusal: string } => {
  const prepared = prepare(program, run)
  const action = program.action ?? ''
  if (program.kind === 'command') {
    const refusal = commandRefusal(action, prepared)
    return refusal === undefined ? { text: prepared.text } : { refusal }
  }
  const source = writeInProgram(prepared.text, prepared.places)
  return 'source' in source
    ? { text: source.source }
    : { refusal: sourceRefusal(action, source.stoppedBy, source.why) }
}

/** The program of a step, in the prop that holds it: written, or shown beside why it was not. */
export interface StepProgram {
  readonly key: string
  readonly value: string
  readonly refusal?: string
}

/**
 * Write the program `props` hold, when a step of this type holds one: the one
 * place a program becomes text. One that nothing set apart names no variable.
 */
export const writeStepProgram = (
  step: { readonly type: string; readonly operator: string; readonly props: Values },
  run: ProgramRun
): StepProgram | undefined => {
  const declared = programPropOf(step.type, step.operator)
  if (declared === undefined) return undefined
  const { prop: key, kind } = declared
  const value = step.props[key]
  if (typeof value !== 'string' && !isHeldProgram(value)) return undefined
  const program = typeof value === 'string' ? held(value, kind, undefined) : value
  const outcome = written(program, run)
  return 'text' in outcome
    ? { key, value: outcome.text }
    : { key, value: String(program), refusal: outcome.refusal }
}
