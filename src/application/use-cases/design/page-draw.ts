/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Drawing the exported pages ([internal ref] A13): each selected page on every board
 * it gets, each board drawn by `page-draw-board.ts`.
 *
 * A page the renderer answers with a redirect is skipped and named; any other
 * answer that is not a document fails the export, naming the page.
 */

import { Effect, Option } from 'effect'
import { ContentDirReader } from '@/application/ports/services/content-dir-reader'
import { ProcessEnv } from '@/application/ports/services/process-env'
import { primaryPagePath } from '@/domain/kernel/matching/localized-path'
import { kitPageAppOf } from './kit'
import { seedAsAccountOf } from './page-account-seed'
import {
  boardPlansOf,
  drawnAccountOf,
  redirectNoticeOf,
  refusedViewNoticeOf,
  skippedPagesOf,
  unansweredNoticeOf,
  type PageDrawOptions,
  type PageBoardPlan,
} from './page-boards'
import {
  drawBoard,
  withPage,
  type BoardToDraw,
  type DrawContext,
  type PageBoardDrawing,
} from './page-draw-board'
import { DesignSystemPageDrawError, isUnansweredPageError } from './page-draw-error'
import { projectPageForExport } from './page-projection'
import { exportTextContextOf, type ExportTextContext } from './page-record-text'
import {
  placeholderSeedOf,
  withRecordViewId,
  prototypeViewOf,
  withRecordPlaceholders,
} from './page-record-view'
import { leftOutRecordsNoticeOf, unkeyedRecordsNoticeOf } from './page-records'
import type { App } from '@/domain/models/app'
import type { Page } from '@/domain/models/app/pages'

/**
 * Draw a record view of the Prototype board; `undefined` when the account a
 * board is drawn as (`--as`) is refused its placeholder record. It is never
 * redrawn as another reader: the page's own board stands in for it.
 */
const drawRecordView = (context: DrawContext, viewApp: App, page: Page, board: BoardToDraw) =>
  drawBoard(context, viewApp, page, board).pipe(
    Effect.catchTag('DesignSystemPageDrawError', (error) =>
      board.plan.viewer === undefined ? Effect.fail(error) : Effect.void
    )
  )

/**
 * A page as a view of the Prototype board (`--prototype=app`): its default
 * board, or — for a routed record page — the page drawn at a placeholder
 * record, each field a placeholder the board's store fills in, and every
 * branch drawn, the store judging each rule against the record it opens.
 */
const drawAppView = (context: DrawContext, page: Page, main: PageBoardDrawing) =>
  Effect.gen(function* () {
    const view = prototypeViewOf(context.app, page)
    const fallback = { view, body: main.body, prototype: main.prototype }
    if (view.table === undefined || view.param === undefined) return { drawing: fallback }
    const { seed, record, at } = placeholderSeedOf(context.app, context.options.seed, view.table, {
      key: view.key ?? 'id',
      param: view.param,
    })
    const plan: PageBoardPlan = {
      ...main.plan,
      routeValues: { ...main.plan.routeValues, [view.param]: at },
      branches: { ...main.plan.branches, record },
    }
    const projected = projectPageForExport(context.app, page, {
      text: context.text,
      seed,
      viewer: plan.viewer,
      routeValues: plan.routeValues,
    })
    const drawn = yield* drawRecordView(
      { ...context, options: { ...context.options, seed } },
      withPage(context.pageApp, withRecordPlaceholders(projected.drawn)),
      page,
      { plan, projected }
    )
    if (drawn === undefined) return { drawing: fallback, note: refusedViewNoticeOf(page, plan) }
    return 'redirect' in drawn
      ? { drawing: fallback }
      : { drawing: { view, body: withRecordViewId(drawn.body, at), prototype: drawn.prototype } }
  })

/** Draw every board of one page, its default board first; a redirecting page has none. */
const drawPage = (context: DrawContext, page: Page, boards: readonly BoardToDraw[]) =>
  Effect.gen(function* () {
    const { pageApp } = context
    const outcomes = yield* Effect.forEach(boards, (board, at) =>
      drawBoard(context, at === 0 ? pageApp : withPage(pageApp, board.projected.drawn), page, board)
    )
    const redirect = outcomes.flatMap((outcome) =>
      'redirect' in outcome ? [outcome.redirect] : []
    )
    const drawn = outcomes.flatMap((outcome) => ('redirect' in outcome ? [] : [outcome]))
    const [main] = drawn
    if (main === undefined || 'redirect' in (outcomes[0] ?? {})) {
      return { page: page.name, redirect: redirect[0] ?? primaryPagePath(page.path) } as const
    }
    const title = `${page.name} · ${pageApp.name} pages`
    const appView =
      context.options.prototype === 'app' ? yield* drawAppView(context, page, main) : undefined
    return {
      page: main.projected.tree.page,
      title,
      body: main.body,
      projected: main.projected,
      boards: drawn,
      ...(appView === undefined ? {} : { appView: appView.drawing }),
      ...(appView?.note === undefined ? {} : { viewNote: appView.note }),
    }
  })

export type PageDrawing = Exclude<Effect.Success<ReturnType<typeof drawPage>>, { redirect: string }>

/**
 * Draw one page; a page the export selected by itself (no `--page` names it)
 * that answers the account it is drawn as no page is skipped, never stopping
 * the export. Named with `--page`, it still stops it.
 */
