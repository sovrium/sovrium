/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Where an automation takes the passwords it opens accounts with, read off its
 * configuration: the paths its steps name (`trigger.data.password`,
 * `steps.choose.password`), and the steps that take one. A password that goes
 * through another automation is followed there: what the caller hands on under
 * the name the called one reads is a password of the caller too.
 */

import { isRecord } from '@/domain/kernel/config-parsing/plain-object'
import { flattenActions } from '@/domain/models/app/automations/step-read-service'
import { expandRefActions, type ActionTemplateLike } from '../expand-action-refs'
import { showPrograms } from '../step-program'
import { readActionIdentity } from './action-identity'
import { CHOSEN_SECRET_NAMES, chosenSecretProps } from './secret-props'
import type { PasswordSources } from '@/application/ports/services/run-history-judge'
import type { App } from '@/domain/models/app'

export type RawAction = Readonly<Record<string, unknown>>

/** A template that is one expression, and nothing around it. */
const ONE_EXPRESSION = /^\s*\{\{\{?([^{}]+)\}?\}\}\s*$/
const QUOTED = /"[^"]*"|'[^']*'/g
export const PATH = /[$\w-]+(?:\.[$\w-]+)+/g

/**
 * The paths `template` takes its whole value from. A template that joins a value
 * to other text names none: what it reads is a part of the password, a name
 * perhaps, which the history goes on showing.
 */
export const pathsOf = (template: unknown): readonly string[] => {
  if (typeof template !== 'string') return []
  const expression = ONE_EXPRESSION.exec(template)?.[1]
  return expression === undefined ? [] : (expression.replaceAll(QUOTED, '').match(PATH) ?? [])
}

/** Every step `actions` hold in `app`, those of their paths, loops and templates included. */
export const stepsWithin = (app: App, actions: readonly RawAction[]): readonly RawAction[] => {
  const templates = (app.actions ?? []) as readonly unknown[] as readonly ActionTemplateLike[]
  return flattenActions<RawAction>(expandRefActions(actions, templates).map(showPrograms))
}

/** Every step of the automation `name`. */
export const actionsOf = (app: App, name: string): readonly RawAction[] | undefined => {
  const automation = app.automations?.find((candidate) => candidate.name === name)
  if (automation === undefined) return undefined
  const actions = automation.actions as readonly unknown[] as readonly RawAction[]
  return stepsWithin(app, actions)
}

export const propsOf = (action: RawAction): RawAction =>
  isRecord(action['props']) ? action['props'] : {}

/** `path` as a called automation reads what it was handed: the key under `inputData`. */
const handedKeyOf = (path: string): readonly string[] => {
  const [root, ...rest] = path.split('.')
  if (root !== 'trigger') return []
  const [first, second, ...others] = rest
  if (first === 'input') return rest.slice(1)
  return first === 'data' && second === 'input' ? others : []
}

const valueAt = (value: unknown, keys: readonly string[]): unknown =>
  keys.reduce<unknown>((held, key) => (isRecord(held) ? held[key] : undefined), value)

/** The templates of what `action`, a call, hands on where the called automation reads `pathsIn` it. */
export const handedUnder = (
  action: RawAction,
  pathsIn: (called: string) => readonly string[]
): readonly unknown[] => {
  const { type, operator } = readActionIdentity(action)
  const { name, inputData } = propsOf(action)
  if (type !== 'automation' || operator !== 'call' || typeof name !== 'string') return []
  return pathsIn(name).flatMap((path) => {
    const keys = handedKeyOf(path)
    return keys.length === 0 ? [] : [valueAt(inputData, keys)]
  })
}

/** The templates of what `action`, a call, hands on as a password of the called automation. */
export const handedOn = (
  app: App,
  action: RawAction,
  callers: ReadonlySet<string>
): readonly unknown[] => handedUnder(action, (called) => sourcesOf(app, called, callers).paths)

/** What no configuration says. */
export const NO_SOURCES: PasswordSources = {
  paths: [],
  takers: new Map(),
  declared: new Set(),
  known: false,
}

const sourcesOf = (app: App, name: string, callers: ReadonlySet<string>): PasswordSources => {
  if (callers.has(name)) return NO_SOURCES
  const actions = actionsOf(app, name)
  if (actions === undefined) return NO_SOURCES
  const chain = new Set([...callers, name])
  const read = actions.map((action) => {
    const identity = readActionIdentity(action)
    const secrets = chosenSecretProps(identity)
    const own = secrets.map((prop) => propsOf(action)[prop])
    return {
      name: identity.name,
      secrets,
      paths: [...own, ...handedOn(app, action, chain)].flatMap(pathsOf),
    }
  })
  return {
    paths: [...new Set(read.flatMap(({ paths }) => paths))],
    takers: new Map(
      read.filter(({ secrets }) => secrets.length > 0).map((step) => [step.name, step.secrets])
    ),
    declared: new Set(read.map((step) => step.name)),
    known: true,
  }
}

/** The passwords of the automation `name` as the configuration names them today. */
export const passwordSourcesOf = (app: App, name: string): PasswordSources =>
  sourcesOf(app, name, new Set())

/** What two configurations say together: a step either of them says takes a password does. */
export const mergedSources = (one: PasswordSources, other: PasswordSources): PasswordSources => ({
  paths: [...new Set([...one.paths, ...other.paths])],
  takers: new Map(
    [...new Set([...one.takers.keys(), ...other.takers.keys()])].map((step) => [
      step,
      [...new Set([...(one.takers.get(step) ?? []), ...(other.takers.get(step) ?? [])])],
    ])
  ),
  declared: new Set([...one.declared, ...other.declared]),
  known: one.known || other.known,
})

/** Whether a run of `name` may carry a password: it takes one, hands one on, or left the configuration. */
export const mayCarryPasswords = ({ known, paths, takers }: PasswordSources): boolean =>
  !known || paths.length > 0 || takers.size > 0

/** The props of a recorded step that hold a password: by its name for one no configuration describes. */
export const passwordPropsOf = (sources: PasswordSources, step: string): readonly string[] =>
  sources.takers.get(step) ?? (sources.declared.has(step) ? [] : [...CHOSEN_SECRET_NAMES])
