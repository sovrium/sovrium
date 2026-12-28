/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What the record of a step replaced with `***`, beside the record itself.
 *
 * In memory, a step record carries the real value of each place its masked
 * output reads `***` at ({@link ReplacedField}). Stored, its row keeps the
 * PLACES alone (`hidden`, in its `nested` column), so a value the engine
 * replaced is told from a value that merely contains three stars. A run that
 * waits keeps the values too, in its resume cursor and nowhere else
 * ({@link keptByRow}); the steps after the wait read them, and the cursor goes
 * when the run goes on.
 *
 * Both fields are a `Map` on purpose: masking walks a record's texts, lists and
 * plain objects, and hands anything else on as the same object, so a later pass
 * over the record neither loses them nor writes them out.
 */

import {
  holdsUnkeptValue,
  replacedBetween,
  replacedInStored,
  starredPlaces,
  withoutUnkeptMarks,
  withReplacedValues,
  type ReplacedValues,
} from '@/domain/models/app/automations/replaced-values-service'
import type { StoredNested, StoredNestedStep } from './nested-step-record'
import type { ExecutedStep } from './types'
import type { KeptValue } from '@/domain/models/app/automations/run-resume-cursor-service'

type Outputs = Readonly<Record<string, Readonly<Record<string, unknown>>>>

/** What a step record carries in memory beside what it shows. */
export interface ReplacedField {
  /** The real value of each place its output reads `***` at. Never stored as such. */
  readonly replaced?: ReplacedValues
  /**
   * A step a replay passed over: the outputs it left the run it replays, by
   * step name (its own, and those of the steps inside it), which its row keeps
   * so that a replay of the replay reads them too.
   */
  readonly passedOver?: ReadonlyMap<string, Readonly<Record<string, unknown>>>
}

const orAbsent = (replaced: ReplacedValues): ReplacedField =>
  replaced.size === 0 ? {} : { replaced }

/** `step`, just recorded from `live`, with what its record replaced of it. */
export const withReplacedOf = (step: ExecutedStep, live: unknown): ExecutedStep =>
  step.output === undefined ? step : { ...step, ...orAbsent(replacedBetween(live, step.output)) }

/** The output a step really answered, whatever its record shows. */
const liveOutputOf = (step: Pick<ExecutedStep, 'output' | 'replaced'>): unknown =>
  withReplacedValues(step.output, step.replaced ?? new Map())

type Inner = Pick<ExecutedStep, 'paths' | 'iterations'>

/** The steps inside `before` masked again as `after`, each keeping what both passes replaced. */
const innerRemasked = (before: Inner, after: Inner): Inner => {
  const remasked = (was: readonly ExecutedStep[], now: readonly ExecutedStep[]) =>
    now.map((step, index) => {
      const earlier = was[index]
      return earlier === undefined ? step : remaskedStep(earlier, step)
    })
  return {
    ...(after.paths === undefined
      ? {}
      : {
          paths: after.paths.map((path, at) => ({
            name: before.paths?.[at]?.name ?? path.name,
            steps: remasked(before.paths?.[at]?.steps ?? [], path.steps),
          })),
        }),
    ...(after.iterations === undefined
      ? {}
      : {
          iterations: after.iterations.map((item, at) => ({
            ...item,
            steps: remasked(before.iterations?.[at]?.steps ?? [], item.steps),
          })),
        }),
  }
}

/**
 * `after`, the record `before` masked once more, with what either pass replaced.
 * What the configuration says of the step (its name, its kind) and how it ended
 * are no value of the run: they stay, whatever they equal.
 */
export const remaskedStep = (before: ExecutedStep, after: ExecutedStep): ExecutedStep => ({
  ...withReplacedOf(after, liveOutputOf(before)),
  ...innerRemasked(before, after),
  name: before.name,
  type: before.type,
  ...(before.operator === undefined ? {} : { operator: before.operator }),
  status: before.status,
})

// ─── Stored: the places, in the step's row ───────────────────────────────────

/** What a step's row keeps of its places: none for an output that shows no `***`. */
export interface HiddenField {
  /** The places of the values its output replaced. Empty: every `***` in it was answered as such. */
  readonly hidden?: readonly string[]
}

/** {@link HiddenField} of a step record. */
export const hiddenOf = (step: Pick<ExecutedStep, 'output' | 'replaced'>): HiddenField =>
  starredPlaces(step.output).length === 0 ? {} : { hidden: [...(step.replaced?.keys() ?? [])] }

/** The places a stored step keeps, read back: absent for one an earlier version stored. */
export const readHidden = (stored: Readonly<Record<string, unknown>> | undefined): HiddenField => {
  const places = stored?.['hidden']
  return Array.isArray(places)
    ? { hidden: places.filter((place): place is string => typeof place === 'string') }
    : {}
}

