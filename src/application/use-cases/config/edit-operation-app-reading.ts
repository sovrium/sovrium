/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What an edit operation reads of the app beside its plan: the input every
 * planner reads, and the answers only the app can make more useful, a refusal
 * naming what the app has, or a sign-in page asked for when sign-in is built
 * in. Part of `run-edit-operation.ts`.
 */

import { Effect } from 'effect'
import { ConfigEditWorkspace } from '@/application/ports/services/config-edit-workspace'
import { decodeAppConfigObject } from '@/application/use-cases/config/decode-app-config'
import { refused, type ExampleNames } from '@/application/use-cases/config/edit-operation-decode'
import {
  ACCESS_ACTIONS,
  WHO,
  type EditOperationDefinition,
  type EditOperationResult,
} from '@/domain/models/api/config'
import {
  kindOfType,
  readAppParts,
  resolveEntity,
  resolveField,
} from '@/domain/models/app/edit-operation-app-parts-service'
import {
  pageKindChoicesOf,
  removalChoiceOf,
  resultWithChoices,
} from '@/domain/models/app/edit-operation-choice-service'
import { conditionListExample } from '@/domain/models/app/edit-operation-condition-service'
import {
  alreadyInAppWords,
  nameBesideList,
} from '@/domain/models/app/edit-operation-next-call-service'
import { unknownEntity } from '@/domain/models/app/edit-operation-plan-service'
import { resolveCall, type ResolvedCall } from '@/domain/models/app/edit-operation-resolve-service'
import { wrongWhoWords } from '@/domain/models/app/edit-operation-screen-plan-service'
import {
  anyoneGetsSignedIn,
  asksSignInPage,
  signInPageWords,
  signInPartOf,
} from '@/domain/models/app/edit-operation-sign-in-service'
import { declaredRolesHighestFirst } from '@/domain/models/app/tables/record-access-service'
import type { ConfigEditSnapshot } from '@/application/ports/services/config-edit-workspace'
import type { App } from '@/domain/models/app'
import type { EditPlan, PlanInput } from '@/domain/models/app/edit-operation-plan-service'

/** The sign-in part of a config as parsed. */
const authOf = (parsed: unknown): unknown =>
  (parsed as { readonly auth?: unknown } | undefined)?.auth

/**
 * The app a snapshot holds, decoded: from what may be read, else from the whole
 * when that alone does not decode. The words only the whole gives are not kept.
 */
export const decodeSnapshot = (
  snapshot: ConfigEditSnapshot
): ReturnType<typeof decodeAppConfigObject> => {
  const { parsed, whole, refSources } = snapshot
  const read = decodeAppConfigObject(parsed, { refSources })
  if (read.valid || whole === undefined) return read
  const decoded = decodeAppConfigObject(whole, { refSources })
  if (!decoded.valid) return decoded
  const { glossary: _glossary, auth, ...app } = decoded.app
  if (auth === undefined) return { ...decoded, app }
  const { roles: _roles, loginPage: _loginPage, ...signIn } = auth
  const isAuthReadable = JSON.stringify(authOf(parsed)) === JSON.stringify(authOf(whole))
  return { ...decoded, app: { ...app, auth: isAuthReadable ? auth : signIn } }
}

/** The refusal naming the parts of the app an operation does not read. */
const leftOutRefusal = (paths: readonly string[]): EditOperationResult =>
  refused(
    'not-allowed-here',
    `This app points at ${paths.join(', ')}, which is not read or changed from here, and a change has to keep it. Nothing was changed. Move it to an ordinary file, or take its $ref out of the config, then call again.`
  )

/**
 * Why `definition` may not write from a reading that leaves a part out:
 * `undefined` when nothing is left out, when it only reads, or for `remove`,
 * which finds its part by name in the file and rewrites no other.
 */
export const refusalOfPartialReading = (
  { readOnly, name }: EditOperationDefinition,
  { leftOut = [] }: ConfigEditSnapshot
): EditOperationResult | undefined =>
  readOnly || name === 'remove' || leftOut.length === 0 ? undefined : leftOutRefusal(leftOut)

