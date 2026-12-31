# Tiptap - Rich Text Editor

## Overview

**Package**: `@tiptap/react`, `@tiptap/starter-kit`, `@tiptap/pm`
**Version**: @tiptap/react ^3.35.3, @tiptap/starter-kit ^3.35.3, @tiptap/pm ^3.35.3
**Purpose**: Headless, extensible rich text editor framework for React built on ProseMirror, providing WYSIWYG editing for the `rich-text` field type
**Full Reference**: https://tiptap.dev/docs

## Why Tiptap for Sovrium

- **Headless Architecture**: Full control over UI and styling (matches TanStack Table and @dnd-kit philosophy)
- **Extension-Based**: Modular architecture where every feature is an extension (nodes, marks, plugins)
- **React 19 Compatible**: First-class React integration via `@tiptap/react` with hooks API
- **TypeScript Native**: Complete type definitions with excellent inference
- **ProseMirror Foundation**: Built on the battle-tested ProseMirror framework (used by The New York Times, Atlassian)
- **HTML Output**: Serializes to HTML for straightforward PostgreSQL TEXT column storage
- **Tailwind-Friendly**: No imposed styles; render the editor with utility classes via Tailwind Typography plugin
- **Collaborative-Ready**: Architecture supports real-time collaboration via Y.js (future feature)
- **Configurable Toolbar**: Extensions map directly to toolbar buttons, matching Sovrium's configuration-driven approach
- **Lightweight Core**: Only load the extensions you need; StarterKit bundles the essentials

## Installation

Already installed in Sovrium:

```json
{
  "dependencies": {
    "@tiptap/react": "^3.32.2",
    "@tiptap/starter-kit": "^3.32.2",
    "@tiptap/pm": "^3.32.2",
    "@tiptap/extension-link": "^3.32.2",
    "@tiptap/extension-image": "^3.32.2",
    "@tiptap/extension-table": "^3.32.2",
    "@tiptap/extension-placeholder": "^3.32.2",
    "@tiptap/extension-character-count": "^3.32.2",
    "@tiptap/extension-code-block-lowlight": "^3.32.2"
  }
}
```

## Package Structure

| Package                                 | Purpose                                                                                      |
| --------------------------------------- | -------------------------------------------------------------------------------------------- |
| `@tiptap/react`                         | React integration: `useEditor` hook, `EditorContent` component, `BubbleMenu`, `FloatingMenu` |
| `@tiptap/starter-kit`                   | Bundle of essential extensions: paragraphs, headings, bold, italic, lists, code blocks, etc. |
| `@tiptap/pm`                            | ProseMirror core libraries (model, state, view, transform, commands)                         |
| `@tiptap/extension-link`                | Clickable hyperlinks with URL validation and auto-detection                                  |
| `@tiptap/extension-image`               | Inline and block images with src, alt, and title attributes                                  |
| `@tiptap/extension-table`               | Tables with rows, cells, headers, and cell merging                                           |
| `@tiptap/extension-placeholder`         | Placeholder text when the editor is empty                                                    |
| `@tiptap/extension-character-count`     | Character and word count tracking (integrates with `maxLength`)                              |
| `@tiptap/extension-code-block-lowlight` | Syntax-highlighted code blocks using lowlight (Highlight.js)                                 |

## Core Concepts

### Editor Instance

The editor is the central object managing document state, extensions, and commands:

```typescript
import { useEditor } from '@tiptap/react'
import StarterKit from '@tiptap/starter-kit'

const editor = useEditor({
  extensions: [StarterKit],
  content: '<p>Hello World</p>',
  onUpdate: ({ editor }) => {
    const html = editor.getHTML()
    // Save HTML to state or server
  },
})
```

### Extensions

Extensions add functionality to the editor. There are three types:

| Type        | Purpose                                | Examples                                    |
| ----------- | -------------------------------------- | ------------------------------------------- |
| **Nodes**   | Block-level or inline content elements | Paragraph, Heading, Image, Table, CodeBlock |
| **Marks**   | Inline formatting applied to text      | Bold, Italic, Link, Code, Strike            |
| **Plugins** | Editor behavior and UI features        | Placeholder, CharacterCount, History        |

### Commands

Commands modify the editor state programmatically:

