/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import type { FormLinkState } from './access-link-handlers'
import type { FormResultsRenderer } from './form-results-handler'
import type { QuizResultRenderer } from './quiz-result-handler'
import type { StepFragmentRenderer } from './step-handlers'
import type { ReadTableAsCaller } from '@/application/ports/services/page-renderer'
import type { App } from '@/domain/models/app'
import type { Form } from '@/domain/models/app/forms'
import type { FormOptionSets } from '@/domain/models/app/forms/form-option-source-service'
import type { BookingView } from '@/presentation/render/forms/form-booking-page-renderer'
import type { Context } from 'hono'

/**
 * Renderer callbacks injected by the server-startup wiring. Routes
 * cannot import from `presentation-rendering` directly under the
 * layer-boundary rules, so the infrastructure layer composes the route
 * registration with the rendering functions it imports legally.
 */
/**
 * Render-time prefill inputs passed to the form renderer so `forms[].prefill`
 * `$query.<name>` / `$user.<prop>` references resolve against the request's
 * URL query and (optional) authenticated user context. Structurally matches
 * `FormPrefillContext` in presentation-rendering; redeclared here so the
 * route layer does not import a rendering module directly.
 */
export interface FormPrefillContext {
  readonly query: Readonly<Record<string, string>>
  readonly user?: Readonly<Record<string, unknown>>
  /** The choices read from tables for this request, keyed by field submit identifier. */
  readonly optionSets?: FormOptionSets
  /** A private link the page was opened from: a resumed draft, or an edit. */
  readonly link?: FormLinkState
  /** The origin the request arrived on, for the sharing card's image address. */
  readonly origin?: string
  /** A timed form's signed start and time left, for this serve. */
  readonly clock?: {
    readonly started: string
    readonly remainingMs: number
  } /** The answer an email's link gave the first question (`?first-answer=`), already checked. */
  readonly firstAnswer?: {
    readonly field: string
    readonly value: string
    readonly label: string
  } /** Served for a frame (`?embed=true`): no consent banner, no tracker. */
  readonly framed?: boolean
  /** Served to a reader with a session: the page carries her way back and Sign out. */
  readonly signedIn?: boolean
}

export interface FormRenderers {
  readonly renderForm: (
    app: Readonly<App>,
    form: Readonly<Form>,
    activeLang?: string,
    prefillCtx?: FormPrefillContext
  ) => string | Promise<string>
  readonly renderEmbed: (
    app: Readonly<App>,
    form: Readonly<Form>,
    activeLang?: string,
    prefillCtx?: FormPrefillContext
  ) => string
  /**
   * Multi-step fragment renderer. Returns the HTML for a single step's
   * `<div class="form-step">` block with prefilled values from the
   * per-session draft. Backs the `GET /api/forms/:name/steps/:stepId`
   * endpoint and (later) the advance endpoint when it streams the next
   * step's HTML alongside `{ nextStepId }`.
   */
  readonly renderStepFragment: StepFragmentRenderer['renderStepFragment']
  /**
   * Render the closed-form HTML for a form whose `availability` window has
   * not yet opened (`reason: 'not-yet-open'`) or has already closed
   * (`reason: 'closed'`). Backs the GET `/forms/:name` response so visiting
   * a closed form shows a friendly page instead of a submittable form.
   */
  readonly renderClosedForm: (
    app: Readonly<App>,
    form: Readonly<Form>,
    reason: 'not-yet-open' | 'closed' | 'answered',
    request?: {
      readonly activeLang?: string
      readonly opensAt?: string
      readonly signedIn?: boolean
      readonly framed?: boolean
    }
  ) => string
  /** A form's results page (`results`): its summary, or how many answers it waits for. */
  readonly renderFormResults: FormResultsRenderer
  /** A quiz respondent's own result page (`quiz.release`). */
  readonly renderQuizResult: QuizResultRenderer
  /** The page a booking's private link opens, and the page of every dead link. */
  readonly renderBookingPage: (
    app: Readonly<App>,
    view: BookingView,
    request: { readonly lang?: string | undefined }
  ) => string | Promise<string>
  /** The table API's answer to what this request's caller may see of a form's table. */
  readonly readTableAsCaller?: (c: Context) => ReadTableAsCaller
}