/** `result`, naming the parts left out when the write was refused for where it points. */
export const namingLeftOut = (
  result: EditOperationResult,
  { leftOut = [] }: ConfigEditSnapshot
): EditOperationResult =>
  result.status === 'refused' && result.reason === 'not-allowed-here' && leftOut.length > 0
    ? leftOutRefusal(leftOut)
    : result

/**
 * `plan`, unless it takes out more than the part named while the reading leaves
 * something out: what else goes is worked out from the whole app, never a part.
 */
export const withinWholeReading = <Plan extends EditPlan>(
  plan: Plan,
  { leftOut = [] }: ConfigEditSnapshot
): Plan | Extract<EditPlan, { readonly kind: 'answer' }> =>
  plan.kind === 'write' && plan.changed.length > 1 && leftOut.length > 0
    ? { kind: 'answer', result: leftOutRefusal(leftOut) }
    : plan

/** What every planner reads, from a snapshot whose app decodes. */
export const planInputOf = (snapshot: ConfigEditSnapshot, app: App): PlanInput => ({
  text: snapshot.rootText,
  parts: { ...readAppParts(snapshot.parsed), glossary: app.glossary },
  roles: declaredRolesHighestFirst(app),
  signIn: app.auth !== undefined,
  loginPage: app.auth?.loginPage,
  signUpOpen: anyoneGetsSignedIn(app),
})

/** The arguments as sent, when they are one object. */
const sentObject = (sent: unknown): Readonly<Record<string, unknown>> | undefined =>
  typeof sent === 'object' && sent !== null && !Array.isArray(sent)
    ? (sent as Readonly<Record<string, unknown>>)
    : undefined

/**
 * The `who` of a `set_access` outside its words, with the kind of thing it was
 * sent for, whatever else the call gets wrong; `undefined` otherwise.
 */
const wrongWhoOf = (
  definition: EditOperationDefinition,
  sent: unknown
):
  | {
      readonly who: string
      readonly sent: { readonly entity: string; readonly field?: string; readonly can: string }
    }
  | undefined => {
  const { who, entity, field, can } = sentObject(sent) ?? {}
  if (definition.name !== 'set_access' || typeof who !== 'string' || typeof entity !== 'string')
    return undefined
  const action = (ACCESS_ACTIONS as readonly unknown[]).includes(can) ? String(can) : 'see'
  const detail = typeof field === 'string' && field.trim() !== '' ? { field } : {}
  return (WHO as readonly string[]).includes(who)
    ? undefined
    : { who, sent: { entity, can: action, ...detail } }
}

/** The `if` of an operation that takes one, sent as something other than a list, with its kind of thing. */
const wrongIfOf = (
  definition: EditOperationDefinition,
  sent: unknown
): { readonly sent: unknown; readonly entity: string } | undefined => {
  const args = sentObject(sent)
  if (!('if' in definition.arguments.fields) || args === undefined) return undefined
  const { entity } = args
  return args['if'] === undefined || Array.isArray(args['if']) || typeof entity !== 'string'
    ? undefined
    : { sent: args['if'], entity }
}

/**
 * The refusal of an `if` that is not a list, with one condition built from the
 * kind of thing's own details; `undefined` when it names none the app has.
 */
const wrongIfWords = (
  input: PlanInput,
  wrongIf: { readonly sent: unknown; readonly entity: string },
  personFirst: boolean
): string | undefined => {
  const resolved = resolveEntity(input.parts, wrongIf.entity)
  const example =
    'entity' in resolved
      ? conditionListExample(resolved.entity, wrongIf.sent, personFirst)
      : undefined
  return example === undefined
    ? undefined
    : `"if" takes a list of conditions, all of which must hold, as in ${example}. Nothing was changed.`
}

/** The kind of thing a call names in `entity`, as sent, when the operation takes one. */
const entitySaidOf = (definition: EditOperationDefinition, sent: unknown): string | undefined => {
  const entity = sentObject(sent)?.['entity']
  return 'entity' in definition.arguments.fields && typeof entity === 'string' ? entity : undefined
}

/**
 * The refusal of a kind of thing the app lacks, said before anything else the
 * call gets wrong; `undefined` when the app has it.
 */
