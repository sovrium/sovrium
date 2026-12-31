/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { DraftsPanel } from './drafts-panel'
import { ViewSummaryPanel } from './view-summary-panel'
import type { PageAiActionProps } from './types'
import type { ReactElement } from 'react'

/** The panel a page AI button opens, by the button's kind. */
export function PageAiActionPanel({
  action,
  pressed,
}: {
  readonly action: PageAiActionProps
  /** The button was pressed while this chunk was loading. */
  readonly pressed: boolean
}): ReactElement {
  return action.kind === 'openAiSummary' ? (
    <ViewSummaryPanel
      action={action}
      pressed={pressed}
    />
  ) : (
    <DraftsPanel
      action={action}
      pressed={pressed}
    />
  )
}