```typescript
// Toggle bold formatting
editor.chain().focus().toggleBold().run()

// Insert content
editor.chain().focus().insertContent('<p>New paragraph</p>').run()

// Set heading level
editor.chain().focus().toggleHeading({ level: 2 }).run()

// Check if a mark is active
const isBold = editor.isActive('bold')
const isH2 = editor.isActive('heading', { level: 2 })
```

### Content: HTML vs JSON

Tiptap supports both HTML and JSON content formats:

```typescript
// Get content as HTML (used for PostgreSQL TEXT storage)
const html = editor.getHTML()
// '<h2>Title</h2><p>Paragraph with <strong>bold</strong> text.</p>'

// Get content as JSON (ProseMirror document structure)
const json = editor.getJSON()
// { type: 'doc', content: [{ type: 'heading', attrs: { level: 2 }, ... }] }

// Set content from HTML
editor.commands.setContent('<p>Updated content</p>')

// Set content from JSON
editor.commands.setContent({ type: 'doc', content: [...] })
```

**Sovrium uses HTML output** (`editor.getHTML()`) for storage in PostgreSQL TEXT columns. This keeps the storage format simple and queryable with full-text search.

## Basic Setup

```tsx
import { useEditor, EditorContent } from '@tiptap/react'
import StarterKit from '@tiptap/starter-kit'

interface RichTextEditorProps {
  content: string
  onChange: (html: string) => void
  editable?: boolean
}

function RichTextEditor({ content, onChange, editable = true }: RichTextEditorProps) {
  const editor = useEditor({
    extensions: [StarterKit],
    content,
    editable,
    onUpdate: ({ editor }) => {
      onChange(editor.getHTML())
    },
    editorProps: {
      attributes: {
        class: 'rte max-w-none focus:outline-none min-h-[150px] px-4 py-3',
      },
    },
  })

  if (!editor) return null

  return (
    <div className="rounded-lg border border-gray-300 focus-within:border-blue-500 focus-within:ring-1 focus-within:ring-blue-500">
      <EditorContent editor={editor} />
    </div>
  )
}
```

### Read-Only Rendering

For displaying saved rich text content without editing:

```tsx
function RichTextDisplay({ content }: { content: string }) {
  const editor = useEditor({
    extensions: [StarterKit],
    content,
    editable: false,
    editorProps: {
      attributes: {
        class: 'rte max-w-none',
      },
    },
  })

  return <EditorContent editor={editor} />
}
```

## Toolbar Configuration

The `rich-text` field type accepts an optional `toolbar` array that determines which formatting options are available. Each toolbar item maps to a Tiptap extension and command.

### Toolbar Item Mapping

| Toolbar Item       | Extension                   | Command                    | Mark/Node |
| ------------------ | --------------------------- | -------------------------- | --------- |
| `'bold'`           | StarterKit (Bold)           | `toggleBold()`             | Mark      |
| `'italic'`         | StarterKit (Italic)         | `toggleItalic()`           | Mark      |
| `'strike'`         | StarterKit (Strike)         | `toggleStrike()`           | Mark      |
| `'code'`           | StarterKit (Code)           | `toggleCode()`             | Mark      |
| `'heading'`        | StarterKit (Heading)        | `toggleHeading({ level })` | Node      |
| `'bulletList'`     | StarterKit (BulletList)     | `toggleBulletList()`       | Node      |
| `'orderedList'`    | StarterKit (OrderedList)    | `toggleOrderedList()`      | Node      |
| `'blockquote'`     | StarterKit (Blockquote)     | `toggleBlockquote()`       | Node      |
| `'codeBlock'`      | CodeBlockLowlight           | `toggleCodeBlock()`        | Node      |
| `'link'`           | Link                        | `toggleLink({ href })`     | Mark      |
| `'image'`          | Image                       | `setImage({ src, alt })`   | Node      |
| `'table'`          | Table                       | `insertTable()`            | Node      |
| `'horizontalRule'` | StarterKit (HorizontalRule) | `setHorizontalRule()`      | Node      |

### Toolbar Component

