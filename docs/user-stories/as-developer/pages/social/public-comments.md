# Public Comments & Moderation

> **Feature Area**: Pages - Public-Facing Comment System
> **Extends**: `comments.md` (authenticated-only comments)
> **Schema**: `src/domain/models/app/pages/components/comments.ts`, `src/domain/models/app/tables/comments.ts`
> **E2E Specs**: `specs/pages/social/public-comments/`

---

## Overview

This specification extends the comments component (`comments.md`) with features needed for public-facing websites: guest comments without authentication, single-level threading (replies), moderation queues, and spam protection. These features activate when the table's `comment` permission is set to `'all'` and are configured via a `comments` property on the table definition.

**It builds on the comments component**: display, pagination, edit/delete, admin management and comment count are the same. Public comments add optional capabilities controlled by table-level configuration.

**Design Principle**: Same system, different config. With `comment: 'authenticated'`, you get Ghost-style member comments. With `comment: 'all'` + `comments.moderation: 'manual'`, you get WordPress-style public comments. No separate comment system needed.

**Competitive Context**:

- **WordPress**: Guest comments with name/email, 5-level threading, Akismet spam, moderation queue with approve/reject/trash
- **Ghost**: Member-only (no guest), single-level replies, admin can hide comments
- **Disqus**: Guest + social login, deep threading, ML spam detection, shadow banning

**Sovrium Approach**: Configuration-driven. Guest comments, threading, moderation, and spam protection are all opt-in via the `comments` table property. Defaults match Ghost (authenticated, flat, no moderation). Opting in progressively adds WordPress-like features.

---

## US-PAGES-SOCIAL-PUBLIC-COMMENTS-001: Guest Comments

**As a** developer,
**I want to** allow unauthenticated visitors to post comments when `comment: 'all'` is set,
**so that** public blog readers can participate in discussions without creating an account.

### Configuration

```yaml
tables:
  - name: posts
    fields:
      - name: title
        type: text
      - name: slug
        type: text
      - name: body
        type: richtext
    permissions:
      read: all
      comment: all # Everyone can comment (including guests)
    comments:
      guestComments: true # Show name/email fields for unauthenticated users
      guestEmailRequired: true # Require email (default: true)
```

### Comment Form Behavior

| Visitor State   | `comment: authenticated` | `comment: all` + `guestComments: false` | `comment: all` + `guestComments: true` |
| --------------- | ------------------------ | --------------------------------------- | -------------------------------------- |
| Authenticated   | Show form                | Show form                               | Show form (pre-filled name/email)      |
| Unauthenticated | "Sign in to comment"     | "Sign in to comment"                    | Show form with name/email fields       |

### Schema Changes (Record Comment Model)

`RecordCommentSchema` carries these fields for a guest comment:

```typescript
// Additions to src/domain/models/app/tables/record-comment.ts
{
  userId: Schema.NullOr(Schema.UUID),       // Nullable for guest comments
  guestName: Schema.optional(Schema.String), // Guest display name
  guestEmail: Schema.optional(Schema.String), // Guest email (for gravatar, notifications)
}
```

### Acceptance Criteria

