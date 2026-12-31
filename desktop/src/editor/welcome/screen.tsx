/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The frame every first-launch screen shares: the centred column, its
 * heading, and the way back to the screen before. The same screens open in
 * the panel's place from Settings (the AI choice), where they fill the panel
 * and scroll instead of centring in the window.
 */

import { createContext, useContext } from 'react'
import { buttonClasses, Icon } from '../ui'
import type { ReactElement, ReactNode } from 'react'

/** Where the screen stands: the whole window, or the panel's place. */
export const ScreenPlace = createContext<'window' | 'panel'>('window')

const PLACE_CLASSES = {
  window: 'min-h-screen items-center justify-center p-6',
  panel: 'h-full overflow-y-auto p-3',
} as const

/** The column every first-launch screen sits in. */
export function Screen({
  testId,
  children,
}: {
  readonly testId: string
  readonly children: ReactNode
}): ReactElement {
  const place = useContext(ScreenPlace)
  return (
    <section
      data-testid={testId}
      className={`bg-background text-foreground flex w-full flex-col ${PLACE_CLASSES[place]}`}
    >
      <div className="flex w-full max-w-3xl flex-col gap-6">{children}</div>
    </section>
  )
}

export function Heading({
  title,
  body,
}: {
  readonly title: string
  readonly body: string
}): ReactElement {
  return (
    <div className="flex flex-col gap-1.5">
      <h1 className="text-2xl font-semibold tracking-tight">{title}</h1>
      <p className="text-muted-foreground text-sm">{body}</p>
    </div>
  )
}

export function BackButton({
  label,
  onBack,
}: {
  readonly label: string
  readonly onBack: () => void
}): ReactElement {
  return (
    <button
      type="button"
      onClick={onBack}
      className={`${buttonClasses({ variant: 'ghost', size: 'sm' })} w-fit`}
    >
      <Icon name="arrowLeft" />
      {label}
    </button>
  )
}