```tsx
import { Editor } from '@tiptap/react'

interface ToolbarProps {
  editor: Editor
  items?: string[]
}

const defaultToolbar = [
  'bold',
  'italic',
  'strike',
  'heading',
  'bulletList',
  'orderedList',
  'blockquote',
  'codeBlock',
  'link',
  'horizontalRule',
]

function Toolbar({ editor, items = defaultToolbar }: ToolbarProps) {
  return (
    <div className="flex flex-wrap gap-1 border-b border-gray-200 px-3 py-2">
      {items.includes('bold') && (
        <ToolbarButton
          onClick={() => editor.chain().focus().toggleBold().run()}
          isActive={editor.isActive('bold')}
          title="Bold"
        >
          B
        </ToolbarButton>
      )}
      {items.includes('italic') && (
        <ToolbarButton
          onClick={() => editor.chain().focus().toggleItalic().run()}
          isActive={editor.isActive('italic')}
          title="Italic"
        >
          I
        </ToolbarButton>
      )}
      {items.includes('heading') && (
        <>
          <ToolbarButton
            onClick={() => editor.chain().focus().toggleHeading({ level: 1 }).run()}
            isActive={editor.isActive('heading', { level: 1 })}
            title="Heading 1"
          >
            H1
          </ToolbarButton>
          <ToolbarButton
            onClick={() => editor.chain().focus().toggleHeading({ level: 2 }).run()}
            isActive={editor.isActive('heading', { level: 2 })}
            title="Heading 2"
          >
            H2
          </ToolbarButton>
        </>
      )}
      {items.includes('bulletList') && (
        <ToolbarButton
          onClick={() => editor.chain().focus().toggleBulletList().run()}
          isActive={editor.isActive('bulletList')}
          title="Bullet List"
        >
          UL
        </ToolbarButton>
      )}
      {items.includes('orderedList') && (
        <ToolbarButton
          onClick={() => editor.chain().focus().toggleOrderedList().run()}
          isActive={editor.isActive('orderedList')}
          title="Ordered List"
        >
          OL
        </ToolbarButton>
      )}
      {/* Additional toolbar items follow the same pattern */}
    </div>
  )
}

interface ToolbarButtonProps {
  onClick: () => void
  isActive: boolean
  title: string
  children: React.ReactNode
}

function ToolbarButton({ onClick, isActive, title, children }: ToolbarButtonProps) {
  return (
    <button
      type="button"
      onClick={onClick}
      title={title}
      className={`rounded px-2 py-1 text-sm font-medium transition-colors ${
        isActive
          ? 'bg-blue-100 text-blue-700'
          : 'text-gray-600 hover:bg-gray-100 hover:text-gray-900'
      }`}
    >
      {children}
    </button>
  )
}
```

### Complete Editor with Toolbar

```tsx
function RichTextField({
  content,
  onChange,
  toolbar,
  placeholder,
  maxLength,
}: {
  content: string
  onChange: (html: string) => void
  toolbar?: string[]
  placeholder?: string
  maxLength?: number
}) {
  const editor = useEditor({
    extensions: [
      StarterKit,
      Link.configure({ openOnClick: false }),
      Image,
      Table.configure({ resizable: true }),
      Placeholder.configure({ placeholder: placeholder ?? 'Start writing...' }),
      ...(maxLength ? [CharacterCount.configure({ limit: maxLength })] : []),
    ],
    content,
    onUpdate: ({ editor }) => {
      onChange(editor.getHTML())
    },
    editorProps: {
      attributes: {
        class: 'rte max-w-none focus:outline-none min-h-[150px] px-4 py-3',
      },
    },
  })

  if (!editor) return null

  return (
    <div className="rounded-lg border border-gray-300 focus-within:border-blue-500 focus-within:ring-1 focus-within:ring-blue-500">
      <Toolbar
        editor={editor}
        items={toolbar}
      />
      <EditorContent editor={editor} />
      {maxLength && (
        <div className="border-t border-gray-200 px-3 py-1 text-right text-xs text-gray-400">
          {editor.storage.characterCount.characters()} / {maxLength}
        </div>
      )}
    </div>
  )
}
```

## Extensions

### StarterKit

Bundles essential extensions in a single import:

```typescript
import StarterKit from '@tiptap/starter-kit'

StarterKit.configure({
  heading: { levels: [1, 2, 3] },
  codeBlock: false, // Disable to use CodeBlockLowlight instead
  history: { depth: 100 },
})
```

