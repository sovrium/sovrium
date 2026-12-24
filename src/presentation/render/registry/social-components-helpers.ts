/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Helpers for `social-components.tsx` (the SSR renderers for `comments` and
 * `comments` page component, both displays). Extracted to keep the main file under the
 * `max-lines: 300` cap imposed by `[internal ref]`.
 */

import type { SessionInfo } from '@/domain/models/app/auth/session-info'
import type { CountFormatForms } from '@/domain/models/app/pages/comment-count-label-service'
import type { ComponentOfType } from '@/domain/models/app/pages/components'
import type { Tables } from '@/domain/models/app/tables'
import type { CommentGuestFieldsWords } from '@/presentation/design/comment-guest-fields'

/** A string option: the component's own value first, then the raw prop's. */
export const stringOption = (own: unknown, prop: unknown): string | undefined =>
  typeof own === 'string' ? own : typeof prop === 'string' ? prop : undefined

/** {@link stringOption}, or `fallback` when neither names one. */
const stringOr = (own: unknown, prop: unknown, fallback: string): string =>
  stringOption(own, prop) ?? fallback

/** A number option: the component's own value first, then the raw prop's, else `fallback`. */
const numberOr = (own: unknown, prop: unknown, fallback: number): number =>
  typeof own === 'number' ? own : typeof prop === 'number' ? prop : fallback

export interface CommentsFields {
  readonly id: string | undefined
  readonly limit: number
  readonly sort: string
  readonly paginationStyle: string
  readonly emptyText: string
  readonly placeholder: string
  readonly table: string | undefined
  readonly recordId: string | undefined
  /** The thread's own heading, translated; absent when the author set none. */
  readonly title?: string | undefined
  /** `hideWhenEmpty`: an empty thread draws no empty-state sentence. */
  readonly hideWhenEmpty?: boolean
}

/**
 * The page-language defaults of a thread's composer and empty state, and the
 * translator its authored `placeholder` / `emptyText` go through (a `$t:` key
 * resolves there, like any other component field's).
 */
export interface CommentsTextDefaults {
  readonly placeholder?: string
  readonly emptyText?: string
  readonly translate?: (text: string) => string
}

export function resolveCommentsFields(
  component: ComponentOfType<'comments'> | undefined,
  rawProps: Record<string, unknown> | undefined,
  elementProps: Record<string, unknown>,
  defaults: CommentsTextDefaults = {}
): CommentsFields {
  const props = rawProps ?? {}
  const own: Partial<ComponentOfType<'comments'>> = component ?? {}
  // Not a key the `comments` schema declares; read as before, untyped.
  const ownPlaceholder = 'placeholder' in own ? own.placeholder : undefined
  const translate = defaults.translate ?? ((text: string) => text)
  return {
    id: typeof elementProps.id === 'string' ? elementProps.id : undefined,
    limit: numberOr(own.limit, props['limit'], 20),
    sort: stringOr(own.sort, props['sort'], 'newest'),
    paginationStyle: stringOr(own.paginationStyle, props['paginationStyle'], 'loadMore'),
    emptyText: translate(
      stringOr(own.emptyText, props['emptyText'], defaults.emptyText ?? 'No comments yet')
    ),
    placeholder: translate(
      stringOr(ownPlaceholder, props['placeholder'], defaults.placeholder ?? 'Write a comment...')
    ),
    table: stringOption(own.table, props['table']),
    recordId: stringOption(own.recordId, props['recordId']),
    title: titleOf(stringOption(own.title, props['title']), translate),
    hideWhenEmpty: (own.hideWhenEmpty ?? props['hideWhenEmpty']) === true,
  }
}

const titleOf = (title: string | undefined, translate: (text: string) => string) =>
  title === undefined || title === '' ? undefined : translate(title)

/**
 * The id of a titled thread's heading, which names its section. Derived from
 * the author's `id` when there is one, else from the record the thread is bound
 * to, so the server-drawn heading and the mounted thread's carry the same id.
 */
export const commentsTitleIdOf = (f: CommentsFields): string =>
  `${f.id ?? `comments-${f.table ?? 'thread'}-${f.recordId ?? 'unbound'}`}-title`.replace(
    /\s+/g,
    '-'
  )

/**
 * Resolve table-level comments config (PG-01/PG-02).
 */
