<!-- Breadcrumb: Pages > CRUD Components > Rich Text WYSIWYG Form Field -->

# Rich Text WYSIWYG Form Field

> **Feature Area**: Pages - CRUD Components - Rich Text WYSIWYG Editor
> **Schema**: `src/domain/models/app/tables/fields/field-types/text/rich-text-field.ts`, `src/domain/models/app/pages/components/action.ts`
> **E2E Specs**: `specs/pages/crud-components/rich-text-wysiwyg-form-field.spec.ts`

---

## US-PAGES-CRUD-COMPONENTS-RICH-TEXT-WYSIWYG-FORM-FIELD: Rich Text WYSIWYG Form Field

**As a** developer building an admin/editor experience (blog CMS, knowledge base, project notes, internal wiki),
**I want to** declare a `rich-text` table field and have my CRUD form auto-mount a WordPress/Notion-style block editor — with a configurable toolbar, inline image upload to a Sovrium bucket, drag-paste for images, slash commands, character-count enforcement, and HTML sanitization on submit —
**so that** content editors get a "feels like WordPress" writing experience without me wiring Tiptap, multipart upload, sanitization, or XSS-defense by hand.

### Narrative

The wire-level `rich-text` field type is fully specified at the database/storage layer (see `US-TABLES-FIELD-TYPES-TEXT-RICH-TEXT`): it accepts a `toolbar: string[]`, a `placeholder`, a `maxLength`, and a `fullTextSearch` flag. Storage is plain `TEXT` holding HTML (sanitized on write).

What this user story specifies is the **CRUD-form-side rendering** of that field — i.e., what happens when an `action.type === 'crud'` form references a `rich-text` table column. Specifically, the form must mount a Tiptap React editor whose extensions are derived from the field's `toolbar` array; the `'image'` token must wire a file picker that POSTs multipart to `/api/buckets/:name/files` (`APP-BUCKETS-CORE-*`) and inserts the returned URL as `<img src="…">`; drag-paste of an image must trigger the same upload flow; `<script>` tags and `on*` event-handler attributes must be stripped before persisting; and the editor must round-trip its HTML cleanly across record reload.

This composition is **not** asserted by `specs/tables/field-types/text/rich-text.spec.ts` (which only proves storage/round-trip at the DB level) nor by `specs/pages/crud-components/crud-with-attachment-fields.spec.ts` (which only covers cover-image attachment fields, not body-field WYSIWYG). It is a general engine primitive: any blog, CMS or wiki built on Sovrium needs it.

### Configuration

```yaml
buckets:
  - name: blog-media
    public: true
    maxFileSize: 5242880
    allowedMimeTypes: ['image/jpeg', 'image/png', 'image/webp']

tables:
  - id: 1
    name: articles
    fields:
      - id: 1
        name: title
        type: single-line-text
        required: true
      - id: 2
        name: body
        type: rich-text
        required: true
        maxLength: 50000
        toolbar: ['bold', 'italic', 'heading', 'image', 'code-block', 'table']
        placeholder: 'Write your article...'
        fullTextSearch: true

pages:
  - id: edit-article
    name: edit-article
    path: /admin/articles/:id/edit
    components:
      - type: form
        props:
          id: edit-article-form
        dataSource:
          table: articles
          mode: single
          param: id
        action:
          type: crud
          operation: update
          table: articles
          onSuccess:
            navigate: /admin/articles
```

A page form edits the article; writing a new one from a page is a `forms[]` entry placed with `formRef`.

When this configuration loads, the form for `articles.body` mounts a Tiptap editor whose toolbar exposes Bold, Italic, Heading, Image, Code Block, and Table buttons. Clicking Image opens a file picker that uploads to the `blog-media` bucket and inserts an `<img>` referencing the returned key. Drag-pasting an image performs the same upload. Slash commands (`/heading`, etc.) are wired only for tokens present in `toolbar`. Submission past `maxLength` characters is rejected client-side with a clear error. `<script>` tags and `on*` attributes are stripped before persistence.

> **Bucket-binding rule** (binds the `'image'` toolbar token to a concrete bucket name): the editor resolves `'image'` to **the single bucket declared in `buckets[]`**. The schema above declares exactly one bucket (`blog-media`), so no extra wiring is needed. Multi-bucket disambiguation (e.g. an `imageBucket` selector on `rich-text` fields) is not supported.

### Acceptance Criteria

| Spec ID                           | Criterion                                                                                                              | Status |
| --------------------------------- | ---------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-PAGES-CRUD-WYSIWYG-001        | Tiptap editor mounts in CRUD form when a form field references a `rich-text` table column                              | ✅     |
| APP-PAGES-CRUD-WYSIWYG-002        | Each `toolbar` token renders the matching button (bold, italic, heading, image, code-block, table)                     | ✅     |
| APP-PAGES-CRUD-WYSIWYG-003        | Clicking the image-toolbar button opens a file picker (NOT a URL prompt)                                               | ✅     |
| APP-PAGES-CRUD-WYSIWYG-004        | Selected image POSTs multipart to `/api/buckets/:name/files` and the returned URL is inserted as `<img src="…">`       | ✅     |
| APP-PAGES-CRUD-WYSIWYG-005        | Drag-paste an image into the editor triggers the same bucket upload + insertion flow                                   | ✅     |
| APP-PAGES-CRUD-WYSIWYG-006        | When `maxLength` is configured, character-count indicator renders and submission past the limit is rejected            | ✅     |
| APP-PAGES-CRUD-WYSIWYG-007        | Form submit sanitizes HTML: `<script>` tags and `on*` event-handler attributes are stripped before persisting          | ✅     |
| APP-PAGES-CRUD-WYSIWYG-008        | Slash command (typing `/heading` then Enter) inserts the matching block when the corresponding token is in toolbar     | ✅     |
| APP-PAGES-CRUD-WYSIWYG-009        | End-to-end round trip: save the record via the form → DB persists rendered HTML → load form again → editor re-hydrates | ✅     |
| APP-PAGES-CRUD-WYSIWYG-REGRESSION | Combined regression scenario covering all nine WYSIWYG behaviors in a single workflow                                  | ✅     |

### Implementation References

- **Rich-text field schema**: `src/domain/models/app/tables/fields/field-types/text/rich-text-field.ts` → `RichTextFieldSchema`
- **CRUD action schema**: `src/domain/models/app/pages/components/action.ts` → `CrudActionSchema`
- **Form component (Tiptap mount + image-button file picker + bucket POST)**: `src/presentation/islands/parts/rich-text-editor-field/` (`index.tsx` + `image-helpers.ts`: file picker → multipart POST → URL insertion)
- **HTML sanitizer**: `src/domain/kernel/sanitize/html-sanitization.ts` → `sanitizeRichTextHTML` (strips `<script>`, `on*` attributes, `javascript:` URLs)
- **Bucket upload endpoint**: `src/presentation/api/buckets/...` (`POST /api/buckets/:name/files` returns `201 { key }`)

### Not in this story

- **Real-time collaborative editing** — not supported.
- **Named-snapshot revisions** — `record-history` (`specs/records-api/record-history/comment-read-and-history.spec.ts`) covers change-log; named snapshots distinct from change-log are not supported.
- **Block-level autosave** — document-level autosave is covered by `specs/pages/interactivity/auto-save/form-auto-save.spec.ts`; block-level is not supported.
- **Custom Tiptap extensions registered via schema** — the `toolbar` token list is closed.
