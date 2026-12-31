/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import {
  resolveInterpreterString,
  resolveInterpreterStringOverrides,
} from '@/domain/models/app/languages/translation-resolver'
import { listBodyField } from '@/domain/models/app/pages/components/component-types/data/list/list-body-validation'
import {
  LIST_SKELETON_CLASSES,
  computeListShellClasses,
} from '@/presentation/design/list-default-classes'
import { declaredListRowClasses } from '@/presentation/design/list-row-class-resolution'
import { resolveClasses } from '@/presentation/design/resolve-classes'
import {
  PLANNED_READ_ATTRIBUTE,
  plannedReadHostMark,
} from '@/presentation/render/page/page-data-payload'
import { callerTableOf } from '@/presentation/render/props/caller-table-inputs'
import { withRecordTextProp } from '@/presentation/render/props/record-text-prop'
import {
  hostClassName,
  hostComponentType,
} from '@/presentation/render/registry/island-host-attributes'
import { isAccountSessionsSource } from '@/presentation/render/resolve/auth-source-binding'
import {
  DRAWN_CONTENT_KEY,
  drawnHostMark,
  drawnIslandProp,
  type DrawnRows,
} from '@/presentation/render/resolve/drawn-island-content'
import { bodyFieldType } from '@/presentation/render/resolve/list-body-access'
import { LIST_BODY_KEY } from '@/presentation/render/resolve/list-body-display'
import { boundViewGroupBy } from '@/presentation/render/resolve/list-island-inputs'
import { DrawnListItems } from './drawn-list-items'
import {
  islandFallback,
  renderSeededListItems,
  specimenEmpty,
  specimenSeedOf,
  type SpecimenSeed,
} from './specimen-island-states'
import type { PartClassMap } from '@/domain/models/app/design/component-parts'
import type { Languages } from '@/domain/models/app/languages'
import type { Tables } from '@/domain/models/app/tables'
import type { ComponentDesignResolution } from '@/presentation/design/resolve-component-classes'
import type { ReactElement } from 'react'

/**
 * The list's loading, failure, rate-limit and paused chrome, by key prefix:
 * a busy next page reuses the grid's "Updating paused" and "Retry".
 */
const LIST_STRING_PREFIXES = [
  'list.',
  'rateLimit.',
  'component.readFailure.',
  'datatable.updatingPaused',
  'datatable.retry',
] as const

export interface ListDisplayProps {
  readonly itemTemplate?: Record<string, unknown>
  readonly emptyMessage?: string
  readonly loadMore?: string
  readonly highlight?: boolean
  readonly maxItems?: number
  readonly itemLayout?: string
  readonly hideWhenEmpty?: boolean
}

/**
 * Reads the `_listDisplay` prop into its declarative config. Both resolvers
 * (`data-source-rows.ts`, `data-source-modes.ts`) stamp it as an OBJECT, never
 * a JSON string, so the props translation pass has already resolved its `$t:`
 * keys by the time it lands here — one shape, no second spelling to drift.
 */
export function parseListDisplay(raw: unknown): ListDisplayProps | undefined {
  return typeof raw === 'object' && raw !== null ? (raw as ListDisplayProps) : undefined
}

/**
 * Renders the `list` island placeholder for a CLIENT-fetching data-bound list
 * (CAP-1). The resolver stamped `_listIslandMode` + `_listDataSource` (the DB
 * table OR system read endpoint) + `_listDisplay`; this host forwards them to
 * the island, which fetches its rows and renders the `itemTemplate`. A system
 * source is read-only — no write affordances are emitted.
 */
/** The active page language and app translations, for the engine's own strings. */
export interface EngineLocale {
  readonly currentLang: string | undefined
  readonly languages: Languages | undefined
}

/** `hideWhenEmpty` for the island payload, present only when the list declares it. */
const hideWhenEmptyProp = (
  listDisplay: ListDisplayProps | undefined
): { readonly hideWhenEmpty?: true } =>
  listDisplay?.hideWhenEmpty === true ? { hideWhenEmpty: true } : {}

/**
 * A list body's classes: the row's full width, so it sits under the title and
 * the actions; the row's text; the formatting's own spacing, its headings at
 * the row's size so they read as the item's, not the page's. A text body keeps
 * its line breaks. Kept in the list's renderer, so only an app with a list
 * compiles them; they sit on the box a prepared body is inserted in.
 */
const LIST_BODY_CLASSES =
  'min-w-0 basis-full text-sm break-words text-foreground [&_a]:underline [&_a]:underline-offset-4 [&_blockquote]:border-l-2 [&_blockquote]:pl-3 [&_h1]:text-sm [&_h1]:font-semibold [&_h2]:text-sm [&_h2]:font-semibold [&_h3]:text-sm [&_h3]:font-semibold [&_img]:h-auto [&_img]:max-w-full [&_ol]:list-decimal [&_ol]:pl-5 [&_p]:my-1 [&_ul]:list-disc [&_ul]:pl-5'

