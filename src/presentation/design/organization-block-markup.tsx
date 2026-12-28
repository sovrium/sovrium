/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { computePartButtonClasses } from './button-variant-classes'
import {
  BLOCK_ACTIONS,
  BLOCK_BOX,
  BLOCK_COLUMN,
  BLOCK_COLUMNS_ROW,
  BLOCK_HEAD,
  BLOCK_INTRO,
  BLOCK_REFUSAL,
  BLOCK_REFUSAL_TEXT,
  BLOCK_REFUSAL_TITLE,
  BLOCK_TABLE,
  BLOCK_TABLE_BODY,
  BLOCK_TABLE_HEAD,
  BLOCK_TITLE,
} from './organization-block-default-classes'
import type { ButtonHTMLAttributes, ReactElement, ReactNode, Ref } from 'react'

/**
 * What the blocks of a customer organisation have in common on the page: a
 * heading with its buttons, and a table that turns into one block per line where
 * it is narrow. The server and the browser draw them from this one place, so that
 * nothing moves when the script arrives. The server draws every button
 * `disabled`; the browser hands each what it does, and alone draws what waits and
 * what is refused.
 */

/** What a button does, handed in by the browser; the server's is only `disabled`. */
export type ButtonDoes = Pick<
  ButtonHTMLAttributes<HTMLButtonElement>,
  | 'id'
  | 'disabled'
  | 'onClick'
  | 'onPointerEnter'
  | 'onFocus'
  | 'onKeyDown'
  | 'aria-expanded'
  | 'aria-busy'
  | 'aria-disabled'
>

/** lucide's `plus`: the button that adds to a block. */
export const PLUS = ['M5 12h14', 'M12 5v14'] as const

/** One stroke glyph, 16px, silent to a screen reader. */
export const renderStrokes = (strokes: readonly string[]): ReactElement => (
  <svg
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
    className="size-4 shrink-0"
  >
    {strokes.map((stroke) => (
      <path
        key={stroke}
        d={stroke}
      />
    ))}
  </svg>
)

/**
 * What a button says of itself while its answer is awaited, and the mark it
 * draws. `pendingControlProps` and `renderSpinnerMark` are the product's own;
 * written out here, and held to them by this file's test, because each of them
 * is a request more for every dialog of a block.
 */
export const pendingProps = (pending: boolean): ButtonDoes & { 'data-pending'?: 'true' } =>
  pending ? { 'aria-busy': 'true', 'aria-disabled': 'true', 'data-pending': 'true' } : {}

export const renderSpinner = (): ReactElement => (
  <svg
    className="animate-spin motion-reduce:animate-none"
    data-loading="true"
    xmlns="http://www.w3.org/2000/svg"
    fill="none"
    stroke="currentColor"
    strokeWidth="2.5"
    strokeLinecap="round"
    viewBox="0 0 24 24"
    width="16"
    height="16"
    aria-hidden="true"
  >
    <path d="M12 3a9 9 0 1 1-6.4 2.6" />
  </svg>
)

/** The button that answers a dialog: it gives way, and cuts its label, where a name is long. */
export const answerButtonClasses = (variant: 'default' | 'destructive'): string => {
  const classes = computePartButtonClasses({ variant }).replace('shrink-0', 'min-w-0 shrink')
  // The destructive one has a focus ring of its own, which the common one would hide.
  return variant === 'default'
    ? classes
    : classes.replace(/focus-visible:(?:border-ring|ring-ring\/50) /g, '')
}

/** What did not go through: under a title of its own, or as one sentence. */
export interface Refusal {
  readonly title?: string
  readonly text: string
}

/** lucide's `circle-alert`. */
const CIRCLE_ALERT = ['M2 12a10 10 0 1 0 20 0 10 10 0 1 0-20 0', 'M12 8v4', 'M12 16h.01'] as const

/** What did not go through, said where the reader acted as soon as it is known. */
export const renderRefusal = ({ title, text }: Refusal): ReactElement => (
  <div
    role="alert"
    data-slot="alert"
    className={BLOCK_REFUSAL}
  >
    {renderStrokes(CIRCLE_ALERT)}
    <p className={BLOCK_REFUSAL_TITLE}>{title}</p>
    <p
      data-slot="alert-description"
      className={BLOCK_REFUSAL_TEXT}
    >
      {text}
    </p>
  </div>
)

/** A block's heading, the line under it, and its buttons. */
export const renderBlockHead = ({
  title,
  intro,
  titleRef,
  buttons,
}: {
  readonly title: string
  readonly intro: string
  /** Takes the focus when the line a dialog was opened from is gone. */
  readonly titleRef?: Ref<HTMLHeadingElement> | undefined
  readonly buttons?: ReactNode
}): ReactElement => (
  <div className={BLOCK_HEAD}>
    <div className="min-w-0 wrap-anywhere">
      <h2
        ref={titleRef}
        tabIndex={-1}
        className={BLOCK_TITLE}
      >
        {title}
      </h2>
      <p className={BLOCK_INTRO}>{intro}</p>
    </div>
    {buttons !== undefined && <div className={BLOCK_ACTIONS}>{buttons}</div>}
  </div>
)

/** One column: its name, or none over the buttons of the lines, and its width. */
export interface BlockColumn {
  readonly label?: string
  readonly width?: string
}

/** A table of the block: its columns' names, then its lines, and how `rows` stand where it is narrow. */
export const renderBlockTable = (
  rows: string,
  columns: readonly BlockColumn[],
  lines: ReactNode,
  busy = false
): ReactElement => (
  <div className={BLOCK_BOX}>
    <table
      role="table"
      data-slot="table"
      aria-busy={busy || undefined}
      className={BLOCK_TABLE}
    >
      <thead
        role="rowgroup"
        className={BLOCK_TABLE_HEAD}
      >
        <tr
          role="row"
          className={BLOCK_COLUMNS_ROW}
        >
          {columns.map(({ label, width = '' }) =>
            label === undefined ? (
              <td
                key="buttons"
                role="cell"
                className={`${BLOCK_COLUMN} ${width}`}
              />
            ) : (
              <th
                key={label}
                role="columnheader"
                scope="col"
                className={`${BLOCK_COLUMN} ${width}`}
              >
                {label}
              </th>
            )
          )}
        </tr>
      </thead>
      <tbody
        role="rowgroup"
        className={`${BLOCK_TABLE_BODY} ${rows}`}
      >
        {lines}
      </tbody>
    </table>
  </div>
)

/** One cell of a line, its whole value said when it is cut; its `id` where something points at it. */
export const renderBlockCell = (
  look: string | undefined,
  title: string | undefined,
  children: ReactNode,
  id?: string
): ReactElement => (
  <td
    id={id}
    role="cell"
    title={title}
    className={look}
  >
    {children}
  </td>
)
