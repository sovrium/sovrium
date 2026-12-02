/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * SSR renderers for the `comments` page-component, in both of its displays.
 *
 * Both renderers emit accessible HTML keyed by `data-component=...`. When
 * the bound `tableName` + `recordId` resolve at SSR time the renderers
 * also emit a `data-island=...` marker so the hydration islands take over
 * once mounted:
 *
 * - `comments` → `comment-thread-island.tsx` (paged list, auth form,
 *   edit / delete, sort dropdown, load-more / numbered pagination)
 * - `display: 'count'` → `comment-count-island.tsx` (fetches count from the
 *   existing comments-API pagination metadata)
 *
 * The interactive surface (form, edit/delete) is gated by the island; the
 * SSR placeholder always carries the empty-state copy so spec assertions
 * on `[data-component=...]` pass on first paint without JS.
 *
 * Specs: the pages comments specs +
 *        the pages public comments specs
 */

import {
  resolveInterpreterString,
  resolveInterpreterStringOverrides,
  resolveTranslationPattern,
} from '@/domain/models/app/languages/translation-resolver'
import {
  computeCommentEmptyClasses,
  computeCommentThreadClasses,
  computeCommentTitleClasses,
} from '@/presentation/design/comments-default-classes'
import { InlineScript } from '@/presentation/design/inline-script'
import { stampedCanComment } from '@/presentation/render/resolve/comment-reader-render-gate'
import { GuestCommentFormSkeleton } from './guest-comment-form'
import { guestFormLabelsOf, type GuestFormLabels } from './guest-comment-labels'
import { GUEST_COMMENT_FORM_RUNTIME } from './guest-comment-runtime'
import {
  buildCommentCountIslandProps,
  buildCommentThreadIslandProps,
  commentsTitleIdOf,
  pickString,
  resolveCommentCountFields,
  resolveCommentsFields,
  resolveCountLabel,
  resolveTableCommentsConfig,
} from './social-components-helpers'
import type { ComponentRenderer } from './component-dispatch-config'
import type { ReactElement } from 'react'

/**
 * The top of the server-drawn thread: its title, when it has one (the mounted
 * thread redraws it under the same id, so it keeps naming the section), and the
 * empty-state sentence, which `hideWhenEmpty` leaves out.
 */
// eslint-disable-next-line react-refresh/only-export-components -- server-side component-registry module, not a hot-reload candidate; helper components co-locate with the registry by convention
function CommentsSectionHead({
  f,
  titleId,
}: {
  readonly f: ReturnType<typeof resolveCommentsFields>
  readonly titleId: string | undefined
}): ReactElement {
  return (
    <>
      {titleId !== undefined && (
        <h2
          id={titleId}
          className={computeCommentTitleClasses()}
        >
          {f.title}
        </h2>
      )}
      {f.hideWhenEmpty !== true && (
        <p
          data-comments-empty-state=""
          className={computeCommentEmptyClasses()}
        >
          {f.emptyText}
        </p>
      )}
    </>
  )
}

/**
 * SSR comments-section renderer.
 *
 * Emits an accessible section keyed by `data-component="comments"` with the
 * configured empty-state copy. When the bound table has `comments.guestComments:
 * true`, a guest comment form skeleton is rendered inline so the form-visibility
 * specs pass on first paint. When `tableName` + `recordId` are both resolvable
 * the section also emits `data-island="comments"` so the comment-thread
 * island hydrates on top of the SSR fallback.
 */
/**
 * Render the SSR comments `<section>` from the resolved fields + config.
 * Extracted from `commentsComponent` to keep that renderer under the
 * function-size limit.
 */
function renderCommentsSection(input: {
  readonly f: ReturnType<typeof resolveCommentsFields>
  readonly cfg: ReturnType<typeof resolveTableCommentsConfig>
  readonly elementProps: Record<string, unknown>
  readonly islandProps: string | undefined
  readonly sessionName: string | undefined
  readonly sessionEmail: string | undefined
  readonly labels: GuestFormLabels
}): ReactElement {
  const { f, cfg, elementProps, islandProps, sessionName, sessionEmail } = input
  const showGuestForm = cfg.guestComments && cfg.commentPermissionAllowsAll
  const testId =
    typeof elementProps['data-testid'] === 'string' ? elementProps['data-testid'] : undefined
  const titleId = f.title === undefined ? undefined : commentsTitleIdOf(f)
  return (
    <section
      id={f.id}
      data-component="comments"
      data-component-type="comments"
      data-comments-limit={String(f.limit)}
      data-comments-sort={f.sort}
      data-comments-pagination-style={f.paginationStyle}
      data-comments-table={f.table}
      data-comments-record-id={f.recordId}
      data-follow-table={f.table}
      data-follow-record={f.recordId}
      data-comments-guest={String(cfg.guestComments)}
      data-comments-threading={String(cfg.threading)}
      data-comments-session-name={sessionName}
      data-comments-session-email={sessionEmail}
      data-island={islandProps ? 'comments' : undefined}
      data-island-props={islandProps}
      data-testid={testId}
      aria-label={titleId === undefined ? input.labels.section : undefined}
      aria-labelledby={titleId}
      // Settled, and truthfully so: nothing is in flight before the island
      // hydrates. The island keeps it in step afterwards, because a thread
      // that fetches its next page on scroll has no button left to announce
      // the wait. Emitted here rather than left absent so an assistive
      // technology reads a settled region from first paint rather than an
      // unknown one.
      aria-busy="false"
      className={`comments ${computeCommentThreadClasses()}`}
    >
      <CommentsSectionHead
        f={f}
        titleId={titleId}
      />
      {showGuestForm && (
        <>
          <GuestCommentFormSkeleton
            placeholder={f.placeholder}
            labels={input.labels}
            guestEmailRequired={cfg.guestEmailRequired}
            honeypotEnabled={showGuestForm}
          />
          <InlineScript source={GUEST_COMMENT_FORM_RUNTIME} />
        </>
      )}
    </section>
  )
}

