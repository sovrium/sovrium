/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The engine half of the row boxes (`repeaters.ts`): render each board's boxes
 * through the real page renderer, with a rows reader answering the prototype's
 * sample (`rows.ts`), as the operator console is rendered — session-less, with
 * an administrator's capabilities, at the specimen instant.
 *
 * The design-system reads are answered by their real read operation over the
 * DECODED app: they read the config and nothing else, so the prototype shows
 * the console's own tokens, components and coverage.
 */

import { Effect, Layer } from 'effect'
import { PageRenderer } from '@/application/ports/services/page-renderer'
import { decodeAppConfigObject } from '@/application/use-cases/config/decode-app-config'
import { DESIGN_SYSTEM_READ_OPERATIONS } from '@/application/use-cases/design/read-operations'
import { SPECIMEN_INSTANT } from '@/domain/models/app/pages/specimen-sample-service'
import { DatabaseUnownedLive } from '@/infrastructure/database/drizzle/layer'
import { PageRendererWithDeps } from '@/infrastructure/layers/app-services-layer'
import { withConsoleSignedInWays } from '@/presentation/render/page/console-sign-in-link'
import { designSampleApp } from './design-sample'
import { drawnRowsOf, rowBoxesOf, rowsPageOf, type RowBox } from './repeaters'
import { drawPathOf, rowsOf, type ConfigRead } from './rows'
import { PAGE_RECORDS } from './samples'
import type { Loose } from './board-parts'

/** The page renderer of a build: no server owns the client, and the sample answers every read. */
const RendererLive = Layer.provide(PageRendererWithDeps, DatabaseUnownedLive)

/** The powers the console grants an administrator who may edit operations. */
const ADMIN_CAPABILITIES = ['admin-console', 'administer-accounts', 'edit-operations'] as const

/** The design-system reads, answered by their real operation over the decoded `app`. */
const configReadOf = (app: Loose): ConfigRead | undefined => {
  const decoded = decodeAppConfigObject(app) as { valid: boolean; app?: unknown }
  if (!decoded.valid) return undefined
  return (path, query) => {
    const operation = DESIGN_SYSTEM_READ_OPERATIONS.find((op) => op.path === path)
    if (operation === undefined) return undefined
    const outcome = Effect.runSync(
      operation.run({ raw: query, app: decoded.app, transport: 'http' } as never) as Effect.Effect<
        Loose,
        never,
        never
      >
    )
    return outcome?._tag === 'Ok' ? (outcome.body as Readonly<Record<string, unknown>>) : undefined
  }
}

/** One board to render the boxes of: its page config and the export's text of it. */
export interface RowsBoard {
  readonly page: Loose
  readonly text: string
}

/**
 * Render every board's row boxes; returns, per stamped box id, the rows the
 * engine drew in it. A board with no empty box is not rendered at all.
 */
export const renderRows = async (
  app: Loose,
  boards: readonly RowsBoard[]
): Promise<ReadonlyMap<string, string>> => {
  const designApp = designSampleApp(app)
  const configRead = configReadOf(designApp)
  const todo = boards
    .map((board) => ({ page: board.page, boxes: rowBoxesOf(board.text, board.page) }))
    .filter((board): board is { page: Loose; boxes: readonly RowBox[] } => board.boxes.length > 0)
  if (todo.length === 0) return new Map()
  const fetchSystemRows = async (endpoint: string, rowsKey: string) =>
    rowsOf(endpoint, rowsKey, configRead)
  const program = Effect.gen(function* () {
    const renderer = yield* PageRenderer
    const drawn: (readonly [string, string])[] = []
    for (const { page, boxes } of todo) {
      const html = yield* Effect.tryPromise(() =>
        Promise.resolve(
          renderer.renderPage(
            {
              ...(String(page.name).startsWith('design-system-') ? designApp : app),
              pages: [rowsPageOf(page, boxes)],
            },
            drawPathOf(page.name, page.path),
            {
              fetchSystemRows,
              // the page's own record, as its sample draws it (`samples.ts`)
              fetchSystemRecord: async () => PAGE_RECORDS[page.name] ?? {},
              callerCapabilities: ADMIN_CAPABILITIES,
              drawnAt: SPECIMEN_INSTANT,
            } as never
          )
        )
      )
      if (typeof html === 'string') drawn.push(...drawnRowsOf(html, boxes))
    }
    return new Map(drawn)
  })
  return Effect.runPromise(program.pipe(Effect.provide(RendererLive)))
}

/**
 * The page a member or a viewer meets on any console address, as live builds
 * it (`signedOutConsoleNotFound`, signed in): the app's own 404 — the engine's,
 * for an app that declares none — with "Go to the app" and "Sign out". Returns
 * the markup inside its `<main>`, without its scripts.
 */
export const renderPublicNotFound = async (
  app: Loose,
  strings: Readonly<Record<string, string>>
): Promise<string> => {
  const program = Effect.gen(function* () {
    const renderer = yield* PageRenderer
    return yield* Effect.tryPromise(() =>
      Promise.resolve(renderer.renderNotFound({ ...app, pages: [] } as never))
    )
  })
  const page = String(await Effect.runPromise(program.pipe(Effect.provide(RendererLive))))
  const html = withConsoleSignedInWays(page, {
    toAppLabel: strings['admin.notFound.toApp'] ?? 'Go to the app',
    signOutLabel: strings['admin.shell.signOut'] ?? 'Sign out',
  })
  const main = /<main\b[^>]*>([\s\S]*)<\/main>/.exec(html)?.[1] ?? ''
  return main.replace(/<script\b[\s\S]*?<\/script>/g, '')
}
