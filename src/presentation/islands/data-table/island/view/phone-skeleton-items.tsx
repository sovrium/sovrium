/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { computeTableSkeletonBarClasses } from '@/presentation/design/table-default-classes'
import type { ReactElement } from 'react'

/**
 * The list a grid read as items draws while its records load, as the table form
 * draws placeholder rows: marked busy, and holding placeholder items each the
 * height of an item (a title line, then a detail line, each as tall as the
 * text it stands for, with a cell's link aligned to its line's top so the
 * line keeps that height), claiming no record,
 * inert and hidden from assistive technology, which the busy mark and the
 * loading status beside the list speak for. It is replaced by the items when
 * the rows arrive, the busy mark with it.
 */
export function PhoneSkeletonItems({
  ariaLabel,
}: {
  readonly ariaLabel: string | undefined
}): ReactElement {
  const bar = computeTableSkeletonBarClasses()
  return (
    <ul
      aria-label={ariaLabel}
      aria-busy="true"
      className="divide-border divide-y"
    >
      {Array.from({ length: 5 }).map((_, i) => (
        <li
          key={`skeleton-${String(i)}`}
          data-skeleton-row="true"
          aria-hidden="true"
          className="pointer-events-none flex min-w-0 flex-col gap-0.5 px-3 py-2"
        >
          <span className="flex items-center font-medium">
            {'\u00a0'}
            <span className={`${bar} w-1/2`} />
          </span>
          <span className="flex items-center text-sm">
            {'\u00a0'}
            <span className={`${bar} w-3/4`} />
          </span>
        </li>
      ))}
    </ul>
  )
}
