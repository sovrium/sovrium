/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Schema } from 'effect'
import { isOpenToEveryone } from '@/domain/models/app/auth/permission-evaluation'
import { FormAccessSchema } from './access'
import { FormAnalyticsSchema } from './analytics'
import { FormAvailabilitySchema } from './availability'
import { FormClassesSchema, FormClassNameSchema } from './classes'
import { FormClassificationSchema } from './classification'
import { FormDesignSchema, FormDisplaySchema } from './display'
import { FormEditAfterSubmitSchema } from './edit-after-submit'
import { FormEmailQuestionSchema } from './email-question'
import { FormEmbedSchema } from './embed'
import { FormAnswerCopySchema, FormEndingsSchema } from './endings'
import { FormFieldGroupSchema } from './field-groups'
import { FormFieldSchema } from './fields'
import { FormMetaSchema } from './meta'
import { FormNameSchema } from './name'
import { FormOnErrorSchema } from './on-error'
import { FormOnSuccessSchema, formOnSuccessConflict } from './on-success'
import { FormPathSchema } from './path'
import { FormPrefetchSchema } from './prefetch'
import { PrefillSchema } from './prefill'
import { FormQuizSchema } from './quiz'
import { FormResultsSchema } from './results'
import { FormSaveAndResumeSchema } from './save-and-resume'
import { FormReviewSchema, FormStepSchema } from './steps'
import { SubmitToSchema } from './submit-to'
import type { PermissionValue } from '@/domain/models/app/auth/permissions'

/**
 * Form Layout Mode
 *
 * - `single-page`: All fields on one page (default).
 * - `multi-step`: Fields grouped into `steps[]` with prev/next navigation.
 * - `one-question`: One field per screen, Typeform-style.
 */
export const FormLayoutModeSchema = Schema.Literals([
  'single-page',
  'multi-step',
  'one-question',
]).annotate({
  identifier: 'FormLayoutMode',
  title: 'Form Layout Mode',
  description: 'Form rendering layout mode',
})

/** Whether everyone, signed in or not, may answer the form. */
const isPublicForm = (form: { readonly access?: { readonly require: PermissionValue } }): boolean =>
  form.access?.require === undefined || isOpenToEveryone(form.access.require)

/**
 * Form Schema
 *
 * Top-level form definition. Each form is uniquely identified by `id`
 * (numeric, server-internal) and `name` (kebab-case, used in references).
 *
 * Cross-validation against the parent `AppSchema`:
 * - `submitTo.table` must match an existing `tables[].name`
 * - `submitTo.automation` must match an existing `automations[].name`
 * - `name` must be unique across `forms[]`
 * - `id` must be unique across `forms[]`
 * - `path` must be unique across `forms[]` AND must not collide with `pages[].path`
 */
