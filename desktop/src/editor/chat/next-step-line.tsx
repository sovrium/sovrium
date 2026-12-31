/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The first next step of an app just made from Sovrium's own, or from a link
 * someone sent (`start-project.md`): it opens with no records, so one line at
 * the top of the chat says so and offers to bring the person's own data in, on
 * the app's import page. An app with no such page says what else to do, with
 * nothing to press but the close.
 *
 * An app made from a tool holds the person's records already. When all of them,
 * or some, are on pages apart from the app's own, the line says which of the
 * two and opens their page instead.
 *
 * It stands where the account line stood (`pane-sign-in-line.tsx`), once the
 * native side has said the account is made; never beside it.
 */

import { buttonClasses, Icon } from '../ui'
import type { EditorCopy } from '../copy'
import type { ReactElement } from 'react'

export function NextStepLine({
  copy,
  onBring,
  records,
  onClose,
}: {
  readonly copy: EditorCopy
  /** Opens the app's own import page; absent when the app has none. */
  readonly onBring?: () => void
  /** The records an import kept apart from the app's own pages, and the press that opens them. */
  readonly records?: { readonly all: boolean; readonly onShow: () => void }
  readonly onClose: () => void
}): ReactElement {
  const said =
    records !== undefined
      ? records.all
        ? copy.chat.nextRecordsAll
        : copy.chat.nextRecordsSome
      : onBring === undefined
        ? copy.chat.nextLook
        : copy.chat.nextBring
  return (
    <div
      data-testid="start-next"
      className="bg-muted mx-3 mt-3 flex flex-col gap-2 rounded-md px-3 py-2"
    >
      <div className="flex items-start justify-between gap-2">
        <p
          role="status"
          className="text-foreground text-sm"
        >
          {said}
        </p>
        <button
          type="button"
          data-testid="start-next-close"
          aria-label={copy.panel.dismiss}
          title={copy.panel.dismiss}
          onClick={onClose}
          className={buttonClasses({ variant: 'ghost', size: 'icon-xs' })}
        >
          <Icon name="close" />
        </button>
      </div>
      {records !== undefined && (
        <button
          type="button"
          data-testid="start-next-records"
          onClick={records.onShow}
          className={`${buttonClasses({ size: 'sm' })} w-fit`}
        >
          {copy.start.showRecords}
        </button>
      )}
      {records === undefined && onBring !== undefined && (
        <button
          type="button"
          data-testid="start-next-bring"
          onClick={onBring}
          className={`${buttonClasses({ size: 'sm' })} w-fit`}
        >
          {copy.start.bring}
        </button>
      )}
    </div>
  )
}
