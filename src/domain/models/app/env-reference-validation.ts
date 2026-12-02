/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { isRecord } from '@/domain/kernel/config-parsing/plain-object'
import { envReferencesIn } from './env-reference-service'
import { singular } from './env-reference-words-service'
import { storeVariableReadOutside, storeVariableReadOutsideRuns } from './env-store-service'
import type { EnvPathStep } from './env-reference-words-service'

/** The slice of the app this rule reads by name: the variables it declares, and which the store holds. */
export interface AppForEnvReferenceValidation {
  readonly env?: ReadonlyArray<{ readonly key: string; readonly fromStore?: string }>
}

/** One step of the way from the app's root to a string. */
interface PathPart {
  readonly text: string
  /** A list entry named after its `name` (or `slug`, `key`, `id`). */
  readonly named: boolean
  /** The same step, as data: the key it goes through and the entry it enters. */
  readonly step: EnvPathStep
}

/** One `$env.NAME` reference, where it was written. */
interface EnvReference {
  readonly location: string
  readonly steps: readonly EnvPathStep[]
  readonly name: string
}

/** One place a variable is referenced: its words as `sovrium validate` says them, and its steps. */
export interface EnvReferencePlaceSteps {
  readonly location: string
  readonly steps: readonly EnvPathStep[]
}

/** The keys a list entry is known by, in order of preference. */
const ENTRY_NAME_KEYS = ['name', 'slug', 'key', 'id'] as const

/** What a list entry is called, when it carries a name. */
const entryName = (entry: unknown): string | undefined => {
  if (!isRecord(entry)) return undefined
  const name = ENTRY_NAME_KEYS.map((key) => entry[key]).find(
    (value) => typeof value === 'string' && value !== ''
  )
  return typeof name === 'string' ? name : undefined
}

/** The path as a reader would say it: `Table 'orders' webhook 'relay' auth.token`. */
const renderLocation = (parts: readonly PathPart[]): string => {
  const text = parts.reduce((rendered, part, index) => {
    if (index === 0) return part.text
    const joiner = part.named || parts[index - 1]?.named === true ? ' ' : '.'
    return `${rendered}${joiner}${part.text}`
  }, '')
  return text === '' ? 'The configuration' : `${text.charAt(0).toUpperCase()}${text.slice(1)}`
}

/** The part naming entry `index` of the list held under `key`. */
const entryPart = (key: string, index: number, entry: unknown): PathPart => {
  const name = entryName(entry)
  if (name === undefined) return { text: `${key}[${String(index)}]`, named: false, step: { key } }
  const label = isRecord(entry) && typeof entry['label'] === 'string' ? entry['label'] : undefined
  return {
    text: `${singular(key)} '${name}'`,
    named: true,
    step: { key, entry: label === undefined || label === '' ? { name } : { name, label } },
  }
}

/**
 * Every `$env.NAME` written anywhere under `value`, in document order.
 * `ancestors` guards a TypeScript config that would point back at itself.
 */
const referencesUnder = (
  value: unknown,
  parts: readonly PathPart[],
  ancestors: readonly unknown[]
): readonly EnvReference[] => {
  if (typeof value === 'string') {
    const location = renderLocation(parts)
    const steps = parts.map((part) => part.step)
    return envReferencesIn(value).map((name) => ({ location, steps, name }))
  }
  if (typeof value !== 'object' || value === null || ancestors.includes(value)) return []
  const lineage = [...ancestors, value]
  if (Array.isArray(value)) {
    return value.flatMap((item, index) =>
      referencesUnder(
        item,
        [...parts, { text: `[${String(index)}]`, named: false, step: {} }],
        lineage
      )
    )
  }
  return Object.entries(value).flatMap(([key, child]) =>
    Array.isArray(child)
      ? child.flatMap((entry, index) =>
          referencesUnder(entry, [...parts, entryPart(key, index, entry)], [...lineage, child])
        )
      : referencesUnder(child, [...parts, { text: key, named: false, step: { key } }], lineage)
  )
}

/** The configuration minus `app.env`, whose defaults are values, not references. */
const referencingConfiguration = (app: object): Readonly<Record<string, unknown>> =>
  Object.fromEntries(Object.entries(app).filter(([key]) => key !== 'env'))

