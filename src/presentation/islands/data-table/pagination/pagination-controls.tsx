/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { useCallback, useContext, type ReactNode } from 'react'
import {
  computeTablePagerClasses,
  computeTablePagerSelectClasses,
} from '@/presentation/design/table-default-classes'
import { tablePagerButtonParts } from '@/presentation/design/table-pager-default-classes'
import { usePhoneViewport } from '../../hooks/use-phone-viewport'
import { GridCaptionContext } from '../island/grid-caption'
import { useGridString, useRowCount } from '../island/grid-strings'
import { PagerEdgeButton } from './pager-edge-button'
import { useNarrowBar } from './use-narrow-bar'
import type { DataTableInstance } from '../island/table-features'

interface PaginationControlsProps {
  readonly table: DataTableInstance
  readonly total: number
  /**
   * The rows have no answer yet — a first read, one being retried after a
   * fault, or one that failed before any row arrived. The summary says nothing
   * then: "No results" over a read that never came back is a claim the grid
   * never got from the server.
   */
  readonly reading?: boolean
  readonly pageSizeOptions?: readonly number[]
  /**
   * Which edge of the grid this pager sits on. It decides the separating border
   * only — a pager above the rows is bordered underneath, one below is bordered
   * on top — so the rule always falls between the pager and the rows it counts.
   * WHERE the pager is placed is `GridBody`'s call, not this one's.
   */
  readonly position?: 'top' | 'bottom'
  /**
   * What takes the bar's LEFT half instead of the range summary — the selection,
   * once rows are checked. Absent, the summary says where in the list the
   * reader is.
   */
  readonly leading?: ReactNode
  /**
   * The reader's session controls, first in the right half — or a function of
   * whether the bar is folded (a phone, or a bar narrower than one), so they
   * can fold with it.
   */
  readonly trailing?: ReactNode | ((compact: boolean) => ReactNode)
  /**
   * The page-size select and the steps. Off on a bar drawn for a grid that does
   * not number its pages — one that only selects — which keeps the bar for
   * its selection and its session controls.
   */
  readonly paged?: boolean
}

function PageSizeSelect({
  pageSize,
  pageSizeOptions,
  onChange,
}: {
  readonly pageSize: number
  readonly pageSizeOptions: readonly number[]
  readonly onChange: (e: React.ChangeEvent<HTMLSelectElement>) => void
}) {
  const pageSizeLabel = useGridString('datatable.pagination.pageSizeLabel', 'Page size')
  const pageSizeTemplate = useGridString('datatable.pagination.pageSize', '{size} / page')
  return (
    <select
      data-page-size
      value={pageSize}
      onChange={onChange}
      className={computeTablePagerSelectClasses()}
      aria-label={pageSizeLabel}
    >
      {pageSizeOptions.map((size) => (
        <option
          key={size}
          value={size}
        >
          {pageSizeTemplate.replace('{size}', String(size))}
        </option>
      ))}
    </select>
  )
}

/**
 * The pager's words in the page language (`datatable.pagination.*`): the range
 * summary, the page label, and the two step buttons' captions and names.
 */
function usePagerLabels(input: {
  readonly pageIndex: number
  readonly pageSize: number
  readonly pageCount: number
  readonly total: number
  readonly paged: boolean
}) {
  const { pageIndex, pageSize, pageCount, total, paged } = input
  const range = useGridString('datatable.pagination.range', '{from}–{to} of {total}', {
    from: pageIndex * pageSize + 1,
    to: Math.min((pageIndex + 1) * pageSize, total),
    total,
  })
  // A bar that numbers no pages counts the rows instead of a range of them.
  const count = useRowCount(total)
  return {
    // The rows before this page, which a bar numbering no pages has none of.
    offset: paged ? pageIndex * pageSize : 0,
    // Nothing for an empty grid: its body already says so ("No runs"), and a
    // second "No results" under it repeated the same fact.
    summary: total === 0 ? '' : paged ? range : count,
    page: useGridString('datatable.pagination.page', 'Page {page} of {count}', {
      page: pageIndex + 1,
      count: pageCount || 1,
    }),
    // The readout a phone draws when the bar spends its width on the endpoint's
    // own result sentence: `1 / 2`. Empty when the grid sends no such sentence.
    pageShort: useGridString('datatable.pagination.pageShort', '', {
      page: pageIndex + 1,
      count: pageCount || 1,
    }),
    // A phone's own readout otherwise: `1/6`, so the bar stays one line.
    pageCompact: useGridString('datatable.pagination.pageCompact', '{page}/{count}', {
      page: pageIndex + 1,
      count: pageCount || 1,
    }),
    previous: useGridString('datatable.pagination.previous', 'Previous'),
    previousLabel: useGridString('datatable.pagination.previousLabel', 'Previous page'),
    next: useGridString('datatable.pagination.next', 'Next'),
    nextLabel: useGridString('datatable.pagination.nextLabel', 'Next page'),
    firstLabel: useGridString('datatable.pagination.firstLabel', 'First page'),
    lastLabel: useGridString('datatable.pagination.lastLabel', 'Last page'),
  }
}

