# Comments Component

> **Feature Area**: Pages - Record Comments Display
> **Schema**: `src/domain/models/app/pages/components/comments.ts`
> **Reuses**: Existing Record Comments API (`/api/tables/:tableId/records/:recordId/comments`)
> **E2E Specs**: `specs/pages/social/comments/`

---

## Overview

Sovrium pages can include a `type: 'comments'` component that renders record comments on any page — most commonly on collection pages where each page represents a table record (blog posts, documentation articles, product pages). Since blog posts ARE records in Sovrium's collection-pages model, blog comments are literally record comments displayed on a page.

The comments component reuses the existing Record Comments API (full CRUD with pagination, soft delete, user metadata). Typing `@` in the composer mentions someone who can read the record (US-PAGES-SOCIAL-COMMENTS-MENTIONS), and every comment respects the table's `comment` permission (`'all'`, `'authenticated'`, or role array). This means the same comment system works for internal collaboration (Airtable-style) and public-facing blogs (Ghost/WordPress-style) — the difference is just configuration.

**This file** covers comments by signed-in people: signing in is required to comment, which limits spam and moderation work.

**Guest comments**: see `public-comments.md` for guest comments, threading, moderation, and spam protection.

**Comparable products**:

- **WordPress**: Built-in comment system with threading, moderation, guest comments, spam protection (Akismet)
- **Ghost**: Native member-only comments — requires sign-in, single-level replies, admin moderation
- **Webflow**: No native comments — relies on third-party embeds (Disqus, Commento)
- **Notion**: Page comments for workspace members — not public-facing
- **Airtable**: Record comments for workspace members — flat, no threading

**Sovrium Approach**: Comments are record comments displayed via a page component. The `comment` table permission controls access. With `comment: 'authenticated'`, you get Ghost-style member comments. With `comment: 'all'` and moderation, you get WordPress-style public comments. Same system, different YAML.

---

## US-PAGES-SOCIAL-COMMENTS-001: Comments Component on Collection Pages

**As a** developer,
**I want to** add a comments section to a collection page that displays record comments,
**so that** visitors can read and post comments on blog posts, articles, or any record-based page.

### Configuration

```yaml
tables:
  - name: posts
    fields:
      - name: title
        type: single-line-text
      - name: slug
        type: single-line-text
      - name: body
        type: rich-text
      - name: status
        type: single-select
        options:
          - draft
          - published
    permissions:
      read: all
      comment: authenticated
    unique:
      - fields: [slug]

pages:
  - id: blog-post
    name: blog-post
    path: /blog/:slug
    collection:
      table: posts
      slugField: slug
      filter:
        - field: status
          operator: eq
          value: published
    components:
      - type: container
        element: article
        props:
          className: max-w-3xl mx-auto px-4 py-12
        children:
          - type: text
            content: '$record.title'
          - type: text
            props:
              format: markdown
            content: '$record.body'

      # Comments section
      - type: comments
        props:
          className: max-w-3xl mx-auto px-4 py-8 border-t
          limit: 20
          sort: newest
```

#### Minimal Comments Component

```yaml
components:
  - type: comments
```

When placed on a collection page, `comments` automatically resolves `$record.id` and the collection's `table` to fetch comments from the existing Record Comments API.

### Acceptance Criteria

| Spec ID                         | Criterion                                                                                                                                                                                          | Status |
| ------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-PAGES-COMMENTS-001          | `type: 'comments'` is a valid component type in page components                                                                                                                                    | ✅     |
| APP-PAGES-COMMENTS-002          | On a collection page, comments auto-resolve `$record.id` and `collection.table` for API calls                                                                                                      | ✅     |
| APP-PAGES-COMMENTS-003          | Comments display author name, avatar, content, and relative timestamp                                                                                                                              | ✅     |
| APP-PAGES-COMMENTS-004          | Comments are fetched from `GET /api/tables/{tableId}/records/{recordId}/comments`                                                                                                                  | ✅     |
| APP-PAGES-COMMENTS-005          | Component respects table `comment` permission (hidden if user lacks permission)                                                                                                                    | ✅     |
| APP-PAGES-COMMENTS-006          | Empty state shows "No comments yet" message when no comments exist                                                                                                                                 | ✅     |
| APP-PAGES-COMMENTS-036          | A comment row centres its first line of text on its avatar, so the two read as one line                                                                                                            | ✅     |
| APP-PAGES-COMMENTS-040          | A mounted thread leaves exactly ONE region named for the comments, and it is the SSR host                                                                                                          | ✅     |
| APP-PAGES-COMMENTS-REGRESSION   | User can view comments section on a collection page                                                                                                                                                | ✅     |
| APP-PAGES-COMMENTS-REGRESSION-2 | A reader opens a thread and finds each comment reading as one line with its avatar                                                                                                                 | 🔴     |
| APP-PAGES-COMMENTS-042          | Each comment is drawn as shadcn/ui's Item: the author's avatar its media, the author and the time its title, the time muted, the whole text its content                                            | ✅     |
| APP-PAGES-COMMENTS-043          | The composer is drawn as shadcn/ui's Input Group (its textarea the group's control, the frame ringed only while the textarea has focus, its submit button in an addon at the foot) and still posts | ✅     |
| APP-PAGES-COMMENTS-044          | `title` is drawn as the thread's own heading inside its section, in the reader's language when it is a `$t:` key, and the section is named by it                                                   | ✅     |
| APP-PAGES-COMMENTS-045          | With `hideWhenEmpty: true`, a thread with no comment draws nothing for a reader who cannot comment: no section, no title, no empty-state text                                                      | ✅     |
| APP-PAGES-COMMENTS-046          | With `hideWhenEmpty: true`, a reader who may comment on a thread with no comment gets the title and the composer, without the empty-state text                                                     | ✅     |
| APP-PAGES-COMMENTS-047          | With `hideWhenEmpty: true`, a thread that has a comment draws its title and its comments as usual, and the key is judged per record                                                                | ✅     |

#### A titled thread that steps aside while empty (`-044` to `-047`)

