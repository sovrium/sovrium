/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Schema } from 'effect'
import { coreFields } from '../modules/core'
import { i18nFields } from '../modules/i18n'
import { visibilityFields } from '../modules/visibility'

/**
 * Comments page-component
 *
 * Renders the record comments section on a (typically collection-bound) page.
 *
 * Reuses the existing Record Comments API
 * (`/api/tables/:tableId/records/:recordId/comments`). When placed on a
 * collection page, the bound `table` and `$record.id` resolve automatically;
 * `props.table` overrides the collection's table.
 *
 * Source: docs/user-stories/as-developer/pages/social/comments.md
 * Specs: the pages comments specs
 */
export const CommentsTypeLiteral = Schema.Literal('comments')

/**
 * `loadMore` names the CONCERN, not a control — the same way
 * `listDisplay.loadMore: 'infinite' | 'button'` reads it next door. Under it
 * the next page is fetched as the reader reaches the end of the thread, with
 * nothing to press; `numbered` draws page numbers instead. The two literals
 * are unchanged, so an existing config keeps decoding.
 */
const PaginationStyleSchema = Schema.Literals(['loadMore', 'numbered']).annotate({
  description:
    "Pagination style: 'loadMore' (default, the next page is fetched as the reader reaches the end of the thread) or 'numbered'",
})

const SortOrderSchema = Schema.Literals(['newest', 'oldest']).annotate({
  description: "Sort order: 'newest' (default) or 'oldest'",
})

/**
 * Which comments surface to draw: the full thread, or the inline total.
 *
 * `count` is the inline comment total; there is no separate count component type.
 */
const CommentsDisplaySchema = Schema.Literals(['thread', 'count']).annotate({
  description:
    "Which surface to draw: 'thread' (default, the full section) or 'count' (an inline total)",
})

/** A count's wording as one string, applied as written for every number. */
const CountFormatTextSchema = Schema.String.annotate({
  description:
    'Count wording with a {count} placeholder, applied as written for every number, e.g. "{count} replies"',
})

/** One plural form of a count's wording. */
const pluralFormWording = (form: string) =>
  Schema.optional(
    Schema.String.annotate({
      description: `Wording for a number in the page language's "${form}" plural form, with a {count} placeholder; absent, "other" is used`,
    })
  )

/**
 * A count's wording per plural form of the page language. `other` is required
 * and covers every form the map leaves out; the forms are the ones
 * `Intl.PluralRules` names, so a language with more than two is covered too.
 */
const CountFormatFormsSchema = Schema.Struct({
  zero: pluralFormWording('zero'),
  one: pluralFormWording('one'),
  two: pluralFormWording('two'),
  few: pluralFormWording('few'),
  many: pluralFormWording('many'),
  other: Schema.String.annotate({
    description:
      'Wording for every number no other form covers, with a {count} placeholder, e.g. "{count} replies"',
  }),
}).annotate({
  description:
    'Count wording per plural form of the page language, e.g. { one: "{count} reply", other: "{count} replies" }; the page language\'s plural rule picks the form for each number, and "other" covers any form left out',
})

