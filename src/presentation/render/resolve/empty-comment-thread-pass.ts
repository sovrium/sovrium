/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The `hideWhenEmpty` judgement of a `comments` thread, made on the server.
 *
 * A thread that sets `hideWhenEmpty` is drawn for nobody while it holds no
 * comment AND its reader cannot add one: the component is taken out of the
 * page before it is rendered, so the served HTML carries no section, no title
 * and no empty-state sentence that a script could later reveal. Anyone who may
 * comment still gets the thread (the renderer then leaves the empty-state
 * sentence out), and a thread with a comment is drawn as usual.
 *
 * The count is the APPROVED comments of the record — what every reader of the
 * record sees in its thread (`readCommentSummaries`), read for a record the
 * page's read gate already admitted — and nothing for a signed-out reader the
 * comments API serves no thread (an app with `auth`, a table without guest
 * comments). Whether the reader may comment is the
 * comments API's own create gate: the table's `comment` grant for a signed-in
 * reader, guest comments for a signed-out one.
 *
 * A thread whose record is not bound, or a render with no comment reader (a
 * static build), is left as written: without a count there is nothing to judge.
 * `display: count` never reads the key.
 *
 * The same pass draws every `comments` component, thread or count, by the
 * reader's comment rights (`commentRightsOf`): a reader outside the table's
 * comment readers is drawn neither, and any other gets the component stamped
 * with whether she may write ({@link COMMENT_RIGHTS_KEY}), which the thread's
 * renderer hands its island so the comment box and Reply follow it.
 */

import { servesNoAuthVisitor } from '@/domain/models/app/auth/anonymous-grant-service'
import { takesGuestComments } from '@/domain/models/app/tables/comment-rights-service'
import { COMMENT_RIGHTS_KEY, commentRightsOf } from './comment-reader-render-gate'
import {
  componentFields,
  entryAsComponent,
  rewriteComponent,
  type ComponentEntry,
} from './component-rewrite'
import type { App } from '@/domain/models/app'
import type { SessionInfo } from '@/domain/models/app/auth/session-info'
import type { Page } from '@/domain/models/app/pages'
import type { Component } from '@/domain/models/app/pages/components'
import type { DataSourceDb } from '@/presentation/render/resolve/data-source-contracts'

type Table = NonNullable<App['tables']>[number]

interface EmptyThreadContext {
  readonly app: App
  readonly session: SessionInfo | undefined
  readonly db: Pick<DataSourceDb, 'readCommentSummaries'>
}

/** A thread asking to be hidden while empty, with the record it is bound to. */
interface HideableThread {
  readonly table: Table
  readonly recordId: string
}

const stringOf = (value: unknown): string | undefined =>
  typeof value === 'string' && value !== '' ? value : undefined

/** A `comments` component's key: its own first, then its `props` — the renderer's precedence. */
function threadKeyOf(component: Component): (key: string) => unknown {
  const own = componentFields(component)
  const props = componentFields(component.props ?? {})
  return (key) => own[key] ?? props[key]
}

/** The bound thread of a `comments` component (either display), else `undefined`. */
function boundThreadOf(component: Component, app: App): HideableThread | undefined {
  if (component.type !== 'comments') return undefined
  const keyOf = threadKeyOf(component)
  const recordId = stringOf(keyOf('recordId'))
  const table = app.tables?.find((t) => t.name === stringOf(keyOf('table')))
  return table === undefined || recordId === undefined ? undefined : { table, recordId }
}

/** The bound thread of a `comments` component that sets `hideWhenEmpty`, else `undefined`. */
function hideableThreadOf(component: Component, app: App): HideableThread | undefined {
  if (component.type !== 'comments') return undefined
  const keyOf = threadKeyOf(component)
  if (keyOf('hideWhenEmpty') !== true || keyOf('display') === 'count') return undefined
  return boundThreadOf(component, app)
}

/** The table a `comments` component (either display, bound to a record or not) draws from. */
function commentsTableOf(component: Component, app: App): Table | undefined {
  if (component.type !== 'comments') return undefined
  const name = stringOf(threadKeyOf(component)('table'))
  return app.tables?.find((t) => t.name === name)
}

/**
 * A `comments` component as this reader is drawn it: nothing when she is
 * outside its table's comment readers (no thread, no count, not a zero), else
 * the component stamped with whether she may write (`canComment`).
 */
function withReaderRights(node: Component, ctx: EmptyThreadContext): Component | undefined {
  const table = commentsTableOf(node, ctx.app)
  if (table === undefined) return node
  const rights = commentRightsOf(table, ctx.app, ctx.session)
  if (!rights.canReadComments) return undefined
  const props = componentFields(node.props ?? {})
  return rewriteComponent(node, {
    props: { ...props, [COMMENT_RIGHTS_KEY]: { canComment: rights.canComment } },
  })
}

/**
 * Whether a signed-out reader is served the thread at all. In an app with
 * `auth`, the comments API answers her a thread only on a table with guest
 * comments; anywhere else her thread is empty whatever the record holds.
 */
const anonymousReadsThread = (table: Table, app: App): boolean =>
  servesNoAuthVisitor(app) || takesGuestComments(table)

/** `true` when the thread is empty for this reader and she cannot start it. */
async function drawsNothing(thread: HideableThread, ctx: EmptyThreadContext): Promise<boolean> {
  const read = ctx.db.readCommentSummaries
  if (read === undefined || commentRightsOf(thread.table, ctx.app, ctx.session).canComment)
    return false
  if (ctx.session === undefined && !anonymousReadsThread(thread.table, ctx.app)) return true
  const summaries = await read(thread.table, [thread.recordId])
  return (summaries.get(thread.recordId)?.count ?? 0) === 0
}

async function withoutEmptyThreads(
  components: readonly ComponentEntry[],
  ctx: EmptyThreadContext
): Promise<readonly ComponentEntry[]> {
  const kept = await Promise.all(
    components.map(async (item): Promise<ComponentEntry | undefined> => {
      if (typeof item === 'string' || 'component' in item || '$ref' in item) return item
      const node = withReaderRights(entryAsComponent(item), ctx)
      if (node === undefined) return undefined
      const thread = hideableThreadOf(node, ctx.app)
      if (thread !== undefined && (await drawsNothing(thread, ctx))) return undefined
      if (!node.children || node.children.length === 0) return node
      return rewriteComponent(node, { children: await withoutEmptyThreads(node.children, ctx) })
    })
  )
  return kept.filter((item) => item !== undefined)
}

/** True when the tree holds a `comments` component: the pass's only trigger. */
const asksToHide = (components: readonly unknown[]): boolean =>
  JSON.stringify(components).includes('"type":"comments"')

/**
 * The page less each `hideWhenEmpty` thread that is empty for a reader who
 * cannot comment, and less each thread of a table whose comment readers
 * (`permissions.readComments`) leave this reader out. A page with no such thread — or no page (a 404, a refused
 * reader) — is returned as it came, unread.
 */
export async function withoutEmptyCommentThreads<T extends Page | object | undefined>(
  resolved: T,
  ctx: EmptyThreadContext
): Promise<T> {
  if (resolved === undefined || 'unauthorized' in resolved) return resolved
  const page = resolved as Page
  const { components } = page
  if (components === undefined || !asksToHide(components)) return resolved
  const shown = await withoutEmptyThreads(components, ctx)
  return { ...page, components: shown as Page['components'] } as T
}
