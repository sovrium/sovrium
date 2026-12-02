/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { isRecord } from '@/domain/kernel/config-parsing/plain-object'
import { envReferencesIn } from './env-reference-service'
/** A declared variable, as far as the store is concerned. */
type StoreDeclaration = { readonly key: string; readonly fromStore?: string | undefined }

/** Where a store variable lives: the secret at `path`, and the key inside it. */
export interface StoreReference {
  readonly variable: string
  readonly path: string
  readonly key: string
  /** `path#key`, as the configuration wrote it. */
  readonly written: string
}

/** A path segment the store may be asked for: never empty, `.` or `..`. */
const isSafeSegment = (segment: string): boolean =>
  segment !== '' && segment !== '.' && segment !== '..'

/**
 * The store reference of `variable`, or the reason it cannot be read: a path
 * with an empty, `.` or `..` segment, a control character, or the shape of an
 * absolute address. The schema already holds the characters to letters,
 * digits, `.`, `_`, `/` and `-`; this is the second fence, read where the
 * path becomes part of a URL.
 */
export const storeReferenceOf = (
  variable: StoreDeclaration
): StoreReference | { readonly refusal: string } | undefined => {
  const written = variable.fromStore
  if (written === undefined) return undefined
  const hash = written.lastIndexOf('#')
  const path = written.slice(0, hash)
  const key = written.slice(hash + 1)
  const unsafe =
    hash <= 0 ||
    key === '' ||
    // eslint-disable-next-line no-control-regex -- refusing control characters is the point of this check.
    /[\u0000-\u001f\u007f]/.test(written) ||
    /^[a-z][a-z0-9+.-]*:/i.test(path) ||
    path.startsWith('/') ||
    !path.split('/').every(isSafeSegment)
  return unsafe
    ? { refusal: `${variable.key} names a secret store path that cannot be read (${written})` }
    : { variable: variable.key, path, key, written }
}

/** Every distinct `$env.NAME` read under `value`, in document order. */
const referencesUnder = (value: unknown): readonly string[] =>
  typeof value === 'string'
    ? envReferencesIn(value)
    : typeof value === 'object' && value !== null
      ? Object.values(value).flatMap(referencesUnder)
      : []

/**
 * The store variables a run reads: those its steps reference as `$env.NAME`,
 * plus those read by every connection a step names. A connection is "named"
 * when its name is a string value of a step (a `connection` prop, an agent
 * tool's), which errs on reading one variable too many, never one too few;
 * a run holding a code step reads every connection's, since its text may
 * name any.
 */
export const storeVariablesReadBy = (input: {
  readonly env: ReadonlyArray<StoreDeclaration> | undefined
  readonly steps: unknown
  readonly connections:
    readonly { readonly name: string; readonly [key: string]: unknown }[] | undefined
}): ReadonlyArray<StoreDeclaration> => {
  const stored = (input.env ?? []).filter((variable) => variable.fromStore !== undefined)
  if (stored.length === 0) return []
  const strings = new Set(stringsUnder(input.steps))
  // A code step names its connections in its text, which no rule reads: a run
  // holding one reads every connection's store variables.
  const everyConnection = hasCodeStep(input.steps)
  const named = (input.connections ?? []).filter(
    (connection) => everyConnection || strings.has(connection.name)
  )
  const read = new Set([...referencesUnder(input.steps), ...referencesUnder(named)])
  return stored.filter((variable) => read.has(variable.key))
}

/** Whether a code step sits anywhere under `value` (a loop's or a branch's included). */
const hasCodeStep = (value: unknown): boolean =>
  Array.isArray(value)
    ? value.some(hasCodeStep)
    : isRecord(value) && (value['type'] === 'code' || Object.values(value).some(hasCodeStep))

/** Every string leaf under `value`. */
const stringsUnder = (value: unknown): readonly string[] =>
  typeof value === 'string'
    ? [value]
    : typeof value === 'object' && value !== null
      ? Object.values(value).flatMap(stringsUnder)
      : []

/**
 * The top-level parts of an app whose `$env` references may read a store
 * variable. `postgres` reads one too, by name rather than by reference: a
 * `postgres.secrets` entry names its variable in `env`
 * ({@link storeVariablesReadBySecrets}), so a `$env` reference written
 * anywhere else in the block, a function's body included, is still refused.
 */
const STORE_READERS: ReadonlySet<string> = new Set(['automations', 'connections'])