A page that ends with a discussion wants a heading above it. `title` puts the heading inside the section and names the section by it (`-044`). `hideWhenEmpty`, the key a list uses for the same need, drops the whole section, title included, while the thread is empty and the reader cannot comment (`-045`); a reader who can comment still gets the composer, without the empty-state sentence (`-046`); a thread with a comment draws its title and its comments (`-047`). Both keys are thread-only and are ignored under `display: count` (`-048`, story 006).

#### One element carries the thread's name (`-040`, `-041`)

The island mounts inside the server-rendered `<section>` it enhances. The section alone carries the name, so a reader navigating by landmark hears it once, and it is the same element before and after the script runs. The count display follows the same rule with its `<span>`. Both criteria assert the count AND that the named element is the host.

### Implementation References

- **Schema**: `src/domain/models/app/pages/components/comments.ts` → `CommentsComponentSchema`
- **API (existing)**: `src/presentation/api/tables/comment-handlers.ts`
- **Domain Model (existing)**: `src/domain/models/app/tables/record-comment.ts`
- **Permissions (existing)**: `src/domain/models/app/tables/permissions.ts` → `TablePermissionsSchema.comment`

---

### On the shadcn/ui anatomy (`-042`, `-043`)

Each comment, `data-comment-id`, is drawn as shadcn/ui's Item aligned to its start: an `item-media` holding the author's `avatar` (smaller for a reply), an `item-content` whose `item-title` names the author and gives the time in the muted foreground, and the comment's text whole beneath it, never clamped; replies are indented under a rule on the left (`-042`). The first line of a comment still centres on its avatar (`-036`). The composer is an `input-group`: the textarea is its `input-group-control`, and the submit button sits in an `input-group-addon` at the group's foot, so the button and the text read as one field; the frame is ringed while the textarea has focus and not while the button has it; submitting still posts the comment into the thread (`-043`). Every key and every string keeps its meaning.

The frame's ring is drawn from `input-group-control`, the slot the composer's textarea carries, so the frame rings with the focus on the textarea and not on the submit button. The rich-text and code editor frames share the recipe, and their editable surfaces carry the same name.

---

## US-PAGES-SOCIAL-COMMENTS-002: Comment Form for Authenticated Users

**As a** developer,
**I want to** show authenticated users a comment form to post comments directly on the page,
**so that** readers can engage in discussion without leaving the page.

### Configuration

```yaml
tables:
  - name: posts
    permissions:
      read: all
      comment: authenticated # Only logged-in users can comment

pages:
  - id: blog-post
    name: blog-post
    path: /blog/:slug
    collection:
      table: posts
      slugField: slug
    components:
      - type: comments
        placeholder: Share your thoughts...
```

### Acceptance Criteria

| Spec ID                | Criterion                                                                                                                                                               | Status |
| ---------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-PAGES-COMMENTS-007 | Comment form is visible when user is authenticated and has `comment` permission                                                                                         | ✅     |
| APP-PAGES-COMMENTS-008 | Comment form is hidden for unauthenticated visitors                                                                                                                     | ✅     |
| APP-PAGES-COMMENTS-009 | "Sign in to comment" prompt is shown to unauthenticated visitors when `comment: authenticated`                                                                          | ✅     |
| APP-PAGES-COMMENTS-053 | The "Sign in to comment" link opens the app's sign-in page (`auth.loginPage`, `/login` by default) with the thread's page as the way back                               | ✅     |
| APP-PAGES-COMMENTS-055 | The sign-in link's way back is the thread's page path alone, the same for every signed-out reader: neither her own address parameters nor an earlier reader's           | ✅     |
| APP-PAGES-COMMENTS-056 | The sign-in link reads in the page language: "Connectez-vous pour commenter" on a French page                                                                           | ✅     |
| APP-PAGES-COMMENTS-010 | Submitting the form calls `POST /api/tables/{tableId}/records/{recordId}/comments`                                                                                      | ✅     |
| APP-PAGES-COMMENTS-011 | New comment appears in the list immediately after successful submission                                                                                                 | ✅     |
| APP-PAGES-COMMENTS-012 | `props.placeholder` customizes the form textarea placeholder text                                                                                                       | ✅     |
| APP-PAGES-COMMENTS-052 | `placeholder` written beside `type` sets the words in the comment box, and wins over `props.placeholder`                                                                | ✅     |
| APP-PAGES-COMMENTS-013 | Empty or whitespace-only submissions are prevented (client-side validation)                                                                                             | ✅     |
| APP-PAGES-COMMENTS-014 | Comment content is limited to 10,000 characters (matching API constraint)                                                                                               | ✅     |
| APP-PAGES-COMMENTS-049 | A reader who may read the comments but not write them sees the thread with no comment box and no Reply; a member who may write them gets both and her comment is posted | ✅     |
| APP-PAGES-COMMENTS-050 | A reader the comments read rule leaves out is shown no thread, no Comments tab in the record sheet and no comment count                                                 | ✅     |
| APP-PAGES-COMMENTS-051 | Edit and Delete stay with a comment's author and an admin when the thread follows the reader's rights                                                                   | ✅     |

### Implementation References

- **API (existing)**: `POST /api/tables/{tableId}/records/{recordId}/comments` → `createCommentRequestSchema`
- **Validation (existing)**: `src/domain/models/app/tables/record-comment.ts` → `CommentContentSchema` (1–10,000 chars)

---

## US-PAGES-SOCIAL-COMMENTS-003: Comment Pagination and Sorting

**As a** developer,
**I want to** configure pagination and sort order for comments,
**so that** pages with many comments load efficiently and display in the desired order.

### Configuration

```yaml
components:
  # Newest first, the next page fetched as the reader reaches the end
  - type: comments
    props:
      limit: 20
      sort: newest

  # Oldest first with numbered pagination
  - type: comments
    props:
      limit: 10
      sort: oldest
      paginationStyle: numbered
```

### Acceptance Criteria

