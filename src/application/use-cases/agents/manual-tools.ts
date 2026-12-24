/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * An agent's manual tools: `manual.search` and `manual.read` over the manual
 * the binary carries, the one `sovrium docs` prints ([internal ref] A6).
 *
 * The manual is read through the `EmbeddedManual` port and projected with the
 * code `sovrium docs` runs (`admin/docs-manual.ts`, `admin/docs-search.ts`),
 * so an agent and the CLI find, address and render the same article. Those two
 * modules are reached with `await import()`: the renderer they pull in stays
 * off the boot path (`embedded-docs-boot.test.ts`).
 *
 * Nothing of the app, the network or the disk is read. An address the manual
 * does not have is an answer the model reads, not a failed turn.
 */

import { Data, Effect } from 'effect'
import { EmbeddedManual } from '@/application/ports/services/embedded-manual'
import { isManualAction, toActionProps } from '@/domain/models/app/agents/agent-turn-service'
import { logError } from '@/infrastructure/logging/logger'
import type { AgentActionResult, AgentActionRunner } from './agent-tool-call'
import type { ChatToolCall } from '@/application/ports/services/ai-service'

/** The most articles one search returns. */
const MANUAL_SEARCH_RESULTS = 5

/** Fragment bodies read at once: reads of the embedded payload, no database. */
const MANUAL_BODY_READS = 8

/** The most characters of one article a read returns. */
const MANUAL_READ_MAX_CHARS = 20_000

/** The manual's projection modules could not be loaded. */
class ManualProjectionLoadError extends Data.TaggedError('ManualProjectionLoadError')<{
  readonly cause: unknown
}> {}

/** An article and its manifest have come apart, so it cannot be rendered. */
class ManualArticleRenderError extends Data.TaggedError('ManualArticleRenderError')<{
  readonly address: string
  readonly cause: unknown
}> {}

/** The projection `sovrium docs` uses: addressing, searching, rendering. */
const loadProjection = Effect.tryPromise({
  try: async () => {
    const manual = await import('@/application/use-cases/admin/docs-manual')
    const search = await import('@/application/use-cases/admin/docs-search')
    const owner = await import('@/application/use-cases/admin/docs-search-owner')
    const introspection = await import('@/domain/models/app/design/type-introspection')
    const app = await import('@/domain/models/app')
    const { articleAddress, embeddedDocKey, findArticle, locatedArticles, renderManualArticle } =
      manual
    const { searchDocs } = search
    const { searchOwner } = owner
    const { astOf } = introspection
    const { AppSchema } = app
    return {
      articleAddress,
      embeddedDocKey,
      findArticle,
      locatedArticles,
      renderManualArticle,
      searchDocs,
      /** The article an exact option name belongs to, as `sovrium docs search` pins it. */
      ownerOf: (query: string, corpus: Parameters<typeof searchOwner>[2]) =>
        searchOwner(astOf(AppSchema), query, corpus, astOf),
    }
  },
  catch: (cause) => new ManualProjectionLoadError({ cause }),
})

/** One search hit, as the model reads it. */
export interface ManualSearchResult {
  readonly address: string
  readonly title: string
  readonly excerpt: string
}

/** The first articles matching `query`, heading hits first. */
export const searchManual = Effect.fn('agents.manual.search')(function* (query: string) {
  const projection = yield* loadProjection
  const manual = yield* EmbeddedManual
  const located = projection.locatedArticles(yield* manual.sections)
  const searchable = yield* Effect.forEach(
    located,
    (entry) =>
      Effect.map(manual.readBody(projection.embeddedDocKey(entry.article.body)), (body) => ({
        address: projection.articleAddress(entry),
        title: entry.article.title,
        description: entry.article.description,
        keywords: entry.article.keywords,
        documents: entry.article.documents,
        body,
      })),
    { concurrency: MANUAL_BODY_READS }
  )
  const owner = projection.ownerOf(query, searchable)
  const results: ReadonlyArray<ManualSearchResult> = projection
    .searchDocs(searchable, query, { owner })
    .hits.slice(0, MANUAL_SEARCH_RESULTS)
    .map(({ address, title, excerpt }) => ({ address, title, excerpt }))
  return results
})

/**
 * The article at `address`, rendered as `sovrium docs <address>` renders it
 * and cut at {@link MANUAL_READ_MAX_CHARS} characters; a sentence naming the
 * address when the manual has no article there.
 */
export const readManual = Effect.fn('agents.manual.read')(function* (address: string) {
  const projection = yield* loadProjection
  const manual = yield* EmbeddedManual
  const located = projection.findArticle(yield* manual.sections, address)
  if (located === undefined) return `No article at '${address}'.`
  const body = yield* manual.readBody(projection.embeddedDocKey(located.article.body))
  const behaviour = yield* manual.behaviourFor(located.article.slug)
  const rendered = projection.renderManualArticle({ article: located.article, body, behaviour })
  if (!rendered.ok) {
    return yield* new ManualArticleRenderError({ address, cause: rendered.error })
  }
  return rendered.value.slice(0, MANUAL_READ_MAX_CHARS)
})

/** The string argument `name` of a tool call, or an empty one. */
const textArgument = (args: Readonly<Record<string, unknown>>, name: string): string => {
  const value = args[name]
  return typeof value === 'string' ? value : ''
}

/** One manual tool call, answered as the result the model reads. */
const runManualTool = (
  action: string,
  args: Readonly<Record<string, unknown>>
): Effect.Effect<AgentActionResult, never, EmbeddedManual> =>
  (action === 'manual.search'
    ? Effect.map(searchManual(textArgument(args, 'query')), (results): AgentActionResult => ({
        ok: true,
        output: { results },
      }))
    : Effect.map(readManual(textArgument(args, 'address')), (text): AgentActionResult => ({
        ok: true,
        output: { text },
      }))
  ).pipe(
    Effect.tapCause((cause) =>
      Effect.sync(() => logError('[agents] the manual could not be read', cause, { action }))
    ),
    // effect-swallow: logged above; the model reads that the manual could not be read and the turn goes on.
    Effect.orElseSucceed((): AgentActionResult => ({
      ok: false,
      error: 'the manual could not be read',
      explanation: 'the manual could not be read',
    })),
    Effect.withSpan('agents.manual.tool', { attributes: { 'agent.tool': action } })
  )

/**
 * Run an agent action the gates admitted: a manual tool here, any other
 * action through the surface's own runner.
 */
export const runAdmittedAction = <R>(
  call: ChatToolCall,
  runAction: AgentActionRunner<R>
): Effect.Effect<AgentActionResult, never, R | EmbeddedManual> => {
  const run: Effect.Effect<AgentActionResult, never, R | EmbeddedManual> = isManualAction(call.name)
    ? runManualTool(call.name, call.arguments)
    : runAction(call.name, toActionProps(call.name, call.arguments))
  return run.pipe(
    Effect.withSpan('agents.run-admitted-action', { attributes: { 'agent.tool': call.name } })
  )
}
