/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The command palette the component-filter pipeline appends to every page, or
 * completes when the author placed one: its page list is filtered for the
 * caller, and the tables and fields it may not read are never named.
 */

import { primaryPagePath } from '@/domain/kernel/matching/localized-path'
import {
  anonymousGrant,
  servesNoAuthVisitor,
} from '@/domain/models/app/auth/anonymous-grant-service'
import {
  hasCreatePermission,
  hasReadPermission,
} from '@/domain/models/app/auth/permission-evaluator-service'
import { resolveTranslationPattern } from '@/domain/models/app/languages/translation-resolver'
import { resolveAppVarValues } from '@/domain/models/app/pages/app-vars'
import { isListablePage } from '@/domain/models/app/pages/page-access-check'
import { findDeclaredPage } from '@/domain/models/app/pages/page-path-resolvability'
import { tableLabelPlural } from '@/domain/models/app/tables/table-display-name-service'
import {
  paletteNavPages,
  paletteTablePages,
  withoutAuthoredDestinations,
  type PaletteTable,
} from '@/presentation/render/page/palette-nav-pages'
import { declaredSearchKinds } from '@/presentation/render/page/palette-search-kinds'
import {
  unreadableTableFields,
  unreadableTables,
} from '@/presentation/render/props/resolve-record-drawer-access'
import { substituteAppVars } from '@/presentation/render/resolve/app-vars-resolver'
import { keyOf } from '@/presentation/render/resolve/component-rewrite'
import type { App } from '@/domain/models/app'
import type { SessionInfo } from '@/domain/models/app/auth/session-info'
import type { Page } from '@/domain/models/app/pages'
import type { Component } from '@/domain/models/app/pages/components'
import type { CallerFieldReader } from '@/domain/models/app/tables/field-read-filter-service'

/**
 * The one "may this list name that page, at that address?" question every
 * palette page list asks — `isListablePage`, built on the `checkPageAccess` the
 * page route applies, then the page's embedded forms; a page behind a shared
 * password, or an address that is a pattern, is never named. A misconfigured
 * `access` (an unknown role or group) is not `allowed`, so it drops the page.
 */
const mayListPage = (
  page: Page,
  address: string,
  app: App,
  session: SessionInfo | undefined
): boolean => isListablePage({ ...page, path: address }, app, session)

/**
 * Filter an AUTHORED palette's `props.pages` list for this caller.
 *
 * An author's list is the candidate set, never an allow-list: an entry that
 * resolves to a declared page (by `path`, else by `name`) the caller may not
 * open is dropped, so a gated page's title never reaches the markup of a page
 * an anonymous visitor renders. An entry naming no declared page is kept — it
 * points at nothing the engine gates.
 */
const filterAuthoredPages = (
  pages: unknown,
  app: App,
  session: SessionInfo | undefined
): unknown => {
  if (!Array.isArray(pages)) return pages
  return pages.filter((entry: unknown) => {
    if (typeof entry !== 'object' || entry === null) return true
    const { path, name } = entry as { readonly path?: unknown; readonly name?: unknown }
    const declared =
      typeof path === 'string'
        ? findDeclaredPage(app, path)?.page
        : (app.pages ?? []).find((page) => typeof name === 'string' && page.name === name)
    if (declared === undefined) return true
    // The address the entry names, or its page's own when it names the page by name.
    const address =
      typeof path === 'string' ? path : primaryPagePath(declared.path, app.languages?.default)
    return mayListPage(declared, address, app, session)
  })
}

/**
 * Applies all component filters to a page: auth stripping, OAuth filtering,
 * visibility rules, CRUD create/update permission checks, and `formRef`
 * expansion (turning page-form components into pre-rendered embedded forms
 * via `expandFormRefs` from `forms/form-ref-resolver.ts`).
 *
 * `parentRecord` (Y-5) is forwarded to `expandFormRefs` so embedded forms
 * can resolve `inlinePrefill` tokens like `$parent.id` against the host
 * page's `dataSource: { mode: 'single' }` record.
 *
 * A render-time-only `command-palette` component is appended to every page so
 * the global `Cmd+K` palette is available app-wide without schema authoring.
 *
 * The synthesized component carries the app's navigable pages (one page per
 * address only — a `:param` template or a `*` pattern is excluded) in its
 * `props.pages` so the palette runtime can offer "Go to <page>" quick actions
 * without an extra API call. Tables reach the renderer separately via the
 * component-dispatch `tables` config.
 *
 * Only the pages THIS caller is served are listed, decided by `isListablePage`:
 * the same `checkPageAccess` the page route applies (roles, the admin tier,
 * groups, `authenticated`, `all`), then the page's embedded forms; a page behind
 * a shared password is never listed. The palette is rendered per request, so unlike the
 * sitemap or the feed it can follow the session — and a page the caller
 * cannot open must not be named in the markup that carries the palette.
 *
 * A title reads as the browser tab does: `$t:` translated, then its `$app.*`
 * answered by `hostApp` — the app whose name the reader sees, the operator's
 * own on a mounted console. Request-bound facts (`$app.origin`, `$app.path`)
 * are left verbatim, as everywhere a request cannot answer them; `$param.*`
 * never arises, since a page with a `:segment` is not listed.
 */