| Spec ID                                    | Criterion                                                                                                                                                                                         | Status |
| ------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-PAGES-COMMENTS-015                     | `props.limit` controls how many comments are loaded per page (default: 20)                                                                                                                        | ✅     |
| APP-PAGES-COMMENTS-016                     | `props.sort` accepts `'newest'` (desc) or `'oldest'` (asc) (default: newest)                                                                                                                      | ✅     |
| APP-PAGES-COMMENTS-017                     | `props.paginationStyle` supports `'loadMore'` (default) and `'numbered'`                                                                                                                          | ✅     |
| APP-PAGES-COMMENTS-018                     | Reaching the end of the thread loads the next page, with no button to press                                                                                                                       | ✅     |
| APP-PAGES-COMMENTS-019                     | Numbered pagination shows page numbers with prev/next navigation                                                                                                                                  | ✅     |
| APP-PAGES-COMMENTS-037                     | A second scroll while a page is in flight does not fetch or append it twice                                                                                                                       | ✅     |
| APP-PAGES-COMMENTS-038                     | The thread marks itself busy while a page is in flight and unbusy once it lands                                                                                                                   | ✅     |
| APP-PAGES-COMMENTS-039                     | The thread stops fetching once every comment is drawn                                                                                                                                             | ✅     |
| APP-PAGES-COMMENTS-PAGINATION-REGRESSION-2 | A reader scrolls a long thread and is given each further page once, announced, and not one page past the end                                                                                      | 🔴     |
| APP-PAGES-COMMENTS-062                     | A thread draws no sort control: its order is the one the configuration sets                                                                                                                       | ✅     |
| APP-PAGES-COMMENTS-063                     | An oldest-first thread opens on its latest comments, the latest at the bottom just above the comment box; reaching its top draws the older ones above without moving what the reader was reading  | ✅     |
| APP-PAGES-COMMENTS-064                     | In an oldest-first thread, the comment a reader posts lands at the bottom, below the latest, and is in view                                                                                       | ✅     |
| APP-PAGES-COMMENTS-065                     | Comments written in the same millisecond, by one automation run or otherwise, are drawn in the order they were written oldest first and in the reverse order newest first, the same on every load | ✅     |
| APP-PAGES-COMMENTS-073                     | In an oldest-first thread scrolled up, a comment deleted elsewhere leaves without a reload, and reaching the top draws every older comment once, none skipped                                     | ✅     |

### The thread reads in the author's order, from its latest comments (`-062` to `-065`)

**No sort control (`-062`).** The order is the author's `sort`, set once for every reader. A per-reader select let two people read the same thread in two orders and talk past each other. Nothing replaces it: no key turns it back on, because a key that switches a reader's control on or off is the kind of setting the configuration does not carry.

**`oldest` reads as a conversation (`-063`, `-064`).** It is how chat and review threads read: the latest comments at the bottom, right above the box where the reader answers.

- The thread opens on its latest page, oldest of those first.
- Older pages are fetched as the reader reaches the top and are drawn above, keeping in place what the reader is looking at.
- The page itself is not scrolled on load.
- The reader's own comment lands at the bottom and is brought into view.
- With `newest`, the latest is at the top and older pages are fetched at the end. Numbered pagination reads the same in both orders.

**Ties keep the order of writing (`-065`).** Comments one automation run writes can share one millisecond. They follow the order they were written, in both orders, on the API too (`API-TABLES-RECORDS-COMMENTS-LIST-014`).

- **In scope**: every way a comment is written (automation, API, seed), both orders, the API and the thread, both database engines.
- **Out of scope**: the precision of `createdAt` and the time the thread prints.

**A delete made elsewhere (`-073`).** While the reader is scrolled up, a comment deleted by someone else, or by its author at another desk, leaves the thread without a reload; what the reader is reading stays in place. Reaching the top then draws every older comment, each once: the delete moves the older pages down by one, and none is skipped for it. A comment written meanwhile lands at the bottom and is never drawn twice.

### `loadMore` fetches on scroll, and draws no button

The thread appends its next page as the reader reaches the end of what has loaded; there is no button to press.

`props.paginationStyle` takes `'loadMore' | 'numbered'`, and `'loadMore'` is the default. It names the CONCERN — append the next page rather than replace it — not a control.

The thread carries `aria-busy` across the fetch (`-038`), so a reader who cannot see the scroll is told. It does not take `role="feed"`: that role obliges `aria-posinset` / `aria-setsize` on every row and Page Down / Page Up navigation between them, a keyboard contract the thread does not offer.

A scroll gesture emits many intersection notifications rather than one, so a page is asked for once and appended once (`-037`), and the thread stops asking once every comment is drawn (`-039`).

### Implementation References

- **API**: `GET /api/tables/{tableId}/records/{recordId}/comments?limit=20&offset=0&sort=desc`
- **Island**: `src/presentation/islands/comments/comment-thread-island.tsx` (the observer and `aria-busy`), `comment-thread-controls.tsx` (`NumberedPagination`)
- **Schema**: `src/domain/models/app/pages/components/component-types/specialty/comments.ts` → `PaginationStyleSchema`

---

## US-PAGES-SOCIAL-COMMENTS-004: Comment Edit and Delete by Author

**As a** developer,
**I want to** allow comment authors to edit and delete their own comments,
**so that** users can correct mistakes or remove their comments.

### Acceptance Criteria

| Spec ID                | Criterion                                                                               | Status |
| ---------------------- | --------------------------------------------------------------------------------------- | ------ |
| APP-PAGES-COMMENTS-020 | Edit and delete buttons are visible only to the comment author                          | ✅     |
| APP-PAGES-COMMENTS-021 | Clicking edit replaces the comment with an editable textarea prefilled with content     | ✅     |
| APP-PAGES-COMMENTS-022 | Saving edit calls `PATCH /api/tables/{tableId}/records/{recordId}/comments/{commentId}` | ✅     |
| APP-PAGES-COMMENTS-023 | Edited comments display an "(edited)" indicator with the update timestamp               | ✅     |
| APP-PAGES-COMMENTS-024 | Clicking delete shows a confirmation prompt before soft-deleting                        | ✅     |
| APP-PAGES-COMMENTS-025 | Delete calls `DELETE /api/tables/{tableId}/records/{recordId}/comments/{commentId}`     | ✅     |
| APP-PAGES-COMMENTS-026 | Deleted comments are removed from the list immediately                                  | ✅     |

