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
import { computeInputDefaultClasses } from '@/presentation/design/input-default-classes'
import { pageLocaleOf } from '@/presentation/render/i18n/page-locale'
import { stampedCommentCount } from '@/presentation/render/resolve/comment-count-draw'
import {
  stampedAppName,
  stampedCanComment,
  stampedGuestForm,
  stampedSignInHref,
} from '@/presentation/render/resolve/comment-reader-render-gate'
import { ThreadAttachControl } from './comment-attach-control'
import { CommentToolbar } from './comment-toolbar'
import { GuestCommentFormSkeleton } from './guest-comment-form'
import { guestFormLabelsOf, type GuestFormLabels } from './guest-comment-labels'
import { GUEST_COMMENT_FORM_RUNTIME } from './guest-comment-runtime'
import { mergePrestyle } from './interactive-prestyle-builders'
import { hostClassName } from './island-host-attributes'
import {
  buildCommentCountIslandProps,
  buildCommentThreadIslandProps,
  commentsTitleIdOf,
  resolveCommentCountFields,
  resolveCommentsFields,
  stringOption,
  resolveCountLabel,
  resolveTableCommentsConfig,
  type CommentSignInLink,
  type GuestCommentForm,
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
 * configured empty-state copy. Where the reader's comment rights say so
 * (`stampedGuestForm`), the guest comment form is drawn inline from the first
 * paint. When `tableName` + `recordId` are both resolvable
 * the section also emits `data-island="comments"` so the comment-thread
 * island hydrates on top of the SSR fallback.
 */
function renderCommentsSection(input: {
  readonly f: ReturnType<typeof resolveCommentsFields>
  readonly cfg: ReturnType<typeof resolveTableCommentsConfig>
  readonly elementProps: Record<string, unknown>
  readonly islandProps: string | undefined
  readonly sessionName: string | undefined
  readonly sessionEmail: string | undefined
  readonly labels: GuestFormLabels
  /** The page pass's answer: this reader is drawn the guest form (`drawsGuestForm`). */
  readonly showGuestForm: boolean
}): ReactElement {
  const { f, cfg, elementProps, islandProps, sessionName, sessionEmail, showGuestForm } = input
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
      className={mergePrestyle(
        `comments ${computeCommentThreadClasses()}`,
        hostClassName(elementProps)
      )}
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
/**
 * The write right and the sign-in link the page pass stamped on the component,
 * when it stamped them; the link's words are the page language's.
 */
const threadRightsOf = (
  rawProps: unknown,
  signInLabel: string
): {
  readonly canComment?: boolean
  readonly signIn?: CommentSignInLink
  readonly appName?: string
} => {
  const props = rawProps as Readonly<Record<string, unknown>> | undefined
  const canComment = stampedCanComment(props)
  const href = stampedSignInHref(props)
  const appName = stampedAppName(props)
  return {
    ...(canComment === undefined ? {} : { canComment }),
    ...(appName === undefined ? {} : { appName }),
    ...(href === undefined ? {} : { signIn: { href, label: signInLabel } }),
  }
}

/** The guest form a signed-out reader keeps once the thread hydrates, where she is drawn one. */
const guestFormOf = (
  cfg: ReturnType<typeof resolveTableCommentsConfig>,
  session: unknown,
  labels: GuestFormLabels,
  showGuestForm: boolean
): { readonly guestForm?: GuestCommentForm } =>
  session === undefined && showGuestForm
    ? {
        guestForm: {
          name: labels.name,
          email: labels.email,
          comment: labels.comment,
          submit: labels.submit,
          failed: labels.submitFailed,
          pending: labels.pending,
          emailRequired: cfg.guestEmailRequired,
          inputClass: computeInputDefaultClasses(),
        },
      }
    : {}

/**
 * Whether the reader writes in the thread: one that mounts, not refused the
 * comment right, and either signed in or a guest the table takes comments from
 * (`guest`: the rule that draws her the guest form).
 */
const mayWrite = (
  islandProps: string | undefined,
  writer: { readonly userId: string | undefined; readonly guest: boolean },
  rawProps: unknown
): boolean =>
  islandProps !== undefined &&
  (writer.userId !== undefined || writer.guest) &&
  stampedCanComment(rawProps as Readonly<Record<string, unknown>> | undefined) !== false

/**
 * The thread, and after it the formatting toolbar for a reader who may write
 * (the rule that draws the box, a guest's included), from the first paint;
 * beside the thread, since its island's mount replaces what is drawn inside it.
 */
const withToolbar = (
  section: ReactElement,
  input: {
    readonly writes: boolean
    readonly word: (key: string) => string
    /** The file input, drawn for a signed-in writer (a guest attaches nothing). */
    readonly attach: ReactElement
  }
): ReactElement =>
  input.writes ? (
    <>
      {section}
      <CommentToolbar
        words={Object.fromEntries(
          ['formatting', 'bold', 'italic', 'link', 'bulletedList', 'numberedList'].map((key) => [
            key,
            input.word(key),
          ])
        )}
      />
      {input.attach}
    </>
  ) : (
    section
  )

export const commentsComponent: ComponentRenderer<'comments'> = (context) => {
  const { component, rawProps, elementProps, tables, session, currentLang, languages } = context
  const display = stringOption(component?.display, rawProps?.['display']) ?? 'thread'
  if (display === 'count') return commentCountComponent(context)
  const f = resolveCommentsFields(component, rawProps, elementProps, {
    placeholder: resolveInterpreterString('comments.placeholder', currentLang, languages),
    emptyText: resolveInterpreterString('comments.noComments', currentLang, languages),
    translate: (text) =>
      resolveTranslationPattern(text, currentLang ?? languages?.default ?? '', languages),
  })
  const cfg = resolveTableCommentsConfig(f.table, tables)
  const labels = guestFormLabelsOf(currentLang, languages)
  const showGuestForm = stampedGuestForm(rawProps)
  const guest = guestFormOf(cfg, session, labels, showGuestForm)
  const islandProps =
    f.table && f.recordId
      ? JSON.stringify(
          buildCommentThreadIslandProps({
            fields: f,
            elementProps,
            session,
            threading: cfg.threading,
            ...threadRightsOf(
              rawProps,
              resolveInterpreterString('comments.signInToComment', currentLang, languages)
            ),
            ...guest,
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
  const section = renderCommentsSection({
    f,
    cfg,
    elementProps,
    islandProps,
    sessionName: session?.name,
    sessionEmail: session?.email,
    labels,
    showGuestForm,
  })
  return withToolbar(section, {
    writes: mayWrite(
      islandProps,
      { userId: session?.userId, guest: guest.guestForm !== undefined },
      rawProps
    ),
    word: (key) => resolveInterpreterString(`comments.${key}`, currentLang, languages),
    attach: (
      <ThreadAttachControl
        {...{ table: f.table, recordId: f.recordId, currentLang, languages, session }}
      />
    ),
  })
}

/**
 * SSR comment-count renderer.
 *
 * Emits a small inline counter keyed by `data-component="comment-count"`.
 * The number is the record's true total, which the page pass computed and
 * stamped (`comment-count-draw.ts`); the label is the author's `format` (with
 * `{count}` substituted) when one is set, else the page language's words for
 * the number (`resolveCountLabel`); an authored `emptyText` names zero. When
 * `tableName` + `recordId` are both resolvable the span also carries
 * `data-island="comment-count"`, and the island starts from the same number.
 */
export const commentCountComponent: ComponentRenderer<'comments'> = ({
  component,
  rawProps,
  elementProps,
  currentLang,
  languages,
}) => {
  const f = resolveCommentCountFields(component, rawProps, elementProps, {
    one: resolveInterpreterString('comments.countOne', currentLang, languages),
    other: resolveInterpreterString('comments.countOther', currentLang, languages),
    locale: pageLocaleOf(currentLang, languages),
  })
  const count = stampedCommentCount(rawProps)
  const label = resolveCountLabel(count ?? 0, f)
  const islandProps = buildCommentCountIslandProps({ fields: f, elementProps, count })
  const span: ReactElement = (
    <span
      id={f.id}
      data-component="comment-count"
      data-component-type="comment-count"
      data-comment-count-format={typeof f.format === 'string' ? f.format : undefined}
      data-comment-count-table={f.table}
      data-comment-count-record-id={f.recordId}
      data-island={islandProps ? 'comment-count' : undefined}
      data-island-props={islandProps}
      data-testid={
        typeof elementProps['data-testid'] === 'string' ? elementProps['data-testid'] : undefined
      }
      aria-label="Comment count"
      className={mergePrestyle(
        'comment-count text-muted-foreground text-xs',
        hostClassName(elementProps)
      )}
    >
      {label}
    </span>
  )
  return span
}