| Spec ID                                      | Criterion                                                                                                                                                                                                                                                                                                                 | Status |
| -------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-PAGES-PUBLIC-COMMENTS-001                | Guest comment form shows name and email fields when `guestComments: true`                                                                                                                                                                                                                                                 | ✅     |
| APP-PAGES-PUBLIC-COMMENTS-002                | Guest name is required (min 1, max 100 characters)                                                                                                                                                                                                                                                                        | ✅     |
| APP-PAGES-PUBLIC-COMMENTS-003                | Guest email is required when `guestEmailRequired: true` (default), optional otherwise                                                                                                                                                                                                                                     | ✅     |
| APP-PAGES-PUBLIC-COMMENTS-004                | Guest email is validated as a valid email format                                                                                                                                                                                                                                                                          | ✅     |
| APP-PAGES-PUBLIC-COMMENTS-005                | Guest comments are stored with `userId: null`, `guestName`, and `guestEmail`                                                                                                                                                                                                                                              | ✅     |
| APP-PAGES-PUBLIC-COMMENTS-006                | Guest comments display the guest name as author (not "Anonymous")                                                                                                                                                                                                                                                         | ✅     |
| APP-PAGES-PUBLIC-COMMENTS-007                | Guest email is used for gravatar display (if available) but never shown publicly                                                                                                                                                                                                                                          | ✅     |
| APP-PAGES-PUBLIC-COMMENTS-008                | Authenticated users' form is pre-filled with their name/email from session                                                                                                                                                                                                                                                | ✅     |
| APP-PAGES-PUBLIC-COMMENTS-009                | `guestComments: false` (default) requires authentication even when `comment: 'all'`                                                                                                                                                                                                                                       | ✅     |
| APP-PAGES-PUBLIC-COMMENTS-042                | The guest comment form is a POST form whose Post button waits for the page script: a comment posted before the script has run puts no name, email or comment in the address, and posts once it runs                                                                                                                       | ✅     |
| APP-PAGES-PUBLIC-COMMENTS-045                | On a table only signed-in callers may read, guest comments do not open a record's thread: a signed-out visitor listing or posting comments is answered exactly as on the record itself, and her comment is not stored                                                                                                     | ✅     |
| APP-PAGES-PUBLIC-COMMENTS-GUEST-REGRESSION-3 | Guest comments never open a members-only record                                                                                                                                                                                                                                                                           | ✅     |
| APP-PAGES-PUBLIC-COMMENTS-046                | A signed-out visitor is answered on the comments of a record whose inherited rules keep it to signed-in readers exactly as on the record itself, and her comment is not stored                                                                                                                                            | ✅     |
| APP-PAGES-PUBLIC-COMMENTS-GUEST-REGRESSION-4 | Guest comments follow the rules a table inherits                                                                                                                                                                                                                                                                          | ✅     |
| APP-PAGES-PUBLIC-COMMENTS-047                | A signed-out visitor posting to a thread that requires sign-in is told to sign in whatever the body she sends, malformed or empty included                                                                                                                                                                                | ✅     |
| APP-PAGES-PUBLIC-COMMENTS-048                | A guest post that fills the hidden spam trap is silently discarded even when the rest of its body is malformed, so the trap cannot be told apart from a success                                                                                                                                                           | ✅     |
| APP-PAGES-PUBLIC-COMMENTS-050                | A guest comment whose text, name, email or any identifier it carries is longer than its limit is refused with 400 and nothing is stored, while a comment at every limit is stored whole                                                                                                                                   | ✅     |
| APP-PAGES-PUBLIC-COMMENTS-053                | On a thread bound to its record, a signed-out visitor keeps the guest form (name, email, comment box and submit button) once the page has loaded, with no sign-in link, and her comment appears under the name she gave                                                                                                   | ✅     |
| APP-PAGES-PUBLIC-COMMENTS-054                | Under `moderation: manual`, a guest who posts is told, in the page language, that her comment will appear once it has been reviewed; it is not listed until then                                                                                                                                                          | ✅     |
| APP-PAGES-PUBLIC-COMMENTS-055                | A guest post the server does not take says so in the page language: "Votre commentaire n’a pas pu être envoyé. Réessayez." on a French page                                                                                                                                                                               | ✅     |
| APP-PAGES-PUBLIC-COMMENTS-056                | The guest form the server draws (a thread with no record, or a bound thread before its island mounts) behaves alike under `moderation: manual`: it tells her in the page language ("Merci ! Votre commentaire apparaîtra après modération." on a French page) and does not list her comment                               | ✅     |
| APP-PAGES-PUBLIC-COMMENTS-057                | A signed-out visitor comments only on a table whose rules open `comment` to everyone (`all`). Where they leave `comment` out, she reads the thread if `read` is `all`, is told to sign in when she posts, and nothing is stored; a signed-in reader still posts there. A table with no `permissions` opens neither to her | ✅     |
| APP-PAGES-PUBLIC-COMMENTS-058                | On a table that takes its rules from another, a signed-out visitor comments only where the rules it ends up with, inherited and overridden, open `comment` to everyone; where none of them names `comment` she is told to sign in and nothing is stored                                                                   | ✅     |
| APP-PAGES-PUBLIC-COMMENTS-059                | A page draws a signed-out visitor the guest form exactly where her comment would be taken, inherited rules and `moderation: auth-required` included; elsewhere it offers the sign-in link, before and after the page's scripts, and a thread with `hideWhenEmpty` and no comment is not drawn                             | ✅     |
| APP-PAGES-PUBLIC-COMMENTS-GUEST-REGRESSION-5 | A comment is judged by its gates before its body is checked                                                                                                                                                                                                                                                               | ✅     |