export const buildCommandPaletteComponent = (
  app: App,
  session: SessionInfo | undefined,
  hostApp: App = app
): Component => {
  const appValues = resolveAppVarValues(hostApp, undefined)
  // A path per language is listed at its default-language address.
  const pathOf = (page: Page): string => primaryPagePath(page.path, app.languages?.default)
  const navigablePages = (app.pages ?? [])
    .filter((page) => mayListPage(page, pathOf(page), app, session))
    .map((page) => ({
      name: page.name,
      path: pathOf(page),
      title: substituteAppVars(
        resolveTranslationPattern(
          page.meta?.title && page.meta.title.length > 0 ? page.meta.title : page.name,
          app.languages?.default ?? 'en',
          app.languages
        ),
        appValues
      ),
    }))
  // The create dialogs name each table's text fields: never one this caller may not read.
  const unreadableFields = unreadableTableFields(app, session)
  // A table this caller may not read is not named at all, nor its fields.
  const hiddenTables = unreadableTables(app, session)
  // "Create new record in" is offered only where this caller may create: in an
  // app with no `auth` block, where the table opens `create` to everyone.
  const uncreatable = (app.tables ?? [])
    .filter((table) =>
      app.auth === undefined
        ? servesNoAuthVisitor(app) && !anonymousGrant(table, 'create', app)
        : session === undefined ||
          !hasCreatePermission(table, session.role, app, session.groups ?? [])
    )
    .map((table) => table.name)
  return {
    type: 'command',
    props: {
      pages: navigablePages,
      ...(Object.keys(unreadableFields).length === 0
        ? {}
        : { _unreadableFields: unreadableFields }),
      ...(hiddenTables.length === 0 ? {} : { _unreadableTables: hiddenTables }),
      ...(uncreatable.length === 0 ? {} : { _uncreatableTables: uncreatable }),
    },
  } as Component
}

/**
 * True when the page already carries a `command-palette` of its own, at any
 * depth.
 *
 * Authoring one is the third palette state — after "appended by the engine" and
 * "switched off app-wide" — and it SUPPRESSES the append. Two palettes bound to
 * one ⌘K open two overlays on one keystroke, so this is a defect the append
 * must not create rather than a composition.
 */
export const hasAuthoredPalette = (
  items: ReadonlyArray<Component | string> | undefined
): boolean => {
  if (items === undefined) return false
  return items.some((item) => {
    if (typeof item === 'string') return false
    if ('component' in item || '$ref' in item) return false
    if ((item as { readonly type?: string }).type === 'command') return true
    const { children } = item as { readonly children?: ReadonlyArray<Component | string> }
    return hasAuthoredPalette(children)
  })
}

/**
 * Give an authored built-in palette the app's navigable pages.
 *
 * The built-in mode's "Go to <page>" quick actions come from `props.pages`,
 * which only the app knows — so an authored palette declaring no `search` would
 * otherwise offer an empty list purely for having been placed by hand. A
 * search-mode palette is left alone: it has no page list, by design.
 *
 * An author-written `props.pages` wins over the injected list but is filtered
 * for this caller first — see `filterAuthoredPages`.
 */
export const withNavigablePages = (
  items: ReadonlyArray<Component | string>,
  synthesized: Component,
  app: App,
  session: SessionInfo | undefined
): ReadonlyArray<Component | string> =>
  items.map((item) => {
    if (typeof item === 'string') return item
    if ('component' in item || '$ref' in item) return item
    const node = item as Component & {
      readonly search?: unknown
      readonly props?: Record<string, unknown>
      readonly children?: ReadonlyArray<Component | string>
    }
    if (node.type === 'command') {
      if (node.search !== undefined) return item
      const injected = (synthesized as { readonly props?: Record<string, unknown> }).props ?? {}
      const authored = node.props ?? {}
      const props =
        'pages' in authored
          ? {
              ...injected,
              ...authored,
              pages: filterAuthoredPages(authored['pages'], app, session),
            }
          : { ...injected, ...authored }
      return { ...node, props } as Component
    }
    if (node.children === undefined) return item
    return {
      ...node,
      children: withNavigablePages(node.children, synthesized, app, session),
    } as Component
  })

