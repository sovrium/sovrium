/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Which places of the data that starts an automation its configuration uses as
 * an email address, and which as a password. An address is:
 *
 *  - what an account step takes whole as `email`, or an email step as one of its
 *    recipients, in the automation or in one it calls;
 *  - a field of type `email` of the table whose record started it, or a question
 *    of that type of the form that did;
 *  - a correspondent of the message that started it: the engine wrote it there.
 */

import { isRecord } from '@/domain/kernel/config-parsing/plain-object'
import { rawTriggersOf } from '@/domain/models/app/automations/trigger-entries-service'
import {
  placeOf,
  type StartingPlaces,
} from '@/domain/models/app/automations/unsaid-starting-data-service'
import {
  actionsOf,
  handedUnder,
  passwordSourcesOf,
  pathsOf,
  propsOf,
  type RawAction,
} from './account-password-sources'
import { readActionIdentity } from './action-identity'
import type { App } from '@/domain/models/app'

type Raw = Readonly<Record<string, unknown>>

const RECIPIENTS = ['to', 'cc', 'bcc', 'replyTo'] as const

/** What `action` takes an email address from. */
const addressTemplatesOf = (action: RawAction): readonly unknown[] => {
  const { type, operator } = readActionIdentity(action)
  const props = propsOf(action)
  if (type === 'auth') return [props['email']]
  return type === 'email' && operator === 'send'
    ? RECIPIENTS.flatMap((name): unknown => props[name])
    : []
}

/** The one path `template` takes its whole value from; one that chooses between two says neither. */
const onlyPathOf = (template: unknown): readonly string[] => {
  const paths = [...new Set(pathsOf(template))]
  return paths.length === 1 ? paths : []
}

const addressPathsOf = (
  app: App,
  name: string,
  callers: ReadonlySet<string>
): readonly string[] => {
  if (callers.has(name)) return []
  const chain = new Set([...callers, name])
  return (actionsOf(app, name) ?? []).flatMap((action) =>
    [
      ...addressTemplatesOf(action),
      ...handedUnder(action, (called) => addressPathsOf(app, called, chain)),
    ].flatMap(onlyPathOf)
  )
}

/** The fields of type `email` of the table `name`. */
const emailFieldsOf = (app: App, name: unknown): readonly string[] =>
  (app.tables ?? [])
    .filter((table) => table.name === name)
    .flatMap(({ fields }) => fields.filter(({ type }) => type === 'email').map((each) => each.name))

/** The questions of type `email` of `form`, one bound to a column reading its type there. */
const emailQuestionsOf = (app: App, form: Raw): readonly string[] => {
  const { fields, submitTo } = form
  const columns = isRecord(submitTo) ? emailFieldsOf(app, submitTo['table']) : []
  const own = (Array.isArray(fields) ? (fields as readonly unknown[]) : [])
    .filter(isRecord)
    .filter(({ inputType }) => inputType === 'email')
    .map(({ name }) => String(name))
  return [...own, ...columns]
}

/** What the trigger entry `trigger` writes an email address in. */
const triggerPlacesOf = (app: App, trigger: Raw): readonly string[] => {
  const { type, table } = trigger
  if (type === 'email') {
    return ['from', 'to', 'cc', 'replyTo'].map((correspondent) => `${correspondent}.address`)
  }
  return type === 'record' || type === 'comment'
    ? emailFieldsOf(app, table).flatMap((field) => [`record.${field}`, `previousRecord.${field}`])
    : []
}

/** The forms that start the automation `name`. */
const formsStarting = (app: App, name: string, triggers: readonly Raw[]): readonly Raw[] => {
  const watched = new Set(triggers.map(({ type, form }) => (type === 'form' ? form : undefined)))
  return ((app.forms ?? []) as readonly unknown[])
    .filter(isRecord)
    .filter(
      ({ name: form, submitTo }) =>
        watched.has(form) || (isRecord(submitTo) && submitTo['automation'] === name)
    )
}

/**
 * A password path as a place: a loop's item is known by its name, wherever it
 * came from, and what a step answered is no starting data.
 */
const passwordPlacesOf = (path: string, steps: ReadonlySet<string>): readonly string[] => {
  const place = placeOf(path)
  if (place !== undefined) return [place]
  const root = path.slice(0, path.indexOf('.'))
  return root === 'steps' || root.startsWith('$') || steps.has(root)
    ? []
    : [`*.${path.slice(path.lastIndexOf('.') + 1)}`]
}

/** The places of the starting data of the automation `name`, as `app` uses them. */
export const startingPlacesOf = (app: App, name: string): StartingPlaces => {
  const automation = app.automations?.find((candidate) => candidate.name === name)
  const triggers = rawTriggersOf((automation ?? {}) as Raw)
  const { paths, declared } = passwordSourcesOf(app, name)
  return {
    addresses: new Set([
      ...addressPathsOf(app, name, new Set()).flatMap((path) => placeOf(path) ?? []),
      ...triggers.flatMap((trigger) => triggerPlacesOf(app, trigger)),
      ...formsStarting(app, name, triggers).flatMap((form) => emailQuestionsOf(app, form)),
    ]),
    passwords: new Set(paths.flatMap((path) => passwordPlacesOf(path, declared))),
  }
}

/** What several configurations say together: one of them is enough. */
export const mergedPlaces = (one: StartingPlaces, other: StartingPlaces): StartingPlaces => ({
  addresses: new Set([...one.addresses, ...other.addresses]),
  passwords: new Set([...one.passwords, ...other.passwords]),
})