const unknownEntityAnswer = (
  definition: EditOperationDefinition,
  input: PlanInput,
  said: string | undefined,
  pattern: unknown
): EditOperationResult | undefined => {
  const found = said === undefined ? undefined : resolveEntity(input.parts, said)
  if (said === undefined || found === undefined || 'entity' in found) return undefined
  const page = definition.name === 'add_page'
  const plan = unknownEntity(input.parts, said, found.suggestions, { withAddCall: page })
  const choices = page ? pageKindChoicesOf(input.parts, said.trim(), pattern) : []
  return plan.kind === 'answer' ? resultWithChoices(plan.result, choices) : undefined
}

/** The name a `remove` sent as a kind of thing alone (`{"thing": {"entity": "Status"}}`). */
const removalGroupOf = (definition: EditOperationDefinition, sent: unknown): string | undefined => {
  const thing = sentObject(sent)?.['thing']
  const entity = sentObject(thing)?.['entity']
  return definition.name === 'remove' && typeof entity === 'string' ? entity : undefined
}

/**
 * The refusal of a removal naming as a kind of thing what is a detail of
 * exactly one kind: that detail offered as the one choice, never removed unasked.
 */
const removalAsDetailAnswer = (input: PlanInput, said: string): EditOperationResult | undefined => {
  const holders = input.parts.entities.flatMap((entity) => {
    const field = resolveField(entity, said)
    return field === undefined ? [] : [{ entity, field }]
  })
  const [only] = holders
  if (holders.length !== 1 || only === undefined) return undefined
  const { entity, field } = only
  return resultWithChoices(
    refused(
      'unknown-name',
      `This app has no kind of thing called "${said}": ${field.display} is a detail of ${entity.display}, removed with remove {"thing": "${field.display}", "in": "${entity.display}"} once the person says so. Nothing was changed.`
    ),
    [removalChoiceOf(entity, field.display)]
  )
}

/** A removal naming a detail as a kind of thing, or a kind of thing the app lacks, answered. */
const namedKindAnswer = (
  definition: EditOperationDefinition,
  input: PlanInput,
  sent: unknown,
  said: {
    readonly entitySaid: string | undefined
    readonly removal: ReturnType<typeof removalGroupOf>
  }
): EditOperationResult | undefined => {
  const { entitySaid, removal } = said
  const asDetail = removal === undefined ? undefined : removalAsDetailAnswer(input, removal)
  return (
    asDetail ?? unknownEntityAnswer(definition, input, entitySaid, sentObject(sent)?.['pattern'])
  )
}

/**
 * A refusal the app can make more useful, answered once it is read: a kind of
 * thing the app lacks is named first, whatever else the call gets wrong; a
 * refused `add_entities` whose `name` beside the list is a kind of thing the
 * app has is given the `add_field` call for its detail; a `set_access` whose
 * `who` is none of the words is given the role it names, or the call keeping
 * each person to their own records; an `if` that is not a list is given one
 * built from the kind of thing's details. The app is read only on these paths;
 * an app that cannot be read, or does not decode, keeps `first`, as out of
 * reach does.
 */
export const refusalNamingExisting = (
  definition: EditOperationDefinition,
  sent: unknown,
  first: EditOperationResult
): Effect.Effect<EditOperationResult, never, ConfigEditWorkspace> => {
  const beside = definition.name === 'add_entities' ? nameBesideList(sent) : undefined
  const wrongWho = wrongWhoOf(definition, sent)
  const wrongIf = wrongIfOf(definition, sent)
  const entitySaid = entitySaidOf(definition, sent)
  const removal = removalGroupOf(definition, sent)
  const readable = [beside, wrongWho, wrongIf, entitySaid, removal].some((it) => it !== undefined)
  if ((first.status === 'refused' && first.reason === 'out-of-reach') || !readable)
    return Effect.succeed(first)
  return Effect.gen(function* () {
    const workspace = yield* ConfigEditWorkspace
    const snapshot = yield* workspace.read
    if (beside !== undefined) {
      const found = resolveEntity(readAppParts(snapshot.parsed), beside.name)
      return 'entity' in found
        ? refused('already-exists', alreadyInAppWords(found.entity.display, beside.first))
        : first
    }
    const decoded = decodeSnapshot(snapshot)
    if (!decoded.valid) return first
    const input = planInputOf(snapshot, decoded.app)
    const named = namedKindAnswer(definition, input, sent, { entitySaid, removal })
    if (named !== undefined) return named
    const words =
      (wrongWho === undefined ? undefined : wrongWhoWords(input, wrongWho.sent, wrongWho.who)) ??
      (wrongIf === undefined
        ? undefined
        : wrongIfWords(input, wrongIf, definition.name === 'set_access'))
    return words === undefined ? first : refused('invalid-arguments', words)
  }).pipe(
    Effect.catchTag('ConfigUnreadable', () => Effect.succeed(first)),
    Effect.withSpan('config.edit-operation-refusal-naming-existing')
  )
}

