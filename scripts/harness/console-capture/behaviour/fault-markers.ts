/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What proves a fault shot photographed the state it declares: per island, the
 * selector of its error and empty branches (read from source). Pure data,
 * first match wins, most specific first.
 *
 * FRAGILE, and said so in every index: only kpi, chart, timeline and graph expose
 * a `data-*` state; every other island draws `role=alert` and text, so the
 * generic `[role="alert"]` row is the fallback that will also match an unrelated
 * alert. A uniform `data-state="error|empty|loading"` on every data island's
 * branch root would make `markerSeen` exact. The loading proof is
 * `LOADING_MARKERS` in `capture-health.ts`, shared with the parity harness.
 */

export interface Marker {
  readonly island: string
  readonly selector: string
}

/**
 * What a held read draws: the shared `LOADING_MARKERS` of `capture-health.ts`
 * (data grid skeleton rows, SSR placeholders, `aria-busy`) plus the islands that
 * keep their own `data-*` loading state.
 */
export const LOADING_STATE_MARKERS: readonly Marker[] = [
  { island: 'kpi', selector: '[data-kpi-state="loading"]' },
  { island: 'chart', selector: '[data-chart-state="loading"]' },
  { island: 'timeline', selector: '[data-timeline-state="loading"]' },
  { island: 'palette', selector: '[data-slot="dialog-content"] p[role="status"]' },
]

export const ERROR_MARKERS: readonly Marker[] = [
  { island: 'kpi', selector: '[data-kpi-state="error"]' },
  { island: 'kpi', selector: '[data-kpi-state="rate-limited"]' },
  { island: 'chart', selector: '[data-chart-state="error"]' },
  { island: 'timeline', selector: '[data-timeline-state="error"]' },
  { island: 'graph', selector: '[data-graph-degraded]' },
  { island: 'ai-chat', selector: '[data-testid="chat-error"]' },
  { island: 'conversations', selector: 'section[aria-label="Couldn’t load"]' },
  { island: 'crud-form', selector: '[data-error-summary]' },
  { island: 'form', selector: '[data-field-error]' },
  { island: 'toast', selector: '[data-sonner-toaster] [data-toast][data-variant]' },
  { island: 'alert', selector: '[role="alert"]' },
]

export const EMPTY_MARKERS: readonly Marker[] = [
  { island: 'chart', selector: '[data-chart-state="empty"]' },
  { island: 'timeline', selector: '[data-timeline-state="empty"]' },
  { island: 'graph', selector: '[data-graph-empty]' },
  { island: 'kanban', selector: '[data-slot="kanban-column-empty"]' },
  { island: 'comments', selector: '[data-comments-empty-state]' },
  { island: 'record-field', selector: '[data-slot="record-field-empty"]' },
  { island: 'empty', selector: '[data-slot="empty"]' },
  { island: 'data-table', selector: 'td[data-slot="table-cell"]' },
]
