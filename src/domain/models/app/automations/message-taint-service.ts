/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { childActions, type StepAction } from './step-read-service'

/**
 * On a run received mail started, a destination never comes from the message.
 *
 * What DERIVES from the message, within the chain: the run's `trigger.data`
 * (the root's, a marked child's, a marked record-trigger run's), a `$vars`
 * value filled from it (a template call is expanded before the run, so its
 * values sit in the step's props), and the output of any step whose own props
 * read one of these. The taint is per step output. What does NOT: a literal
 * written in the config, an `$env.` value, and what `record/read`,
 * `record/list` or a lookup read from a record, even when the message chose
 * which record to read.
 *
 * A destination is the recipients of `email/send`, the address of
 * `auth/inviteUser`, the numbers of `notification/sms`, and the URL origin of
 * `http` and `webhook` steps. A destination whose authored value reads what
 * derives from the message is refused: nothing is sent.
 */

/** The code of the refusal, and the sentence the step fails with. */
export const MESSAGE_DERIVED_DESTINATION = 'MESSAGE_DERIVED_DESTINATION'

export const messageDerivedDestinationError = (step: string): string =>
  `${MESSAGE_DERIVED_DESTINATION}: Step '${step}' would send to an address that comes from received mail, so nothing was sent: write the destination in the step, or read it from a record the app already held.`

/** A reference to the run's trigger data, however a template writes it. */
const READS_TRIGGER_DATA = /\btrigger\s*\.\s*data\b/

/** The steps whose output is a record the app holds, never the message: their output is clean. */
const RECORD_READERS: ReadonlySet<string> = new Set([
  'record.read',
  'record.list',
  'record.lookup',
  'record.get',
  'record.search',
  'record.count',
])

/** The destination props of each step kind; a URL prop is judged by its origin only. */
const DESTINATIONS: Readonly<
  Record<string, { readonly props: readonly string[]; readonly url?: true }>
> = {
  'email.send': { props: ['to', 'cc', 'bcc', 'replyTo'] },
  'auth.inviteUser': { props: ['email'] },
  'notification.sms': { props: ['to'] },
  'webhook.send': { props: ['url'], url: true },
}

/** Every string a value holds, nested lists and objects included. */
const stringsOf = (value: unknown): readonly string[] => {
  if (typeof value === 'string') return [value]
  if (Array.isArray(value)) return value.flatMap(stringsOf)
  if (typeof value === 'object' && value !== null) return Object.values(value).flatMap(stringsOf)
  return []
}

const keyOf = (step: { readonly type?: unknown; readonly operator?: unknown }): string =>
  `${String(step.type)}.${String(step.operator)}`

const propsOf = (step: object): Readonly<Record<string, unknown>> =>
  ((step as { readonly props?: unknown }).props ?? {}) as Readonly<Record<string, unknown>>

/** The loops whose body sees `{{loop.*}}` as their own: an item list, or a repetition count. */
const LOOPS: ReadonlySet<string> = new Set(['loop.each', 'loop.repeat'])

/** The entry of a loop whose `items` derive from the message, beside the steps' names. */
const loopEntry = (name: string): string => `\u0000loop:${name}`

/** A step, with the loops it sits in (outermost first) and the names of every step it holds. */
interface PlacedStep {
  readonly step: StepAction
  readonly loops: readonly string[]
  readonly holds: readonly string[]
}

const nameOf = (step: StepAction): string => String(step.name ?? '')

/** Every step at any depth, each with the loops around it and the steps inside it. */
const placedSteps = (
  actions: ReadonlyArray<StepAction>,
  loops: readonly string[]
): readonly PlacedStep[] =>
  actions.flatMap((step) => {
    const inner = LOOPS.has(keyOf(step)) ? [...loops, nameOf(step)] : loops
    const nested = placedSteps(childActions(step), inner)
    return [{ step, loops, holds: nested.map((one) => nameOf(one.step)) }, ...nested]
  })

/** A step's own settings: its props without the steps it holds (a loop's body, a path's branches). */
const ownStrings = (step: StepAction): readonly string[] => {
  const { actions: _body, paths, ...rest } = propsOf(step)
  const branches = Array.isArray(paths)
    ? paths.map((path) => {
        const { actions: _branch, ...own } = (path ?? {}) as Readonly<Record<string, unknown>>
        return own
      })
    : []
  return stringsOf([rest, branches])
}

