/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { isRecord } from '@/domain/kernel/config-parsing/plain-object'
import { isSecretHeaderName } from '@/domain/kernel/sanitize/http-header-redaction'
import { agentActionKey } from '@/domain/models/app/agents/agent-turn-service'
import {
  isStoredValue,
  writeOnlyFieldNames,
} from '@/domain/models/app/tables/write-only-field-service'
import type { ActionIdentity } from './action-identity'

/** What a masked prop value is recorded as — the mark the env redaction paints. */
export const SECRET_MASK = '***'

/** The app as the masks read it: its tables, which declare their write-only fields. */
type TablesOf = Parameters<typeof writeOnlyFieldNames>[0]

/**
 * Who reads the masked props: the run history, or whoever decides on a call an
 * agent holds. The history keeps no file content and no clipboard text; the
 * person deciding has to read both, since they are what she approves.
 */
type MaskReader = 'history' | 'decider'

interface MaskContext {
  readonly reader: MaskReader
  readonly app: TablesOf | undefined
  readonly props: Readonly<Record<string, unknown>>
}

/** A value that is set reads `***`; an empty one reads as it is, so she knows none was. */
const maskSet = (value: unknown): unknown => (isStoredValue(value) ? SECRET_MASK : value)

const maskValues = (value: unknown): unknown =>
  isRecord(value)
    ? Object.fromEntries(Object.keys(value).map((key) => [key, SECRET_MASK]))
    : SECRET_MASK

/** The scheme an `Authorization` value opens with: it names how, never what. */
const AUTH_SCHEME = /^(?:Bearer|Basic|Digest) +(?=\S)/i

/**
 * A request's headers with the value of each credential one masked, by the
 * engine's one rule for them (`isSecretHeaderName`). The run history keeps the
 * scheme beside the mask (`Bearer ***`), as it always wrote a `$env` token.
 */
const maskCredentialHeaders = (headers: unknown, { reader }: MaskContext): unknown => {
  if (!isRecord(headers)) return maskSet(headers)
  return Object.fromEntries(
    Object.entries(headers).map(([name, value]) => {
      if (!isSecretHeaderName(name)) return [name, value]
      const scheme = reader === 'history' ? (AUTH_SCHEME.exec(String(value))?.[0] ?? '') : ''
      return [name, isStoredValue(value) ? `${scheme}${SECRET_MASK}` : value]
    })
  )
}

/** What the run history never keeps, and the person deciding on the call reads. */
const unkeptInHistory = (value: unknown, { reader }: MaskContext): unknown =>
  reader === 'history' ? SECRET_MASK : value

/** Keys of a record call that name what it writes to, never a value it writes. */
const RECORD_CALL_KEYS: ReadonlySet<string> = new Set(['action', 'table', 'id', 'recordId'])

/** `value` with everything it holds masked, its keys left: nothing says which are secret. */
const maskAllLeaves = (value: unknown): unknown => {
  if (Array.isArray(value)) return value.map(maskAllLeaves)
  return isRecord(value)
    ? Object.fromEntries(Object.entries(value).map(([key, held]) => [key, maskAllLeaves(held)]))
    : maskSet(value)
}

/**
 * `value` with what it holds under one of `names`, at any depth, masked whole:
 * the key itself, and the `value` of a condition on it (`{ field, value }`).
 */
const maskNamed = (value: unknown, names: ReadonlySet<string>): unknown => {
  if (Array.isArray(value)) return value.map((item) => maskNamed(item, names))
  if (!isRecord(value)) return value
  const { field } = value
  const isCondition = typeof field === 'string' && names.has(field)
  return Object.fromEntries(
    Object.entries(value).map(([key, held]) => {
      if (names.has(key) || (isCondition && key === 'value')) return [key, maskSet(held)]
      return [key, isCondition && key === 'field' ? held : maskNamed(held, names)]
    })
  )
}

