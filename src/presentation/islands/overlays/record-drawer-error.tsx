/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { SHEET_PART_RECIPES } from '@/presentation/design/form-part-classes'
import { useFormPart } from '../parts/crud-form/form-part-context'
import { reportStringsOf } from '../parts/report-read'
import { AlertGlyph, FAILURE_ALERT_CLASS, ReportedFailure } from '../parts/reported-failure'
import type { ReactElement } from 'react'

/** The line above the Save saying it was refused: the form's `summary` part over it. */
const SUMMARY_CLASS = SHEET_PART_RECIPES.summary

/** A refused save answered by a server error the console can name. */
export interface DrawerFailedRequest {
  /** The request the error was answered under. */
  readonly id: string
  /** The page-language `report.*` words; English where absent. */
  readonly words?: Readonly<Record<string, string>> | undefined
}

/** What the open record's save was refused with, as its sheet holds it. */
export interface SaveRefusal {
  readonly error?: string | undefined
  /** The banner's accessible name, in the page language. */
  readonly labels?: { readonly validationError?: string | undefined } | undefined
  readonly failedRequest?: DrawerFailedRequest | undefined
}

/** Scroll to the refusal as it appears: a Save at the edge of a long sheet would hide it. */
const bringIntoView = (element: HTMLElement | null): void => {
  element?.scrollIntoView({ block: 'nearest' })
}

/**
 * The drawer's inline error, drawn just above the Save it answers — in the body
 * or in the sticky footer, wherever that Save is — or nothing when there is none. A save the server
 * failed under a request id is drawn as the console's one failure anatomy
 * ({@link ReportedFailure}): the sentence as the alert, the id with its copy
 * control, and the report the server answers for that request. Its sentence
 * already says what to do, so the read-failure line is not drawn under it.
 */
export function DrawerError({
  refusal,
}: {
  readonly refusal: SaveRefusal
}): ReactElement | undefined {
  const { error, labels, failedRequest } = refusal
  const summaryClass = useFormPart('summary', SUMMARY_CLASS)
  if (!error) return undefined
  if (failedRequest !== undefined) {
    return (
      <div
        ref={bringIntoView}
        data-slot="alert"
        data-variant="destructive"
        data-save-error="true"
        className={FAILURE_ALERT_CLASS}
      >
        <AlertGlyph />
        <ReportedFailure
          sentence={error}
          requestId={failedRequest.id}
          strings={reportStringsOf(failedRequest.words)}
          detail={null}
        />
      </div>
    )
  }
  return (
    <p
      ref={bringIntoView}
      role="alert"
      aria-label={labels?.validationError ?? 'Validation error'}
      className={summaryClass}
    >
      {error}
    </p>
  )
}
