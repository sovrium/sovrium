/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { type useUpdateRecord } from '../hooks/use-table-mutations'
import { type FieldDef } from '../parts/crud-form/fields'
import { type FormBodyState } from '../parts/crud-form/layout'
import { type SuccessToast } from '../parts/crud-form/toast'
import type { FormAsideLayout } from '../parts/crud-form/main-aside-regions'
import type { FormStrings } from './form-strings'
import type { AutoSaveConfig } from '@/domain/models/app/pages/components/auto-save'
import type { FormSectionLayout } from '@/domain/models/app/pages/components/component-types/data/form/sections-service'
import type { ConfirmObject } from '@/domain/models/app/pages/components/confirm-gate'
import type { FormParts } from '@/presentation/design/form-part-classes'

/** `endpoint`: the form posts to an address (`endpoint-submit.ts`), not to a table. */
export type CrudOperation = 'update' | 'delete' | 'automation' | 'endpoint' | 'open'

/** Where an `endpoint` form posts, and what it does with the answer. */
export interface EndpointTarget {
  readonly url: string
  readonly method: string
  readonly onSuccess?: SuccessToast & { readonly close?: boolean; readonly reset?: boolean }
  readonly onError?: SuccessToast
}

/**
 * A success-page action button. `reset` returns the form to its empty state;
 * `navigate` links the submitter to `url`.
 */
export interface SuccessPageActionConfig {
  readonly label: string
  readonly action: 'reset' | 'navigate'
  readonly url?: string
}

/**
 * `onSuccess.type: 'successPage'` configuration. When present, the form is
 * replaced by a success page after a successful submission.
 */
export interface SuccessPageConfig {
  readonly title?: string
  readonly message?: string
  readonly actions?: readonly SuccessPageActionConfig[]
  readonly showSummary?: boolean
  /** URL navigated to after the success page is shown. Supports `$record.id`. */
  readonly redirect?: string
}

export interface CrudFormIslandProps {
  readonly operation: CrudOperation
  readonly table: string
  readonly fields: readonly FieldDef[]
  readonly record?: Record<string, unknown>
  readonly recordId?: string
  /**
   * Save an update through the mutation (a `fetch` PATCH) even though a
   * `recordId` is known, instead of the native POST a page-level edit form
   * uses. Set by a host that must not be navigated away from — the quick-edit
   * drawer binds the clicked record this way.
   */
  readonly submitInPlace?: boolean
  /** `design.components.form`'s parts the form draws itself, sent once per form. */
  readonly formParts?: FormParts
  readonly redirectUrl?: string
  readonly successToast?: SuccessToast
  /** The toast a refused save shows after its inline error (`onError.toast`). */
  readonly errorToast?: SuccessToast
  /** `onSuccess.close`: `false` keeps the dialog the form sits in open after a save. */
  readonly close?: boolean
  /** When true, the form clears its fields after a successful submission. */
  readonly resetOnSuccess?: boolean
  /** Field names retained when the form resets after success. */
  readonly preserveFields?: readonly string[]
  /** When set, the form is replaced by a success page after a successful submit. */
  readonly successPage?: SuccessPageConfig
  readonly confirm?: boolean
  readonly confirmMessage?: string
  readonly buttonLabel?: string
  /** The button's words around the value of the form's first field, once it is filled. */
  readonly namedLabel?: readonly string[]
  /** A delete button's own `confirm` (object form), the gate drawn before it deletes. */
  readonly confirmGate?: ConfirmObject
  /** That gate's Cancel word in the page language, when the confirm names none. */
  readonly confirmCancelLabel?: string
  readonly variant?: string
  readonly className?: string
  readonly id?: string
  readonly 'data-testid'?: string
  readonly initialValues?: Record<string, string>
  readonly layout?: string
  /** `layout: main-aside` — the aside's width and the fields placed in it. */
  readonly aside?: FormAsideLayout
  /** Titled groups of fields (page form `sections`), titles already in the page language. */
  readonly sections?: readonly FormSectionLayout[]
  /** `side` puts each label left of its control on a wide screen (`form.labelPlacement`). */
  readonly labelPlacement?: 'top' | 'side'
  /** Pin a save bar counting unsaved changes to the bottom of the view (`form.stickyActions`). */
  readonly stickyActions?: boolean
  readonly automationName?: string
  readonly inputData?: Record<string, unknown>
  readonly endpoint?: EndpointTarget
  /**
   * The form's interface strings (`form.*`: default submit labels, the
   * required-field message, the pending caption), resolved server-side and
   * sent only where they differ from English — absent on an English page.
   */
  readonly uiStrings?: FormStrings
  /** A delete button's in-flight word, resolved in the page language (its `pendingLabel` first). */
  readonly pendingLabel?: string
  /** An edit form's accessible name (`Edit <label>`), resolved server-side. */
  readonly formName?: string
  /**
   * Optional auto-save configuration. When `saveMode` is `auto` or `onBlur`,
   * field edits are persisted automatically (debounced or on blur) without an
   * explicit submit. Auto-save applies only to `update` (edit) mode.
   */
  readonly autoSave?: AutoSaveConfig
}

export type FormState = FormBodyState & {
  readonly deleted?: boolean
  /**
   * When set, the submission succeeded with `onSuccess.type: 'successPage'`.
   * Carries a snapshot of the submitted values (for `showSummary`) so the
   * success page can list them after the form fields are unmounted.
   */
  readonly successPageShown?: {
    readonly values: Record<string, string>
  }
}

export interface SubmitContext {
  readonly operation: CrudOperation
  /**
   * Bound table name. Used by PG-04's `sovrium:crud-success` dispatch so
   * sibling data-tables can invalidate their TanStack Query cache after a
   * drawer-hosted mutation lands.
   */
  readonly tableName?: string
  readonly fields: readonly FieldDef[]
  readonly recordId?: string
  /**
   * The `updatedAt` of the record version this form was filled from. An update
   * declares it, so the server refuses (409) a save made against a record that
   * someone else changed since — the same optimistic lock the inline grid uses.
   */
  readonly updatedAt?: string
  /** Learn the version a successful update produced, for the next save. */
  readonly rememberUpdatedAt?: (response: unknown) => void
  /** The values the record last held — as filled, then as each save left them. */
  readonly heldValues?: Readonly<Record<string, string>>
  /** Learn the values a successful update left the record holding. */
  readonly rememberHeld?: (values: Readonly<Record<string, string>>) => void
  readonly redirectUrl?: string
  readonly successToast?: SuccessToast
  /** The toast a refused save shows after its inline error and the focus. */
  readonly errorToast?: SuccessToast
  /** `onSuccess.close`: `true` closes the overlay the form sits in, `false` keeps it open. */
  readonly close?: boolean
  /** The form element submitted: the overlay holding it is the one `close` closes. */
  readonly origin?: Element
  /** When true, clear the form fields after a successful submission. */
  readonly resetOnSuccess?: boolean
  /** Field names retained when the form resets after success. */
  readonly preserveFields?: readonly string[]
  /** When set, replace the form with a success page after a successful submit. */
  readonly successPage?: SuccessPageConfig
  readonly values: Record<string, string>
  readonly setState: (s: FormState) => void
  /** Resets the form field values, retaining `preserveFields`. */
  readonly resetValues: () => void
  readonly updateRecord: ReturnType<typeof useUpdateRecord>
  readonly automationName?: string
  readonly inputData?: Record<string, unknown>
  readonly endpoint?: EndpointTarget
  /** The form's interface strings — see `CrudFormIslandProps.uiStrings`. */
  readonly uiStrings?: FormStrings
}