/** The write-only fields of the table a record write names; none when the app declares no such table. */
const writeOnlyNamesOf = ({ app, props }: MaskContext): ReadonlySet<string> | undefined => {
  const { table } = props
  const declared = app?.tables?.find((each) => each.name === table)
  return declared === undefined
    ? undefined
    : new Set(writeOnlyFieldNames({ tables: [declared] }, declared.name))
}

/**
 * A record write's prop, the fields its table declares `writeOnly` masked by
 * their place, whatever their type. When no declared table says which they are
 * — it left the configuration, or the call names none — the person deciding
 * reads no value at all; the history masks those by value (`write-only-values.ts`).
 */
const maskWriteOnlyFields = (value: unknown, context: MaskContext, prop: string): unknown => {
  if (RECORD_CALL_KEYS.has(prop)) return value
  const names = writeOnlyNamesOf(context)
  if (names === undefined) return context.reader === 'decider' ? maskAllLeaves(value) : value
  if (names.size === 0) return value
  // Values written as one text naming such a field cannot be told apart in it.
  if (typeof value === 'string' && [...names].some((name) => value.includes(name))) {
    return SECRET_MASK
  }
  return names.has(prop) ? maskSet(value) : maskNamed(value, names)
}

/** An account's fields given as one value, its password masked. */
const maskPasswordIn = (value: unknown): unknown => maskNamed(value, new Set(['password']))

type PropMask = (value: unknown, context: MaskContext, prop: string) => unknown

/** Every prop of an action, for one whose secrets its table declares. */
const EVERY_PROP = '*'

/** Every action that sends the headers it is given: their credentials read alike, whichever sends. */
const CREDENTIAL_HEADERS = Object.fromEntries(
  [
    'http/request',
    'http/get',
    'http/post',
    'http/put',
    'http/patch',
    'http/delete',
    'webhook/send',
    'webhook/response',
    'connection/call',
  ].map((action) => [action, { headers: maskCredentialHeaders }])
)

/**
 * The secret arguments of the built-in actions, by action and prop: the ONE
 * declaration of them. The run history, the row of a call an agent holds, and
 * everybody who reads that call hide what is named here. An action that takes a
 * secret declares it here the day it ships.
 *
 * Each is a secret by its place in the action, not by its value: a password a
 * model chose, an inline key or a templated value matches no declared secret, so
 * the value-based redaction cannot find it. The names beside them stay readable.
 */
const SECRET_PROPS: Readonly<Record<string, Readonly<Record<string, PropMask>>>> = {
  // `fields` is where a request an earlier version kept from /execute holds them.
  'auth/createUser': { password: maskSet, fields: maskPasswordIn },
  'record/create': { [EVERY_PROP]: maskWriteOnlyFields },
  'record/update': { [EVERY_PROP]: maskWriteOnlyFields },
  ...CREDENTIAL_HEADERS,
  'file/upload': { headers: maskValues },
  // Not secrets: content the history never keeps, only its metadata ([internal ref] D6).
  'computer/write': { content: unkeptInHistory },
  'computer/clipboard': { text: unkeptInHistory },
}

/**
 * The props of `identity`'s action holding a secret somebody chose for it, an
 * account's password: read off {@link SECRET_PROPS}. The value has no other
 * copy, so a run hides it wherever it carries it (`account-passwords.ts`).
 */
export const chosenSecretProps = (
  identity: Pick<ActionIdentity, 'type' | 'operator'>
): readonly string[] =>
  Object.entries(SECRET_PROPS[actionKeyOf(identity)] ?? {})
    .filter(([, mask]) => mask === maskSet)
    .map(([prop]) => prop)

/** Every name {@link chosenSecretProps} answers: what hides a step no configuration describes. */
export const CHOSEN_SECRET_NAMES: ReadonlySet<string> = new Set(
  Object.values(SECRET_PROPS).flatMap((props) =>
    Object.entries(props).flatMap(([prop, mask]) => (mask === maskSet ? [prop] : []))
  )
)

/**
 * A `browser/run`'s steps as recorded: the value of a step marked `sensitive`
 * is masked. A `$env` value is recorded as the reference it is written as, and
 * a one-time code as its `{{totp …}}` template — neither is a secret.
 */
