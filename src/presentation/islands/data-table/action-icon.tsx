/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { createElement, useContext, type ReactElement } from 'react'
import { ActionIconsContext } from './action-icons-context'

/** The shapes a Lucide icon is drawn with; anything else in the geometry is skipped. */
const SHAPES: ReadonlySet<string> = new Set([
  'path',
  'circle',
  'ellipse',
  'line',
  'polygon',
  'polyline',
  'rect',
])

type Shape = readonly [string, Readonly<Record<string, unknown>>]

const isShape = (entry: unknown): entry is Shape =>
  Array.isArray(entry) &&
  typeof entry[0] === 'string' &&
  SHAPES.has(entry[0]) &&
  typeof entry[1] === 'object' &&
  entry[1] !== null

/**
 * A row or bulk action's icon, drawn from the Lucide geometry the server
 * resolved for its `icon` (as a button's is), before its label and hidden
 * from assistive technology: the label stays the action's name. Drawn here,
 * in the grid's own module, so the grid pulls in no icon renderer. A name
 * the server could not resolve draws nothing.
 */
export function ActionIcon({
  name,
}: {
  readonly name: string | undefined
}): ReactElement | undefined {
  const iconNode = useContext(ActionIconsContext)[name ?? '']
  if (name === undefined || !Array.isArray(iconNode)) return undefined
  const shapes = iconNode.filter(isShape)
  if (shapes.length === 0) return undefined
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className="size-4 shrink-0"
    >
      {shapes.map(([tag, attrs], index) => createElement(tag, { ...attrs, key: index }))}
    </svg>
  )
}
