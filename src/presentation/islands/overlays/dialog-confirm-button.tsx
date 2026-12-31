/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Dialog } from '@base-ui/react/dialog'
import { computeButtonDefaultClasses } from '@/presentation/design/button-default-classes'
import { pendingControlProps } from '@/presentation/design/pending-state'
import { renderPendingContent } from '@/presentation/design/spinner-mark'
import type { ConfirmPress } from './dialog-confirm-action'
import type { DialogKind } from '@/presentation/design/dialog-default-classes'
import type { ReactElement } from 'react'

/**
 * The confirm button, locked while a typed confirmation is unmet. It closes the
 * dialog as it is pressed, unless its action awaits a run: it then stays a plain
 * button, pending from the press to the run's answer (disabled, busy, the house
 * spinner and the pending word), and the dialog closes on the answer.
 */
export function ConfirmButton(props: {
  readonly kind: DialogKind
  readonly confirmLabel: string
  readonly variant: 'default' | 'destructive'
  readonly locked: boolean
  readonly confirm?: ConfirmPress
}): ReactElement {
  const { confirm } = props
  const shared = {
    'data-component-type': 'button',
    'data-slot': props.kind === 'alert-dialog' ? 'alert-dialog-action' : undefined,
    disabled: props.locked,
    className: computeButtonDefaultClasses({ variant: props.variant }),
  }
  if (confirm?.holdsOpen !== true) {
    return (
      <Dialog.Close
        {...shared}
        onClick={(event) => confirm?.press(event.currentTarget)}
      >
        {props.confirmLabel}
      </Dialog.Close>
    )
  }
  return (
    <button
      type="button"
      {...shared}
      onClick={(event) => confirm.press(event.currentTarget)}
      {...pendingControlProps(confirm.pending)}
    >
      {confirm.pending ? renderPendingContent(confirm.pendingWord) : props.confirmLabel}
    </button>
  )
}