/** lucide's `chevron-left` / `chevron-right`: a phone's previous and next steps. */
const STEP_GLYPH: Readonly<Record<'previous' | 'next', string>> = {
  previous: 'm15 18-6-6 6-6',
  next: 'm9 18 6-6-6-6',
}

/**
 * A previous or next step: its word, or on a phone its chevron — the button
 * keeps its name either way.
 */
function StepButton({
  step,
  word,
  label,
  phone,
  disabled,
  onClick,
}: {
  readonly step: 'previous' | 'next'
  readonly word: string
  readonly label: string
  readonly phone: boolean
  readonly disabled: boolean
  readonly onClick: () => void
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      {...tablePagerButtonParts({ disabled })}
      aria-label={label}
    >
      {phone ? (
        <svg
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
          className="size-4"
        >
          <path d={STEP_GLYPH[step]} />
        </svg>
      ) : (
        word
      )}
    </button>
  )
}

/**
 * A phone's page readout. The compact `1/6` is for the eye; assistive tech reads
 * the full "Page 1 of 6", since a generic span's own aria-label is not
 * announced. The readout is a block, so it is exactly one line tall, and the
 * hidden sentence is a transparent one-pixel column of exactly that height, so
 * neither leaves the bar's one line.
 */
function PhoneReadout({
  readout,
  sentence,
}: {
  readonly readout: string
  readonly sentence: string
}) {
  return (
    <span className="relative whitespace-nowrap">
      <span
        className="block"
        aria-hidden="true"
      >
        {readout}
      </span>
      <span className="absolute inset-y-0 left-0 w-px overflow-hidden whitespace-nowrap opacity-0">
        {sentence}
      </span>
    </span>
  )
}

/**
 * The pager's steps, shadcn/ui's `DataTablePagination` controls: first page,
 * previous, the page readout, next, last page. Each is disabled where there is
 * nowhere to go. On a phone the steps are chevrons around a compact readout
 * (`1/6`), so the bottom bar keeps one line.
 */
function PagerSteps({
  table,
  labels,
  short,
}: {
  readonly table: DataTableInstance
  readonly labels: ReturnType<typeof usePagerLabels>
  readonly short: boolean
}) {
  const canBack = table.getCanPreviousPage()
  const canOn = table.getCanNextPage()
  const readout = labels.pageShort === '' ? labels.pageCompact : labels.pageShort
  return (
    <>
      <PagerEdgeButton
        edge="first"
        label={labels.firstLabel}
        disabled={!canBack}
        onClick={() => table.firstPage()}
      />
      <StepButton
        step="previous"
        word={labels.previous}
        label={labels.previousLabel}
        phone={short}
        disabled={!canBack}
        onClick={() => table.previousPage()}
      />
      {short ? (
        <PhoneReadout
          readout={readout}
          sentence={labels.page}
        />
      ) : (
        <span className="whitespace-nowrap">{labels.page}</span>
      )}
      <StepButton
        step="next"
        word={labels.next}
        label={labels.nextLabel}
        phone={short}
        disabled={!canOn}
        onClick={() => table.nextPage()}
      />
      <PagerEdgeButton
        edge="last"
        label={labels.lastLabel}
        disabled={!canOn}
        onClick={() => table.lastPage()}
      />
    </>
  )
}

