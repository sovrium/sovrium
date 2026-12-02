/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What a form trigger with `event: opened` reads of a form: whether it is open
 * at an instant, which opening a change of state is, and the trigger data the
 * opening's run receives. Pure: the instant and the origin are parameters.
 *
 * An opening is a form seen not open, then seen open: its `opensAt` passing,
 * or the publication of a draft. A form first seen already open is recorded,
 * not run, and so is an opening of a form already holding its
 * `maxSubmissions` answers. The opening's key is what makes it run once: `opensAt:<instant>`
 * when the form was last seen closed before that instant, else
 * `published:<the instant it was last seen closed>`, so two servers seeing
 * the same change compute the same key.
 */

import type { App } from '@/domain/models/app'

type Form = NonNullable<App['forms']>[number]

/** The trigger entry of a form trigger, as far as its event goes. */
interface FormTriggerEntry {
  readonly type: string
  readonly form?: string
  readonly event?: 'submitted' | 'opened'
}

/** The event a form trigger entry runs on: `submitted` unless it says `opened`. */
export const formTriggerEvent = (trigger: FormTriggerEntry): 'submitted' | 'opened' =>
  trigger.event ?? 'submitted'

/** Whether a trigger entry is a form trigger on `formName` running on `event`. */
export const isFormTriggerOn = (
  trigger: FormTriggerEntry,
  formName: string,
  event: 'submitted' | 'opened'
): boolean =>
  trigger.type === 'form' && trigger.form === formName && formTriggerEvent(trigger) === event

type Automation = NonNullable<App['automations']>[number]

/**
 * Why a run an opening of `formName` queued is cancelled rather than run, or
 * `undefined` when it runs: its automation is no longer declared, is not enabled
 * (disabled in the config or paused), or no longer runs when that form opens.
 * A queued run is never left waiting for an automation that will not take it.
 */
export const queuedOpeningRunRefusal = (
  automation: Automation | undefined,
  input: { readonly enabled: boolean; readonly formName: string }
): string | undefined => {
  if (automation === undefined) {
    return 'Cancelled: the automation was removed before this opening run started'
  }
  if (!input.enabled) {
    return 'Cancelled: the automation was paused or disabled before this opening run started'
  }
  const watches = (automation.triggers as readonly FormTriggerEntry[]).some((trigger) =>
    isFormTriggerOn(trigger, input.formName, 'opened')
  )
  return watches ? undefined : 'Cancelled: the automation no longer runs when this form opens'
}

/** The forms some automation's `event: opened` trigger watches, each once, in declaration order. */
export const formsWatchedForOpenings = (
  app: Pick<App, 'forms' | 'automations'>,
  watching: (automationName: string) => boolean = () => true
): readonly Form[] => {
  const named = new Set(
    (app.automations ?? [])
      .filter((automation) => watching(automation.name))
      .flatMap((automation) =>
        (automation.triggers as readonly FormTriggerEntry[])
          .filter((trigger) => trigger.type === 'form' && formTriggerEvent(trigger) === 'opened')
          .map((trigger) => trigger.form ?? '')
      )
  )
  return (app.forms ?? []).filter((form) => named.has(form.name))
}

const instantOf = (iso: string | undefined): number | undefined => {
  if (iso === undefined) return undefined
  const at = Date.parse(iso)
  return Number.isNaN(at) ? undefined : at
}

/** Whether `form` accepts answers at `nowMs`: not a draft, its `opensAt` passed, its `closesAt` not. */
export const formIsOpenAt = (form: Form, nowMs: number): boolean => {
  const { availability } = form
  if (availability?.draft === true) return false
  const opens = instantOf(availability?.opensAt)
  const closes = instantOf(availability?.closesAt)
  return (opens === undefined || opens <= nowMs) && (closes === undefined || closes > nowMs)
}

/** The key of the opening a form seen closed since `closedSinceMs` and open now is. */
export const openingKeyOf = (form: Form, closedSinceMs: number): string => {
  const opensAt = form.availability?.opensAt
  const opens = instantOf(opensAt)
  return opens !== undefined && closedSinceMs < opens
    ? `opensAt:${new Date(opens).toISOString()}`
    : `published:${new Date(closedSinceMs).toISOString()}`
}

/** What the engine does about one watched form on one look. */
export type OpeningStep =
  | { readonly kind: 'unchanged' }
  | { readonly kind: 'record'; readonly isOpen: boolean }
  | { readonly kind: 'open'; readonly openingKey: string }

/**
 * The step one look at a form takes: a form never seen is recorded as it is
 * (and runs nothing), a form whose state did not change is left, a form that
 * closed is recorded closed, and a form that opened is an opening.
 */
export const openingStepOf = (
  form: Form,
  seen: { readonly isOpen: boolean; readonly sinceMs: number } | undefined,
  nowMs: number
): OpeningStep => {
  const isOpen = formIsOpenAt(form, nowMs)
  if (seen === undefined) return { kind: 'record', isOpen }
  if (seen.isOpen === isOpen) return { kind: 'unchanged' }
  return isOpen
    ? { kind: 'open', openingKey: openingKeyOf(form, seen.sinceMs) }
    : { kind: 'record', isOpen: false }
}

/**
 * Whether an opening of `form` runs nothing because the form already holds
 * its `maxSubmissions` answers (`countedAnswers`, those of the statuses that
 * count toward the bound): live or caught up at a boot, a full form sends no
 * invitation. A form with no bound is never full.
 */
export const openingIsFull = (form: Form, countedAnswers: number): boolean => {
  const bound = form.availability?.maxSubmissions
  return bound !== undefined && countedAnswers >= bound
}

/** The address a form is answered at, on `origin`. */
export const formAddressOf = (form: Form, origin: string): string =>
  `${origin}${typeof form.path === 'string' ? form.path : `/forms/${form.name}`}`

/**
 * The trigger data of an opening's run: the form's name, its address on
 * `origin`, the short links pointing at it (in declaration order), and its
 * opening and closing instants. No respondent and no person is in it.
 */
export const formOpenedTriggerData = (
  form: Form,
  links: App['links'],
  origin: string
): Readonly<Record<string, unknown>> => {
  const url = formAddressOf(form, origin)
  const path = url.slice(origin.length)
  const shortUrls = (links ?? [])
    .filter((link) => link.to === path || link.to === url)
    .map((link) => `${origin}/l/${link.slug}`)
  return {
    form: form.name,
    event: 'opened',
    url,
    shortUrls,
    // eslint-disable-next-line unicorn/no-null -- trigger data is JSON a template reads: an absent instant is null, as the manual states
    opensAt: form.availability?.opensAt ?? null,
    // eslint-disable-next-line unicorn/no-null -- as above
    closesAt: form.availability?.closesAt ?? null,
  }
}
