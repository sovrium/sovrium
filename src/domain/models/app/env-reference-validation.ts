/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { isRecord } from '@/domain/kernel/config-parsing/plain-object'
import { envReferencesIn } from './env-reference-service'
import { singular } from './env-reference-words-service'
import { isReservedVariable } from './env-reserved-variables'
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

/** The names a string reads, given the objects it sits in, the nearest last. */
type NamesIn = (text: string, ancestors: readonly unknown[]) => readonly string[]

/**
 * Every variable `namesIn` finds in a string under `value`, in document order:
 * by default each `$env.NAME` written anywhere. `ancestors` guards a TypeScript
 * config that would point back at itself.
 */
const referencesUnder = (
  value: unknown,
  parts: readonly PathPart[],
  ancestors: readonly unknown[],
  namesIn: NamesIn = envReferencesIn
): readonly EnvReference[] => {
  if (typeof value === 'string') {
    const location = renderLocation(parts)
    const steps = parts.map((part) => part.step)
    return namesIn(value, ancestors).map((name) => ({ location, steps, name }))
  }
  if (typeof value !== 'object' || value === null || ancestors.includes(value)) return []
  const lineage = [...ancestors, value]
  if (Array.isArray(value)) {
    return value.flatMap((item, index) =>
      referencesUnder(
        item,
        [...parts, { text: `[${String(index)}]`, named: false, step: {} }],
        lineage,
        namesIn
      )
    )
  }
  return Object.entries(value).flatMap(([key, child]) =>
    Array.isArray(child)
      ? child.flatMap((entry, index) =>
          referencesUnder(
            entry,
            [...parts, entryPart(key, index, entry)],
            [...lineage, child],
            namesIn
          )
        )
      : referencesUnder(
          child,
          [...parts, { text: key, named: false, step: { key } }],
          lineage,
          namesIn
        )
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

/** `env.NAME` in a code step's source, with the object `env` is read from, when there is one. */
const CODE_ENV_READ = /(?<![\w$.])(?:([A-Za-z_$][\w$]*)\.)?env\.([A-Z][A-Z0-9_]*)/g

/** The name a code step gives its context: `execute`'s parameter. */
const CONTEXT_NAME = /\bexecute\s*\(\s*([A-Za-z_$][\w$]*)/

/**
 * The variables a code step's source reads as `context.env.NAME`, whatever the
 * step calls its context, or as `env.NAME`. The `env` of any other object is
 * not the app's. Nothing for a string that is not a code step's `code`.
 */
const codeReadsIn: NamesIn = (text, ancestors) => {
  const [step, props] = ancestors.slice(-2)
  const isCode =
    isRecord(step) && step['type'] === 'code' && isRecord(props) && props['code'] === text
  if (!isCode) return []
  const context = CONTEXT_NAME.exec(text)?.[1] ?? 'context'
  return [...text.matchAll(CODE_ENV_READ)]
    .filter(([, owner]) => owner === undefined || owner === context)
    .map(([, , name]) => name ?? '')
}

/**
 * The first place that reads a variable the server keeps for itself, or
 * `undefined`: `$env.NAME` anywhere, and `env.NAME` in a code step. Declaring
 * one is no read, so whether `app.env` lists it changes nothing.
 */
const reservedReadRefusal = (configuration: object): string | undefined => {
  const reads = [
    ...referencesUnder(configuration, [], []).map((read) => ({ ...read, as: '$env' })),
    ...referencesUnder(configuration, [], [], codeReadsIn).map((read) => ({ ...read, as: 'env' })),
  ]
  const read = reads.find(({ name }) => isReservedVariable(name))
  return read === undefined
    ? undefined
    : `${read.location} reads ${read.as}.${read.name}, a variable the server keeps for itself — declare a variable under a name of the app's own in app.env, set it to the value the app needs, and read that one`
}

/**
 * A configuration may reference only the variables it declares, and none the
 * server keeps for itself.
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
  // First: "declare it" would be the wrong advice for a reserved name.
  const reserved = reservedReadRefusal(referencingConfiguration(app))
  if (reserved !== undefined) return reserved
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
 * refusal as a list, empty when every reference is accepted. For a refusal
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
