/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { computeTableFillShellClasses } from '@/presentation/design/table-default-classes'
import { ReadingCue } from '../../../parts/reading-cue'
import { InlineExpandProvider } from '../../inline-expand/inline-expand-state'
import { ArmedConfirmProvider } from '../../row-actions/armed-confirm-provider'
import { drawsCompactFill } from '../fill-empty'
import { useViewProps } from '../use-view-props'
import { ResultCountAnnouncer } from './result-count-announcer'
import { StatusBanners } from './status-banners'
import { TableSurface } from './table-surface'
import type { DataTableViewProps } from '../view-props'

/**
 * The JSX presenter for the data-table island.
 *
 * Pure rendering: `useViewProps` turns the island's flat prop surface into one
 * bag per region, and this shell does nothing but place the regions and own
 * the container element.
 *
 * It does own ONE piece of state, and it owns it because of where it sits
 * rather than because it is a presenter: which destructive question the
 * operator currently has open. The action cells that draw that question are
 * rebuilt from scratch every time the grid re-reads itself, and this shell is
 * the nearest thing above them that merely re-renders — see
 * `armed-confirm-provider.tsx`.
 */
export function DataTableView(props: DataTableViewProps) {
  const regions = useViewProps(props)
  // A filling grid holding no row draws at its natural height (see `fill-empty.ts`).
  const compact = drawsCompactFill(props.layout, {
    rowCount: props.table.getRowModel().rows.length,
    isLoading: props.isLoading,
    narrowed: props.narrowed,
    globalFilter: props.globalFilter,
  })

  return (
    <ArmedConfirmProvider>
      <InlineExpandProvider
        config={props.inlineExpand}
        table={props.tableName}
      >
        <div
          ref={props.containerRef}
          // Chrome-less: the surface tokens (`bg-card`, `border-border`,
          // rounding, border) live on the `[data-component="data-table"]` island
          // host (see island-data-components.tsx), which this view is rendered
          // INTO via `createRoot`. Repeating the chrome here would double the
          // border. The host owns the visible surface; this view owns layout only.
          //
          // Under `layout: fill` this view is the second link in the chain running
          // from the bounded ancestor down to the rows. The host grew into the
          // height its parent left it; this element has to pass that height on
          // rather than fall back to its content's. It is also the one link in that
          // chain hydration OWNS, so a frame dressed server-side comes undone here
          // if this element keeps its natural height.
          //
          // It carries the floor as well as the height, from the row height the
          // rows are drawn at, so the frame's minimum tracks their rhythm.
          className={`w-full overflow-hidden${
            props.layout === 'fill' && !compact
              ? ` ${computeTableFillShellClasses({ rowHeight: props.currentRowHeight })}`
              : ''
          }`}
          // Realtime transport connectivity (APP-REALTIME-055): exposes the
          // logical connection state (connected/reconnecting/disconnected) so a
          // page section can render a connection indicator. Absent when the data
          // source is not in `realtime` refresh mode.
          data-connection-status={props.connectionStatus}
          data-fill-empty={compact ? 'true' : undefined}
        >
          <ReadingCue reading={props.reading === true} />
          <StatusBanners {...regions.banners} />
          <TableSurface {...regions.surface} />
          <ResultCountAnnouncer
            subscribed={props.subscribed}
            narrowed={props.narrowed}
            isLoading={props.isLoading}
            count={props.totalRecords}
          />
        </div>
      </InlineExpandProvider>
    </ArmedConfirmProvider>
  )
}