### A comment meets its gates before its body is checked (`-047`, `-048`) — SECURITY

A posted comment passes, in order: the sign-in requirement of a thread with `moderation: 'auth-required'`, the record's read gate, the hidden spam trap, and the rate limit. Only then is its body checked. A signed-out visitor posting an empty or malformed body to a sign-in-only thread is told to sign in, exactly as for a well-formed comment; a bot that fills the spam trap is silently discarded whatever else it sent, so a validation error never reveals that the trap exists.

### Guest comments stay inside the table's read gate (`-045`) — SECURITY

`guestComments: true` lets a signed-out visitor reach a record's thread, and the thread is gated as a read of that record.

The rule: **guest comments open a thread only where the record itself is open to a signed-out visitor.** Elsewhere a signed-out visitor gets, on the thread, the answer she gets on the record, and nothing is written.

### Guest comments follow the rules a table inherits (`-046`) — SECURITY

A table can take its rules from another (`inherit`) and replace some of them (`override`).

The rule: **a signed-out visitor is judged on the rules the table ends up with** — its inherited rules with its override applied — never on its own block alone. On such a table she gets `401` on the thread, as on the record, and nothing is written.

### A guest comments only where the table says everyone may (`-057` to `-059`)

`guestComments: true` says a signed-out visitor fills in a name and an email instead of signing in. It is not the permission to post: that is the table's `comment`, and `all` is the one word that opens anything to a visitor who is not signed in, as it is for `read` and `create`.

| The table's `comment`, once `inherit` and `override` apply | Signed-out visitor, `guestComments: true` and `read: all` | Signed-in reader of the record |
| ---------------------------------------------------------- | --------------------------------------------------------- | ------------------------------ |
| `all`                                                      | Posts as a guest                                          | Posts                          |
| `authenticated`                                            | Reads, told to sign in to post                            | Posts                          |
| A list of roles                                            | Reads, told to sign in to post                            | Posts if a role is hers        |
| Left out                                                   | Reads, told to sign in to post                            | Posts                          |

- **Left out, for a signed-in reader**: a table that declares a `comments` block is one its signed-in readers discuss, so leaving `comment` out keeps it open to them. A list of roles narrows it. With neither a `comments` block nor a `comment` rule, a table that declares any operation takes no comment, an admin's included (`US-RECORDS-API-RECORD-HISTORY-COMMENT-PERMISSION-ENFORCEMENT`).
- **No `permissions` at all**: `read` is not `all` either, so a signed-out visitor neither reads nor posts.
- **`moderation: auth-required`**: every signed-out post is refused, whatever `comment` says.
- **Pages ask the same question.** The guest form, before the page's scripts and after, a thread hidden while empty and the sign-in link all follow the answer the comments API would give, never a second reading of the table's own block.

### Implementation References

- **Schema**: `src/domain/models/app/tables/record-comment.ts` → nullable `userId`, `guestName`, `guestEmail`
- **Database**: `src/infrastructure/database/drizzle/schema/record-comments.ts` → the matching columns
- **API**: the comment creation endpoint accepts `guestName`/`guestEmail` when `userId` is null