**Included extensions**: Document, Paragraph, Text, Bold, Italic, Strike, Code, Heading, BulletList, OrderedList, ListItem, Blockquote, CodeBlock, HorizontalRule, HardBreak, History, Dropcursor, Gapcursor.

### Link

Hyperlinks with URL validation and paste auto-detection:

```typescript
import Link from '@tiptap/extension-link'

Link.configure({
  openOnClick: false, // Don't navigate on click in edit mode
  autolink: true, // Auto-detect URLs while typing
  linkOnPaste: true, // Convert pasted URLs to links
  HTMLAttributes: {
    class: 'text-blue-600 underline hover:text-blue-800',
    rel: 'noopener noreferrer',
    target: '_blank',
  },
})
```

### Image

Inline and block images:

```typescript
import Image from '@tiptap/extension-image'

Image.configure({
  inline: false, // Block-level images
  allowBase64: false, // Only URL-based images (use Storage service for uploads)
  HTMLAttributes: {
    class: 'rounded-lg max-w-full h-auto',
  },
})

// Insert an image
editor
  .chain()
  .focus()
  .setImage({
    src: '/api/buckets/default/files/images/photo.jpg',
    alt: 'Description of the image',
    title: 'Image title',
  })
  .run()
```

### Table

Tables with rows, cells, and header cells:

```typescript
import Table from '@tiptap/extension-table'
import TableRow from '@tiptap/extension-table-row'
import TableCell from '@tiptap/extension-table-cell'
import TableHeader from '@tiptap/extension-table-header'

// Note: Table extension requires TableRow, TableCell, TableHeader
Table.configure({
  resizable: true,
  HTMLAttributes: {
    class: 'border-collapse border border-gray-300',
  },
})

// Insert a 3x3 table
editor.chain().focus().insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run()

// Add/delete rows and columns
editor.chain().focus().addRowAfter().run()
editor.chain().focus().deleteRow().run()
editor.chain().focus().addColumnAfter().run()
editor.chain().focus().deleteColumn().run()
```

### Placeholder

Empty editor placeholder text:

```typescript
import Placeholder from '@tiptap/extension-placeholder'

Placeholder.configure({
  placeholder: 'Start writing your content...',
  emptyEditorClass:
    'before:content-[attr(data-placeholder)] before:text-gray-400 before:float-left before:h-0 before:pointer-events-none',
})
```

### CharacterCount

Character and word counting with optional limits:

```typescript
import CharacterCount from '@tiptap/extension-character-count'

CharacterCount.configure({
  limit: 5000, // Maximum characters (maps to rich-text field maxLength)
})

// Access counts
const characters = editor.storage.characterCount.characters()
const words = editor.storage.characterCount.words()
```

### CodeBlockLowlight

Syntax-highlighted code blocks:

```typescript
import CodeBlockLowlight from '@tiptap/extension-code-block-lowlight'
import { common, createLowlight } from 'lowlight'

const lowlight = createLowlight(common)

CodeBlockLowlight.configure({
  lowlight,
  HTMLAttributes: {
    class: 'rounded-lg bg-gray-900 p-4 text-sm text-gray-100',
  },
})
```

**Note**: The `lowlight` package and desired language grammars must be installed separately if using CodeBlockLowlight.

## Integration with TanStack Query

### Fetching Rich Text Content

```typescript
import { useQuery } from '@tanstack/react-query'

function RecordRichTextField({ tableSlug, recordId, fieldName }: {
  tableSlug: string
  recordId: string
  fieldName: string
}) {
  const { data, isPending, isError } = useQuery({
    queryKey: ['record', tableSlug, recordId],
    queryFn: async () => {
      const response = await fetch(`/api/tables/${tableSlug}/records/${recordId}`)
      if (!response.ok) throw new Error('Failed to fetch record')
      return response.json()
    },
  })

  if (isPending) return <div className="h-[200px] animate-pulse rounded-lg bg-gray-100" />
  if (isError) return <div className="text-red-600">Failed to load content</div>

  return (
    <RichTextEditor
      content={data[fieldName] ?? ''}
      onChange={(html) => {
        // Debounced save via mutation
      }}
    />
  )
}
```

### Saving Rich Text Content

