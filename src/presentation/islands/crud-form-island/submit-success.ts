/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { toSafeRedirectPath } from '@/domain/kernel/url/redirect-safety'
import { substituteRecordVars } from '@/domain/models/app/pages/substitute-record-vars'
import { showSuccessToast } from '../parts/crud-form/toast'
import { leavesPage, onThisSite, runSuccessOutcome } from '../runtime/action-outcome'
import { leaveDeletedRecord, showsRecord } from '../runtime/deleted-record-exit'
import { dispatch as dispatchIslandEvent } from '../runtime/event-bus'
import { askNavigation, followAddress } from '../runtime/follow-address'
import { type SubmitContext } from './types'

/**
 * What a crud form does once its write is saved (`submit-pipeline.ts` sends
 * it): the toast and the write announced, the dialog closed, then the success
 * page, the move on, the reset, or the way out of a record just deleted.
 */

/**
 * Result of a successful update mutation. Carries the updated record so
 * `onSuccess.redirect` can interpolate `$record.id` etc.
 */
export type MutationResult = { readonly record?: Record<string, unknown> }

/**
 * Resolve the canonical record fields from an update mutation result, which
 * nests them under `record.record` (a bare record is read as it is).
 */
function resolveRecordFields(result: MutationResult): Record<string, unknown> {
  const record = result.record ?? {}
  const nested = (record as { record?: Record<string, unknown> }).record
  return nested ?? record
}

/**
 * Handle `onSuccess.type: 'successPage'`: replace the form with the success
 * page (snapshotting the submitted values for an optional summary) and, when
 * `redirect` is set, navigate to the resolved URL after a short delay. Any
 * `$record.<field>` placeholders in `redirect` are substituted against the
 * updated record via the shared `substituteRecordVars` helper.
 */
function handleSuccessPage(ctx: SubmitContext, result: MutationResult): void {
  ctx.setState({ isPending: false, successPageShown: { values: { ...ctx.values } } })
  const redirect = ctx.successPage?.redirect
  if (redirect === undefined) return
  const resolved = substituteRecordVars(redirect, resolveRecordFields(result))
  // Validate AFTER substitution, not before: a template like `/$record.slug`
  // passes any leading-slash test on its own, yet a record field holding
  // `/evil.example` would expand it to the protocol-relative `//evil.example`.
  // The string actually handed to the browser is the one that must be checked. A
  // relative address is resolved against the page first, as every navigate is.
  const target = toSafeRedirectPath(onThisSite(resolved))
  // On the answer: in place when it is a page of the app.
  if (target !== undefined) followAddress(target)
}

/**
 * Default post-submit handling for `navigate` / `reset` / `message` (or no
 * explicit) onSuccess responses. The `successPage` response is handled
 * separately by `handleSuccessPage`.
 */
function handleDefaultSuccess(ctx: SubmitContext): void {
  // A relative address (`preview`, `?saved=1`) is resolved against the page.
  const target = toSafeRedirectPath(onThisSite(ctx.redirectUrl))
  // A success that moves to another page keeps the submit pending until the
  // page leaves, so the wait before the move cannot save twice; a page shown
  // again from the back-forward cache gives it back.
  if (target !== undefined && leavesPage(target)) {
    moveOn(ctx, target)
    return
  }
  // Deleting the record the page shows moves the reader away from it.
  if (ctx.operation === 'delete' && showsRecord(ctx.tableName ?? '', ctx.recordId)) {
    void leaveDeletedRecord()
    return
  }
  ctx.setState(
    ctx.operation === 'delete' ? { isPending: false, deleted: true } : { isPending: false }
  )
  // onSuccess.type: 'reset' — clear the form for rapid repeat entry. Retains
  // any fields listed in preserveFields. Skipped for delete operations.
  if (ctx.resetOnSuccess && ctx.operation !== 'delete') ctx.resetValues()
  // A move that stays on this page (`#comments`) happens now, the submit given back.
  if (target !== undefined) followAddress(target)
}

/**
 * Move on after a save, on the answer: in place when it is a page of the app,
 * else by loading it. Either way the submit stays pending until the reader has
 * arrived, so the move cannot save twice: an in-place move gives it back once
 * the page has moved (a form outside the swapped region stays on screen).
 */