export const FormSchema = Schema.Struct({
  /** Numeric server-internal identifier (positive integer). */
  id: Schema.Finite.pipe(
    Schema.annotate({ description: 'Numeric form identifier (positive integer, unique)' }),
    Schema.check(Schema.isInt(), Schema.isGreaterThan(0))
  ),
  /** Kebab-case unique name used in cross-references. */
  name: FormNameSchema,
  /** Human-friendly title shown to submitters. Supports `$t:` i18n keys. */
  title: Schema.String.pipe(Schema.check(Schema.isMinLength(1))).annotate({
    description: 'Form title shown to submitters (supports $t: i18n keys)',
  }),
  /** Optional description / intro shown above the first field. */
  description: Schema.optional(
    Schema.String.annotate({
      description:
        'Introduction shown above the first field. Accepts a `$t:` key to use a translated text. Accepts inline markdown: links (always opened in a new tab), bold, italic, code and line breaks.',
    })
  ),
  /**
   * Optional public URL path. When set, the form is reachable at this path
   * AND at the canonical `/forms/{name}` route. When omitted, only the
   * canonical route applies.
   */
  path: Schema.optional(FormPathSchema),
  /** Where the submission is persisted and/or routed. Required. */
  submitTo: SubmitToSchema,
  /** Field definitions. At least one field required. */
  fields: Schema.Array(FormFieldSchema).pipe(
    Schema.annotate({ description: 'Form fields in render order' }),
    Schema.check(Schema.isMinLength(1))
  ),
  /** Layout mode. Default `single-page`. */
  layout: Schema.optional(FormLayoutModeSchema),
  /** Multi-step / one-question step definitions. */
  steps: Schema.optional(
    Schema.Array(FormStepSchema)
      .annotate({
        description:
          'Splits the form into successive steps, each showing a subset of the fields. Read only when the layout is multi-step or one-question.',
      })
      .pipe(Schema.check(Schema.isMinLength(1)))
  ),
  /** A review page a multi-step form ends on. */
  review: Schema.optional(FormReviewSchema),
  /** Field grouping inside single-page layouts. */
  fieldGroups: Schema.optional(
    Schema.Array(FormFieldGroupSchema)
      .annotate({
        description:
          'Groups fields under headings within a single-page form, without splitting it into steps.',
      })
      .pipe(Schema.check(Schema.isMinLength(1)))
  ),
  /**
   * Where each field's label sits — the same key, with the same meaning, as on
   * a page `form`: `top` (default) or `side`, stacked again below `md`.
   */
  labelPlacement: Schema.optional(
    Schema.Literals(['top', 'side']).annotate({
      description:
        "Where each field's label sits: top (default, above the control) or side (label and help on the left, control on the right, one row per field, stacked again below the md breakpoint). The same key as on a page form.",
    })
  ),
  /**
   * Keep the submit bar in view while a long form scrolls — the same key, with
   * the same meaning, as on a page `form`.
   */
  stickyActions: Schema.optional(
    Schema.Boolean.annotate({
      description:
        'Pin the submit bar to the bottom of the viewport while the form scrolls, with the count of changed fields and a Discard button; leaving with changes asks first (default: false). The same key as on a page form.',
    })
  ),
  /** Display / cosmetic options. */
  display: Schema.optional(FormDisplaySchema),
  /** Classes on the parts of this form, by part and by state. */
  classes: Schema.optional(FormClassesSchema),
  /** Classes on the form's outermost element. */
  className: Schema.optional(FormClassNameSchema),
  /** Colours and corner radii for this form alone. */
  design: Schema.optional(FormDesignSchema),
  /** A classification label shown on the form and kept with each answer. */
  classification: Schema.optional(FormClassificationSchema),
  /** How a shared link previews the form, and whether search engines index it. */
  meta: Schema.optional(FormMetaSchema),
  /** Lets the form be opened over another website by the launcher script. */
  embed: Schema.optional(FormEmbedSchema),
  /** Lets an email step draw the form's first question inside a message. */
  emailQuestion: Schema.optional(FormEmailQuestionSchema),
  /** Access control (public / authenticated / role-restricted). */
  access: Schema.optional(FormAccessSchema),
  /** Availability window and submission cap. */
  availability: Schema.optional(FormAvailabilitySchema),
  /** Per-form analytics opt-out (default: enabled). */
  analytics: Schema.optional(FormAnalyticsSchema),
  /** A results summary respondents may read at the form's `/results` address. */
  results: Schema.optional(FormResultsSchema),
  /** Prefill map: form field → `$query`/`$user` reference or literal default. */
  prefill: Schema.optional(PrefillSchema),
  /** Values fetched for a signed-in respondent: her own record, or an earlier submission. */
  prefetch: Schema.optional(FormPrefetchSchema),
  /** An answer key, points and outcomes grading the form as a quiz. */
  quiz: Schema.optional(FormQuizSchema),
  /** Post-submit success behavior. */
  onSuccess: Schema.optional(FormOnSuccessSchema),
  /** Several endings chosen by the answers, tried before `onSuccess`. */
  endings: Schema.optional(FormEndingsSchema),
  /** A copy of the answers mailed to the respondent when she asks for it. */
  answerCopy: Schema.optional(FormAnswerCopySchema),
  /** On-error behavior. */
  onError: Schema.optional(FormOnErrorSchema),
  /** Partial save behind a token, resumed from a link sent by email. */
  saveAndResume: Schema.optional(FormSaveAndResumeSchema),
  /** Time-limited submitter edit link after a successful submission. */
  editAfterSubmit: Schema.optional(FormEditAfterSubmitSchema),
}).pipe(
  Schema.check(
    Schema.makeFilter((form) => {
      // A forms spec / S1: per-field `defaultValue` referencing `$user.*` on a
      // public form is a configuration mistake — the value would always resolve
      // empty for anonymous visitors (the resolver drops unresolvable $user
      // references) and could leak session state in mixed contexts. Surface
      // this at schema-validation time with a message naming the form and the
      // offending field so the developer can fix it before boot.
      //
      // Top-level `forms[].prefill: { field: '$user.email' }` on public forms
      // is INTENTIONALLY tolerated (a forms spec + [internal ref]
      // document the runtime "drop silently when no session" semantic). Only
      // the inline per-field `defaultValue` form is rejected here.
      const isPublic = form.access?.require === undefined || isOpenToEveryone(form.access.require)
      if (!isPublic) return true

      const violations = form.fields.flatMap((field) => {
        const dv = (field as { readonly defaultValue?: unknown }).defaultValue
        if (typeof dv !== 'string' || !dv.startsWith('$user.')) return []
        const path =
          (field as { readonly name?: string; readonly column?: string }).name ??
          (field as { readonly column?: string }).column ??
          '<unknown>'
        return [`fields.${path}.defaultValue=${dv}`]
      })
      if (violations.length > 0) {
        return `Form "${form.name}" is public but references $user.* values (${violations.join(', ')}). $user references require access.require to be "authenticated" or a role list.`
      }
      return true
    })
  ),
  Schema.check(
    Schema.makeFilter((form) => {
      const conflict = form.onSuccess === undefined ? true : formOnSuccessConflict(form.onSuccess)
      return conflict === true ? true : `Form "${form.name}": ${conflict}`
    })
  ),
  // Three settings that only make sense on one side of the public line: an
  // embeddable form must be one everyone may answer (a frame on another site
  // carries no session cookie), while one answer per account and an autosaved
  // draft both need an account to key to.
  Schema.check(
    Schema.makeFilter((form) =>
      form.embed?.enabled === true && (!isPublicForm(form) || form.access?.password !== undefined)
        ? `Form "${form.name}": embed.enabled needs a form everyone may answer, with no access.password; a frame on another site receives no session cookie and no unlock cookie`
        : true
    )
  ),
  Schema.check(
    Schema.makeFilter((form) =>
      form.availability?.oneResponsePer === 'account' && isPublicForm(form)
        ? `Form "${form.name}": availability.oneResponsePer "account" needs access.require to ask for a sign-in; use "browser" on a form everyone may answer`
        : true
    )
  ),
  Schema.check(
    Schema.makeFilter((form) =>
      form.saveAndResume?.autosave === true && isPublicForm(form)
        ? `Form "${form.name}": saveAndResume.autosave needs access.require to ask for a sign-in, to key the draft to an account; an anonymous respondent keeps the mailed link`
        : true
    )
  ),
  Schema.annotate({
    identifier: 'Form',
    title: 'Form',
    description:
      'Top-level form definition. Reachable as a public route, embeddable, addressable from page components and automation triggers.',
  })
)

/**
 * Forms Schema — non-empty array of `FormSchema`.
 */
export const FormsSchema = Schema.Array(FormSchema).pipe(
  Schema.check(Schema.isMinLength(1)),
  Schema.annotate({
    identifier: 'Forms',
    title: 'Standalone Forms',
    description:
      'Top-level forms array. When present, must contain at least one form. Forms are addressable by name from page components and automation triggers.',
  })
)

/** @public */
export type FormLayoutMode = Schema.Schema.Type<typeof FormLayoutModeSchema>
export type Form = Schema.Schema.Type<typeof FormSchema>
/** @public */
export type Forms = Schema.Schema.Type<typeof FormsSchema>

// Re-export each sub-schema for ergonomic imports.