const drawSelectedPage = (
  context: DrawContext,
  page: Page,
  boards: readonly BoardToDraw[],
  named: readonly string[]
) =>
  drawPage(context, page, boards).pipe(
    Effect.catchTag('DesignSystemPageDrawError', (error) =>
      named.includes(page.name) || !isUnansweredPageError(error)
        ? Effect.fail(error)
        : Effect.succeed({ page: page.name, unanswered: true } as const)
    )
  )

/** The export refused because every page it could draw answers the account no page. */
const nothingAnsweredError = (pages: readonly string[], options: PageDrawOptions) =>
  new DesignSystemPageDrawError({
    page: pages.join(', '),
    cause: {
      reason:
        `the renderer answered ${drawnAccountOf(options.as?.email)} no page there, ` +
        'and no other selected page is left to draw',
    },
  })

/**
 * The slugs of each content-folder page's files, in the folder's order, read
 * through the runtime's {@link ContentDirReader} (relative to the working
 * directory, as the server reads them); none when the runtime provides no reader.
 */
const contentSlugsOf = (pages: readonly Page[]) =>
  Effect.gen(function* () {
    const reader = yield* Effect.serviceOption(ContentDirReader)
    if (Option.isNone(reader)) return new Map<string, readonly string[]>()
    const read = yield* Effect.forEach(
      pages.filter((page) => page.contentDir !== undefined),
      (page) =>
        reader.value
          .enumerate(page.contentDir as NonNullable<Page['contentDir']>, primaryPagePath(page.path))
          .pipe(
            Effect.map((entries) => [page.name, entries.map((entry) => entry.slug)] as const),
            Effect.mapError((cause) => new DesignSystemPageDrawError({ page: page.name, cause }))
          )
    )
    return new Map(read)
  })

/** Every board of one page, each planned and its page projected at its state. */
const boardsToDrawOf = (
  app: App,
  page: Page,
  at: {
    readonly viewed: PageDrawOptions
    readonly text: ExportTextContext
    readonly slugs: readonly string[] | undefined
  }
): readonly BoardToDraw[] =>
  boardPlansOf(app, page, at.viewed, at.slugs).map((plan) => ({
    plan,
    projected: projectPageForExport(app, page, {
      text: at.text,
      seed: at.viewed.seed,
      viewer: plan.viewer,
      routeValues: plan.routeValues,
      branches: plan.branches,
      empty: plan.branches.data === 'empty',
    }),
  }))

/** The notes of the drawn pages' records: those the account may not read, those with no key. */
const pagesNoticesOf = (app: App, pages: readonly Page[], options: PageDrawOptions) =>
  pages.flatMap((page) =>
    [leftOutRecordsNoticeOf(app, page, options), unkeyedRecordsNoticeOf(app, page, options)].filter(
      (note): note is string => note !== undefined
    )
  )

/**
 * Draw every selected page, each on every board it gets (`design-system-page-boards.ts`).
 * A page that answers the sample admin with a redirect (the `auth.landingPath`
 * page sends a session on to its role's landing) has nothing to draw: it is
 * skipped, and named with its target. So is a routed page with no address to
 * be drawn at: a slug page none of whose seeded records its filter keeps, a
 * content-folder page whose folder holds no file.
 */
export const drawPagesOf = (
  app: App,
  selected: readonly Page[],
  options: PageDrawOptions = {},
  named: readonly string[] = []
) =>
  Effect.gen(function* () {
    const contentSlugs = yield* contentSlugsOf(selected)
    const unaddressed = skippedPagesOf(app, selected, options, contentSlugs)
    const pages = selected.filter((page) => !unaddressed.some((entry) => entry.page === page))
    const text = exportTextContextOf(app, yield* ProcessEnv, options.now)
    // Drawn as a seeded account (`--as`), every board reads the seed as that account reads it.
    const viewed = { ...options, seed: seedAsAccountOf(app, options.seed, options.as) }
    const boards = pages.map((page) =>
      boardsToDrawOf(app, page, { viewed, text, slugs: contentSlugs.get(page.name) })
    )
    const pageApp = kitPageAppOf(
      app,
      boards.map((board) => (board[0] as BoardToDraw).projected.drawn)
    )
    const outcomes = yield* Effect.forEach(
      pages,
      (page, index) =>
        drawSelectedPage({ app, pageApp, options: viewed, text }, page, boards[index] ?? [], named),
      { concurrency: 4 }
    )
    const unanswered = outcomes.flatMap((outcome) =>
      'unanswered' in outcome ? [outcome.page] : []
    )
    const drawings = outcomes.filter(
      (outcome): outcome is PageDrawing => !('redirect' in outcome) && !('unanswered' in outcome)
    )
    if (drawings.length === 0 && unanswered.length > 0) {
      return yield* nothingAnsweredError(unanswered, options)
    }
    const notices = [
      ...unaddressed.map((entry) => entry.notice),
      ...pagesNoticesOf(app, pages, options),
      ...drawings.flatMap((drawing) => drawing.viewNote ?? []),
      ...unanswered.map((page) => unansweredNoticeOf(page, options)),
      ...outcomes.flatMap((outcome) =>
        'unanswered' in outcome || outcome.redirect === undefined
          ? []
          : [redirectNoticeOf({ page: outcome.page, redirect: outcome.redirect }, options)]
      ),
    ]
    return { pageApp, drawings, notices }
  }).pipe(
    Effect.withSpan('design-system.draw-pages', { attributes: { 'design.pages': selected.length } })
  )