/**
 * The list's body, present only when it draws one: the field the island names
 * on its own reads (`listBody`), so the server answers each row with its body
 * prepared for display (`api/tables/list-body-param.ts`), and the classes of
 * the box each prepared body is inserted in. A body the reader may not read
 * was already taken out (`list-body-access.ts`).
 */
const bodyProp = (
  listDisplay: ListDisplayProps | undefined,
  dataSource: unknown,
  tables: Tables | undefined
): { readonly listBody?: string; readonly listBodyClassName?: string } => {
  const body = listDisplay?.itemTemplate?.['body']
  const field = listBodyField(body)
  if (field === undefined) return {}
  const type = bodyFieldType(tables, (dataSource as { table?: unknown } | null)?.table, body)
  return {
    listBody: field,
    listBodyClassName:
      type === 'rich-text' ? LIST_BODY_CLASSES : `${LIST_BODY_CLASSES} whitespace-pre-line`,
  }
}

/**
 * SSR skeleton: VISIBLE pulse rows before island hydration so the host has a
 * non-zero box (Playwright treats an empty/zero-height host as hidden).
 * Skeleton rows are `<div>` (not `<li>`) so `#id li` resolves to the hydrated
 * itemTemplate items only. The island replaces this host's children on mount.
 * A list that hides when empty draws no skeleton: the notice it carries must
 * not flash a box before its rows are known.
 */
function renderListSkeleton(
  listDisplay: ListDisplayProps | undefined,
  shell: { readonly listClasses?: string },
  { currentLang, languages }: EngineLocale
): ReactElement | undefined {
  if (listDisplay?.hideWhenEmpty === true) return undefined
  return (
    <div
      role="status"
      aria-label={resolveInterpreterString('list.loading', currentLang, languages)}
      className={`${shell.listClasses ?? computeListShellClasses()} gap-2 p-2`}
    >
      {Array.from({ length: 3 }).map((_, i) => (
        <div
          key={`list-skeleton-${String(i)}`}
          data-slot="skeleton"
          className={LIST_SKELETON_CLASSES}
        />
      ))}
    </div>
  )
}

/** Each drawn record's body, prepared by the server (`list-body-display.ts`). */
const drawnBodiesOf = (drawn: DrawnRows): readonly unknown[] =>
  drawn.records.map((record) => record[LIST_BODY_KEY])

/** A list's placeholder: its drawn first page when the server read one, else the skeleton. */
function renderListPlaceholder(
  drawn: DrawnRows | undefined,
  elementProps: Record<string, unknown>,
  view: {
    readonly listDisplay: ListDisplayProps | undefined
    readonly shell: { readonly listClasses?: string }
    readonly parts: PartClassMap | undefined
    readonly locale: EngineLocale
    readonly bodyClassName: string | undefined
  }
): ReactElement | undefined {
  if (drawn === undefined) return renderListSkeleton(view.listDisplay, view.shell, view.locale)
  return (
    <DrawnListItems
      items={drawn.text}
      bodies={drawnBodiesOf(drawn)}
      bodyClassName={view.bodyClassName}
      itemLayout={view.listDisplay?.itemLayout}
      parts={view.parts}
      ariaLabel={elementProps['aria-label'] as string | undefined}
    />
  )
}

/**
 * What a list island draws in a specimen: the seeded rows of its declared
 * table, else its empty state, or nothing for a list that hides when empty.
 */
function renderListSpecimen(
  seed: SpecimenSeed | undefined,
  listDisplay: ListDisplayProps | undefined,
  { currentLang, languages }: EngineLocale
): ReactElement | undefined {
  if (seed !== undefined) return renderSeededListItems(seed)
  if (listDisplay?.hideWhenEmpty === true) return undefined
  return specimenEmpty('gallery.empty', currentLang, languages)
}

/**
 * The `listClasses` island prop: the shell `<ul>`'s classes with the author's
 * `list` part merged over the recipe and the part's floor last — present only
 * when the list declares that part, so an undeclared list serialises no such
 * prop.
 */
const declaredListShellClasses = (
  styles: Pick<ComponentDesignResolution, 'parts' | 'partFloors'> | undefined
): { readonly listClasses?: string } => {
  const declared = styles?.parts['list']
  if (declared === undefined) return {}
  return {
    listClasses: resolveClasses(
      computeListShellClasses(),
      declared,
      undefined,
      styles?.partFloors['list']
    ),
  }
}

/** The bound view's grouping as the list's reader is served it: its items are drawn under its groups. */
const listGroupBy = (
  dataSource: unknown,
  elementProps: Record<string, unknown>,
  tables: Tables | undefined
) =>
  boundViewGroupBy(
    dataSource as Parameters<typeof boundViewGroupBy>[0],
    tables,
    callerTableOf({ props: elementProps })
  )

/**
 * The binding, and how each formatted field reads in an item's text, for the
 * fields the list's reader may read (`props._callerTable`): nothing of the
 * table over one that refuses her.
 */
export const listRecordText = (
  dataSource: unknown,
  elementProps: Record<string, unknown>,
  { tables, languages, currentLang }: EngineLocale & { readonly tables?: Tables | undefined }
): Readonly<Record<string, unknown>> =>
  withRecordTextProp(
    { dataSource },
    { tables, languages, locale: currentLang, callerTable: callerTableOf({ props: elementProps }) }
  )

