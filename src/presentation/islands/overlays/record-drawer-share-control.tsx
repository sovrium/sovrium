/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Adapted from shadcn/ui button (https://ui.shadcn.com), registry commit 3464245c4513b7998b1d11fa9c67b71cc1534dc7.
 * The `outline` variant at size `sm`.
 * Copyright (c) 2023 shadcn. MIT License: licenses/MIT-shadcn-ui.txt
 */

/**
 * The Share button of a sheet declaring `share: true`, in its header. It is
 * drawn only once the record's list of shares answers the reader (whoever may
 * share the record now, a `full` holder, an admin): anyone else is answered
 * not found and sees no button. Pressing it loads the Share dialog, a chunk of
 * its own; closing the dialog gives the focus back to the button.
 */

import { lazy, Suspense, useCallback, useRef, useState, type ReactElement } from 'react'
import { readAddress } from '../runtime/island-read'
import { usePlannedQuery } from '../runtime/planned-query'
import { renderToast } from '../runtime/toast'
import type { ShareWords } from './record-drawer-share'
import type { ShareList } from './record-drawer-share-requests'

const ShareDialog = lazy(() => import('./record-drawer-share-dialog'))

const BUTTON =
  'inline-flex h-7 shrink-0 items-center justify-center gap-1 rounded-[min(var(--radius-md),12px)] border border-border bg-background px-2.5 text-[0.8rem] font-medium whitespace-nowrap outline-none select-none hover:bg-muted hover:text-foreground focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 dark:border-input dark:bg-input/30 dark:hover:bg-input/50'

async function probeShares(
  table: string,
  recordId: string,
  signal: AbortSignal
): Promise<ShareList | null> {
  const path = `/api/tables/${encodeURIComponent(table)}/records/${encodeURIComponent(recordId)}/shares`
  const res = await readAddress(path, { signal })
  return res.ok ? ((await res.json()) as ShareList) : null
}

const toastShared = (message: string): void => renderToast(message, 'success')

export interface ShareControlProps {
  readonly table: string
  readonly recordId: string
  readonly label: string
  readonly words: ShareWords
  readonly closeLabel: string
}

export function ShareControl(props: ShareControlProps): ReactElement | null {
  const { table, recordId, words } = props
  const { dialog } = words
  const [open, setOpen] = useState(false)
  const [lost, setLost] = useState(false)
  const button = useRef<HTMLButtonElement | null>(null)
  const { data } = usePlannedQuery({
    queryKey: ['sovrium', 'record-shares', table, recordId],
    // A record's shares are no table's rows: the Share dialog refreshes them itself.
    meta: { reads: [], class: 'derived' },
    queryFn: ({ signal }) => probeShares(table, recordId, signal),
    enabled: dialog !== undefined,
  })
  const close = useCallback(() => {
    setOpen(false)
    button.current?.focus()
  }, [])
  const leave = useCallback(() => {
    setOpen(false)
    setLost(true)
  }, [])
  if (dialog === undefined) return null
  // She removed the share she read the record through: the sheet says so, and offers nothing.
  if (lost) return <p className="text-destructive text-sm">{words.lostAccess ?? ''}</p>
  if (data === undefined || data === null) return null
  return (
    <>
      <button
        ref={button}
        type="button"
        data-slot="button"
        className={BUTTON}
        onClick={() => setOpen(true)}
      >
        {dialog.words['button']}
      </button>
      {open ? (
        <Suspense fallback={null}>
          <ShareDialog
            {...{ table, recordId, label: props.label, groups: dialog.groups }}
            words={dialog.words}
            levelNames={words.levels}
            initial={data}
            closeLabel={props.closeLabel}
            toast={toastShared}
            onLostAccess={leave}
            onClose={close}
          />
        </Suspense>
      ) : null}
    </>
  )
}
