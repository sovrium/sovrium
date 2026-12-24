/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * `resizable` SSR view (its renderer is `split-pane-component.tsx`).
 *
 * Renders a resizable two-pane layout as a STATIC side-by-side (or stacked)
 * structure server-side: a `role="group"` container holding two panes
 * separated by a `role="separator"` divider. Both panes are present in the
 * server-rendered markup, so there is no blank page before hydration.
 *
 * Resizing is the `resizable` island's: a sibling `data-island="resizable"`
 * marker takes this structure over by id, moving each pane's nodes into a
 * react-resizable-panels panel, so nested islands inside each pane keep their
 * mounted roots.
 */

import { useId } from 'react'
import { resolveInterpreterString } from '@/domain/models/app/languages/translation-resolver'
import { resolveClasses } from '@/presentation/design/resolve-classes'
import { hostComponentType } from '@/presentation/render/registry/island-host-attributes'
import { renderHTMLElement } from '../elements'
import type { ComponentRenderer } from './component-dispatch-config'
import type { ReactElement } from 'react'

/** Default initial split (even) when no `defaultRatio` is authored. */
const DEFAULT_RATIO = 0.5

/**
 * The split's own fields. `orientation`, `defaultRatio`, `minSize` and
 * `maxSize` are top-level fields of the component, beside its `props`; a value
 * written under `props` is still read, as it always was.
 */
type SplitFields = Readonly<Record<string, unknown>>

/** Resolve the split orientation, defaulting to side-by-side. */
function resolveOrientation(fields: SplitFields): 'horizontal' | 'vertical' {
  return fields['orientation'] === 'vertical' ? 'vertical' : 'horizontal'
}

/** Resolve the first pane's initial ratio (clamped to the open interval). */
function resolveRatio(fields: SplitFields): number {
  const raw = fields['defaultRatio']
  if (typeof raw === 'number' && raw > 0 && raw < 1) return raw
  return DEFAULT_RATIO
}

/**
 * The host id the enhancement island locates this split-pane by: the
 * authored id, else one unique in the page (`fallback`), so two resizables
 * on one page never share one and each island takes over its own split.
 */
function resolveHostId(elementProps: Record<string, unknown>, fallback: string): string {
  const authored = elementProps['id']
  return typeof authored === 'string' && authored.length > 0 ? authored : fallback
}

interface SplitPaneViewModel {
  readonly hostId: string
  readonly orientation: 'horizontal' | 'vertical'
  readonly ratio: number
  readonly ariaLabel: string
  readonly separatorLabel: string
  readonly className?: string
  readonly testId?: string
  readonly firstPane: ReactElement | undefined
  readonly secondPane: ReactElement | undefined
  readonly islandPropsJson: string
}

/** Build the static view-model from the dispatch config. */
function buildViewModel(
  rawProps: Record<string, unknown> | undefined,
  elementProps: Record<string, unknown>,
  renderedChildren: readonly ReactElement[],
  page: Pick<Parameters<ComponentRenderer>[0], 'currentLang' | 'languages' | 'component'> & {
    readonly uniqueId: string
  }
): SplitPaneViewModel {
  const word = (key: string) => resolveInterpreterString(key, page.currentLang, page.languages)
  const fields: SplitFields = { ...rawProps, ...(page.component as SplitFields | undefined) }
  const hostId = resolveHostId(elementProps, page.uniqueId)
  const orientation = resolveOrientation(fields)
  const ratio = resolveRatio(fields)
  const ariaLabel = (rawProps?.['aria-label'] as string | undefined) ?? word('splitPane.label')
  const separatorLabel =
    (rawProps?.['separatorLabel'] as string | undefined) ?? word('splitPane.resize')
  const islandProps = {
    hostId,
    orientation,
    ratio,
    separatorLabel,
    minSize: fields['minSize'] as number | undefined,
    maxSize: fields['maxSize'] as number | undefined,
  }
  return {
    hostId,
    orientation,
    ratio,
    ariaLabel,
    separatorLabel,
    className: elementProps['className'] as string | undefined,
    testId: elementProps['data-testid'] as string | undefined,
    firstPane: renderedChildren[0],
    secondPane: renderedChildren[1],
    islandPropsJson: JSON.stringify(islandProps),
  }
}

/** Stable style for the second pane (fills the remaining space). */
const SECOND_PANE_STYLE: React.CSSProperties = {
  flex: '1 1 0%',
  minWidth: 0,
  minHeight: 0,
  overflow: 'auto',
}

/** Stable hidden-marker style for the empty enhancement island. */
const HIDDEN_STYLE: React.CSSProperties = { display: 'none' }

/** Flex-basis percentage style for the first pane (the second fills the rest). */
function firstPaneStyle(ratio: number): React.CSSProperties {
  return { flexBasis: `${Math.round(ratio * 100)}%`, flexGrow: 0, flexShrink: 0, overflow: 'auto' }
}

/** The divider's classes: a column-resize bar beside the panes, a row-resize bar between stacked ones. */
const dividerClasses = (orientation: 'horizontal' | 'vertical'): string =>
  orientation === 'horizontal'
    ? 'bg-border hover:bg-primary/40 shrink-0 w-1.5 self-stretch cursor-col-resize'
    : 'bg-border hover:bg-primary/40 shrink-0 h-1.5 w-full cursor-row-resize'

/**
 * The split itself. Its fallback host id comes from its place in the page
 * (`placePath`), which is the same in every render root: a resizable drawn in
 * a popover or a drawer is rendered apart from the page, where a `useId`
 * counter starts again and two of them would share one id. Drawn outside a
 * page (a design board), it falls back to `useId`.
 */
export function SplitPane({
  rawProps,
  elementProps,
  renderedChildren,
  ...page
}: Parameters<ComponentRenderer>[0]): ReactElement {
  const reactId = useId()
  const uniqueId = `sv-split-pane${(page.placePath === undefined ? reactId : `-${page.placePath}`).replace(/[^A-Za-z0-9_-]/g, '-')}`
  const vm = buildViewModel(rawProps, elementProps, renderedChildren, { ...page, uniqueId })
  const flexDirection = vm.orientation === 'horizontal' ? 'flex-row' : 'flex-col'
  const containerClass = resolveClasses(
    ['flex', flexDirection, 'min-h-0', 'w-full'].join(' '),
    vm.className
  )

  return renderHTMLElement({
    type: 'div',
    content: undefined,
    props: {
      id: vm.hostId,
      role: 'group',
      'aria-label': vm.ariaLabel,
      'aria-orientation': vm.orientation,
      'data-split-pane': vm.hostId,
      'data-component-type': hostComponentType(elementProps),
      'data-testid': vm.testId,
      className: containerClass,
    },
    children: [
      <div
        key="first"
        data-split-pane-first
        style={firstPaneStyle(vm.ratio)}
      >
        {vm.firstPane}
      </div>,
      <div
        key="divider"
        role="separator"
        aria-label={vm.separatorLabel}
        aria-orientation={vm.orientation === 'horizontal' ? 'vertical' : 'horizontal'}
        data-split-pane-divider
        tabIndex={0}
        className={dividerClasses(vm.orientation)}
      />,
      <div
        key="second"
        data-split-pane-second
        style={SECOND_PANE_STYLE}
      >
        {vm.secondPane}
      </div>,
      <div
        key="enhancer"
        data-island="resizable"
        data-island-props={vm.islandPropsJson}
        style={HIDDEN_STYLE}
      />,
    ],
  })
}