```typescript
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useDebouncedCallback } from 'use-debounce'

function EditableRichText({ tableSlug, recordId, fieldName, initialContent }: {
  tableSlug: string
  recordId: string
  fieldName: string
  initialContent: string
}) {
  const queryClient = useQueryClient()

  const updateMutation = useMutation({
    mutationFn: async (html: string) => {
      const response = await fetch(`/api/tables/${tableSlug}/records/${recordId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ [fieldName]: html }),
      })
      if (!response.ok) throw new Error('Failed to save')
      return response.json()
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['record', tableSlug, recordId] })
    },
  })

  const debouncedSave = useDebouncedCallback((html: string) => {
    updateMutation.mutate(html)
  }, 1000)

  return (
    <div>
      <RichTextEditor
        content={initialContent}
        onChange={debouncedSave}
      />
      {updateMutation.isPending && (
        <p className="mt-1 text-xs text-gray-400">Saving...</p>
      )}
    </div>
  )
}
```

## SSR with Hono

Render rich text content server-side using `generateHTML` from `@tiptap/html`:

```typescript
import { generateHTML } from '@tiptap/html'
import StarterKit from '@tiptap/starter-kit'
import Link from '@tiptap/extension-link'
import Image from '@tiptap/extension-image'

// If content is stored as JSON (alternative approach)
function renderRichTextFromJSON(json: object): string {
  return generateHTML(json, [StarterKit, Link, Image])
}
```

Since Sovrium stores HTML directly, server-side rendering is straightforward:

```typescript
import { Hono } from 'hono'

const app = new Hono()

app.get('/records/:id', async (c) => {
  const record = await fetchRecord(c.req.param('id'))

  // HTML content is stored directly in the TEXT column
  const richTextHtml = record.description // Already HTML string

  return c.html(`
    <article class="rte max-w-none">
      ${richTextHtml}
    </article>
  `)
})
```

**Sanitization**: Always sanitize stored HTML before rendering server-side to prevent XSS. Sanitize via the single canonical `sanitizeRichTextHTML` from `@/domain/utils/html-sanitization` (standing rule S2) — never add a second sanitizer, and never use browser-only `dompurify` under SSR.

## Sovrium-Specific Patterns

### Rich-Text Field to Tiptap Mapping

The `rich-text` field type in `src/domain/models/app/` maps directly to a Tiptap editor instance:

| Field Property      | Tiptap Mapping                           | Description                                     |
| ------------------- | ---------------------------------------- | ----------------------------------------------- |
| `type: 'rich-text'` | `useEditor` + `EditorContent`            | Renders a Tiptap WYSIWYG editor                 |
| `toolbar`           | Extension selection + toolbar buttons    | Determines which formatting tools are available |
| `placeholder`       | `Placeholder.configure({ placeholder })` | Empty editor placeholder text                   |
| `maxLength`         | `CharacterCount.configure({ limit })`    | Maximum character limit                         |
| `fullTextSearch`    | PostgreSQL tsvector on HTML content      | Enables full-text search indexing               |
| `collaborative`     | Future Y.js integration                  | Reserved for real-time collaboration            |

### Field Type Taxonomy

Tiptap is the editor for `rich-text`. There is no separate `document` field type:

| Field Type         | Editor             | Storage     | Use Case                                   |
| ------------------ | ------------------ | ----------- | ------------------------------------------ |
| `single-line-text` | Plain `<input>`    | VARCHAR     | Names, titles, short text                  |
| `long-text`        | Plain `<textarea>` | TEXT        | Descriptions, notes, plain multiline       |
| `rich-text`        | Tiptap WYSIWYG     | TEXT (HTML) | Formatted content, articles, documentation |

### Presentation Layer Only

Tiptap is strictly a presentation-layer component:

- **Editor rendering**: React components in `src/presentation/render/`
- **Content storage**: HTML string in PostgreSQL TEXT column
- **Content validation**: Effect Schema validates the field configuration; Tiptap handles editor state
- **Content fetching**: Via TanStack Query from API endpoints
- **Business rules**: Field permissions (read/write per role) enforced in the application layer via Effect.ts

### PostgreSQL Storage

Rich text content is stored as HTML in a TEXT column:

```sql
-- Example: contacts table with a rich-text "notes" field
CREATE TABLE contacts (
  id SERIAL PRIMARY KEY,
  name VARCHAR(255) NOT NULL,
  notes TEXT  -- Stores HTML: '<h2>Meeting Notes</h2><p>Discussed...</p>'
);