---

## US-PAGES-SOCIAL-PUBLIC-COMMENTS-002: Single-Level Threading (Replies)

**As a** developer,
**I want to** enable single-level replies on comments,
**so that** readers can respond to specific comments in a threaded conversation.

### Configuration

```yaml
tables:
  - name: posts
    permissions:
      comment: all
    comments:
      threading: true # Enable single-level replies (default: false)
```

### Display Structure

```
Comment A (top-level)
  └── Reply A1
  └── Reply A2
Comment B (top-level)
  └── Reply B1
Comment C (top-level, no replies)
```

Threading is **single-level only** — replies cannot have replies. This keeps the UI simple and prevents deeply nested threads that harm readability (a deliberate design choice matching Ghost and Discourse's approaches).

### Schema Changes

```typescript
// Addition to src/domain/models/app/tables/record-comment.ts
{
  parentId: Schema.NullOr(Schema.UUID),  // null = top-level, UUID = reply to parent
}
```

### Acceptance Criteria

| Spec ID                                          | Criterion                                                                                                                               | Status |
| ------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-PAGES-PUBLIC-COMMENTS-010                    | "Reply" button appears on each top-level comment when `threading: true`                                                                 | ✅     |
| APP-PAGES-PUBLIC-COMMENTS-011                    | Reply form opens inline below the parent comment                                                                                        | ✅     |
| APP-PAGES-PUBLIC-COMMENTS-012                    | Replies are stored with `parentId` referencing the parent comment ID                                                                    | ✅     |
| APP-PAGES-PUBLIC-COMMENTS-013                    | Replies are displayed indented below their parent comment                                                                               | ✅     |
| APP-PAGES-PUBLIC-COMMENTS-014                    | Replies do NOT have a "Reply" button (single-level only, no nesting)                                                                    | ✅     |
| APP-PAGES-PUBLIC-COMMENTS-015                    | Attempting to reply to a reply is rejected by the API (parentId must be a top-level)                                                    | ✅     |
| APP-PAGES-PUBLIC-COMMENTS-016                    | `threading: false` (default) hides reply buttons and displays all comments flat                                                         | ✅     |
| APP-PAGES-PUBLIC-COMMENTS-017                    | Comment count includes both top-level comments and replies                                                                              | ✅     |
| APP-PAGES-PUBLIC-COMMENTS-049                    | A reply naming a parent comment from another post is refused exactly as a reply to a comment that does not exist, and nothing is stored | ✅     |
| APP-PAGES-PUBLIC-COMMENTS-THREADING-REGRESSION-2 | A reply can only name a parent from its own post                                                                                        | ✅     |

### Implementation References

A reply's parent must be a comment on the same record. A parent that does not exist, or that sits on another record's thread — top-level or a reply itself — is refused with the same `404`, so the reply endpoint never reveals which comment ids exist elsewhere, and no thread is stitched across records (`-049`).

- **Schema**: `src/domain/models/app/tables/record-comment.ts` → `parentId`
- **Database**: `src/infrastructure/database/drizzle/schema/record-comments.ts` → `parentId` column + index
- **API**: groups replies under parents in list response

---

## US-PAGES-SOCIAL-PUBLIC-COMMENTS-003: Comment Moderation Queue

**As a** developer,
**I want to** require comments to go through an approval workflow before being publicly visible,
**so that** blog owners can review content before it appears on their site.

### Configuration

```yaml
tables:
  - name: posts
    permissions:
      comment: all
    comments:
      moderation: manual # Enable approval queue (default: auto)
      autoApprove:
        authenticated: true # Auto-approve comments from logged-in users
        previouslyApproved: true # Auto-approve guests who had a prior approved comment
```

Both `autoApprove` rules are **off unless explicitly set to `true`** — they are optional
with no fallback, so omitting `autoApprove` (or either key) queues every comment.

### What `previouslyApproved` matches

`previouslyApproved` matches a returning guest on their **email address, scoped to the table** they
are commenting on. An approval earned on one table never auto-approves the same address on another,
so each table keeps its own queue. The address is the one the guest types; to review every guest
comment, leave the rule off.

### Comment Status Flow

```
New Comment → pending → approved (visible to all)
                     → rejected (hidden, admin can review)
```

### Schema Changes

```typescript
// Addition to src/domain/models/app/tables/record-comment.ts
{
  status: Schema.Literal('pending', 'approved', 'rejected'),  // default: 'approved' when moderation disabled
}
```

### Acceptance Criteria

| Spec ID                       | Criterion                                                                                                                                                                  | Status |
| ----------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-PAGES-PUBLIC-COMMENTS-018 | When `moderation: 'manual'`, new comments are created with `status: 'pending'`                                                                                             | ✅     |
| APP-PAGES-PUBLIC-COMMENTS-019 | Only `approved` comments are visible to non-admin visitors                                                                                                                 | ✅     |
| APP-PAGES-PUBLIC-COMMENTS-020 | An admin can list comments across moderation statuses: a pending comment is visible in the admin list                                                                      | ✅     |
| APP-PAGES-PUBLIC-COMMENTS-021 | Admin can approve a pending comment (changes status to `approved`)                                                                                                         | ✅     |
| APP-PAGES-PUBLIC-COMMENTS-022 | Admin can reject a pending comment (changes status to `rejected`)                                                                                                          | ✅     |
| APP-PAGES-PUBLIC-COMMENTS-023 | `autoApprove.authenticated: true` bypasses moderation for logged-in users                                                                                                  | ✅     |
| APP-PAGES-PUBLIC-COMMENTS-024 | `autoApprove.previouslyApproved: true` bypasses moderation for guests with prior approvals                                                                                 | ✅     |
| APP-PAGES-PUBLIC-COMMENTS-025 | The submission response surfaces `status: 'pending'` so the form can render the awaiting-moderation notice (the notice copy is client-side and not asserted here)          | ✅     |
| APP-PAGES-PUBLIC-COMMENTS-026 | Comment count only includes `approved` comments (excludes pending/rejected)                                                                                                | ✅     |
| APP-PAGES-PUBLIC-COMMENTS-027 | When `moderation: 'auto'` (default), all comments are immediately `approved`                                                                                               | ✅     |
| APP-PAGES-PUBLIC-COMMENTS-043 | A member who may not see a pending or rejected comment gets the same 404 for it, read by its id, as for a comment that does not exist                                      | ✅     |
| APP-PAGES-PUBLIC-COMMENTS-044 | An admin reading a single comment by its id sees its true moderation status                                                                                                | ✅     |
| APP-PAGES-PUBLIC-COMMENTS-051 | A guest approved on a table is recognised as previously approved whether the table is addressed by its id or by its name                                                   | ✅     |
| APP-PAGES-PUBLIC-COMMENTS-060 | Approving or rejecting a comment through the address of another record, or of a record in the trash, answers 404 as for a comment that does not exist, and changes nothing | ✅     |

### A single comment read follows the thread's moderation rule (`-043`, `-044`) — SECURITY

The rule: **reading one comment by its id applies the thread's moderation rule** — a reader who may not see the comment in the thread gets exactly the answer a comment that does not exist gets — **and the status it reports is the stored one**.

### Implementation References

- **Schema**: `src/domain/models/app/tables/record-comment.ts` → `status` field
- **Database**: `status` column with default `'approved'`
- **API**: the list endpoint filters by status; approve and reject endpoints

---

## US-PAGES-SOCIAL-PUBLIC-COMMENTS-004: Spam Protection

**As a** developer,
**I want to** have built-in spam protection for public comments,
**so that** blog comments aren't overwhelmed by automated spam without requiring external services.

### Configuration

```yaml
tables:
  - name: posts
    permissions:
      comment: all
    comments:
      guestComments: true
      spamProtection:
        maxLinksBeforeModeration: 2 # Auto-moderate comments with N+ links (default: 2)
        blockedWords: [] # Optional word blocklist for auto-reject
```

### Protection Layers

| Layer | Method               | Default                       | Effect                                      |
| ----- | -------------------- | ----------------------------- | ------------------------------------------- |
| 1     | Honeypot field       | Always on with guest comments | Silent reject (200 OK, comment discarded)   |
| 2     | Rate limiting per IP | 5/minute, fixed               | 429 Too Many Requests                       |
| 3     | Link threshold       | 2 links                       | Auto-set to `pending` (requires moderation) |
| 4     | Blocked words        | Disabled                      | Auto-set to `rejected`                      |

### Acceptance Criteria

| Spec ID                       | Criterion                                                                                                                   | Status |
| ----------------------------- | --------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-PAGES-PUBLIC-COMMENTS-028 | Honeypot: every guest comment form carries a hidden field, invisible to readers                                             | ✅     |
| APP-PAGES-PUBLIC-COMMENTS-029 | Honeypot: comments with filled honeypot are silently discarded (200 OK, no error)                                           | ✅     |
| APP-PAGES-PUBLIC-COMMENTS-030 | Rate limit: IP-based sliding window rejects excess comments with 429 status                                                 | ✅     |
| APP-PAGES-PUBLIC-COMMENTS-031 | Rate limit: a guest may post five comments a minute from one address, a fixed budget                                        | ✅     |
| APP-PAGES-PUBLIC-COMMENTS-032 | Link threshold: comments exceeding `maxLinksBeforeModeration` are auto-set to `pending`                                     | ✅     |
| APP-PAGES-PUBLIC-COMMENTS-033 | Blocked words: comments containing blocked words are auto-set to `rejected`                                                 | ✅     |
| APP-PAGES-PUBLIC-COMMENTS-034 | A table taking guest comments with no `spamProtection` block still discards a filled honeypot                               | ✅     |
| APP-PAGES-PUBLIC-COMMENTS-035 | All spam checks run server-side (not bypassable via API)                                                                    | ✅     |
| APP-PAGES-PUBLIC-COMMENTS-052 | `spamProtection.honeypot` and `rateLimitPerIp` are refused when the config is read, naming the protection that is always on | ✅     |

### Implementation References

- **Rate limiting**: the Hono rate limiting middleware pattern from `better-auth-routes.ts`
- **Honeypot**: Server-side check in comment creation handler

---

## US-PAGES-SOCIAL-PUBLIC-COMMENTS-005: Comment Automation Trigger

**As a** developer,
**I want to** configure a `comment` trigger type for automations,
**so that** I can send email notifications, update records, or run workflows when comments are posted.

### Configuration

```yaml
tables:
  - name: posts
    permissions:
      comment: all

automations:
  - name: notify-author-on-comment
    trigger:
      type: comment
      table: posts
      when: approved # Only fire for approved comments (default: all)
    actions:
      - name: notifyAuthor
        type: email
        operator: send
        props:
          to: '$trigger.record.author_email'
          subject: 'New comment on "$trigger.record.title"'
          body: |
            $trigger.comment.guestName or $trigger.comment.user.name left a comment:

            "$trigger.comment.content"

            View: $trigger.record.url

  - name: increment-comment-count
    trigger:
      type: comment
      table: posts
    actions:
      - name: incrementCount
        type: record
        operator: update
        props:
          table: posts
          filter:
            conditions:
              - field: id
                operator: equals
                value: '$trigger.recordId'
          data:
            commentCount: '{{add $current.commentCount 1}}'
```

### Trigger Context Variables

| Variable                      | Type         | Description                                |
| ----------------------------- | ------------ | ------------------------------------------ |
| `$trigger.comment.id`         | UUID         | Comment ID                                 |
| `$trigger.comment.content`    | string       | Comment text                               |
| `$trigger.comment.user.name`  | string       | Authenticated user name (if logged in)     |
| `$trigger.comment.user.email` | string       | Authenticated user email (if logged in)    |
| `$trigger.comment.guestName`  | string       | Guest name (if guest comment)              |
| `$trigger.comment.guestEmail` | string       | Guest email (if guest comment)             |
| `$trigger.comment.parentId`   | UUID \| null | Parent comment ID (if reply)               |
| `$trigger.comment.status`     | string       | Comment status (pending/approved/rejected) |
| `$trigger.recordId`           | UUID         | The record the comment was posted on       |
| `$trigger.tableId`            | string       | The table containing the record            |
| `$trigger.record.*`           | any          | All fields of the commented record         |

### Acceptance Criteria

| Spec ID                       | Criterion                                                                            | Status |
| ----------------------------- | ------------------------------------------------------------------------------------ | ------ |
| APP-PAGES-PUBLIC-COMMENTS-036 | `trigger.type: 'comment'` is a valid automation trigger type                         | ✅     |
| APP-PAGES-PUBLIC-COMMENTS-037 | Trigger fires when a comment is created on a record in the specified table           | ✅     |
| APP-PAGES-PUBLIC-COMMENTS-038 | `trigger.when: 'approved'` only fires for approved comments (skips pending/rejected) | ✅     |
| APP-PAGES-PUBLIC-COMMENTS-039 | `$trigger.comment.*` context variables resolve correctly in action templates         | ✅     |
| APP-PAGES-PUBLIC-COMMENTS-040 | `$trigger.record.*` context includes all fields of the commented record              | ✅     |
| APP-PAGES-PUBLIC-COMMENTS-041 | Trigger does NOT fire for comment edits or deletes (creation only)                   | ✅     |

### Implementation References

- **Automation triggers**: `docs/user-stories/as-developer/automations/triggers/`

### What enforces `when: approved`

A comment that resolves to `pending` or `rejected` never fires a comment automation, whatever `when`
says.

`maybeFireCommentPostedTrigger` (comment-create-handler.ts) suppresses the dispatch for every
non-approved comment **before any automation is matched**, so the suppression applies uniformly — a
`when: created` or `when: any` automation is skipped for a pending comment exactly as a `when:
approved` one is. Approving a queued comment later fires no comment automation either.

---

## Table-Level Comments Configuration Schema

The `comments` property sits in the table definition beside `permissions`:

```yaml
tables:
  - name: posts
    fields: [...]
    permissions:
      read: all
      comment: all # WHO can comment (existing permission)
    comments: # HOW comments behave (new config)
      guestComments: false # Allow unauthenticated comments (default: false)
      guestEmailRequired: true # Require guest email (default: true)
      threading: false # Enable single-level replies (default: false)
      moderation: auto # Enable approval queue (default: auto)
      autoApprove:
        authenticated: true # Skip moderation for logged-in users (no default — unset ≡ off)
        previouslyApproved: true # Skip moderation for returning guests (no default — unset ≡ off)
      spamProtection:
        maxLinksBeforeModeration: 2 # Links that trigger auto-moderation (default: 2)
        blockedWords: [] # Auto-reject word list (default: [])
```

**Defaults match Ghost model**: Flat, authenticated-only, no moderation. Each option progressively adds WordPress-like features.

---

## Coverage Summary

| User Story                          | Title                      | Spec Count | Status |
| ----------------------------------- | -------------------------- | ---------- | ------ |
| US-PAGES-SOCIAL-PUBLIC-COMMENTS-001 | Guest Comments             | 22         | ✅     |
| US-PAGES-SOCIAL-PUBLIC-COMMENTS-002 | Single-Level Threading     | 9          | ✅     |
| US-PAGES-SOCIAL-PUBLIC-COMMENTS-003 | Comment Moderation Queue   | 14         | ✅     |
| US-PAGES-SOCIAL-PUBLIC-COMMENTS-004 | Spam Protection            | 9          | ✅     |
| US-PAGES-SOCIAL-PUBLIC-COMMENTS-005 | Comment Automation Trigger | 6          | ✅     |
| **Total**                           |                            | **60**     |        |
