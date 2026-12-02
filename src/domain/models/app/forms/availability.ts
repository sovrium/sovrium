/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Schema } from 'effect'
import { formAddressCheck } from './form-address-validation'

/**
 * Form Availability
 *
 * Controls when a form accepts submissions. All fields are optional — by
 * default a form is always open and unlimited.
 *
 * Cross-field rule: when both `opensAt` and `closesAt` are set, `opensAt`
 * must be strictly before `closesAt`.
 */
/** A `timeLimit` value in whole minutes (`'20m'` is 20, `'2h'` is 120). */
const timeLimitMinutes = (value: string): number => {
  const amount = Number.parseInt(value, 10)
  return value.trim().endsWith('h') ? amount * 60 : amount
}

export const FormAvailabilitySchema = Schema.Struct({
  /** ISO 8601 timestamp at which the form starts accepting submissions. */
  opensAt: Schema.optional(
    Schema.String.pipe(
      Schema.annotate({
        description: 'ISO 8601 timestamp at which the form opens for submissions',
      })
    )
  ),
  /** ISO 8601 timestamp at which the form stops accepting submissions. */
  closesAt: Schema.optional(
    Schema.String.pipe(
      Schema.annotate({
        description: 'ISO 8601 timestamp at which the form closes',
      })
    )
  ),
  /**
   * Hard cap on the number of submissions accepted. The (count + 1)-th
   * submission is rejected with a clear "form closed" message.
   */
  maxSubmissions: Schema.optional(
    Schema.Finite.pipe(
      Schema.annotate({
        description: 'Maximum number of submissions accepted before the form auto-closes',
      }),
      Schema.check(Schema.isInt(), Schema.isGreaterThan(0))
    )
  ),
  /**
   * One accepted answer per signed-in account, or per browser. `account` is a
   * rule the server keeps and needs a form that requires a sign-in; `browser`
   * is a marker cookie a respondent can clear.
   */
  oneResponsePer: Schema.optional(
    Schema.Literals(['account', 'browser']).annotate({
      description:
        'Accept one answer per respondent. `account`: a signed-in account that has answered is shown an "already answered" notice and its next submission is refused, on every address of the form; it needs `access.require` to ask for a sign-in. `browser`: after an answer, a cookie carrying no answer and no identifier marks that browser, which then sees the same notice; clearing the browser data removes it, so use `account` when one answer per person must hold. Only accepted submissions count.',
    })
  ),
  /**
   * Keeps a declared form offline: to a visitor it answers as no form at all,
   * and an admin previews it without anything being kept.
   */
  draft: Schema.optional(
    Schema.Boolean.annotate({
      defaultNote: 'false',
      description:
        'Keep the form offline while it is being written. Every address a visitor reaches it by answers as a form that does not exist, and a page placing it draws nothing of it. A signed-in admin previews it at its address: her answers are checked and not kept. Remove the key to publish the form.',
    })
  ),
  /**
   * How long one respondent has to answer, counted by the server from her first
   * opening; when it runs out the form sends what it holds.
   */
  timeLimit: Schema.optional(
    Schema.String.pipe(
      Schema.annotate({
        description:
          'How long a respondent has to answer, as a number followed by m (minutes) or h (hours), from 1m to 24h. A timer counts down and the form sends the answers it holds when time runs out; a later submission is refused. A signed-in respondent keeps one clock from her first opening; a visitor who is not signed in starts again on each opening.',
        examples: ['20m', '1h'],
      }),
      Schema.check(Schema.isPattern(/^\d+\s*(m|h)$/))
    )
  ),
  /**
   * Optional custom UI rendered when the form is closed (before `opensAt`,
   * after `closesAt`, or past `maxSubmissions`). When omitted the renderer
   * falls back to the form title + default boilerplate copy.
   */
  closedPage: Schema.optional(
    Schema.Struct({
      type: Schema.optional(
        Schema.Literal('page').annotate({
          description:
            'How a closed form answers. `page`, the only shape, draws the notice below in place of the form.',
        })
      ),
      title: Schema.optional(
        Schema.String.annotate({
          description:
            'Heading shown to a visitor who arrives while the form is closed. Accepts a `$t:` key.',
        }).pipe(Schema.check(Schema.isMinLength(1)))
      ),
      message: Schema.optional(
        Schema.String.annotate({
          description:
            'Text explaining why the form is closed, and what to do instead. Accepts a `$t:` key.',
        })
      ),
      cta: Schema.optional(
        Schema.Struct({
          label: Schema.String.annotate({
            description: 'Text of the link offered on the closed-form page. Accepts a `$t:` key.',
          }).pipe(Schema.check(Schema.isMinLength(1))),
          href: Schema.String.annotate({
            description:
              'Where that link goes. An `http://` or `https://` address, or a path on this site (`/thanks`, `thanks`, `?sent=1`, `#done`). Any other address (`javascript:`, `data:`, `mailto:`, or one starting with `//`) is refused when the config is read.',
          }).pipe(Schema.check(Schema.isMinLength(1)), Schema.check(formAddressCheck)),
        }).annotate({
          description:
            'An optional link offered to a visitor who arrives while the form is closed.',
        })
      ),
    }).annotate({
      description: 'Custom closed-form UI block (title, message, optional CTA link)',
    })
  ),
})
  .annotate({
    // Before the checks: see the note in `forms/path.ts`.
    description:
      'When the form accepts answers: an opening date, a closing date, a cap on the number of submissions, and what to show once it is closed.',
  })
  .pipe(
    Schema.check(
      Schema.makeFilter((a) => {
        const limit = a.timeLimit === undefined ? undefined : timeLimitMinutes(a.timeLimit)
        if (limit !== undefined && (limit < 1 || limit > 1440)) {
          return `timeLimit (${a.timeLimit}) must be from 1m to 24h`
        }
        if (a.opensAt && a.closesAt) {
          const open = Date.parse(a.opensAt)
          const close = Date.parse(a.closesAt)
          if (Number.isNaN(open) || Number.isNaN(close)) {
            return 'opensAt and closesAt must be valid ISO 8601 timestamps'
          }
          if (open >= close) {
            return `opensAt (${a.opensAt}) must be strictly before closesAt (${a.closesAt})`
          }
        }
        return true
      })
    ),
    Schema.annotate({
      identifier: 'FormAvailability',
      title: 'Form Availability',
      description: 'Controls when a form accepts submissions (opensAt / closesAt / maxSubmissions)',
    })
  )

/** @public */
export type FormAvailability = Schema.Schema.Type<typeof FormAvailabilitySchema>
