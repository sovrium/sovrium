/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The two frames every chat card stands in: the transcript's message row, on
 * the engine's message anatomy, and shadcn's Card at its small size. Shared by
 * the turn's cards (`turn-cards.tsx`) and its outcome cards
 * (`outcome-cards.tsx`).
 */

import { computeCardClasses } from '@/presentation/design/card-default-classes'
import {
  computeMessageClasses,
  computeMessageContentClasses,
} from '@/presentation/design/message-default-classes'
import type { EditorCopy } from '../copy'
import type { ReactElement, ReactNode } from 'react'

export type ChatCopy = EditorCopy['chat']

/** One message row of the transcript, on the engine's message anatomy. */
export function Row({
  align,
  wide = false,
  children,
}: {
  readonly align: 'start' | 'end'
  /** A card takes the column's width; a bubble keeps the message's. */
  readonly wide?: boolean
  readonly children: ReactNode
}): ReactElement {
  return (
    <div
      data-slot="message"
      data-align={align}
      className={wide ? `${computeMessageClasses()} w-full max-w-full` : computeMessageClasses()}
    >
      <div
        data-slot="message-content"
        className={`${computeMessageContentClasses()} w-full`}
      >
        {children}
      </div>
    </div>
  )
}

/** A card on shadcn's Card anatomy, at its small size. */
export function Card({
  testId,
  tone = 'default',
  children,
}: {
  readonly testId: string
  readonly tone?: 'default' | 'destructive'
  readonly children: ReactNode
}): ReactElement {
  return (
    <section
      data-slot="card"
      data-size="sm"
      data-testid={testId}
      className={`${computeCardClasses({ sliced: true })} w-full ${tone === 'destructive' ? 'ring-destructive/40' : ''}`}
    >
      {children}
    </section>
  )
}