export const commentsFields = {
  ...coreFields,
  ...visibilityFields,
  ...i18nFields,
  /** Table whose records the comments belong to. Optional on collection pages (auto-resolved). */
  table: Schema.optional(
    Schema.String.annotate({
      description: 'Table whose records the comments belong to (auto-resolved on collection pages)',
    })
  ),
  /** Optional explicit record id (overrides `$record.id`). */
  recordId: Schema.optional(
    Schema.String.annotate({
      description:
        'Record id whose comments to display (auto-resolved to $record.id by default). A $record.* reference resolves against the page record, in both displays.',
    })
  ),
  /** Comments per page (default: 20). */
  limit: Schema.optional(
    Schema.Finite.annotate({
      description: 'How many comments to load per page (default: 20)',
    })
  ),
  /** Sort order. */
  sort: Schema.optional(SortOrderSchema),
  /** Pagination style. */
  paginationStyle: Schema.optional(PaginationStyleSchema),
  /**
   * Empty-state copy.
   *
   * ONE key, TWO defaults, because the two displays say different things when
   * there is nothing: a thread says "No comments yet", a counter says
   * "0 comments". The resolver for each display supplies its own default, so an
   * author who sets this gets it verbatim in either mode and an author who does
   * not gets the sentence that belongs to the mode they chose.
   */
  emptyText: Schema.optional(
    Schema.String.annotate({
      description:
        'Message displayed when there are no comments (default: "No comments yet" for display: thread; for display: count, the count\'s own words for zero, "0 comments" in English)',
    })
  ),
  /**
   * The words inside the empty comment box.
   *
   * Written beside `type` like every other key of this component; the same key
   * under `props` keeps working, and the key beside `type` wins when both are
   * set. Goes through the page's translations like `emptyText`.
   */
  placeholder: Schema.optional(
    Schema.String.annotate({
      description:
        'Words shown inside the empty comment box (default: "Write a comment..." in the page language). Accepts a $t: key. Read under display: thread; ignored under display: count.',
      examples: ['Share your thoughts...', '$t:comments.placeholder'],
    })
  ),
  /**
   * The thread's own heading.
   *
   * Without it a page that wants a "Discussion" heading above its thread
   * writes a sibling `text` component, which sits outside the section: the
   * landmark stays named by the generic label, and the heading is painted
   * even when the section beneath it is hidden. With it the heading belongs
   * to the section and names it. Read only under `display: thread`.
   */
  title: Schema.optional(
    Schema.String.annotate({
      description:
        'Heading drawn at the top of the thread, inside its section, which it also names for assistive technology. Accepts a $t: key. Read under display: thread; ignored under display: count.',
      examples: ['Discussion', '$t:comments.title'],
    })
  ),
  /**
   * Draw nothing while the thread is empty, for a reader who cannot add to it.
   *
   * The same key, with the same meaning, as `listDisplay.hideWhenEmpty` on a
   * list. An empty thread shown to a reader who cannot post only says "No
   * comments yet" to someone who can do nothing about it; with this key on, the
   * section (and its `title`) is not drawn for that reader. A reader who may
   * comment still gets the composer, without the empty-state sentence above
   * it. A thread with comments draws them as usual.
   */
  hideWhenEmpty: Schema.optional(
    Schema.Boolean.annotate({
      description:
        'If true, a thread with no comment draws nothing for a reader who cannot comment: no section, no title, no empty-state text. A reader who can comment gets the composer without the empty-state text, and a thread with comments draws as usual (default: false, which shows the empty state). Read under display: thread; ignored under display: count.',
      defaultNote: 'false',
    })
  ),
  /**
   * Which of the two surfaces to draw. Default `thread`.
   *
   * `thread` is the full section — the list, its pagination and its composer.
   * `count` is the lightweight companion: one inline span holding a formatted
   * total.
   *
   * They are one type because they are one feature read at two sizes, and they
   * already shared every binding key that matters (`table`, `recordId`,
   * `emptyText`) plus the whole record-resolution path. Two type names meant
   * two kit entries, two published sections, and an author choosing between
   * them before knowing they were the same thing.
   */
  display: Schema.optional(CommentsDisplaySchema),
  /**
   * Count format, with an optional `{count}` placeholder. Default: the page
   * language's words for the count, its plural rule choosing the singular for
   * one ("1 comment", "2 comments").
   *
   * Two shapes. A string is applied as written for every number. A map of plural
   * forms (`{ one, other }`, plus `zero`, `two`, `few`, `many` for a language that
   * has them) lets the page language's plural rule pick the author's form for each
   * number, the way it picks the default words: the same shape as the engine's own
   * words, rather than a second key whose meaning would depend on the first.
   *
   * Read only under `display: count` — a thread has no single number to format.
   * Left inert rather than refused on a thread, matching how `limit`, `sort`
   * and `paginationStyle` are inert under `display: count`: the union of both
   * shapes is one open struct, and refusing per-display would need a
   * per-branch refinement hook `buildComponentUnion` does not have.
   */
  format: Schema.optional(
    Schema.Union([CountFormatTextSchema, CountFormatFormsSchema]).annotate({
      description:
        "Count wording, read under display: count: a string with a {count} placeholder applied as written for every number, or a map of the page language's plural forms ({ one, other }, plus zero, two, few, many) whose form the plural rule picks for each number (default: the page language's words for the count, singular for one)",
    })
  ),
} as const
