/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { useRef } from 'react'
import {
  FILTER_BAR_ADD_CLASSES,
  FILTER_BAR_ANCHOR_CLASSES,
  FILTER_BAR_POPOVER_PLACEMENT_CLASSES,
} from '@/presentation/design/filter-bar-default-classes'
import { computePopoverContentClasses } from '../overlays/popover-default-classes'
import { useInViewPlacement } from '../parts/in-view-placement'
import { AddGlyph } from './add-glyph'
import { ConditionBuilder } from './condition-builder'
import type { FilterBarCondition, FilterBarField } from '@/presentation/design/filter-expression'
import type { ReactElement, RefObject } from 'react'

/** The bar's own words in the page language, keyed `filterBar.*`; absent on an English page. */
type Strings = Readonly<Record<string, string>> | undefined

const POPOVER_CLASSES = `${computePopoverContentClasses()} ${FILTER_BAR_POPOVER_PLACEMENT_CLASSES}`

/**
 * The add control and the condition builder it opens, on the popover surface
 * under it. The popover is drawn in the bar rather than portalled, so the
 * builder stays inside the bar's own markup. It is kept inside the window,
 * shifted left or flipped above with the screen's gutter, wherever the button
 * sits: a toolbar can put it near a phone's right edge (WCAG 1.4.10).
 */
export function AddFilter({
  label,
  strings,
  fields,
  open,
  addRef,
  onToggle,
  onApply,
}: {
  readonly label: string
  readonly strings: Strings
  readonly fields: readonly FilterBarField[]
  readonly open: boolean
  readonly addRef: RefObject<HTMLButtonElement | null>
  readonly onToggle: () => void
  readonly onApply: (condition: FilterBarCondition) => void
}): ReactElement {
  const panel = useRef<HTMLDivElement>(null)
  const placement = useInViewPlacement(panel, open)
  return (
    <span className={FILTER_BAR_ANCHOR_CLASSES}>
      <button
        ref={addRef}
        type="button"
        onClick={onToggle}
        aria-haspopup="dialog"
        aria-expanded={open ? 'true' : 'false'}
        data-slot="button"
        data-variant="outline"
        data-size="sm"
        data-icon="inline-start"
        className={FILTER_BAR_ADD_CLASSES}
      >
        <AddGlyph />
        {label}
      </button>
      {open && (
        <div
          ref={panel}
          style={placement}
          role="dialog"
          aria-label={label}
          data-slot="popover-content"
          data-open=""
          className={POPOVER_CLASSES}
        >
          <ConditionBuilder
            fields={fields}
            strings={strings}
            onApply={onApply}
          />
        </div>
      )}
    </span>
  )
}
