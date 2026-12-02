/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { trackersOf, type DeclaredTracker } from './form-tracker-service'

/** The parts of a form the tracker checks read. */
interface TrackerForm {
  readonly name: string
  readonly analytics?: { readonly trackers?: readonly DeclaredTracker[] | undefined }
  readonly editAfterSubmit?: unknown
  readonly saveAndResume?: { readonly enabled?: boolean | undefined } | undefined
}

/** The parts of an app the tracker checks read. */
interface TrackerApp {
  readonly consent?: { readonly purposes?: readonly { readonly id: string }[] }
  readonly forms?: readonly TrackerForm[]
}

/**
 * The key beside a form's trackers that hands someone a link to answers, or
 * `undefined`: an edit link carries its key in the page's address, a resume
 * link in the address and the page, and a provider's script reads both.
 */
const tokenKeyOf = (form: TrackerForm): string | undefined => {
  if (form.editAfterSubmit !== undefined) return 'editAfterSubmit'
  return form.saveAndResume?.enabled === true ? 'saveAndResume' : undefined
}

/** The refusal of trackers beside a link key, naming the form and the key. */
const tokenRefusals = (forms: readonly TrackerForm[]): readonly string[] =>
  forms.flatMap((form) => {
    const key = tokenKeyOf(form)
    return trackersOf(form).length === 0 || key === undefined
      ? []
      : [
          `Form "${form.name}": analytics.trackers cannot sit beside ${key}, whose links carry a key to someone's answers that a tracker's script would read; remove one of the two`,
        ]
  })

/**
 * Every tracker names a consent purpose the app declares, and none sits beside
 * a key to someone's answers: `true`, or the first refusal, naming the form and
 * the provider and purpose, or the other key.
 */
export const validateFormTrackers = (app: TrackerApp): true | string => {
  const declared = new Set((app.consent?.purposes ?? []).map((purpose) => purpose.id))
  const purposeRefusals = (app.forms ?? []).flatMap((form) =>
    trackersOf(form)
      .filter((tracker) => !declared.has(tracker.consent))
      .map((tracker) =>
        app.consent === undefined
          ? `Form "${form.name}": analytics.trackers ${tracker.provider} names the consent purpose "${tracker.consent}", but the app declares no consent; declare it in consent.purposes, since a tracker loads only once a visitor accepts it`
          : `Form "${form.name}": analytics.trackers ${tracker.provider} names the consent purpose "${tracker.consent}", which consent.purposes does not declare`
      )
  )
  return [...tokenRefusals(app.forms ?? []), ...purposeRefusals][0] ?? true
}
