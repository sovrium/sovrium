/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Schema } from 'effect'

/**
 * Auto-Approve Configuration
 *
 * Rules for automatically approving comments when moderation is enabled.
 */
const AutoApproveSchema = Schema.Struct({
  /** Auto-approve comments from authenticated users */
  authenticated: Schema.optional(
    Schema.Boolean.pipe(
      Schema.annotate({ description: 'Auto-approve comments from logged-in users' })
    )
  ),

  /** Auto-approve guests who had a prior approved comment */
  previouslyApproved: Schema.optional(
    Schema.Boolean.pipe(
      Schema.annotate({
        description: 'Auto-approve guests with a previously approved comment',
      })
    )
  ),
}).pipe(
  Schema.annotate({
    identifier: 'CommentsAutoApprove',
    title: 'Auto-Approve Rules',
    description: 'Rules for automatically approving comments when moderation is enabled',
  })
)

/**
 * Spam Protection Configuration (PG-02)
 *
 * Per-table moderation policy (link threshold, blocked words) layered on top of
 * the protection every guest thread carries: a honeypot, and at most five
 * comments per address per minute. Every check runs server-side in the
 * comment-create pipeline so a direct API call cannot bypass it.
 */
const SpamProtectionSchema = Schema.Struct({
  /** Comments containing more links than this are auto-set to status: 'pending'. */
  maxLinksBeforeModeration: Schema.optional(
    Schema.Finite.pipe(
      Schema.annotate({
        description:
          'Comments whose body contains more than N URL-like substrings are auto-set to status:"pending" (default: 2)',
      })
    )
  ),
  /** Blocked words (case-insensitive substring match) → auto status: 'rejected'. */
  blockedWords: Schema.optional(
    Schema.Array(Schema.String).pipe(
      Schema.annotate({
        description:
          'Case-insensitive substring matches against the comment body; any hit auto-sets status:"rejected"',
      })
    )
  ),
}).pipe(
  Schema.annotate({
    identifier: 'CommentsSpamProtection',
    title: 'Comment Spam Protection',
    description:
      'Per-table moderation policy (link threshold, blocked words), on top of the honeypot and the limit of five comments per address per minute every guest thread carries',
  })
)

/**
 * Moderation mode (PG-02 locked decision)
 *
 * - `'auto'` (default): comments enter status:"approved" immediately (spam guards may still flip to pending/rejected).
 * - `'manual'`: every new comment enters status:"pending" and waits for owner approval.
 * - `'auth-required'`: only authenticated users may post; comments enter status:"approved" immediately.
 */
const ModerationModeSchema = Schema.Literals(['auto', 'manual', 'auth-required']).pipe(
  Schema.annotate({
    identifier: 'CommentsModerationMode',
    title: 'Comment Moderation Mode',
    description:
      "Comment moderation policy: 'auto' (publish immediately, the default), 'manual' (hold each new comment until it is approved), 'auth-required' (publish immediately but require sign-in)",
  })
)

/**
 * Comments Configuration Schema
 *
 * Table-level configuration for the comment system.
 * Controls guest comments, threading, moderation, and spam protection.
 */
export const CommentsConfigSchema = Schema.Struct({
  /** Allow guest (unauthenticated) comments */
  guestComments: Schema.optional(
    Schema.Boolean.pipe(
      Schema.annotate({
        description: 'Allow guest comments without authentication (default: false)',
      })
    )
  ),

  /** Require email for guest comments */
  guestEmailRequired: Schema.optional(
    Schema.Boolean.pipe(
      Schema.annotate({ description: 'Require email for guest comments (default: true)' })
    )
  ),

  /** Enable single-level threading (replies) */
  threading: Schema.optional(
    Schema.Boolean.pipe(
      Schema.annotate({ description: 'Enable single-level replies (default: false)' })
    )
  ),

  /**
   * Opt-in per-user comment read/unread tracking.
   *
   * When `true`, the comment read response carries an `unreadCount` for the
   * authenticated user (comments they have not yet read; a user's own comments
   * never count), and a per-record `POST .../comments/read` endpoint marks the
   * record's comments read for that user. Read-state is per-user and isolated.
   * Powers an "unread comments" inbox (e.g. Sovrium Partner's engineer
   * dashboard). Default `false` — no read-state is written and no `unreadCount`
   * is returned, preserving the stateless behavior.
   *
   * The per-user read-state, the mark-read endpoint, and the `unreadCount`
   * projection ship together as this one opt-in capability.
   */
  readTracking: Schema.optional(
    Schema.Boolean.pipe(
      Schema.annotate({
        description:
          'Opt-in per-user comment read/unread tracking; adds unreadCount to the read response and a mark-read endpoint (default: false)',
      })
    )
  ),

  /**
   * Moderation policy (PG-02). A tri-state literal: `'auto'`, `'manual'` or
   * `'auth-required'`. A `boolean` shape was also accepted (`true` ≡ manual,
   * `false` ≡ auto) and has been removed. Unset, it behaves as `'auto'`: the
   * review queue is opt-in.
   */
  moderation: Schema.optional(ModerationModeSchema),

  /** Auto-approve rules when moderation is enabled */
  autoApprove: Schema.optional(AutoApproveSchema),

  /**
   * Per-table moderation policy (PG-02): a link threshold and blocked words.
   * The honeypot and the per-address limit are always on for guest comments.
   */
  spamProtection: Schema.optional(SpamProtectionSchema),
}).pipe(
  Schema.annotate({
    identifier: 'CommentsConfig',
    title: 'Comments Configuration',
    description:
      'Table-level comment configuration controlling guest access, threading, and moderation',
  })
)

/** @public */
export type CommentsConfig = typeof CommentsConfigSchema.Type