/**
 * The store variables the database secrets read: each `postgres.secrets`
 * entry's `env`, when that variable says `fromStore`. They are read at call or
 * write time, where the store is read, as inside a run.
 */
export const storeVariablesReadBySecrets = (input: {
  readonly env: ReadonlyArray<StoreDeclaration> | undefined
  readonly secrets: ReadonlyArray<{ readonly env: string }> | undefined
}): ReadonlyArray<StoreDeclaration> => {
  const named = new Set((input.secrets ?? []).map((secret) => secret.env))
  return (input.env ?? []).filter(
    (variable) => variable.fromStore !== undefined && named.has(variable.key)
  )
}

/**
 * The first place outside automations and connections that reads a store
 * variable, or `undefined`. `locations` is {@link envReferenceLocations}'s map
 * (name → places worded for a reader), `topLevelOf` the top-level key each
 * place sits under.
 */
export const storeVariableReadOutside = (input: {
  readonly env: ReadonlyArray<StoreDeclaration> | undefined
  readonly placesByTopLevel: ReadonlyMap<string, ReadonlyMap<string, readonly string[]>>
}): string | undefined => {
  const stored = (input.env ?? []).filter((variable) => variable.fromStore !== undefined)
  const outside = [...input.placesByTopLevel]
    .filter(([topLevel]) => !STORE_READERS.has(topLevel))
    .flatMap(([, byName]) =>
      stored.flatMap((variable) =>
        (byName.get(variable.key) ?? []).map((place) => ({ place, name: variable.key }))
      )
    )[0]
  return outside === undefined
    ? undefined
    : `${outside.place} references $env.${outside.name}, which is read from the secret store: only automations and connections may read it`
}

/** The connection types whose props are read only inside a run, where the store is read. */
const IN_RUN_CONNECTION_TYPES: ReadonlySet<string> = new Set([
  'apiKey',
  'bearer',
  'basic',
  'sftp',
  'ftp',
  'ssh',
])

/** What a road outside any run reads, for the refusal to say. */
interface OutsideRunPart {
  readonly part: object
  readonly why: string
}

/** The records a list holds; nothing for a value that is not a list. */
const listOf = (value: unknown) => (Array.isArray(value) ? value.filter(isRecord) : [])

/**
 * The parts of an app read outside any run, where the environment is read and
 * never the store: every `oauth2` connection (its consent, callback and
 * refresh roads) and every connection whose token request the app sends (a
 * `tokenExchange`), and every trigger of every automation (a webhook's key or
 * signing secret is checked before a run exists).
 */
const partsReadOutsideRuns = (
  app: Readonly<Record<string, unknown>>
): readonly OutsideRunPart[] => {
  const connectionParts = listOf(app['connections'])
    .filter((connection) => !IN_RUN_CONNECTION_TYPES.has(String(connection['type'])))
    .map((connection) => ({
      part: { connections: [connection] },
      why: 'a connection of this type is connected and refreshed outside any run',
    }))
  const triggerParts = listOf(app['automations']).map((automation) => ({
    part: {
      automations: [
        {
          name: automation['name'],
          trigger: automation['trigger'],
          triggers: automation['triggers'],
        },
      ],
    },
    why: 'a trigger is checked before any run exists',
  }))
  return [...connectionParts, ...triggerParts]
}

/**
 * The first store variable read where no run reads the store, or `undefined`:
 * any prop of an `oauth2` connection, a connection's token request, or a
 * trigger. The message names the variable and the place. `locationsOf` is
 * `envReferenceLocations` (name → places worded for a reader).
 */
export const storeVariableReadOutsideRuns = (input: {
  readonly app: Readonly<Record<string, unknown>>
  readonly env: ReadonlyArray<StoreDeclaration> | undefined
  readonly locationsOf: (part: object) => ReadonlyMap<string, readonly string[]>
}): string | undefined => {
  const stored = (input.env ?? []).filter((variable) => variable.fromStore !== undefined)
  if (stored.length === 0) return undefined
  const found = partsReadOutsideRuns(input.app).flatMap(({ part, why }) => {
    const byName = input.locationsOf(part)
    return stored.flatMap((variable) =>
      (byName.get(variable.key) ?? []).map((place) => ({ place, name: variable.key, why }))
    )
  })[0]
  return found === undefined
    ? undefined
    : `${found.place} references $env.${found.name}, which is read from the secret store: ${found.why}, where the environment is read, so it cannot read a store variable`
}