export interface ResolvedCommentsConfig {
  readonly guestComments: boolean
  readonly guestEmailRequired: boolean
  readonly threading: boolean
}

export function resolveTableCommentsConfig(
  tableName: string | undefined,
  tables: Tables | undefined
): ResolvedCommentsConfig {
  if (!tableName || !tables) {
    return {
      guestComments: false,
      guestEmailRequired: true,
      threading: false,
    }
  }
  const table = tables.find((t) => t.name === tableName)
  if (!table) {
    return {
      guestComments: false,
      guestEmailRequired: true,
      threading: false,
    }
  }
  const cfg = (table.comments ?? {}) as {
    guestComments?: boolean
    guestEmailRequired?: boolean
    threading?: boolean
  }
  return {
    guestComments: cfg.guestComments === true,
    guestEmailRequired: cfg.guestEmailRequired !== false,
    threading: cfg.threading === true,
  }
}

/** The count's default words in the page language, one per plural category it uses. */
export interface CommentCountWords {
  readonly one: string
  readonly other: string
  /** The page language's BCP 47 locale, whose plural rule picks between them. */
  readonly locale: string | undefined
}

export interface CommentCountFields {
  readonly id: string | undefined
  /** The author's own `format` (a string, or one wording per plural form); absent, the page language's words. */
  readonly format: string | CountFormatForms | undefined
  /** The author's own `emptyText`; absent, zero reads like any other number. */
  readonly emptyText: string | undefined
  readonly words: CommentCountWords
  readonly table: string | undefined
  readonly recordId: string | undefined
}

/** A forms map as a `format` in `props` carries it: an object naming its `other` wording. */
const isCountFormatForms = (value: unknown): value is CountFormatForms =>
  typeof value === 'object' && value !== null && 'other' in value && typeof value.other === 'string'

/** A count's `format` from the component's own key, else from `props`. */
const countFormatOption = (
  own: string | CountFormatForms | undefined,
  prop: unknown
): string | CountFormatForms | undefined =>
  own ?? (typeof prop === 'string' || isCountFormatForms(prop) ? prop : undefined)

export function resolveCommentCountFields(
  component: ComponentOfType<'comments'> | undefined,
  rawProps: Record<string, unknown> | undefined,
  elementProps: Record<string, unknown>,
  words: CommentCountWords
): CommentCountFields {
  const props = rawProps ?? {}
  const own: Partial<ComponentOfType<'comments'>> = component ?? {}
  return {
    id: typeof elementProps.id === 'string' ? elementProps.id : undefined,
    format: countFormatOption(own.format, props['format']),
    emptyText: stringOption(own.emptyText, props['emptyText']),
    words,
    table: stringOption(own.table, props['table']),
    recordId: stringOption(own.recordId, props['recordId']),
  }
}

/**
 * The count's label, by the one rule the comment-count island applies to the
 * live number (`commentCountLabel`).
 */
export { commentCountLabel as resolveCountLabel } from '@/domain/models/app/pages/comment-count-label-service'

/**
 * Build the JSON-serialized props payload consumed by the comment-thread
 * hydration island (`src/presentation/islands/comment-thread-island.tsx`).
 *
 * `paginationStyle` is normalized: schema authors use `'numbered'`
 * interchangeably with the internal variant; `'loadMore'` is the documented
 * default.
 *
 * When a `session` is forwarded by the SSR pipeline, `currentUserId` and `currentUserIsAdmin` are
 * surfaced so the hydrated island can render the authenticated comment form,
 * per-comment edit/delete affordances for the author, and the admin
 * delete-any override. Anonymous requests omit both — the island then
 * renders the sign-in link and read-only comment list.
 */
/**
 * Read a `data-testid` string from raw element props, or `undefined` when
 * it is absent / non-string. Shared by the thread + count island builders.
 */
function readTestId(elementProps: Record<string, unknown>): string | undefined {
  return typeof elementProps['data-testid'] === 'string' ? elementProps['data-testid'] : undefined
}

/**
 * `true` when the session carries the unrestricted flag — that grants the
 * delete-any override on the hydrated comment island.
 *
 * `isUnrestricted` is the canonical admin-equivalence flag, stamped at
 * session-establish time by `buildGetSession` via `isAdminEquivalent` (WI-5).
 * It already accounts for custom highest-`level` roles (cloud `operator`,
 * partner `engineer`) as well as built-in `admin`, so a literal `role ===
 * 'admin'` fallback here would be both redundant and a hardcode that misses
 * those custom superuser roles.
 */