/** What naming a search palette's tables needs to know about the render. */
interface SearchLabelContext {
  readonly hostApp: App
  readonly session: SessionInfo | undefined
  /** True on a mounted surface (the console), rendering another app's data. */
  readonly mounted: boolean
  /** The caller's role and groups on a session-less mounted surface. */
  readonly fieldReader?: CallerFieldReader | undefined
}

/**
 * The tables of `hostApp` this caller may read, each named by its plural label
 * in `lang` — the tables a page drawn per table is offered for. On a mounted
 * surface, which renders without a session, her role and groups decide against
 * the host app's rules, and with neither nothing is offered; elsewhere her
 * session does, as it does for every other name the palette carries.
 */
const readablePaletteTables = (
  context: SearchLabelContext,
  lang: string
): readonly PaletteTable[] => {
  const { hostApp, session, mounted, fieldReader } = context
  const hidden = mounted ? [] : unreadableTables(hostApp, session)
  const mayRead = (table: NonNullable<App['tables']>[number]): boolean =>
    mounted
      ? fieldReader !== undefined &&
        hasReadPermission(table, fieldReader.role, hostApp, fieldReader.groups)
      : !hidden.includes(table.name)
  const translate = (text: string) => resolveTranslationPattern(text, lang, hostApp.languages)
  return (hostApp.tables ?? [])
    .filter(mayRead)
    .map((table) => ({ name: table.name, label: tableLabelPlural(table, translate) }))
}

/**
 * Each table of `hostApp` this caller may read, named by its plural label in
 * `lang` — what a SEARCH palette prints before a record row's title, so two
 * records of two tables never read alike.
 *
 * On a mounted surface (the operator console) `hostApp` is the operator's app,
 * whose tables the console's own config does not hold, and the page pass runs
 * without the caller's session: the mount admits only the operators it serves,
 * so every table is named. On an app's own page the caller's read rights
 * decide, as they do for every other name the palette carries.
 */
const searchTableLabels = (
  context: SearchLabelContext,
  lang: string
): Readonly<Record<string, string>> => {
  const { hostApp, session, mounted } = context
  const hidden = mounted ? [] : unreadableTables(hostApp, session)
  const translate = (text: string) => resolveTranslationPattern(text, lang, hostApp.languages)
  return Object.fromEntries(
    (hostApp.tables ?? [])
      .filter((table) => !hidden.includes(table.name))
      .map((table) => [table.name, tableLabelPlural(table, translate)])
  )
}

/**
 * Whether a SEARCH palette queries the console's own index, whose kinds are
 * those the app declares. An app's own endpoint answers with whatever it
 * finds, so its palette names no kind.
 */
const searchesConsoleIndex = (node: {
  readonly search?: unknown
  readonly props?: Record<string, unknown>
}): boolean =>
  node.props?.['adminSearch'] === true || keyOf(node.search, 'endpoint') === '/api/admin/search'

/**
 * Stamp every SEARCH-mode palette with the readable tables' plural labels
 * (`props._tableLabels`) and the pages its navigation names
 * (`props._navPages`, from `pagesApp` — the app whose pages are rendered),
 * and the kinds of data `hostApp` declares (`props._searchKinds`), at any
 * depth. A palette in any other mode is left alone. Runs whether or not the app appends its own palette: a console that
 * opts out of the appended one still declares its search palette.
 */
export const withSearchTableLabels = (
  items: ReadonlyArray<Component | string>,
  context: SearchLabelContext & { readonly lang: string; readonly pagesApp: App }
): ReadonlyArray<Component | string> =>
  items.map((item) => {
    if (typeof item === 'string') return item
    if ('component' in item || '$ref' in item) return item
    const node = item as Component & {
      readonly search?: unknown
      readonly props?: Record<string, unknown>
      readonly children?: ReadonlyArray<Component | string>
    }
    if (node.type === 'command') {
      if (node.search === undefined && node.props?.['adminSearch'] !== true) return item
      const _tableLabels = searchTableLabels(context, context.lang)
      const _navPages = withoutAuthoredDestinations(
        [
          ...paletteNavPages(context.pagesApp, context.session, context),
          ...paletteTablePages(
            context.pagesApp,
            context.session,
            readablePaletteTables(context, context.lang),
            context
          ),
        ],
        node,
        context.pagesApp
      )
      const _searchKinds = searchesConsoleIndex(node) ? declaredSearchKinds(context.hostApp) : []
      return {
        ...node,
        props: { ...node.props, _tableLabels, _navPages, _searchKinds },
      } as Component
    }
    if (node.children === undefined) return item
    return { ...node, children: withSearchTableLabels(node.children, context) } as Component
  })
