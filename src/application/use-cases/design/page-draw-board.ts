/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Drawing one board of an exported page ([internal ref] A13): the address and query
 * it is drawn at, the app it is drawn against, and the renderer's answer,
 * every tree node stamped with its `data-sovrium-id`. A redirect is handed
 * back to be skipped and named; any other answer that is not a document is a
 * {@link DesignSystemPageDrawError} naming the page.
 */

import { Effect } from 'effect'
import { PageRenderer } from '@/application/ports/services/page-renderer'
import { pageRoutePatterns, primaryPagePath } from '@/domain/kernel/matching/localized-path'
import { renderedSpecimenOf } from '@/domain/models/app/design/design-kit-document-service'
import { resolveExportStamps } from '@/domain/models/app/pages/export-node-stamp-service'
import { drawnAccountOf, type PageBoardPlan, type PageDrawOptions } from './page-boards'
import { DesignSystemPageDrawError } from './page-draw-error'
import { withRefusedForm } from './page-form-refusal'
import { drawnIdsOf, projectPageForExport, type ProjectedPage } from './page-projection'
import { boardPrototypeOf } from './page-prototype'
import type { ExportTextContext } from './page-record-text'
import type { SeedContext } from './page-seed'
import type { App } from '@/domain/models/app'
import type { BoardPrototype } from '@/domain/models/app/design/adapters/pages/claude-design-canvas-prototype'
import type { Page } from '@/domain/models/app/pages'

/** The address a renderer's answer redirects to, or `undefined` for any other answer. */
export const redirectOf = (answer: unknown): string | undefined => {
  const redirect = (answer as { readonly redirect?: unknown } | null | undefined)?.redirect
  return typeof redirect === 'string' ? redirect : undefined
}

/**
 * The failure of a page the renderer answered with neither a document nor a
 * redirect: no page at all, or a refusal. The cause always says
 * which, and at what address, so a refused export names its reason.
 */
export const pageDrawRefusal = (page: string, path: string, answer: unknown, email?: string) =>
  new DesignSystemPageDrawError({
    page,
    cause:
      answer === undefined || answer === null
        ? {
            reason: `the renderer answered no page at ${path}, drawn as ${drawnAccountOf(email)}`,
            path,
          }
        : {
            reason: `the renderer answered ${path} with no document, drawn as ${drawnAccountOf(email)}`,
            path,
            answer,
          },
  })

/**
 * The address a board is drawn at, each route parameter at its value on the
 * board: the sample value (`sampleRouteValuesOf`), where a parameter the page
 * binds a table to names a declared table, or the id of the seeded record the
 * board draws. The renderer draws a specimen at the address it is handed
 * without asking whether a visitor could reach it, so a routed page whose app
 * declares no table (or whose `params` allow-list is read from an instance) is
 * still drawn.
 */
const drawPathOf = (page: Page, values: Readonly<Record<string, string>>): string =>
  primaryPagePath(page.path).replaceAll(
    /:([A-Za-z_]\w*)/g,
    (_segment, name: string) => values[name] ?? '1'
  )

/**
 * The sample query a page is drawn with: an invitation page reads its token
 * from the address, so it is handed the sample one, and draws the invitation
 * the specimen readers answer (its accept form included) rather than a dead link.
 */
const drawQueryOf = (page: Page): Readonly<Record<string, string>> => {
  const { invitation } = page as { readonly invitation?: { readonly param?: string } }
  return invitation === undefined ? {} : { [invitation.param ?? 'token']: 'specimen' }
}

/** One board of a page, drawn: its plan, its projection and the markup inside its `<main>`. */
export interface PageBoardDrawing {
  readonly plan: PageBoardPlan
  readonly projected: ProjectedPage
  readonly body: string
  /** The page's nodes the board draws: none when it draws the app's answer instead. */
  readonly drawnIds: ReadonlySet<string>
  /** What the board plays, on a clickable canvas. */
  readonly prototype?: BoardPrototype | undefined
}

/** An app whose pages hold `drawn` in place of the page of the same name, or beside them. */
export const withPage = (pageApp: App, drawn: Page): App =>
  ({
    ...pageApp,
    pages: [...(pageApp.pages ?? []).filter((page) => page.name !== drawn.name), drawn],
  }) as App

