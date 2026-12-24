/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The one line at the top of the chat about the app on the right, while it
 * holds (`app-pane-sign-in.md`, [internal ref] points 2 and 6):
 *
 * - its window was refused its sign-in: the sentence, and "Try again", which
 *   asks the app once more; the line stays until the native side says clear;
 * - the app asks for its owner's account first: why, in one sentence.
 *
 * Nothing shows while the sign-in is clear. The sentence of the refused line
 * is its whole text: "Try again" is an icon button named for assistive
 * technology and its tooltip.
 */

import { buttonClasses, Icon } from '../ui'
import type { EditorCopy } from '../copy'
import type { PaneSignIn } from '../panel-state'
import type { ReactElement } from 'react'

const LINE = 'text-muted-foreground bg-muted mx-3 mt-3 rounded-md px-3 py-2 text-xs'

export function PaneSignInLine({
  state,
  copy,
  onRetry,
}: {
  readonly state: PaneSignIn
  readonly copy: EditorCopy['chat']
  readonly onRetry: () => void
}): ReactElement | null {
  if (state === 'first-account')
    return (
      <p
        role="status"
        data-testid="start-account-why"
        className={LINE}
      >
        {copy.accountWhy}
      </p>
    )
  if (state !== 'refused') return null
  return (
    <p
      role="status"
      data-testid="pane-sign-in-refused"
      className={`${LINE} flex items-center justify-between gap-2`}
    >
      {copy.signInRefused}
      <button
        type="button"
        data-testid="pane-sign-in-retry"
        aria-label={copy.signInRetry}
        title={copy.signInRetry}
        onClick={onRetry}
        className={buttonClasses({ variant: 'ghost', size: 'icon-xs' })}
      >
        <Icon name="rotateCcw" />
      </button>
    </p>
  )
}
