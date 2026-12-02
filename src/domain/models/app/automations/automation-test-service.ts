/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { isRecord } from '@/domain/kernel/config-parsing/plain-object'
import { nestedLists } from './reserved-step-name-validation'

/**
 * What `sovrium automations test` reads before it runs anything: where a named
 * step sits, which earlier steps it reads, and what an input file pins.
 *
 * Only a top-level step runs alone: a step inside a loop or a path reads its
 * item or its branch, which a lone run has none of, so its container is named
 * instead. A step reads an earlier one through a template naming it
 * (`{{computeTotal.result.total}}`, `{{steps.computeTotal.total}}`); a lone
 * run on an earlier run's data needs each of those outputs recorded.
 */

type RawAction = Readonly<Record<string, unknown>>

/** Where a named step sits among an automation's actions. */
export type StepLocation =
  | { readonly kind: 'top'; readonly index: number; readonly action: RawAction }
  | { readonly kind: 'nested'; readonly container: string }
  | { readonly kind: 'missing' }

/** The names of `actions` and of every step nested in them, at any depth. */
export const stepNamesIn = (actions: unknown): readonly string[] =>
  Array.isArray(actions)
    ? actions
        .filter(isRecord)
        .flatMap((action) => [
          ...(typeof action['name'] === 'string' ? [action['name']] : []),
          ...nestedLists(action).flatMap(([list]) => stepNamesIn(list)),
        ])
    : []

/** Find the step `name`: at the top level, inside a container (named), or nowhere. */
export const locateStep = (actions: readonly unknown[], name: string): StepLocation => {
  const index = actions.findIndex((action) => isRecord(action) && action['name'] === name)
  const top = actions[index]
  if (index >= 0 && isRecord(top)) return { kind: 'top', index, action: top }
  const container = actions
    .filter(isRecord)
    .find((action) => nestedLists(action).some(([list]) => stepNamesIn(list).includes(name)))
  return container === undefined
    ? { kind: 'missing' }
    : { kind: 'nested', container: String(container['name'] ?? '') }
}

/** Every text a value holds, at any depth. */
const textsIn = (value: unknown): readonly string[] => {
  if (typeof value === 'string') return [value]
  if (Array.isArray(value)) return value.flatMap(textsIn)
  return isRecord(value) ? Object.values(value).flatMap(textsIn) : []
}

/** The `{{ … }}` expressions of a text. */
const expressionsOf = (text: string): readonly string[] =>
  [...text.matchAll(/\{\{([\s\S]*?)\}\}/g)].map((match) => match[1] ?? '')

/** Whether `expression` reads the step `name`: `name.…`, `steps.name…` or `name` alone. */
const readsStep = (expression: string, name: string): boolean => {
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  return new RegExp(`(?:^|[^\\w.$])(?:steps\\.)?${escaped}(?![\\w])`).test(expression)
}

/** The steps among `earlier` the action reads through its templates, in `earlier`'s order. */
export const stepReferencesOf = (
  action: RawAction,
  earlier: readonly string[]
): readonly string[] => {
  const expressions = textsIn(action['props']).flatMap(expressionsOf)
  return earlier.filter((name) => expressions.some((expression) => readsStep(expression, name)))
}

/** What a test input file pins: the trigger data, and outputs of earlier steps by name. */
export interface TestInput {
  readonly trigger: Readonly<Record<string, unknown>>
  readonly steps: Readonly<Record<string, Record<string, unknown>>>
}

/** Read a test input file's JSON, or say what is wrong with it. */
export const parseTestInput = (raw: unknown): TestInput | { readonly error: string } => {
  if (!isRecord(raw)) return { error: 'the input file must hold a JSON object' }
  const { trigger, steps } = raw
  if (!isRecord(trigger)) return { error: 'the input file needs a "trigger" object' }
  if (steps !== undefined && !isRecord(steps)) {
    return { error: '"steps" must map step names to their outputs' }
  }
  const pinned = Object.entries(steps ?? {})
  const notObject = pinned.find(([, output]) => !isRecord(output))
  if (notObject !== undefined)
    return { error: `the output of step '${notObject[0]}' must be an object` }
  return {
    trigger,
    steps: Object.fromEntries(pinned) as Readonly<Record<string, Record<string, unknown>>>,
  }
}