/** The rows a board's renderer reads: the seed folder's, every table empty, or none of its own. */
const specimenSeedOf = (app: App, plan: PageBoardPlan, options: PageDrawOptions) => {
  const empty = plan.branches.data === 'empty'
  if (options.seed === undefined && plan.viewer === undefined && !empty) return {}
  const tables = empty
    ? Object.fromEntries((app.tables ?? []).map((table) => [table.name, []]))
    : (options.seed?.tables ?? {})
  return {
    specimenSeed: { tables, ...(plan.viewer === undefined ? {} : { viewer: plan.viewer }) },
  }
}

/** The address of the page a board draws in place of its own (`page=404`, `session=expired`). */
const answerPathOf = (page: Page, plan: PageBoardPlan): string | undefined => {
  if (plan.answer === 'not-found') return '/404'
  if (plan.answer === 'error') return '/500'
  if (plan.answer === 'sign-in') {
    const { access } = page as { readonly access?: { readonly redirectTo?: unknown } }
    return typeof access?.redirectTo === 'string' ? access.redirectTo : '/login'
  }
  return undefined
}

/**
 * What a board draws: its own page at its state, or — for an answer state —
 * the app's own page at that answer's address (its not-found, error or sign-in
 * page), else the renderer's.
 */
const renderTargetOf = (app: App, boardApp: App, page: Page, board: BoardToDraw) => {
  const answerPath = answerPathOf(page, board.plan)
  if (answerPath === undefined) {
    return { app: boardApp, path: drawPathOf(page, board.plan.routeValues), answer: false }
  }
  const target = (app.pages ?? []).find((candidate) =>
    pageRoutePatterns(candidate.path).includes(answerPath)
  )
  return target === undefined
    ? { app: boardApp, path: answerPath, answer: true, missing: board.plan.answer }
    : {
        app: withPage(boardApp, projectPageForExport(app, target).drawn),
        path: answerPath,
        answer: true,
      }
}

/** Render an answer the app holds no page for: the renderer's own not-found or error page. */
const renderAnswer = (renderer: PageRenderer['Service'], app: App, answer: string) =>
  answer === 'error' ? renderer.renderError(app) : renderer.renderNotFound(app)

/** One board to draw: its plan and its page projected at its state. */
export interface BoardToDraw {
  readonly plan: PageBoardPlan
  readonly projected: ProjectedPage
}

/** What a board's grids are read against: the rows, the account and the address it is drawn at. */
const prototypeContextOf = (context: DrawContext, plan: PageBoardPlan) => ({
  tables: (context.app.tables ?? []) as SeedContext['tables'],
  text: context.text,
  routeValues: plan.routeValues,
  seed: context.options.seed,
  viewer: plan.viewer,
  empty: plan.branches.data === 'empty',
})

/** What every board of an export is drawn against: the app, the export's page app, its options. */
export interface DrawContext {
  readonly app: App
  readonly pageApp: App
  readonly options: PageDrawOptions
  readonly text: ExportTextContext
}

/** Draw one board: the markup inside its `<main>`, every tree node stamped, or its redirect. */
export const drawBoard = (context: DrawContext, boardApp: App, page: Page, board: BoardToDraw) =>
  Effect.gen(function* () {
    const { app, options } = context
    const renderer = yield* PageRenderer
    const target = renderTargetOf(app, boardApp, page, board)
    const requestQuery = { ...drawQueryOf(page), ...board.plan.query }
    const rendered = yield* Effect.tryPromise({
      try: async () =>
        target.missing === undefined
          ? renderer.renderPage(target.app, target.path, {
              specimen: true,
              requestQuery,
              ...(options.now === undefined ? {} : { drawnAt: options.now }),
              ...specimenSeedOf(app, board.plan, options),
            })
          : renderAnswer(renderer, target.app, target.missing),
      catch: (cause) => new DesignSystemPageDrawError({ page: page.name, cause }),
    })
    if (typeof rendered !== 'string') {
      const redirect = redirectOf(rendered)
      if (redirect === undefined) {
        return yield* pageDrawRefusal(page.name, target.path, rendered, board.plan.viewer?.email)
      }
      return { redirect } as const
    }
    const body = resolveExportStamps(renderedSpecimenOf(rendered))
    const drawing: PageBoardDrawing = {
      ...board,
      body: withRefusedForm(body, board.plan.refusedForm),
      drawnIds: target.answer ? new Set<string>() : drawnIdsOf(board.projected),
      ...(options.prototype === undefined || target.answer
        ? {}
        : { prototype: boardPrototypeOf(app, page, prototypeContextOf(context, board.plan)) }),
    }
    return drawing
  }).pipe(Effect.withSpan('design-system.draw-board', { attributes: { 'design.page': page.name } }))
