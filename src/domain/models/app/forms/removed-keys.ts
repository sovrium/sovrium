/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The keys removed from a hosted form (`forms[]`), and what replaces each.
 *
 * `disabledWhen` on a hosted form field was accepted and never applied: the
 * field stayed editable and the server stored whatever it received for it.
 * Deprecated with a warning in 0.43, refused from 0.44 ([internal ref]: one warning
 * release, then a refusal). Buttons, button fields and row actions keep their
 * own `disabledWhen`, which they do apply; only the hosted form field loses it.
 */

/**
 * `antiSpam` let a form turn its honeypot off or move its rate limits. Every
 * form now carries the honeypot and the limits of 10 answers per address and
 * 1000 per form per 60 seconds; the figures are the engine's constants.
 *
 * `delaySeconds` on a redirect success held the visitor on the form. A
 * redirect now leaves at once; only an off-site redirect beside a toast
 * waits, a fixed two seconds.
 *
 * `busyTimes.refresh` on an appointment question tuned how long a copy of the
 * host's calendars was kept. The engine reads each calendar again every five
 * minutes and whenever a visitor confirms a time, so the period is no longer
 * the config's.
 */

/** One node shape and the keys removed from it, each with its migration sentence. */
type RemovedOnNode = readonly [node: RegExp, removed: ReadonlyMap<string, string>]

/**
 * The node path of one field of a hosted form. A page `form` component's
 * fields sit under `components[]` / `children[]` and are answered by the page
 * form's own removed-keys module.
 */
const HOSTED_FORM_FIELD_PATH = /^forms\[\d+\]\.fields\[\d+\]$/

/** One hosted form. */
const HOSTED_FORM_PATH = /^forms\[\d+\]$/

/** A success of a hosted form, its own or one of its endings'. */
const SUCCESS_PATH = /^forms\[\d+\]\.(onSuccess|endings\[\d+\]\.onSuccess)$/

/** The `busyTimes` block of an appointment question. */
const BUSY_TIMES_PATH = /^forms\[\d+\]\.fields\[\d+\]\.busyTimes$/

/** Keys removed from `forms[]` or a node under it. */
const REMOVED_IN_FORMS: readonly RemovedOnNode[] = [
  [
    HOSTED_FORM_PATH,
    new Map([
      [
        'antiSpam',
        '`antiSpam` has been removed from forms: every form now carries the honeypot and takes at most 10 answers per visitor address (a signed-in visitor is counted on her account) and 1000 in all per 60 seconds, always. Delete the key.',
      ],
    ]),
  ],
  [
    HOSTED_FORM_FIELD_PATH,
    new Map([
      [
        'disabledWhen',
        '`disabledWhen` has been removed from hosted form fields: it never had an effect there. To take a field out under a condition, use `visibleWhen`, which takes the same condition; a field it hides is neither validated nor sent.',
      ],
    ]),
  ],
  [
    SUCCESS_PATH,
    new Map([
      [
        'delaySeconds',
        '`delaySeconds` has been removed from a redirect: a redirect now leaves at once, as soon as the answer is accepted, and its `toast` is shown on the page it lands on; only a redirect to another site beside a `toast` waits, a fixed two seconds. Delete the key.',
      ],
    ]),
  ],
  [
    BUSY_TIMES_PATH,
    new Map([
      [
        'refresh',
        "`refresh` has been removed from an appointment question's `busyTimes`: each calendar is now read again every five minutes, and whenever a visitor confirms a time. Delete the key.",
      ],
    ]),
  ],
]

/**
 * The migration message for a key removed from a hosted form, or `undefined`
 * when this module has nothing to say about it.
 *
 * @param path - Dotted path of the NODE holding the key, e.g. `forms[0].fields[1]`.
 * @param key - The property name the author wrote.
 */
export const migrationHintForRemovedHostedFormKey = (
  path: string,
  key: string
): string | undefined =>
  REMOVED_IN_FORMS.find(([node, removed]) => node.test(path) && removed.has(key))?.[1].get(key)

/** Every removed key with its message, for the test that pins each names the key. @internal */
export const REMOVED_HOSTED_FORM_HINTS: readonly (readonly [key: string, hint: string])[] =
  REMOVED_IN_FORMS.flatMap(([, removed]) => [...removed.entries()])
