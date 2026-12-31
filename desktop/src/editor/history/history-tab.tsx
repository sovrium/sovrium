/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The History tab: every change, stop and going back, in the
 * builder's business words, newest first as the builder lists them
 * (`builder_read { what: 'history' }`, answered by a `history` frame).
 *
 * "Go back to before this change" names that entry to the builder, which always
 * answers with a `confirm` card, or says why it refuses, so nothing is changed
 * from this tab before the person's yes in the chat. While one is under way the
 * tab says so, and its buttons wait.
 */

import {
  TIMELINE_CONNECTOR_CLASSES,
  TIMELINE_ITEM_CLASSES,
  TIMELINE_ITEM_CONTENT_CLASSES,
  TIMELINE_ITEM_RAIL_CLASSES,
  TIMELINE_MARKER_CLASSES,
  TIMELINE_RAIL_CLASSES,
} from '@/presentation/design/timeline-anatomy-classes'
import { computeBadgeClasses } from '@/presentation/design/badge-default-classes'
import { buttonClasses, EmptyState, Reading, When } from '../ui'
import type { EditorCopy, EditorLocale } from '../copy'
import type { HistoryEntry, HistoryFrame, ReadState } from '../model'
import type { ReactElement } from 'react'

export function HistoryTab({
  read,
  locale,
  copy,
  underWay,
  onGoBack,
}: {
  readonly read: ReadState<HistoryFrame>
  readonly locale: EditorLocale
  readonly copy: EditorCopy['history']
  /** What a going back under way is doing: said here, and no other can start until it ends. */
  readonly underWay?: string | undefined
  readonly onGoBack: (entry: HistoryEntry) => void
}): ReactElement {
  if (read.kind !== 'read') return <Reading label={copy.loading} />
  const { entries } = read.value
  if (entries.length === 0)
    return (
      <EmptyState
        title={copy.emptyTitle}
        body={copy.emptyBody}
      />
    )
  return (
    <div className="flex h-full flex-col gap-4 overflow-y-auto p-3">
      {underWay === undefined ? (
        <p className="text-muted-foreground px-1 text-sm">{copy.intro}</p>
      ) : (
        <Reading label={underWay} />
      )}
      <ol className={`${TIMELINE_RAIL_CLASSES} px-1`}>
        {entries.map((entry) => (
          <li
            key={entry.id}
            data-testid="history-entry"
            data-kind={entry.kind}
            className={TIMELINE_ITEM_CLASSES}
          >
            <div className={TIMELINE_ITEM_RAIL_CLASSES}>
              <span className={TIMELINE_MARKER_CLASSES} />
              <span className={TIMELINE_CONNECTOR_CLASSES} />
            </div>
            <div className={`${TIMELINE_ITEM_CONTENT_CLASSES} flex flex-col gap-1`}>
              <div className="flex flex-wrap items-center gap-2">
                <span className={computeBadgeClasses({ variant: 'outline' })}>
                  {copy.kind[entry.kind]}
                </span>
                <When
                  at={entry.at}
                  locale={locale}
                />
              </div>
              <p className="leading-snug">{entry.text}</p>
              {entry.touchedData && (
                <p className="text-muted-foreground text-xs">{copy.touchedData}</p>
              )}
              {entry.canGoBack && (
                <button
                  type="button"
                  data-testid="history-go-back"
                  disabled={underWay !== undefined}
                  onClick={() => onGoBack(entry)}
                  className={`${buttonClasses({ variant: 'outline', size: 'sm' })} w-fit`}
                >
                  {copy.goBack}
                </button>
              )}
            </div>
          </li>
        ))}
      </ol>
    </div>
  )
}
