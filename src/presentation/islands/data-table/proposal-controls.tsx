/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Accept and Dismiss beside a reviewed AI field's waiting proposal, in a grid
 * cell whose reader may write the field and edit the record. Loaded lazily
 * (`proposal-controls-lazy.tsx`), only once a cell offers them; drawn by the
 * refinement marker (`ai-refinement-marker.tsx`). A leaf chunk: it imports
 * react and what it owns, and receives its words and the grid's toast as
 * props (the grid's `datatable.aiReview.*` strings, resolved by the cell's
 * surface), so it shares no module with the data table.
 *
 * The server stays the judge: Accept is the ordinary update of the record
 * with the proposal's value, Dismiss the dismiss request. While one is on its
 * way both are disabled and the cell says so; a refusal (a record removed or
 * changed since the page was drawn) is a toast, as the row may leave the page
 * when the grid reads it again.
 */

import { useCallback, useRef, useState } from 'react'
import { reviewProposal, type ProposalTarget } from '../runtime/ai-proposal-review'
import type { MouseEvent, ReactElement } from 'react'

/** The controls' words and the grid's toast, resolved by the cell's surface (`proposal-controls-lazy.tsx`). */
export interface ProposalControlsWords {
  readonly accept: string
  readonly dismiss: string
  readonly saving: string
  readonly refused: string
  readonly toast: (message: string) => void
}

const BUTTON_CLASS = 'rounded border px-1 text-xs disabled:opacity-50'

/** The two presses and the saving state of one proposal's controls. */
function useProposalDecision(target: ProposalTarget, words: ProposalControlsWords) {
  const [saving, setSaving] = useState(false)
  const hostRef = useRef<HTMLSpanElement>(null)
  const decide = useCallback(
    (decision: 'accept' | 'dismiss') => {
      setSaving(true)
      const cell = hostRef.current?.closest('td')
      void reviewProposal(target, decision).then((ok) => {
        setSaving(false)
        if (!ok) words.toast(words.refused)
        if (cell instanceof HTMLElement) cell.focus()
      })
    },
    [target, words]
  )
  // A press acts on the proposal only: never the row's own click (a drawer, a navigation).
  const accept = useCallback(
    (event: MouseEvent<HTMLButtonElement>) => {
      event.stopPropagation()
      decide('accept')
    },
    [decide]
  )
  const dismiss = useCallback(
    (event: MouseEvent<HTMLButtonElement>) => {
      event.stopPropagation()
      decide('dismiss')
    },
    [decide]
  )
  return { saving, hostRef, accept, dismiss }
}

export default function ProposalControls({
  target,
  describedBy,
  words,
}: {
  readonly target: ProposalTarget
  /** The id of the proposal's text, which describes both controls. */
  readonly describedBy: string
  readonly words: ProposalControlsWords
}): ReactElement {
  const { saving, hostRef, accept, dismiss } = useProposalDecision(target, words)
  return (
    <span
      ref={hostRef}
      className="inline-flex items-center gap-1"
    >
      <button
        type="button"
        className={BUTTON_CLASS}
        aria-describedby={describedBy}
        disabled={saving}
        onClick={accept}
      >
        {words.accept}
      </button>
      <button
        type="button"
        className={BUTTON_CLASS}
        aria-describedby={describedBy}
        disabled={saving}
        onClick={dismiss}
      >
        {words.dismiss}
      </button>
      <span
        aria-live="polite"
        className="text-muted-foreground text-xs"
      >
        {saving ? words.saving : ''}
      </span>
    </span>
  )
}