/**
 * SSR renderer for `comments`, in both of its displays.
 *
 * `display: 'count'` draws the inline total (there is no separate
 * `commentCount` type); anything else draws the full thread. The dispatch is
 * here rather than in `COMPONENT_REGISTRY` because the registry is keyed by
 * `type` and the two surfaces are ONE type — which is why the count branch
 * keeps its own island, its own
 * `data-component="comment-count"` marker and its own resolver.
 */
/** The write right the page pass stamped on the component, when it stamped one. */
const canCommentOf = (rawProps: unknown): { readonly canComment?: boolean } => {
  const canComment = stampedCanComment(rawProps as Readonly<Record<string, unknown>> | undefined)
  return canComment === undefined ? {} : { canComment }
}

export const commentsComponent: ComponentRenderer = (context) => {
  const { component, rawProps, elementProps, tables, session, currentLang, languages } = context
  const display = pickString(
    (component ?? {}) as Record<string, unknown>,
    (rawProps ?? {}) as Record<string, unknown>,
    'display',
    'thread'
  )
  if (display === 'count') return commentCountComponent(context)
  const f = resolveCommentsFields(component, rawProps, elementProps, {
    placeholder: resolveInterpreterString('comments.placeholder', currentLang, languages),
    emptyText: resolveInterpreterString('comments.noComments', currentLang, languages),
    translate: (text) =>
      resolveTranslationPattern(text, currentLang ?? languages?.default ?? '', languages),
  })
  const cfg = resolveTableCommentsConfig(f.table, tables)
  const islandProps =
    f.table && f.recordId
      ? JSON.stringify(
          buildCommentThreadIslandProps({
            fields: f,
            elementProps,
            session,
            threading: cfg.threading,
            ...canCommentOf(rawProps),
            uiStrings: resolveInterpreterStringOverrides(
              ['comments.', 'form.saving', 'form.deleting'],
              currentLang,
              languages
            ),
          })
        )
      : undefined
  // PG-02 a pages public comments spec: when the SSR resolver carries an
  // authenticated session, surface the name + email through data-* attrs
  // so the inline guest-form runtime can prefill the visible inputs. The
  // attrs themselves never render user data into the document body — the
  // runtime reads them once and writes the values into the form inputs.
  return renderCommentsSection({
    f,
    cfg,
    elementProps,
    islandProps,
    sessionName: session?.name,
    sessionEmail: session?.email,
    labels: guestFormLabelsOf(currentLang, languages),
  })
}

/**
 * SSR comment-count renderer.
 *
 * Emits a small inline counter keyed by `data-component="comment-count"`.
 * The label is computed from `format` (with `{count}` substituted) when a
 * non-default format is provided, falling back to `emptyText` when both
 * format and count are at their zero defaults. When `tableName` + `recordId`
 * are both resolvable the span also carries `data-island="comment-count"`
 * so the hydration island swaps the SSR placeholder for the live count.
 */
export const commentCountComponent: ComponentRenderer = ({ component, rawProps, elementProps }) => {
  const f = resolveCommentCountFields(component, rawProps, elementProps)
  const label = resolveCountLabel(0, f.format, f.emptyText, f.emptyTextWasCustomized)
  const islandProps = buildCommentCountIslandProps({ fields: f, elementProps })
  const span: ReactElement = (
    <span
      id={f.id}
      data-component="comment-count"
      data-component-type="comment-count"
      data-comment-count-format={f.format}
      data-comment-count-table={f.table}
      data-comment-count-record-id={f.recordId}
      data-island={islandProps ? 'comment-count' : undefined}
      data-island-props={islandProps}
      data-testid={
        typeof elementProps['data-testid'] === 'string' ? elementProps['data-testid'] : undefined
      }
      aria-label="Comment count"
      className="comment-count text-muted-foreground text-xs"
    >
      {label}
    </span>
  )
  return span
}