// ─── A run that waits: the values, in its cursor ─────────────────────────────

/** Where the steps inside a step stand in it: `/paths/0/steps/1`. */
const innerPlaces = <S>(step: {
  readonly paths?: readonly { readonly steps: readonly S[] }[]
  readonly iterations?: readonly { readonly steps: readonly S[] }[]
}): readonly (readonly [string, S])[] =>
  (['paths', 'iterations'] as const).flatMap((group) =>
    (step[group] ?? []).flatMap((entry, at) =>
      entry.steps.map((inner, index) => [`/${group}/${at}/steps/${index}`, inner] as const)
    )
  )

const keptWithin = (step: ExecutedStep, row: number, at: string): readonly KeptValue[] => [
  ...[...(step.replaced ?? [])].flatMap(([place, value]) =>
    value === undefined || holdsUnkeptValue(value)
      ? []
      : [{ row, at: `${at}/output${place}`, value }]
  ),
  ...innerPlaces(step).flatMap(([place, inner]) => keptWithin(inner, row, at + place)),
]

/** The values the records of `steps`, stored from position `base` on, replaced. */
export const keptByRow = (steps: readonly ExecutedStep[], base: number): readonly KeptValue[] =>
  steps.flatMap((step, index) => keptWithin(step, base + index, ''))

/** The texts of `kept` a record replaced whole: each a secret by itself, whatever it is read as. */
export const wholeSecretsOf = (steps: readonly ExecutedStep[]): readonly string[] =>
  steps.flatMap((step) => [
    ...[...(step.replaced ?? [])].flatMap(([place, value]) =>
      typeof value === 'string' && !holdsUnkeptValue(value) && shownAt(step.output, place) === '***'
        ? [value]
        : []
    ),
    ...wholeSecretsOf(innerPlaces(step).map(([, inner]) => inner)),
  ])

const shownAt = (output: unknown, place: string): unknown =>
  place === ''
    ? output
    : place
        .slice(1)
        .split('/')
        .map((key) => key.replaceAll('~1', '/').replaceAll('~0', '~'))
        .reduce<unknown>(
          (value, key) =>
            value !== null && typeof value === 'object'
              ? (value as Readonly<Record<string, unknown>>)[key]
              : undefined,
          output
        )

/** A stored step with the values it replaced, `kept` or not, at every depth. */
export const withStoredReplaced = <
  S extends StoredNested & HiddenField & { readonly output?: unknown },
>(
  step: S,
  kept: ReadonlyMap<string, unknown>,
  at = ''
): S & Pick<ReplacedField, 'replaced'> => {
  const own = `${at}/output`
  const mine = new Map(
    [...kept].flatMap(([place, value]) =>
      place === own || place.startsWith(`${own}/`) ? [[place.slice(own.length), value]] : []
    )
  )
  const inside = (group: string, index: number, steps: readonly StoredNestedStep[]) =>
    steps.map((inner, position) =>
      withStoredReplaced(inner, kept, `${at}/${group}/${index}/steps/${position}`)
    )
  return {
    ...step,
    ...orAbsent(replacedInStored(step.output, step.hidden, mine)),
    ...(step.paths === undefined
      ? {}
      : {
          paths: step.paths.map((path, index) => ({
            ...path,
            steps: inside('paths', index, path.steps),
          })),
        }),
    ...(step.iterations === undefined
      ? {}
      : {
          iterations: step.iterations.map((item, index) => ({
            ...item,
            steps: inside('iterations', index, item.steps),
          })),
        }),
  }
}

// ─── A replay: what the steps it passes over leave it ────────────────────────

/** The outputs `seeds` holds for `names`, as a passed-over step's row keeps them. */
export const passedOverOf = (
  names: readonly string[],
  seeds: Outputs
): Pick<ReplacedField, 'passedOver'> => {
  const held = names.flatMap((name) => {
    const output = Object.hasOwn(seeds, name) ? seeds[name] : undefined
    return output === undefined ? [] : [[name, output] as const]
  })
  return held.length === 0 ? {} : { passedOver: new Map(held) }
}

/** {@link ReplacedField.passedOver} as a row stores it: shown values, and their places. */
export const passedOverColumn = (
  step: Pick<ExecutedStep, 'passedOver'>
): { readonly passedOver?: unknown } => {
  if (step.passedOver === undefined) return {}
  const live = Object.fromEntries(step.passedOver)
  const output = withoutUnkeptMarks(live)
  return { passedOver: { output, hidden: [...replacedBetween(live, output).keys()] } }
}
