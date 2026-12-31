/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { SaveForLater } from './form-save-for-later'
import type { SaveForLaterLabels } from './form-save-for-later-labels'

/**
 * What a multi-step form carries after its steps: "save and continue later"
 * when offered, and the answer an email's link gave a question whose step is
 * not drawn, carried to the submission in a hidden input the runtime drops
 * once that step is drawn.
 */
export function StepFormExtras({
  formName,
  saveForLater,
  carried,
}: {
  readonly formName: string
  readonly saveForLater: SaveForLaterLabels | undefined
  readonly carried: { readonly name: string; readonly value: string } | undefined
}) {
  return (
    <>
      {carried !== undefined && (
        <input
          type="hidden"
          name={carried.name}
          value={carried.value}
          data-carried=""
        />
      )}
      {saveForLater !== undefined && (
        <SaveForLater
          formName={formName}
          labels={saveForLater}
        />
      )}
    </>
  )
}