/**
 * Where a list's island starts from. One the page data plan answers starts
 * from the page's data block: its host names the planned read and its props
 * carry no copy of the rows, which the server draws in the HTML. Any other
 * keeps the first page the server drew in its props.
 */
/** Whether a list's binding names a read model. */
const isReadModelBinding = (dataSource: unknown): boolean =>
  typeof (dataSource as { readonly readModel?: unknown } | undefined)?.readModel === 'string'

const listFirstPage = (
  elementProps: Record<string, unknown>,
  dataSource: unknown,
  listDisplay: ListDisplayProps | undefined,
  tables: Tables | undefined
) => {
  // The first page the server read for this reader (`drawn-island-content.ts`).
  const drawn = elementProps[DRAWN_CONTENT_KEY] as DrawnRows | undefined
  // A list over a read model is drawn in the HTML and starts from that drawing: no block entry.
  const planned = isReadModelBinding(dataSource)
    ? {}
    : plannedReadHostMark('list', {
        dataSource,
        listBody: bodyProp(listDisplay, dataSource, tables).listBody,
      })
  return {
    drawn,
    planned,
    firstPage: planned[PLANNED_READ_ATTRIBUTE] === undefined ? drawnIslandProp(drawn) : {},
  }
}

export function renderListIsland(
  elementProps: Record<string, unknown>,
  { currentLang, languages, tables }: EngineLocale & { readonly tables?: Tables | undefined },
  styles: Pick<ComponentDesignResolution, 'parts' | 'partFloors'> | undefined
): ReactElement {
  const parts = styles?.parts
  const shell = declaredListShellClasses(styles)
  const listDisplay = parseListDisplay(elementProps['_listDisplay'])
  const dataSource = JSON.parse((elementProps['_listDataSource'] as string) ?? '{}') as unknown
  // The table-derived inputs (`list-island-inputs.ts`): currencies, and the
  // other facts about the bound fields a row prints the way a grid row does.
  const inputs = JSON.parse((elementProps['_listInputs'] as string) ?? '{}') as object
  const { drawn, planned, firstPage } = listFirstPage(elementProps, dataSource, listDisplay, tables)
  const islandProps = JSON.stringify({
    ...inputs,
    ...firstPage,
    groupBy: listGroupBy(dataSource, elementProps, tables),
    // The binding, and how each formatted field reads in an item's text — the
    // text the server prints for the same value (`recordText`).
    ...listRecordText(dataSource, elementProps, { tables, languages, currentLang }),
    itemTemplate: listDisplay?.itemTemplate,
    // The paging affordance. Without this line the island cannot know a control
    // was asked for, and a paged list would end silently at its first page.
    loadMore: listDisplay?.loadMore,
    emptyMessage: listDisplay?.emptyMessage,
    // How many rows the list is allowed to DRAW. Without this line the island
    // never learns the cap was declared, and an author who caps a list would
    // get the whole collection.
    maxItems: listDisplay?.maxItems,
    // A list that draws nothing until it has a row: no skeleton, no empty state.
    ...hideWhenEmptyProp(listDisplay),
    // `listDisplay.itemTemplate.body`, drawn whole under each row.
    ...bodyProp(listDisplay, dataSource, tables),
    // `listDisplay.itemLayout`, and the author's classes for the row's parts
    // (`design.components.list` under the instance's own `classes`).
    ...declaredListRowClasses(listDisplay?.itemLayout, parts),
    // The shell `<ul>`'s classes, when the author styles its `list` part.
    ...shell,
    // The list's loading and failure chrome in the page language, sent only
    // where it differs from the English the island is written in.
    uiStrings: resolveInterpreterStringOverrides(LIST_STRING_PREFIXES, currentLang, languages),
    // The list's accessible name, which only the island's `<ul>` can carry, and
    // whether its items are the reader's sessions (each then marked current or not).
    ariaLabel: elementProps['aria-label'],
    accountSessions: isAccountSessionsSource(dataSource),
  })
  return (
    <div
      id={elementProps['id'] as string | undefined}
      data-island="list"
      data-component="list"
      data-component-type={hostComponentType(elementProps)}
      className={hostClassName(elementProps)}
      // On the HOST rather than inside the island payload, where nothing could
      // read it: the island returns a fragment, so it has no
      // single element of its own to name, and the host is the element that is
      // there before hydration and still there after. It is also where the two
      // other data islands put theirs, so one selector addresses any of them.
      data-testid={elementProps['data-testid'] as string | undefined}
      data-island-props={islandProps}
      {...planned}
      {...drawnHostMark(drawn)}
    >
      {islandFallback(
        renderListPlaceholder(drawn, elementProps, {
          listDisplay,
          shell,
          parts,
          locale: { currentLang, languages },
          bodyClassName: bodyProp(listDisplay, dataSource, tables).listBodyClassName,
        }),
        () =>
          renderListSpecimen(specimenSeedOf(dataSource, tables), listDisplay, {
            currentLang,
            languages,
          })
      )}
    </div>
  )
}