### Implementation References

- **API (existing)**: PATCH and DELETE endpoints in `comment-handlers.ts`
- **Soft delete (existing)**: `src/infrastructure/database/table-queries/query-helpers/comment-queries.ts`

---

## US-PAGES-SOCIAL-COMMENTS-005: Admin Comment Management

**As a** developer,
**I want to** allow admin users to delete any comment on the page,
**so that** inappropriate content can be removed.

### Acceptance Criteria

| Spec ID                | Criterion                                                                    | Status |
| ---------------------- | ---------------------------------------------------------------------------- | ------ |
| APP-PAGES-COMMENTS-027 | Admin role users see a delete button on ALL comments (not just their own)    | ✅     |
| APP-PAGES-COMMENTS-028 | An admin deletes another person’s comment through the same `DELETE` endpoint | ✅     |
| APP-PAGES-COMMENTS-029 | Admin delete shows confirmation prompt with comment author name              | ✅     |

### Implementation References

- **Authorization (existing)**: Comment handlers check user role for admin operations

---

## US-PAGES-SOCIAL-COMMENTS-006: Comment Count Component

**As a** developer,
**I want to** display a comment count on listing pages and collection detail pages,
**so that** visitors can see how many comments a post has before clicking through.

The count is the `comments` component read at its smaller size: `display: count` draws one inline
total, `display: thread` (the default) draws the full section. They are one type because they are
one feature — same `table`, same `recordId`, same record resolution.

The count has its own renderer, its own `comment-count` island and its own
`data-component="comment-count"` marker.

`format` is read only under `display: count`, and `limit` / `sort` /
`paginationStyle` only under `display: thread`. Each is inert rather than
refused on the other display — the union of both shapes is one open struct, and
refusing per-display would need a per-branch refinement hook the component union
builder does not have.

`emptyText` is ONE key with TWO defaults: `'No comments yet'` under
`display: thread`, `'0 comments'` under `display: count`. Each display's
resolver supplies its own, so an author who sets it gets it verbatim in either
mode and an author who does not gets the sentence belonging to the mode they
chose.

### Configuration

```yaml
# On a blog listing page
pages:
  - id: blog
    name: blog
    path: /blog
    components:
      - type: container
        dataSource:
          table: posts
          filter:
            - field: status
              operator: eq
              value: published
          sort:
            - field: publishedAt
              direction: desc
        children:
          - type: card
            children:
              - type: text
                children:
                  - type: link
                    props:
                      href: '/blog/$record.slug'
                    content: '$record.title'
              - type: text
                content: '$record.excerpt'
              - type: comments
                display: count
                props:
                  className: text-muted-foreground text-sm
                  format: '{count} comments'

# On a collection detail page (next to or above comments)
pages:
  - id: blog-post
    name: blog-post
    path: /blog/:slug
    collection:
      table: posts
      slugField: slug
    components:
      - type: comments
        display: count
        props:
          format: '{count} comments'
          emptyText: 'Be the first to comment'
      - type: comments
```

### Acceptance Criteria

