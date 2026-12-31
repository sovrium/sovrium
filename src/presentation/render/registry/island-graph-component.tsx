/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Renderer for `{ type: 'graph' }` — the SERVER half of a hybrid component.
 *
 * ─── WHAT IS SERVER-RENDERED, AND WHAT HYDRATES ────────────────────────────
 *
 * Three of the four things this component emits are in the FIRST response, and
 * only one of them hydrates:
 *
 *  - the DEGRADED / UNAVAILABLE notice — a fact from the read, not client state;
 *  - the EMPTY state — likewise;
 *  - the accessible TWIN — the primary artifact, and it sits OUTSIDE the island
 *    root because an island replaces its own mount root and two paints of one
 *    table across that boundary drift silently ({@link GraphTwin});
 *  - the DRAWING — an island, because SELECTION is client state: a node is
 *    focused, `Enter` selects it, the reach set lights up and everything
 *    outside it dims. `matrix` next door made the opposite call on the same
 *    wire because nothing on a matrix changes after delivery.
 *
 * The read itself happened one pass earlier, in `graph-resolver.ts`, which
 * attaches the resolved drawing as a render-time `graphView` field. So the
 * island FETCHES NOTHING: the server already read the endpoint once, with the
 * caller's own credentials, and hands the projection across as props.
 *
 * ─── THE FOUR READS STAY FOUR ──────────────────────────────────────────────
 *
 * `empty` (no column admits a node) renders `emptyMessage` INSTEAD of the
 * drawing. `sparse` (columns resolve, no edge connects a drawn pair) renders
 * the DRAWING with its nodes and no lines, because a set of resources nobody
 * has been granted is a finding rather than a blank. `degraded` renders the
 * drawing it HAS and names each unresolved source beside it — a generic "some
 * data is missing" would leave an operator unable to tell which half to
 * distrust — and `emptyMessage` is NOT used. `unavailable` renders the notice
 * and NO drawing: the instance has grants, and saying it has none because this
 * caller could not read them is the exact lie the endpoint's own `degraded[]`
 * contract exists to refuse.
 *
 * @see ./graph-twin.tsx — the accessible twin, which is never optional
 * @see src/presentation/islands/graph/graph-island.tsx — the half that hydrates
 */

import { fillPlaceholders } from '@/domain/kernel/format/placeholder-format'
import { resolveInterpreterString } from '@/domain/models/app/languages/translation-resolver'
import { GraphIslandHost } from '@/presentation/render/registry/graph-island-host'
import { islandLoadingLabel } from '@/presentation/render/registry/island-loading-label'
import type { ComponentRenderer } from './component-dispatch-config'
import type { Design } from '@/domain/models/app/design'
import type { GraphComponent } from '@/presentation/render/registry/graph-island-host'
import type { GraphView } from '@/presentation/render/resolve/graph-view'
import type { ReactElement } from 'react'

/** One of the graph's own words (`graph.*`), in the page language. */
type GraphWord = (key: string) => string

/** The accessible twin's six column headings, in order (see `graph-twin.tsx`). */
const TWIN_HEADING_KEYS = [
  'graph.node',
  'graph.kind',
  'graph.column',
  'graph.group',
  'graph.detail',
  'graph.reaches',
] as const

const NOTICE_CLASS =
  'mb-2 rounded-md border border-error-border bg-error-bg px-3 py-2 text-sm text-error-fg'

/**
 * The notice's own sentence, or nothing when the read was whole.
 *
 * `unavailable` has no sources to name — that is the point of it — so it speaks
 * for itself rather than printing an empty list. A DEGRADED read names each
 * unresolved source: a generic "some data is missing" would leave an operator
 * unable to tell which half of the map to distrust.
 */
const noticeMessage = (view: GraphView, word: GraphWord): string | undefined => {
  if (view.kind === 'unavailable') return word('graph.unavailable')
  if (view.degraded.length === 0) return undefined
  return fillPlaceholders(word('graph.degraded'), { sources: view.degraded.join(', ') })
}

/** Whether a design's base corner is none at all: `0`, `0px`, `0rem`. */
const isSquareDesign = (design: Design | undefined): boolean => {
  const corner = design?.radius?.['base']
  return corner !== undefined && /^0+(\.0+)?[a-z%]*$/i.test(corner.trim())
}

export const islandGraphComponent: ComponentRenderer = (config): ReactElement => {
  const component = config.component as GraphComponent | undefined
  const view: GraphView = component?.graphView ?? { kind: 'unavailable' }
  const elementProps = config.elementPropsWithSpacing
  const word: GraphWord = (key) =>
    resolveInterpreterString(key, config.currentLang, config.languages)
  const notice = noticeMessage(view, word)
  // The name goes on ONE element: the island host while there is a drawing
  // (the element the island stands in for), else this wrapper — an empty or
  // unavailable map has no host to carry it.
  const drawn = view.kind === 'drawing' && component !== undefined
  return (
    <div
      data-component-type={drawn ? undefined : 'graph'}
      className={elementProps['className'] as string | undefined}
      id={elementProps['id'] as string | undefined}
      data-testid={elementProps['data-testid'] as string | undefined}
    >
      {notice === undefined ? undefined : (
        <p
          data-graph-degraded=""
          className={NOTICE_CLASS}
        >
          {notice}
        </p>
      )}
      {view.kind === 'empty' ? (
        <p
          data-graph-empty=""
          className="text-foreground-subtle text-sm"
        >
          {component?.emptyMessage ?? word('graph.empty')}
        </p>
      ) : undefined}
      {!drawn ? undefined : (
        <GraphIslandHost
          component={component}
          view={view}
          loadingLabel={
            islandLoadingLabel('map.loading', config.currentLang, config.languages).status
          }
          twinHeadings={TWIN_HEADING_KEYS.map(word)}
          square={isSquareDesign(config.design)}
        />
      )}
    </div>
  )
}
