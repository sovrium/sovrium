/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import {
  computeEmptyDescriptionClasses,
  computeEmptyHeaderClasses,
  computeEmptyStateContainerClasses,
  computeEmptyStateTitleClasses,
} from './empty-default-classes'
import { BLOCK_BOX, BLOCK_EMPTY_ICON } from './organization-block-default-classes'
import { renderStrokes } from './organization-block-markup'
import type { ReactElement } from 'react'

/** A list with nothing in it: a glyph, what is missing, and what to do about it. */
export const renderBlockEmpty = (
  strokes: readonly string[],
  title: string,
  body: string
): ReactElement => (
  <div className={BLOCK_BOX}>
    <div className={computeEmptyStateContainerClasses()}>
      <div className={computeEmptyHeaderClasses()}>
        <div className={BLOCK_EMPTY_ICON}>{renderStrokes(strokes)}</div>
        <p className={computeEmptyStateTitleClasses()}>{title}</p>
        <p className={computeEmptyDescriptionClasses()}>{body}</p>
      </div>
    </div>
  </div>
)
