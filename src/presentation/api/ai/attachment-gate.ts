/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Data, Effect } from 'effect'
import { resolveUploadBucket } from '@/application/use-cases/buckets/resolve-bucket'
import { chatDrawingsShownTo } from '@/domain/models/app/pages/page-chat-drawing-service'
import { logError } from '@/infrastructure/logging/logger'
import type {
  AuthDatabaseError,
  AuthRepository,
} from '@/application/ports/repositories/auth/auth-repository'
import type { App } from '@/domain/models/app'
import type { SessionInfo } from '@/domain/models/app/auth/session-info'
import type { ChatDrawing } from '@/domain/models/app/pages/page-chat-drawing-service'
import type { Context } from 'hono'

/**
 * Who may send a file to a chat: a person some page draws that chat for, whom
 * the agent of that same drawing answers.
 *
 * Each drawing is judged alone, so the page of one never lends itself to the
 * agent of another. In order: the page is open to her and shows her the chat,
 * its password, when it asks one, is unlocked by this request, and its bucket
 * exists; then her right to talk to its agent is asked of the chat itself
 * (`mayTalkToAgent`). Both answers are the ones the page and the chat give
 * themselves, handed in by the composition root ({@link ChatUploadDoors}), so a
 * rule added to either holds here. A chat that names no agent asks nothing more. The upload
 * follows the rules of the first drawing that admits her.
 *
 * `undefined` for everyone else, whatever the reason: the route answers as for
 * a chat the app does not have.
 */

/** The router's own session reader, the one a page's `access` is judged on at render. */
export type ChatPageSessionReader = (headers: Headers) => Promise<SessionInfo | undefined>

/** What the app's pages and chats answer of a request, asked by an upload and decided there. */
export interface ChatUploadDoors {
  readonly getSession: ChatPageSessionReader | undefined
  /** Whether the password of a page, when it asks one, is unlocked by the request. */
  readonly isPageUnlocked: (c: Context, app: App, page: ChatDrawing['page']) => boolean
  /** Whether the caller may talk to an agent, as a message to its chat asks. */
  readonly mayTalkToAgent: (
    c: Context,
    app: App,
    agentName: string
  ) => Effect.Effect<boolean, AuthDatabaseError, AuthRepository>
}

/** The router's session reader did not answer. */
class ChatPageSessionReadError extends Data.TaggedError('ChatPageSessionReadError')<{
  readonly cause: unknown
}> {}

/** The person the pages are judged for; a reader that cannot answer opens no page. */
const pageSessionOf = (c: Context, getSession: ChatPageSessionReader | undefined) =>
  (getSession === undefined
    ? Effect.undefined
    : Effect.tryPromise({
        try: () => getSession(c.req.raw.headers),
        catch: (cause) => new ChatPageSessionReadError({ cause }),
      })
  ).pipe(
    Effect.tapCause((cause) =>
      Effect.sync(() => logError('[ai] the page session of a chat upload could not be read', cause))
    ),
    // effect-swallow: logged above; a session that cannot be read opens no
    // page, so the upload answers 404 as for a chat the app does not have.
    Effect.orElseSucceed(() => undefined)
  )

/** The first of `drawings` whose agent answers this caller; each agent is asked once. */
const firstAnswering = (
  c: Context,
  app: App,
  drawings: readonly ChatDrawing[],
  { mayTalkToAgent }: ChatUploadDoors
) =>
  Effect.gen(function* () {
    const agents = [...new Set(drawings.map(({ agent }) => agent))]
    const answering = yield* Effect.filter(agents, (agent) =>
      agent === undefined ? Effect.succeed(true) : mayTalkToAgent(c, app, agent)
    )
    return drawings.find(({ agent }) => answering.includes(agent))
  })

/** What one upload asks: the chat it names, and the person sending it. */
export interface ChatUploadAsk {
  readonly chatId: string
  readonly userId: string
  readonly doors: ChatUploadDoors
}

/** The upload rules of the chat for this person, or `undefined` when she may send it no file. */
export const chatUploadPolicyFor = (c: Context, app: App, ask: ChatUploadAsk) =>
  Effect.gen(function* () {
    const session = yield* pageSessionOf(c, ask.doors.getSession)
    if (session?.userId !== ask.userId) return undefined
    const drawings = chatDrawingsShownTo(app, ask.chatId, session).filter(
      (drawing) =>
        ask.doors.isPageUnlocked(c, app, drawing.page) &&
        resolveUploadBucket(app, drawing.policy.bucket) !== undefined
    )
    const drawing = yield* firstAnswering(c, app, drawings, ask.doors)
    return drawing?.policy
  })