/**
 * The answer to `add_page` asked for the page people sign in on, once the app
 * is read, nothing written; `undefined` when it was not asked, or the app
 * cannot be read or does not decode, for the usual path to answer.
 */
export const signInPageAnswer = (
  definition: EditOperationDefinition,
  sent: unknown
): Effect.Effect<EditOperationResult | undefined, never, ConfigEditWorkspace> => {
  if (definition.name !== 'add_page' || !asksSignInPage(sent)) return Effect.undefined
  return Effect.gen(function* () {
    const workspace = yield* ConfigEditWorkspace
    const snapshot = yield* workspace.read
    const decoded = decodeSnapshot(snapshot)
    if (!decoded.valid) return undefined
    const { signIn, loginPage, parts } = planInputOf(snapshot, decoded.app)
    const answer = signInPageWords(signIn, loginPage, parts)
    // Found, never done: this call made nothing, so a model cannot read it as a change.
    const result: EditOperationResult = answer.on
      ? {
          status: 'found',
          summary: answer.words,
          places: [signInPartOf(loginPage)],
          showMe: answer.showMe,
        }
      : refused('invalid-arguments', answer.words)
    return result
  }).pipe(
    Effect.catchTag('ConfigUnreadable', () => Effect.undefined),
    Effect.withSpan('config.edit-operation-sign-in-page')
  )
}

/**
 * The app's own names an example call is made of: its first kind of thing,
 * that kind's first detail and its first email detail; `undefined` when the
 * app tracks nothing or cannot be read, for the example to keep its own names.
 */
export const exampleNamesOfApp: Effect.Effect<
  ExampleNames | undefined,
  never,
  ConfigEditWorkspace
> = Effect.gen(function* () {
  const workspace = yield* ConfigEditWorkspace
  const snapshot = yield* workspace.read
  const [first] = readAppParts(snapshot.parsed).entities
  if (first === undefined) return undefined
  const email = first.fields.find((field) => kindOfType(field.type) === 'email')
  return { entity: first.display, detail: first.fields[0]?.display, email: email?.display }
}).pipe(
  Effect.catchTag('ConfigUnreadable', () => Effect.undefined),
  Effect.withSpan('config.edit-operation-example-names')
)

/**
 * The call read the one way the app leaves it (`resolveCall`), with what was
 * assumed; the call as sent, nothing assumed, when the app cannot be read or
 * does not decode, for the usual path to answer.
 */
export const resolveSentCall = (
  definition: EditOperationDefinition,
  sent: unknown
): Effect.Effect<ResolvedCall, never, ConfigEditWorkspace> => {
  const asSent: ResolvedCall = { args: sent, assumed: [] }
  if (definition.readOnly || sentObject(sent) === undefined) return Effect.succeed(asSent)
  return Effect.gen(function* () {
    const workspace = yield* ConfigEditWorkspace
    const snapshot = yield* workspace.read
    const decoded = decodeSnapshot(snapshot)
    return decoded.valid
      ? resolveCall(planInputOf(snapshot, decoded.app), definition.name, sent)
      : asSent
  }).pipe(
    Effect.catchTag('ConfigUnreadable', () => Effect.succeed(asSent)),
    Effect.withSpan('config.edit-operation-resolve-call')
  )
}