/**
 * Where the configuration references each variable as `$env.NAME`: per name,
 * every place, in document order, worded as {@link validateAllEnvReferences}
 * words a refusal (`Connection 'crm' props.clientSecret`). A place that
 * references the same name twice is listed once. `app.env` itself is not
 * walked, and a name nothing references has no entry.
 */
export const envReferenceLocations = (app: object): ReadonlyMap<string, readonly string[]> =>
  new Map(
    [...envReferencePlaceSteps(app)].map(([name, places]) => [
      name,
      places.map((place) => place.location),
    ])
  )

/**
 * {@link envReferenceLocations} with each place's steps beside its words, so a
 * reader can name the place in an operator's words (`describeReferencePlace`).
 * Same names, same places, same order.
 */
export const envReferencePlaceSteps = (
  app: object
): ReadonlyMap<string, readonly EnvReferencePlaceSteps[]> =>
  referencesUnder(referencingConfiguration(app), [], []).reduce(
    (byName, { name, location, steps }) => {
      const seen = byName.get(name) ?? []
      return seen.some((place) => place.location === location)
        ? byName
        : new Map([...byName, [name, [...seen, { location, steps }]]])
    },
    new Map<string, readonly EnvReferencePlaceSteps[]>()
  )

/**
 * A configuration may reference only the variables it declares.
 *
 * Every `$env.NAME` resolves through one lookup, and that lookup holds the
 * variables `app.env` declares and nothing else, so a reference to any other
 * name would silently become an empty value at runtime: an empty credential,
 * an empty URL, an empty password. One rule covers the whole configuration —
 * connections, webhooks, links, every automation action including the ones a
 * loop, a path or a named template runs, a template's variable defaults and a
 * code action's source — so boot and `sovrium validate` both refuse the app
 * and name the variable to declare. Other `$` tokens (`$currentUser`,
 * `$today`, a template's `$name`) are not environment references and are left
 * alone, and so is `app.env` itself, whose defaults are values, not references.
 *
 * @returns `true` when every reference is declared, otherwise the first refusal.
 */
export const validateAllEnvReferences = (app: AppForEnvReferenceValidation): true | string => {
  const declared = new Set((app.env ?? []).map((variable) => variable.key))
  // The declarations themselves are not references: a `default` is stored as
  // written and never resolved, so `app.env` is the one subtree not walked.
  const refusal = referencesUnder(referencingConfiguration(app), [], []).find(
    (reference) => !declared.has(reference.name)
  )
  if (refusal !== undefined) {
    return `${refusal.location} references $env.${refusal.name}, a variable the app does not declare — declare ${refusal.name} in app.env`
  }
  // A variable the secret store holds is read when a run starts, so only automations
  // and connections may read it: anything else resolves at render or boot.
  if (!(app.env ?? []).some((variable) => variable.fromStore !== undefined)) return true
  const placesByTopLevel = new Map(
    Object.entries(referencingConfiguration(app)).map(([key, value]) => [
      key,
      envReferenceLocations({ [key]: value }),
    ])
  )
  return (
    storeVariableReadOutside({ env: app.env, placesByTopLevel }) ??
    storeVariableReadOutsideRuns({
      app: referencingConfiguration(app),
      env: app.env,
      locationsOf: envReferenceLocations,
    }) ??
    true
  )
}

/**
 * {@link validateAllEnvReferences} over a configuration not yet decoded: its
 * refusal as a list, empty when every reference is declared. For a refusal
 * raised before the decode, so the same run still names an undeclared
 * variable. An `env` that is not a list declares nothing it can read.
 */
export const undeclaredEnvReferenceRefusals = (config: unknown): readonly string[] => {
  if (!isRecord(config)) return []
  const env = (Array.isArray(config['env']) ? config['env'] : [])
    .filter(isRecord)
    .flatMap((entry) => (typeof entry['key'] === 'string' ? [{ key: entry['key'] }] : []))
  const verdict = validateAllEnvReferences({ ...config, env })
  return verdict === true ? [] : [verdict]
}