function moveOn(ctx: SubmitContext, target: string): void {
  markSaved(ctx.origin)
  if (askNavigation({ url: target })) {
    document.addEventListener('sovrium:navigated', () => ctx.setState({ isPending: false }), {
      once: true,
    })
    return
  }
  holdUntilLeft(ctx)
  followAddress(target)
}

/**
 * What the form holds was saved: the page drawn again for the move on (this
 * very page, named again) does not wait for it as for something unsaved
 * (`navigation/spa-nav-refresh.ts`), until the reader types in it again.
 */
function markSaved(origin: Element | undefined): void {
  const form = origin?.closest('form')
  if (!form) return
  form.setAttribute('data-saved', '')
  form.addEventListener('input', () => form.removeAttribute('data-saved'), { once: true })
}

/** Give a submit held pending for a move back when the page is shown again from the cache. */
function holdUntilLeft(ctx: SubmitContext): void {
  globalThis.addEventListener(
    'pageshow',
    (event) => {
      if ((event as PageTransitionEvent).persisted) ctx.setState({ isPending: false })
    },
    { once: true }
  )
}

/**
 * Whether the submit wrote a record: a form running an automation or opening
 * an organisation names no table.
 */
const writesRecord = (
  ctx: SubmitContext
): ctx is SubmitContext & {
  readonly operation: 'update' | 'delete'
  readonly tableName: string
} => !!ctx.tableName

/**
 * Announce a saved update or delete as `sovrium:crud-success` on `document`:
 * an open drawer or dialog the form sits in closes on it, and the page's
 * write entry point, which already applied this write, does not apply it a
 * second time (`runtime/apply-write-refresh.ts`).
 *
 * A form that wrote no record announces none: it has no record-table context. An
 * `endpoint` form never comes here: its own module ends it (`endpoint-submit.ts`).
 * The event runs BEFORE the success page or the move on, so the drawer
 * closes before the reader is moved.
 */
function dispatchCrudSuccess(ctx: SubmitContext, result: MutationResult): void {
  if (!writesRecord(ctx)) return
  const recordId =
    typeof result.record?.['id'] === 'string' || typeof result.record?.['id'] === 'number'
      ? String(result.record['id'])
      : ctx.recordId
  dispatchIslandEvent('sovrium:crud-success', {
    table: ctx.tableName,
    operation: ctx.operation as 'update' | 'delete',
    ...(recordId !== undefined && { recordId }),
    ...(ctx.close === false && { close: false }),
  })
}

/** Where a saved form moves the reader on: its success page's redirect, else its own. */
function successMoveAddress(ctx: SubmitContext, result: MutationResult): string | undefined {
  if (ctx.successPage && ctx.operation !== 'delete') {
    const { redirect } = ctx.successPage
    return redirect === undefined
      ? undefined
      : substituteRecordVars(redirect, resolveRecordFields(result))
  }
  return ctx.redirectUrl
}

/**
 * Whether a saved form closes the dialog or drawer it sits in: `onSuccess.close`
 * when written; left unset, a form that wrote a record closes it — through the
 * script as by a plain page post, which closes it by drawing the page again —
 * unless it shows a success page, which would be closed before anyone read it.
 */
function closesOverlay(ctx: SubmitContext): boolean {
  return ctx.close ?? (writesRecord(ctx) && !(ctx.successPage && ctx.operation !== 'delete'))
}

export function handleMutationSuccess(ctx: SubmitContext, result: MutationResult): void {
  // The toast, the write announced, then `onSuccess.close` — the shared order
  // and close request of every page action (`action-outcome.ts`). The move on
  // stays below: a form keeps its submit pending until the page leaves.
  // A toast beside a move to another page is carried to it.
  const { successToast } = ctx
  runSuccessOutcome(ctx.origin, {
    toast: successToast?.message ? () => showSuccessToast(successToast) : undefined,
    effects: () => dispatchCrudSuccess(ctx, result),
    close: closesOverlay(ctx),
    movesTo: successMoveAddress(ctx, result),
  })
  // onSuccess.type: 'successPage' — replace the form with a success page.
  // Skipped for delete operations (no form to replace).
  if (ctx.successPage && ctx.operation !== 'delete') {
    handleSuccessPage(ctx, result)
    return
  }
  handleDefaultSuccess(ctx)
}