const maskSensitiveSteps = (steps: unknown): unknown =>
  Array.isArray(steps)
    ? steps.map((step: unknown) =>
        isRecord(step) && step['sensitive'] === true ? { ...step, value: SECRET_MASK } : step
      )
    : steps

const actionKeyOf = ({ type, operator }: Pick<ActionIdentity, 'type' | 'operator'>): string =>
  `${type}/${operator ?? ''}`

const maskProps = (
  identity: Pick<ActionIdentity, 'type' | 'operator'>,
  context: MaskContext
): Readonly<Record<string, unknown>> => {
  const key = actionKeyOf(identity)
  const masks = SECRET_PROPS[key]
  return Object.fromEntries(
    Object.entries(context.props).map(([prop, value]) => {
      if (key === 'browser/run' && prop === 'steps') return [prop, maskSensitiveSteps(value)]
      const mask = masks?.[prop] ?? masks?.[EVERY_PROP]
      return [prop, mask === undefined ? value : mask(value, context, prop)]
    })
  )
}

/**
 * The props a step record keeps, with every value of a secret-valued prop
 * replaced by {@link SECRET_MASK}. Runs on the persisted copy only; the
 * action itself was dispatched with the real values.
 */
export const maskSecretProps = (
  identity: ActionIdentity,
  props: Readonly<Record<string, unknown>>,
  app?: TablesOf
): Readonly<Record<string, unknown>> => maskProps(identity, { reader: 'history', app, props })

/**
 * The arguments of a call an agent makes or holds, as anybody reads them and as
 * its request keeps them once it is closed: `action` (`auth.createUser`) and
 * `args` as the agent wrote them, its secret arguments masked. The call itself
 * runs with the real values.
 */
export const maskHeldArguments = (
  app: TablesOf | undefined,
  action: string,
  args: Readonly<Record<string, unknown>>
): Readonly<Record<string, unknown>> =>
  maskProps(agentActionKey(action), { reader: 'decider', app, props: args })

/**
 * Outputs whose named keys are secrets by their place in the action: the
 * client secret a sign-in client step answers. The step's live output keeps
 * it — the next step stores it where the workflow means it to go — but the
 * recorded run shows the client id and `***`.
 */
const SECRET_OUTPUT_KEYS: Readonly<Record<string, readonly string[]>> = {
  'auth/registerOAuthClient': ['clientSecret'],
  'auth/rotateOAuthClientSecret': ['clientSecret'],
  // The text a file held: later steps read it, run history keeps its metadata only.
  'computer/read': ['text'],
}

/** The output keys of `identity`'s action that are secrets. */
export const secretOutputKeys = (identity: ActionIdentity): readonly string[] =>
  SECRET_OUTPUT_KEYS[actionKeyOf(identity)] ?? []

/**
 * The output a step record keeps, with every secret-valued key replaced by
 * {@link SECRET_MASK}. Runs on the persisted copy only.
 */
export const maskSecretOutput = (
  identity: ActionIdentity,
  output: Readonly<Record<string, unknown>>
): Readonly<Record<string, unknown>> => {
  const keys = secretOutputKeys(identity)
  return keys.length === 0
    ? output
    : Object.fromEntries(
        Object.entries(output).map(([key, value]) => [
          key,
          keys.includes(key) && value !== undefined ? SECRET_MASK : value,
        ])
      )
}

/**
 * The secrets the steps a run has recorded so far answered, read from their
 * live outputs (`outputs`, by step name) at the keys {@link secretOutputKeys}
 * names. A later step that carries one on — the step storing the client secret
 * where the workflow keeps it, say — has it masked in its own record too.
 */
export const runSecretValues = (
  steps: ReadonlyArray<ActionIdentity>,
  outputs: Readonly<Record<string, unknown>>
): readonly string[] =>
  steps.flatMap((step) =>
    secretOutputKeys(step).flatMap((key) => {
      const output = outputs[step.name]
      const value = isRecord(output) ? output[key] : undefined
      return typeof value === 'string' && value !== '' ? [value] : []
    })
  )