/**
 * Whether a text reads the message: `trigger.data`, a step whose output does,
 * `{{loop.*}}` inside a loop whose items do, or `{{loops.<name>.*}}` naming one.
 * `loops` are the loops the text sits in, outermost first.
 */
const readsDerived = (
  text: string,
  derived: ReadonlySet<string>,
  loops: readonly string[] = []
): boolean => {
  const innermost = loops.at(-1)
  return (
    READS_TRIGGER_DATA.test(text) ||
    [...text.matchAll(/\bsteps\s*\.\s*([A-Za-z_][A-Za-z0-9_-]*)/g)].some((match) =>
      derived.has(match[1] ?? '')
    ) ||
    (innermost !== undefined && derived.has(loopEntry(innermost)) && /\bloop\s*\./.test(text)) ||
    [...text.matchAll(/\bloops\s*\.\s*([A-Za-z_][A-Za-z0-9_-]*)/g)].some(
      (match) => loops.includes(match[1] ?? '') && derived.has(loopEntry(match[1] ?? ''))
    )
  )
}

/** Whether a step's output derives, given what is derived so far: its own settings, or a step inside it. */
const stepDerived = (placed: PlacedStep, derived: ReadonlySet<string>): boolean =>
  !RECORD_READERS.has(keyOf(placed.step)) &&
  (ownStrings(placed.step).some((text) => readsDerived(text, derived, placed.loops)) ||
    placed.holds.some((name) => derived.has(name)))

/** Whether a loop's items derive: then `{{loop.item}}` in its body does too. */
const itemsDerived = (placed: PlacedStep, derived: ReadonlySet<string>): boolean =>
  keyOf(placed.step) === 'loop.each' &&
  stringsOf(propsOf(placed.step)['items']).some((text) => readsDerived(text, derived, placed.loops))

/**
 * What derives from the message, read to a fixed point: the names of the steps
 * whose output does, at any depth, and an entry per loop whose items do. The
 * taint is per step output.
 */
export const messageDerivedSteps = (actions: ReadonlyArray<unknown>): ReadonlySet<string> => {
  const steps = placedSteps(actions as ReadonlyArray<StepAction>, [])
  const grow = (derived: ReadonlySet<string>): ReadonlySet<string> => {
    const next = new Set([
      ...derived,
      ...steps.filter((one) => stepDerived(one, derived)).map((one) => nameOf(one.step)),
      ...steps
        .filter((one) => itemsDerived(one, derived))
        .map((one) => loopEntry(nameOf(one.step))),
    ])
    return next.size === derived.size ? derived : grow(next)
  }
  return grow(new Set())
}

/** The scheme and host part of a URL template: what is written before its path. */
const originPartOf = (url: string): string => {
  const literal = /^[a-z][a-z0-9+.-]*:\/\/[^/{?#]+(?=[/?#]|$)/i.exec(url)
  return literal === null ? url : ''
}

/**
 * The refusal a step meets on a mail-started run: its sentence when one of
 * its destinations reads what derives from the message, else `undefined`.
 * `props` are the step's AUTHORED props, before rendering.
 */
export const messageDerivedDestinationRefusal = (
  step: { readonly name?: unknown; readonly type?: unknown; readonly operator?: unknown },
  props: Readonly<Record<string, unknown>>,
  derived: ReadonlySet<string>,
  loops: readonly string[] = []
): string | undefined => {
  const key = keyOf(step)
  const destination = key.startsWith('http.')
    ? { props: ['url'], url: true as const }
    : DESTINATIONS[key]
  if (destination === undefined) return undefined
  const texts = destination.props
    .flatMap((prop) => stringsOf(props[prop]))
    .map((text) => (destination.url === true ? originPartOf(text) : text))
  return texts.some((text) => readsDerived(text, derived, loops))
    ? messageDerivedDestinationError(String(step.name ?? ''))
    : undefined
}

/**
 * The names of the steps, at any depth, whose destination reads what the
 * run's trigger data says: what a run-time check would refuse, read from the
 * configuration alone.
 */
export const stepsSendingToTriggerData = (actions: ReadonlyArray<unknown>): readonly string[] => {
  const derived = messageDerivedSteps(actions)
  return placedSteps(actions as ReadonlyArray<StepAction>, [])
    .filter(
      (placed) =>
        messageDerivedDestinationRefusal(
          placed.step,
          propsOf(placed.step),
          derived,
          placed.loops
        ) !== undefined
    )
    .map((placed) => nameOf(placed.step))
}
