/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { lazy, useMemo } from 'react'
import { showToast } from '../runtime/client-toast'
import { useGridString } from './island/grid-strings'
import type { ProposalTarget } from '../runtime/ai-proposal-review'
import type { ProposalControlsWords } from './proposal-controls'
import type { ReactElement } from 'react'

/**
 * A waiting proposal's Accept and Dismiss, loaded only once a grid cell
 * offers them (its reader may write the field and edit the record): their
 * requests stay out of the grid's first load. The chunk is a leaf.
 */
const LazyProposalControls = lazy(() => import('./proposal-controls'))

/** The grid's refusal toast for a request the server refused. */
const refusalToast = (message: string): void => {
  showToast(message, { variant: 'error' })
}

/**
 * The controls as the grid draws them: their words resolved from the grid's
 * interface strings (the page language and an author's renaming reach them,
 * English when the host sent none) and the grid's toast, handed to the lazy
 * chunk as props. Drawn by the refinement marker, inside its Suspense.
 */
export function ProposalControlsSlot({
  target,
  describedBy,
}: {
  readonly target: ProposalTarget
  readonly describedBy: string
}): ReactElement {
  const accept = useGridString('datatable.aiReview.accept', 'Accept suggestion')
  const dismiss = useGridString('datatable.aiReview.dismiss', 'Dismiss suggestion')
  const saving = useGridString('datatable.aiReview.saving', 'Saving…')
  const refused = useGridString(
    'datatable.aiReview.refused',
    'Nothing was changed. Reload the page and try again.'
  )
  const words = useMemo<ProposalControlsWords>(
    () => ({ accept, dismiss, saving, refused, toast: refusalToast }),
    [accept, dismiss, saving, refused]
  )
  return (
    <LazyProposalControls
      target={target}
      describedBy={describedBy}
      words={words}
    />
  )
}