/**
 * The bar's left half: the range summary (or the selection in its place) and,
 * on the bottom bar of a grid that declares one, its caption after it — the
 * bar's own small muted text, never louder than the range it qualifies. The
 * line wraps rather than overflowing, so a phone keeps the whole note on
 * screen; its id is the table's `aria-describedby`.
 */
function BarLead({
  lead,
  position,
}: {
  readonly lead: ReactNode
  readonly position: 'top' | 'bottom'
}) {
  const caption = useContext(GridCaptionContext)
  if (caption === undefined || position !== 'bottom') return lead
  return (
    <span className="flex min-w-0 items-center gap-2">
      {lead}
      <span
        id={caption.id}
        data-slot="table-caption"
        className="min-w-0"
      >
        {caption.text}
      </span>
    </span>
  )
}

/**
 * A phone, or a bar as narrow as one (a grid in a side card): its steps become
 * chevrons, its session controls one menu and it drops the page-size select.
 */
function useCompactBar({ trailing, paged, pageSizeOptions }: PaginationControlsProps) {
  const phone = usePhoneViewport(true)
  const [barRef, narrow] = useNarrowBar()
  const compact = phone || narrow
  return {
    barRef,
    compact,
    trailing: typeof trailing === 'function' ? trailing(compact) : trailing,
    sizes: paged !== false && !compact ? (pageSizeOptions ?? []) : [],
  }
}

/**
 * A bar drawing no page navigation is a count line, not a landmark: `role="none"`
 * on the same `nav`, so a bar gaining or losing a page keeps its menus and focus.
 */
const barLandmark = (paged: boolean) =>
  paged ? { 'aria-label': 'pagination' } : { role: 'none' as const }

/**
 * The page-number pager.
 *
 * Two placement decisions stay at this call site rather than moving into the
 * pager recipe, because both are properties of what this bar HOLDS rather than
 * of the bar. `justify-between` pushes the range summary and the step controls
 * to opposite edges — the same chrome carries a single centred button under a
 * cursor-paginated feed, where that would be wrong. And the summary span
 * declares no type of its own: the bar's 11px muted step IS the pager's voice,
 * so the summary never reads louder than the values it counts.
 *
 * A folded bar (a phone, or as narrow as one) leaves out the page-size select,
 * so it stays one line; a wide numbered bar always draws it. Should the bar
 * still overflow, it wraps rather than squeezing: each half keeps its words on
 * one line, and `ml-auto` keeps the controls at the end edge on a second row.
 * Squeezed, the summary broke as "1–100 of / 150", and at 375px the last step
 * was clipped.
 */
export function PaginationControls(props: PaginationControlsProps) {
  const { table, total, position = 'bottom', paged = true } = props
  const { pageIndex, pageSize } = table.state.pagination
  const pageCount = table.getPageCount()

  const onPageSizeChange = useCallback(
    (e: React.ChangeEvent<HTMLSelectElement>) => table.setPageSize(Number(e.target.value)),
    [table]
  )

  const labels = usePagerLabels({ pageIndex, pageSize, pageCount, total, paged })
  const summary = props.reading === true && total === 0 ? '' : labels.summary
  const bar = useCompactBar(props)

  return (
    <nav
      ref={bar.barRef}
      {...barLandmark(paged)}
      data-slot="data-table-pagination"
      data-pagination
      // Where the page sits in the whole list, for a record sheet's `n of N`.
      data-row-offset={labels.offset}
      data-row-total={total}
      className={`${computeTablePagerClasses({ position })} flex-wrap justify-between gap-y-1`}
    >
      <BarLead
        lead={props.leading ?? <span className="whitespace-nowrap">{summary}</span>}
        position={position}
      />
      <div className="ml-auto flex min-w-0 flex-wrap items-center justify-end gap-2">
        {bar.trailing}
        {bar.sizes.length > 0 && (
          <PageSizeSelect
            pageSize={pageSize}
            pageSizeOptions={bar.sizes}
            onChange={onPageSizeChange}
          />
        )}
        {paged && (
          <PagerSteps
            table={table}
            labels={labels}
            short={bar.compact}
          />
        )}
      </div>
    </nav>
  )
}