function sessionIsAdmin(session: SessionInfo | undefined): boolean {
  return session?.isUnrestricted === true
}

/** A titled thread's heading, and `hideWhenEmpty`'s silent empty state, for the island. */
const titleAndEmptyStateProps = (fields: CommentsFields): Record<string, unknown> => ({
  ...(fields.title !== undefined
    ? { title: fields.title, titleId: commentsTitleIdOf(fields) }
    : {}),
  ...(fields.hideWhenEmpty === true ? { hideEmptyText: true } : {}),
})

export function buildCommentThreadIslandProps(input: {
  readonly fields: CommentsFields
  readonly elementProps: Record<string, unknown>
  readonly session?: SessionInfo
  readonly threading?: boolean
  /** The thread's interface strings that differ from English, if any. */
  readonly uiStrings?: Readonly<Record<string, string>>
  /**
   * Whether the reader may write in the thread, as the server judged it
   * (`commentRightsOf`): the island draws its comment box and Reply only then.
   */
  readonly canComment?: boolean
  /** The sign-in link a signed-out reader is offered: the app's sign-in page, and back. */
  readonly signIn?: CommentSignInLink
  /** The guest form a signed-out reader keeps, on a table that takes guest comments. */
  readonly guestForm?: GuestCommentForm
  /** The app's name (`$app.label`), which a comment the app wrote is signed with. */
  readonly appName?: string
}): Record<string, unknown> {
  const { fields, elementProps, session, threading, uiStrings, canComment } = input
  const sort = fields.sort === 'oldest' ? 'oldest' : 'newest'
  const paginationStyle = fields.paginationStyle === 'numbered' ? 'numbered' : 'loadMore'
  return {
    tableName: fields.table,
    recordId: fields.recordId,
    limit: fields.limit,
    sort,
    paginationStyle,
    placeholder: fields.placeholder,
    emptyText: fields.emptyText,
    'data-testid': readTestId(elementProps),
    ...titleAndEmptyStateProps(fields),
    ...(session?.userId !== undefined ? { currentUserId: session.userId } : {}),
    ...(sessionIsAdmin(session) ? { currentUserIsAdmin: true } : {}),
    ...(threading === true ? { threading: true } : {}),
    ...(uiStrings !== undefined ? { uiStrings } : {}),
    ...writeAndRefreshProps(canComment),
    ...setOnly({ signIn: input.signIn, guestForm: input.guestForm, appName: input.appName }),
  }
}

/** The entries of `values` that are set. */
const setOnly = (values: Readonly<Record<string, unknown>>): Record<string, unknown> =>
  Object.fromEntries(Object.entries(values).filter(([, value]) => value !== undefined))

/** The hydrated thread's guest form: its words in the page language, and whether email is asked. */
export type GuestCommentForm = CommentGuestFieldsWords & {
  readonly submit: string
  /** A post the server did not take, and a comment it keeps for review, in the page language. */
  readonly failed: string
  readonly pending: string
}

/** The thread's sign-in link: where it leads, and its words in the page language. */
export interface CommentSignInLink {
  readonly href: string
  readonly label: string
}

/** Whether the reader may write in the thread, only when set. */
const writeAndRefreshProps = (canComment: boolean | undefined): Record<string, unknown> =>
  canComment === undefined ? {} : { canComment }

/**
 * Build the JSON-serialized props payload consumed by the comment-count
 * hydration island. Returns `undefined` when `tableName` / `recordId` is
 * missing — the island can't fetch a count without both, so we keep the
 * SSR fallback label visible without mounting React.
 */
export function buildCommentCountIslandProps(input: {
  readonly fields: CommentCountFields
  readonly elementProps: Record<string, unknown>
  /** The total the server drew, which the island starts from; absent, it reads it. */
  readonly count?: number | undefined
}): string | undefined {
  const { fields, elementProps } = input
  if (!fields.table || !fields.recordId) return undefined
  return JSON.stringify({
    tableName: fields.table,
    recordId: fields.recordId,
    count: input.count,
    format: fields.format,
    emptyText: fields.emptyText,
    words: fields.words,
    'data-testid': readTestId(elementProps),
  })
}