| Spec ID                             | Criterion                                                                                                                                                                 | Status |
| ----------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-PAGES-COMMENTS-030              | `type: 'comments'` with `display: count` is a valid component type                                                                                                        | ✅     |
| APP-PAGES-COMMENTS-031              | On collection pages, auto-resolves `$record.id` and `collection.table`                                                                                                    | ✅     |
| APP-PAGES-COMMENTS-032              | On dataSource-bound parents, resolves per `$record.id` for each record in the list                                                                                        | ✅     |
| APP-PAGES-COMMENTS-033              | `props.format` supports `{count}` placeholder (default: the page language's words, singular for one)                                                                      | ✅     |
| APP-PAGES-COMMENTS-034              | `props.emptyText` customizes display when count is 0 (default: `'0 comments'`)                                                                                            | ✅     |
| APP-PAGES-COMMENTS-035              | The count is the record's total of published comments, the same number for every reader who may read them                                                                 | ✅     |
| APP-PAGES-COMMENTS-041              | A mounted count leaves exactly ONE element carrying its name, and it is the SSR host                                                                                      | ✅     |
| APP-PAGES-COMMENTS-048              | Under `display: count`, `title` and `hideWhenEmpty` are ignored: the count is drawn, zero included                                                                        | ✅     |
| APP-PAGES-COMMENTS-054              | With no `format`, the count agrees with its number in the page's language: "1 comment", "2 comments"; on a French page "1 commentaire", "2 commentaires"                  | ✅     |
| APP-PAGES-COMMENTS-057              | The page arrives with the record's true count in its HTML, before any script runs, and the count still reads it once the script has run                                   | ✅     |
| APP-PAGES-COMMENTS-060              | A `format` written as one wording per plural form reads the singular for one comment and the plural form otherwise, the same in the served page and after its script runs | ✅     |
| APP-PAGES-COMMENTS-061              | A `format` written as one string is applied as written to every number, one included                                                                                      | ✅     |
| APP-PAGES-COMMENTS-072              | A comment awaiting review is not counted, even for its author or a moderator; when one is approved, every open count of the record moves                                  | ✅     |
| APP-PAGES-COMMENTS-076              | A comment not yet published is marked « Awaiting review » (its author, a moderator) or « Turned down » (a moderator); the mark leaves once it is approved                 | ✅     |
| APP-PAGES-COMMENTS-074              | A count in a list's item template is drawn in the served page with each record's own published total                                                                      | ✅     |
| APP-PAGES-COMMENTS-075              | A list's counts are read together: drawing nine counts runs no more statements than drawing three                                                                         | ✅     |
| APP-PAGES-COMMENTS-COUNT-REGRESSION | User can view comment counts on listing and detail pages                                                                                                                  | ✅     |

### The count is the server's, worded per plural form (`-057`, `-060`, `-061`)

**The page arrives with the true count (`-057`).** The server counts the record's comments and draws the figure into the page; the count does not wait for a script to fetch it. A post or a delete in a thread on the same page moves the count once the server has answered, without reloading the page (`APP-PAGES-WRITE-REFRESH-DERIVED-008`, `-009`).

**One wording per plural form (`-060`).** `format` also takes a map of the page language's plural forms: `other` is required, and `zero`, `one`, `two`, `few` and `many` are optional, as the language uses them. A form the map leaves out falls back to `other`. `emptyText` still wins for zero. The served page and the live count read the same words.

```yaml
pages:
  - name: order
    path: /orders/:id
    components:
      - type: comments
        display: count
        format:
          one: '{count} reply'
          other: '{count} replies'
```

**The string form (`-061`).** One string is applied as written to every number, so `{count} replies` reads « 1 replies »; the map is the form that agrees with the number.

**The count is the record's published comments (`-035`, `-072`).** Every reader who may read the record's comments reads one number: its published comments. A comment awaiting review is not counted, not even for its author or a moderator, and a turned-down one never is. The thread can list more than the count, the reader's own comments awaiting review and, for a moderator, the comments awaiting review or turned down; the count does not change because the reader wrote. When a moderator approves a comment, every open count of the record moves to the new total, without a reload.

**A comment not yet published says so (`-076`).** In the thread, a comment awaiting review is marked « Awaiting review » for its author and for a moderator, and a turned-down one « Turned down » for a moderator; a published comment carries no mark. The mark is what explains why the count leaves the comment out, and it leaves without a reload once a moderator approves the comment. The words are the engine's, in the page language.

**How the count reads its number again.** The page reads a record's count with `GET /api/tables/{table}/records/{recordId}/comments/count` (`API-TABLES-RECORDS-COMMENTS-LIST-015`), always inside the page's one batched read (`POST /api/reads`), never as a request of its own, and never by adding one in the browser (`APP-PAGES-WRITE-REFRESH-DERIVED-010`, `-011`).

### Implementation References

- **API**: `GET /api/tables/{table}/records/{recordId}/comments/count` answers `{ count }` (`commentCountResponseSchema` in `src/domain/models/api/tables/comments.ts`), batchable in `POST /api/reads`; the list's `pagination.total` stays the reader's own list total
- **Query (existing)**: `getCommentsCount()` in `comment-queries.ts`

---

## US-PAGES-SOCIAL-COMMENTS-RECORD-BINDING: Comments Record Binding

**As a** developer,
**I want to** put a `comments` section on a page bound to one record through `dataSource: { mode: single }`,
**so that** a detail page built with the `dataSource` binding shows that record's comments, exactly as a `collection` page already does.

### Overview

A page can bind itself to one record two ways: `collection` (slug-matched) or a page-level `dataSource: { table, mode: 'single', param }` (`src/domain/models/app/pages/page.ts`). On both, the `recordId` of a `comments` component is the page's record by default, in the thread and in the count.

An empty state and a zero count are exactly what a record with no comments would show, so these specs boot BOTH bindings in one app: `/items/:id` is the subject and `/c/:slug` the control. The two pages differ in one thing — which single-record binding the page declares.

```yaml
pages:
  - name: item-detail
    path: /items/:id
    dataSource: { table: items, mode: single, param: id }
    components:
      - type: text
        content: '$record.title' # resolves — the page binding is live
      - type: comments # resolves $record.id
        table: items
        limit: 5
      - type: comments # reads the record's total
        display: count
        table: items
```

### Acceptance Criteria

| Spec ID                            | Criterion                                                                                                                                                         | Status |
| ---------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-PAGES-COMMENTS-BIND-001        | A comments component on a `dataSource` single page resolves the bound record                                                                                      | ✅     |
| APP-PAGES-COMMENTS-BIND-002        | The thread lists the bound record's comments and only that record's                                                                                               | ✅     |
| APP-PAGES-COMMENTS-BIND-003        | The count display reports the bound record's total, not zero                                                                                                      | ✅     |
| APP-PAGES-COMMENTS-BIND-004        | A comments component that names its record as `$record.id` on a collection page resolves the row, in its thread and its count, and its composer posts to that row | ✅     |
| APP-PAGES-COMMENTS-BIND-REGRESSION | A reader opens a record detail page and finds that record's comments and count                                                                                    | ✅     |

### E2E spec ID → file mapping

| Spec ID range                                          | Spec file                                                     |
| ------------------------------------------------------ | ------------------------------------------------------------- |
| APP-PAGES-COMMENTS-BIND-001 .. -004 + -BIND-REGRESSION | `specs/pages/social/comments/comments-record-binding.spec.ts` |

### An explicit `$record.id` resolves too (`-004`)

Leaving `recordId` out is the documented spelling, and writing it as `recordId: $record.id` works too, as it does for `text`, `link`, `image`, `meta` and a button's `inputData`. A `$record.*` reference in either display's `recordId` resolves against the page's record like any other `$record.*` value; a literal `recordId` on a page bound to no record is used as written.

### Implementation References

- **Schema**: `src/domain/models/app/pages/components/component-types/specialty/comments.ts` → `commentsFields.recordId`, optional, and resolved to the page's record in BOTH displays
- **Record resolution**: `resolveCommentsFields` / `resolveCommentCountFields` (`src/presentation/render/registry/social-components-helpers.ts`)
- **No record, no island**: `commentsComponent` omits `data-island` when it has no record
- **Scope**: `APP-PAGES-COMMENTS-BIND-002` seeds a comment on a neighbouring record, so a thread listing the whole table instead of the bound record fails

---

## US-PAGES-SOCIAL-COMMENTS-MENTIONS: Mentions in the Comments Composer

**As a** developer,
**I want to** let the people writing in a `comments` thread mention a colleague by typing `@` and picking them,
**so that** the mentioned person is named in the thread and a comment automation filtered on `mentionsOnly` can notify them.

### Overview

Mentions are on by default wherever a `comments` thread offers a composer. There is no schema option: the table's `read` permission already decides who can be mentioned, and the table's `comment` permission already decides who can write.

Competitive precedent: Notion, Airtable and Linear all open a person picker on `@`, insert the person's name as a token, and keep the stored reference to the person rather than the typed text, so a rename or an unreadable reference never shows a raw identifier. Airtable offers only collaborators of the base, which is the same rule as offering only people who can read the record.

### Design decisions

- **The body is the canonical carrier.** Picking a person inserts `@<name>` in the textarea; on submit the composer replaces each picked token with `@[<user id>]`, and the server derives the comment's mentions from that markup. The optional `mentions` array of the create request serves API callers and is merged with the markup, so there is one mention list per comment whichever way it arrived.
- **Only people who can read the record are mentionable.** The picker offers readers of the record other than the writer. The server applies the same rule to every mention, from the markup or from `mentions`: an id naming someone who cannot read the record is not a mention, so it never reaches `$trigger.mentions` or `$trigger.mentionedEmails` and never fires a `mentionsOnly` automation.
- **The stored markup is never shown.** The thread renders each `@[<user id>]` as `@<name>`. A token whose user does not exist, or cannot read the record, renders as `@unknown user` — a neutral placeholder, never the markup, the id or the person's name. The name is resolved when the thread is read, so a renamed person reads with their current name.
- **A typed `@name` that was not picked is plain text.** Declining the picker (Escape) and typing the name by hand invents no markup.
- **The edit box speaks names too.** Editing a comment that holds a mention shows `@<name>` in the textarea and saves the markup back unchanged.
- **The author is never notified about their own comment.** `$trigger.mentionedEmails` drops the author, and the picker never offers the writer.

### Interaction

- Typing `@` in the top-level composer or the reply composer opens a listbox named "Mention someone" under the textarea, filtered by what follows the `@`.
- ArrowDown and ArrowUp move the active option (`aria-selected`); Enter or Tab picks it, and Enter does not submit the form while the listbox is open; Escape closes it and leaves the typed text as it is.
- A mouse click on an option picks it.
- When nobody matches, the listbox reads "No matches" and offers no option.

### Interface strings

These strings are in the engine's interface catalogue, with their French translation.

| Key                            | English               | French                              |
| ------------------------------ | --------------------- | ----------------------------------- |
| `comments.mention.label`       | Mention someone       | Mentionner quelqu'un                |
| `comments.mention.noMatches`   | No matches            | Aucun résultat                      |
| `comments.mention.loading`     | Searching…            | Recherche…                          |
| `comments.mention.loadFailed`  | Could not load people | Impossible de charger les personnes |
| `comments.mention.unknownUser` | @unknown user         | @utilisateur inconnu                |

### Acceptance Criteria

| Spec ID                                 | Criterion                                                                                                                                                     | Status |
| --------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-PAGES-COMMENTS-MENTION-001          | Typing @ in the composer offers matching people and picking one inserts their name                                                                            | ✅     |
| APP-PAGES-COMMENTS-MENTION-002          | The picker offers only people who can read the record, never the writer                                                                                       | ✅     |
| APP-PAGES-COMMENTS-MENTION-003          | The picker is driven by the keyboard — arrows move, Enter and Tab pick, Escape closes                                                                         | ✅     |
| APP-PAGES-COMMENTS-MENTION-004          | Posting a picked mention sends @[id] markup and the thread shows the name, never the id                                                                       | ✅     |
| APP-PAGES-COMMENTS-MENTION-005          | The reply composer offers the same picker and the reply shows the name                                                                                        | ✅     |
| APP-PAGES-COMMENTS-MENTION-006          | Every reader of the thread sees the mention as the name, signed in or not                                                                                     | ✅     |
| APP-PAGES-COMMENTS-MENTION-007          | A mention of someone outside the record's audience renders as @unknown user                                                                                   | ✅     |
| APP-PAGES-COMMENTS-MENTION-008          | A typed @name that was not picked stays plain text                                                                                                            | ✅     |
| APP-PAGES-COMMENTS-MENTION-009          | Editing a comment shows the mention as the name and saving keeps it                                                                                           | ✅     |
| APP-PAGES-COMMENTS-MENTION-REGRESSION   | A writer mentions colleagues from the composer and every reader sees their names                                                                              | ✅     |
| APP-PAGES-COMMENTS-MENTION-010          | The picker finds a reader even when more than 100 people who cannot read the record sort before them                                                          | ✅     |
| APP-PAGES-COMMENTS-MENTION-REGRESSION-2 | The picker reaches readers past a page of people who cannot read the record                                                                                   | ✅     |
| APP-PAGES-COMMENTS-MENTION-011          | The picker answers with a fixed number of queries however large the directory is, and offers a reader who sorts after 2,000 people who cannot read the record | ✅     |

### The picker reaches every reader (`-010`)

The candidate source searches the account directory in name order and offers up to 20 people who can read the record, however many people who cannot read it sort ahead of them.

### The picker's cost does not grow with the directory (`-011`)

Whether a person can read the record is decided inside the directory query itself, so one bounded query returns up to 20 readers in name order, whatever the size of the directory. Who is offered is exactly the people the record's audience admits, other than the writer. The spec reads the per-request statement count (`SOVRIUM_DB_QUERY_HEADER=on`) over a directory of four people and over the same directory plus 2,100 viewers, and requires the two counts to be equal.

The automation side — a mention picked in the composer firing a `mentionsOnly` comment trigger, and the server dropping mentions of people who cannot read the record — is specified in `docs/user-stories/as-developer/automations/triggers/comment-posted.md` (APP-AUTOMATION-TRIGGER-COMMENT-010 to -012).

### E2E spec ID → file mapping

| Spec ID range                                                                       | Spec file                                                               |
| ----------------------------------------------------------------------------------- | ----------------------------------------------------------------------- |
| APP-PAGES-COMMENTS-MENTION-001 .. -011 + -MENTION-REGRESSION, -MENTION-REGRESSION-2 | `specs/pages/social/comments/mentions-in-the-comments-composer.spec.ts` |

### Implementation References

- **Schema**: none — mentions are on wherever the composer is.
- **Composer**: `src/presentation/islands/comments/comment-thread-form.tsx` (top-level and reply) and the edit form in `comment-thread-item.tsx`; the picker is `comment-mention-listbox.tsx`, fed by `comment-mention-source.ts`.
- **Candidate source**: `GET /api/tables/:table/records/:id/comments/mentionable?q=` answers only accounts able to read the record, with a name and an image, never an `email`, and 404 to a caller who cannot read the record — including a caller the table's row-level read rule hides the record from, see `API-TABLES-RECORDS-COMMENTS-PERMISSION-011` in `docs/user-stories/as-developer/records-api/record-history.md` (`listMentionableUsersProgram` in `src/application/use-cases/tables/comment-mention-programs.ts`).
- **Create**: `src/presentation/api/tables/comment-create-handler.ts` parses `@[<user id>]` out of the body, merges it with `mentions`, and keeps only ids of users who can read the record before dispatching the trigger.
- **Read**: the comment list, create, single-comment read and edit responses carry, per comment, the resolved mentions (`{ id, name }`) for the tokens in its body whose user can read the record; the thread renders tokens from that list and anything else as the unknown-user placeholder. The single-comment read and the edit are `API-TABLES-RECORDS-COMMENTS-GET-008` and `-UPDATE-011` in the records-API story.
- **Client post**: `postComment` in `comment-thread-api.ts` sends `{ content, parentCommentId? }`; the markup is in `content`.

---

## US-PAGES-SOCIAL-COMMENTS-LIVE-THREAD: Live Comment Thread

**As a** developer,
**I want to** let an open comment thread follow its record live,
**so that** a reply posted by one member appears in another member's open thread without a reload, while a comment held for moderation still reaches only its moderators and its author.

### Overview

The realtime connection carries table record changes and a `comment` event — created, edited, deleted or moderated — for a record its subscriber may read. The event names the change, not its content: the thread re-reads its list on each event, so what it draws is always what the list answers this reader.

```yaml
pages:
  - name: ticket
    path: /tickets/:id
    components:
      - type: comments
        table: tickets
```

There is no key for it: an open thread follows its record for every signed-in reader. `refreshMode` on a `comments` component is refused, naming the line to delete.

### Acceptance Criteria

| Spec ID                            | Criterion                                                                                              | Status |
| ---------------------------------- | ------------------------------------------------------------------------------------------------------ | ------ |
| APP-PAGES-COMMENTS-LIVE-001        | A reply one member posts appears in another member's open thread without a reload                      | ✅     |
| APP-PAGES-COMMENTS-LIVE-002        | A comment held for moderation appears live to a moderator and to its author, and not to another member | ✅     |
| APP-PAGES-COMMENTS-LIVE-003        | A reader who may not read the record receives no comment event of it, while a reader who may does      | ✅     |
| APP-PAGES-COMMENTS-LIVE-004        | A thread written with its table and record under `props` follows its record live                       | ✅     |
| APP-PAGES-COMMENTS-LIVE-REGRESSION | Members follow a ticket thread live, moderation and record access included                             | ✅     |

### Security

A subscription to a record's comments re-checks read access on subscribe and on every event, so a permission withdrawn mid-session stops the feed; a subscriber who may not read the record receives nothing, exactly as if it had no comments. A comment pending moderation reaches moderators and its author only.

### E2E spec ID → file mapping

| Spec ID range                                          | Spec file                                                 |
| ------------------------------------------------------ | --------------------------------------------------------- |
| APP-PAGES-COMMENTS-LIVE-001 .. -003 + -LIVE-REGRESSION | `specs/pages/social/comments/live-comment-thread.spec.ts` |

### Implementation References

- **Schema**: `src/domain/models/app/pages/components/component-types/specialty/removed-keys.ts` (the refusal of `refreshMode`)
- **Wire contract**: `src/domain/models/api/realtime/realtime.ts` (the `comment` event)

---

## US-PAGES-SOCIAL-COMMENTS-FORMATTING: Formatted Text in Comments

**As a** developer,
**I want to** let the people commenting format their words,
**so that** a step-by-step answer, a link to the right page or the one word that matters reads as it was meant.

### Overview

A comment is formatted text, written in Markdown, the way the people who write comments in a work tool type it (DEC-1819).

- **The box stays a text box.** It gains a small toolbar: Bold, Italic, Link, Bulleted list and Numbered list, and Ctrl+B / Cmd+B and Ctrl+I / Cmd+I. Each writes the Markdown around the selection, so what is saved is what was typed. No heavier editor is loaded: mentions and placeholders work in it.
- **The toolbar is there from the first paint.** It is part of the page the server sends, for whoever may write, so a keyboard or screen-reader user meets a « Formatting » toolbar of five named buttons, each reachable with Tab and none disabled. What the buttons do may load on the composer's first use: a button pressed before then still formats the selection once it has loaded, and the shortcuts act once the box has been focused. A reader who may not write meets no toolbar.
- **Harmless means parsed, not spelt.** Escaped markup such as `&lt;img onerror=…&gt;` is text a reader may read; what must never reach the page is an element that runs or loads, an event-handler attribute, or a link to anything but http, https, mailto or tel.
- **The server draws it.** It renders the Markdown to HTML with raw HTML switched off and line breaks kept, passes it through the one sanitiser every piece of user HTML goes through, and returns it as `contentHtml` beside `content`. Links open with `rel="nofollow ugc noopener"`. Mentions are resolved inside that HTML: a mention reads as `@Name`, one the server cannot resolve as the engine's « unknown user » word, so the thread parses no markup (DEC-1827, `-077`).
- **Nothing to configure.** There is no key: every thread takes formatted text.
- **Out of scope**: headings, tables, images in the text, code blocks with highlighting, and a visual (WYSIWYG) editor.

### Acceptance Criteria

| Spec ID                | Criterion                                                                                                                                                                                                                                                                                    | Status |
| ---------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-PAGES-COMMENTS-066 | The comment box offers Bold, Italic, Link and the two lists in the page as sent, before anything is focused, and never to a visitor who may not write; bold and italic wrap the selected words, by button or shortcut, and the posted comment is drawn with its bold, italics, link and list | ✅     |
| APP-PAGES-COMMENTS-067 | A comment holding a script, an HTML tag with an event handler, a `javascript:` or `data:` link however it is spelt, SVG or MathML, or a mention of a person whose name carries markup, is drawn as harmless text: nothing in it runs, and no link in it leads to a script                    | ✅     |
| APP-PAGES-COMMENTS-068 | A plain comment written over several lines is drawn on as many lines                                                                                                                                                                                                                         | ✅     |
| APP-PAGES-COMMENTS-077 | A mention inside a formatted comment reads as the person's name, kept in its formatting, and its markup never shows                                                                                                                                                                          | ✅     |
| APP-PAGES-COMMENTS-078 | On a table that takes guest comments, a signed-out visitor meets the formatting toolbar beside the guest form, in the page as served, and its Bold button wraps the selected words                                                                                                           | ✅     |

### Implementation References

- **Rendering**: a Markdown renderer with raw HTML off, then `sanitizeRichTextHTML` (`@/domain/kernel/sanitize/html-sanitization`); never a second sanitiser
- **Wire shape**: `contentHtml` on `src/domain/models/api/tables/comments.ts`
- **Composer**: `src/presentation/islands/comments/` (the toolbar sits on the existing textarea)

---

## US-PAGES-SOCIAL-COMMENTS-ATTACHMENTS: Files Attached to Comments

**As a** developer,
**I want to** let the people commenting attach files,
**so that** the delivery note, the photo of the damage or the signed quote sits in the conversation about the record.

### Overview

Files belong to the comment they were posted with (DEC-1819).

- **Who**: a signed-in author. A guest comment carries no file.
- **Where the files go**: the app's storage, catalogued against the person who uploaded them, so an export lists them and an erasure removes them with their bytes.
- **How they are drawn**: each file by its name, its type and its size, as a link that downloads it. An image is drawn as a small thumbnail, loaded lazily and served as WebP through the image transform.
- **Who may open them**: a file's address answers only to someone who may read the record's comments; anyone else gets 404, as for the record itself.
- **Deleting a comment removes its files.**
- **Size**: the limit is the operator's `STORAGE_MAX_FILE_SIZE`. The composer refuses a larger file before sending it and says why.
- **Nothing to configure.** There is no key.
- **Upload**: a comment with files is posted as `multipart/form-data`, its text in `content` (still required) and its files in `files`, at most 10 a comment; the comment and its files are stored together or not at all. A guest's post carrying files is refused with 400 (DEC-1827).
- **Thumbnail address**: the file's own address with `?width=`, through the image transform.
- **Out of scope**: attaching a file to a reply's edit, comment triggers carrying the files, and a per-table file-type list.

### Acceptance Criteria

| Spec ID                | Criterion                                                                                                                                                                                                   | Status |
| ---------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-PAGES-COMMENTS-069 | A signed-in author attaches a PDF to her comment; the posted comment shows the file's name, type and size, and the file downloads as it was sent                                                            | ✅     |
| APP-PAGES-COMMENTS-070 | A file larger than the storage limit is refused in the composer before anything is sent, with a message naming the limit                                                                                    | ✅     |
| APP-PAGES-COMMENTS-071 | An attached image is drawn as a lazily loaded thumbnail, served as WebP                                                                                                                                     | ✅     |
| APP-PAGES-COMMENTS-079 | A signed-out visitor commenting as a guest is served no « Attach files » control, and a guest post carrying a file is refused, keeping neither the comment nor the file                                     | ✅     |
| APP-PAGES-COMMENTS-080 | A comment's file opens to a share recipient where the comment does: byte for byte at comment level for an approved comment, never for a pending one, and at view level exactly as to a person with no share | ✅     |

### Implementation References

- **Wire shape**: `attachments` on `src/domain/models/api/tables/comments.ts`
- **Storage**: the app's storage provider and its file catalogue, as form and record uploads use; the size limit read from `STORAGE_MAX_FILE_SIZE`
- **Thumbnails**: the runtime image transform (WebP)
- **Export and erasure**: `src/infrastructure/database/account-purge-export-coverage.ts` and the erasure census
- **Specs**: `specs/pages/social/comments/formatted-text-in-comments.spec.ts` (`-066` to `-068`, `-077`, `-078`) and `specs/pages/social/comments/files-attached-to-comments.spec.ts` (`-069` to `-071`, `-079`, `-080`). The access, deletion, export and erasure criteria live with their own stories: `API-TABLES-RECORDS-COMMENTS-CREATE-012` and `-DELETE-010` in `docs/user-stories/as-developer/records-api/record-history.md`, `API-ACCOUNT-EXPORT-028` in `docs/user-stories/as-developer/account/data-export.md`, `API-ACCOUNT-DELETE-082` in `docs/user-stories/as-developer/account/erasure-files.md`

---

## Coverage Summary

| User Story                              | Title                      | Spec Count | Status |
| --------------------------------------- | -------------------------- | ---------- | ------ |
| US-PAGES-SOCIAL-COMMENTS-001            | Comments Component Display | 14         | ✅     |
| US-PAGES-SOCIAL-COMMENTS-002            | Comment Form               | 15         | ✅     |
| US-PAGES-SOCIAL-COMMENTS-003            | Pagination and Sorting     | 13         | ✅     |
| US-PAGES-SOCIAL-COMMENTS-004            | Edit and Delete by Author  | 7          | ✅     |
| US-PAGES-SOCIAL-COMMENTS-005            | Admin Management           | 3          | ✅     |
| US-PAGES-SOCIAL-COMMENTS-006            | Comment Count Component    | 16         | ✅     |
| US-PAGES-SOCIAL-COMMENTS-RECORD-BINDING | Comments Record Binding    | 5          | ✅     |
| US-PAGES-SOCIAL-COMMENTS-MENTIONS       | Mentions in the Composer   | 13         | ✅     |
| US-PAGES-SOCIAL-COMMENTS-LIVE-THREAD    | Live Comment Thread        | 4          | ✅     |
| US-PAGES-SOCIAL-COMMENTS-FORMATTING     | Formatted Text in Comments | 5          | ✅     |
| US-PAGES-SOCIAL-COMMENTS-ATTACHMENTS    | Files Attached to Comments | 5          | ✅     |
| **Total**                               |                            | **100**    |        |