-- Full-text search on rich text (strip HTML tags)
CREATE INDEX idx_contacts_notes_fts
  ON contacts
  USING gin(to_tsvector('english', regexp_replace(notes, '<[^>]+>', ' ', 'g')));
```

## Key Differences from Generic Usage

- **HTML storage, not JSON**: Sovrium stores `editor.getHTML()` in PostgreSQL TEXT columns for simplicity and full-text search compatibility. JSON storage is not used.
- **The `.rte` content block for styling**: The editor content area and read-only rich-text displays carry the `rte` class, a small plain-CSS stylesheet composed into the compiled CSS (`src/infrastructure/css/theme/rich-text-styles.ts`) that reads the theme's tokens. `@tailwindcss/typography` was retired on 2026-10-16: its palette and type scale fought the theme, and markdown articles are set by shadcn/ui's Typeset instead.
- **Configuration-driven toolbar**: The toolbar is not hardcoded; it comes from the `rich-text` field schema configuration (`toolbar` property), matching Sovrium's configuration-as-code philosophy.
- **No direct ProseMirror usage**: Always use Tiptap's extension API and commands. Do not import from `prosemirror-*` packages directly; use `@tiptap/pm` for any ProseMirror types needed.
- **Image uploads via Storage service**: Images are uploaded to the Sovrium Storage service (S3/local) and referenced by URL. Do not use base64 inline images.
- **Debounced auto-save**: Rich text changes are saved via debounced TanStack Query mutations (1-2 second delay), not on every keystroke.

## Best Practices for Sovrium

1. **Always use `useEditor` hook** from `@tiptap/react` to create editor instances (never instantiate `Editor` class directly in React components)
2. **Apply the `rte` class** to the editor content area (and read-only displays) for consistent text styling
3. **Debounce save operations** with a 1-2 second delay to avoid excessive API calls during typing
4. **Use `editable: false`** for read-only display of rich text content (reuses the same rendering pipeline)
5. **Configure extensions based on `toolbar` prop** to match the field schema configuration
6. **Store HTML, not JSON** in PostgreSQL TEXT columns for simplicity and full-text search support
7. **Sanitize HTML** before rendering server-side to prevent XSS attacks
8. **Handle `null` editor state** by checking `if (!editor) return null` before rendering toolbar or content
9. **Use `editor.chain().focus()...run()`** pattern for all commands to maintain editor focus
10. **Set `openOnClick: false`** on the Link extension to prevent navigation while editing
11. **Limit heading levels** to 1-3 via `StarterKit.configure({ heading: { levels: [1, 2, 3] } })` for consistent document structure
12. **Use `CharacterCount` extension** when `maxLength` is defined on the field to enforce limits client-side

## Common Pitfalls

- Do not use `editor.getJSON()` for PostgreSQL storage; use `editor.getHTML()` for TEXT column compatibility and full-text search
- Do not import ProseMirror packages directly (`prosemirror-model`, `prosemirror-state`); use `@tiptap/pm` for any needed ProseMirror types
- Do not render toolbar buttons without checking `editor` is not null (it is null during initial render)
- Do not forget to call `.run()` at the end of a command chain (commands are not executed without it)
- Do not use `editor.destroy()` manually in React; `useEditor` handles cleanup on unmount
- Do not store unsanitized HTML from the editor; always sanitize before server-side rendering
- Do not enable `allowBase64: true` on the Image extension; use the Storage service for image uploads
- Do not create a new `useEditor` instance on every render; the hook manages the lifecycle internally
- Do not use both `StarterKit`'s CodeBlock and `CodeBlockLowlight` simultaneously; disable CodeBlock in StarterKit when using the lowlight variant
- Do not use `prose` classes: the typography plugin is gone, so they produce no CSS

## References

- Documentation: https://tiptap.dev/docs
- GitHub: https://github.com/ueberdosis/tiptap
- React integration: https://tiptap.dev/docs/editor/getting-started/install/react
- Extensions: https://tiptap.dev/docs/editor/extensions
- Commands: https://tiptap.dev/docs/editor/api/commands
- StarterKit: https://tiptap.dev/docs/editor/extensions/functionality/starterkit
- ProseMirror: https://prosemirror.net/
