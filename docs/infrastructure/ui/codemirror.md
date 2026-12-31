# CodeMirror 6 - Code Editor

## Overview

**Package**: `@uiw/react-codemirror`, `@codemirror/state`
**Version**: @uiw/react-codemirror ^4.25.14, @codemirror/state ^6.7.6 (plus the `@codemirror/lang-*` grammars listed under Installation). The bare `codemirror` meta-package was removed on 2026-09-03 — it had zero imports, and `@uiw/react-codemirror` pulls it transitively anyway.
**Purpose**: Extensible, accessible code editor component for React with syntax highlighting, language support, and full control over appearance and behavior
**Full Reference**: https://codemirror.net/docs/

## Why CodeMirror for Sovrium

- **Modular Architecture**: Install only the language modes and extensions you need
- **React Integration**: First-class React wrapper via `@uiw/react-codemirror` with controlled/uncontrolled patterns
- **Accessibility-First**: Full keyboard navigation, ARIA attributes, and screen reader support
- **React 19 Compatible**: Hooks-based API, works with modern React patterns
- **TypeScript Native**: Complete type definitions with excellent inference
- **Extensible**: Compartments, facets, and state fields for dynamic configuration
- **Performant**: Incremental parsing, viewport-based rendering for large documents
- **Tailwind-Compatible**: Container styling with utility classes, theme customization via extensions
- **Multi-Language**: JavaScript, TypeScript, JSON, HTML, CSS, SQL, Markdown, Python, YAML out of the box
- **Code Field Type**: Maps directly to Sovrium's `code` field type for table records

## Installation

Already installed in Sovrium:

```json
{
  "dependencies": {
    "@codemirror/state": "^6.7.5",
    "@codemirror/language": "^6.12.4",
    "@codemirror/lang-javascript": "^6.2.5",
    "@codemirror/lang-json": "^6.0.2",
    "@codemirror/lang-html": "^6.4.12",
    "@codemirror/lang-css": "^6.3.1",
    "@codemirror/lang-sql": "^6.10.0",
    "@codemirror/lang-markdown": "^6.5.2",
    "@codemirror/lang-python": "^6.2.1",
    "@codemirror/lang-yaml": "^6.1.3",
    "@uiw/react-codemirror": "^4.25.11"
  }
}
```

## Package Structure

| Package                       | Purpose                                                                |
| ----------------------------- | ---------------------------------------------------------------------- |
| `codemirror`                  | Core editor bundle (view, state, commands, search, autocomplete, lint) |
| `@codemirror/lang-javascript` | JavaScript and TypeScript syntax (JSX/TSX support)                     |
| `@codemirror/lang-json`       | JSON syntax with validation                                            |
| `@codemirror/lang-html`       | HTML syntax with embedded CSS/JS support                               |
| `@codemirror/lang-css`        | CSS syntax with property/value completion                              |
| `@codemirror/lang-sql`        | SQL syntax with dialect support (PostgreSQL, MySQL, etc.)              |
| `@codemirror/lang-markdown`   | Markdown syntax with embedded code block highlighting                  |
| `@codemirror/lang-python`     | Python syntax                                                          |
| `@codemirror/lang-yaml`       | YAML syntax                                                            |
| `@uiw/react-codemirror`       | React component wrapper with hooks API                                 |

## Core Concepts

### EditorState

The immutable state of the editor, including document content, selection, and extension configuration:

```typescript
import { EditorState } from '@codemirror/state'

const state = EditorState.create({
  doc: 'const x = 42',
  extensions: [javascript({ typescript: true })],
})
```

### EditorView

The DOM representation of the editor. In Sovrium, the React wrapper manages the view lifecycle automatically:

```typescript
import { EditorView } from '@codemirror/view'

// Direct usage (rare in Sovrium - prefer the React wrapper)
const view = new EditorView({
  state,
  parent: document.getElementById('editor')!,
})
```

### Extensions

Extensions configure editor behavior. They are composed as arrays and can be nested:

```typescript
import { lineNumbers, highlightActiveLine } from '@codemirror/view'
import { history, defaultKeymap, historyKeymap } from '@codemirror/commands'
import { keymap } from '@codemirror/view'

const extensions = [
  lineNumbers(),
  highlightActiveLine(),
  history(),
  keymap.of([...defaultKeymap, ...historyKeymap]),
]
```

### Language Modes

Each language package exports a function that returns a `LanguageSupport` extension:

```typescript
import { javascript } from '@codemirror/lang-javascript'
import { json } from '@codemirror/lang-json'
import { html } from '@codemirror/lang-html'
import { css } from '@codemirror/lang-css'
import { sql, PostgreSQL } from '@codemirror/lang-sql'
import { markdown } from '@codemirror/lang-markdown'
import { python } from '@codemirror/lang-python'
import { yaml } from '@codemirror/lang-yaml'

// JavaScript with TypeScript and JSX support
javascript({ typescript: true, jsx: true })

// SQL with PostgreSQL dialect
sql({ dialect: PostgreSQL })

// Markdown with code block highlighting
markdown({ codeLanguages: languages })
```

### Compartments

Compartments allow dynamic reconfiguration of extensions without recreating the editor:

```typescript
import { Compartment } from '@codemirror/state'

const languageCompartment = new Compartment()
const readOnlyCompartment = new Compartment()

// Initial configuration
const extensions = [
  languageCompartment.of(javascript()),
  readOnlyCompartment.of(EditorState.readOnly.of(false)),
]

// Later: reconfigure dynamically
view.dispatch({
  effects: languageCompartment.reconfigure(python()),
})
```

## Basic Setup

### React Component with @uiw/react-codemirror

```tsx
import { useState } from 'react'
import CodeMirror from '@uiw/react-codemirror'
import { javascript } from '@codemirror/lang-javascript'

function CodeEditor() {
  const [value, setValue] = useState('function hello() {\n  return "world"\n}\n')

  return (
    <div className="overflow-hidden rounded-lg border">
      <CodeMirror
        value={value}
        height="300px"
        extensions={[javascript({ typescript: true })]}
        onChange={(val) => setValue(val)}
        className="text-sm"
      />
    </div>
  )
}
```

### Controlled Component with Multiple Extensions

```tsx
import { useMemo } from 'react'
import CodeMirror from '@uiw/react-codemirror'
import { javascript } from '@codemirror/lang-javascript'
import { EditorView } from '@codemirror/view'

interface CodeFieldProps {
  value: string
  onChange: (value: string) => void
  language?: string
  readOnly?: boolean
  lineNumbers?: boolean
  minLines?: number
  maxLines?: number
  tabSize?: number
}

function CodeField({
  value,
  onChange,
  language = 'javascript',
  readOnly = false,
  lineNumbers = true,
  minLines = 3,
  maxLines = 20,
  tabSize = 2,
}: CodeFieldProps) {
  const extensions = useMemo(() => {
    const exts = [getLanguageExtension(language), EditorView.lineWrapping]

    if (tabSize !== 2) {
      exts.push(EditorState.tabSize.of(tabSize))
    }

    return exts
  }, [language, tabSize])

  const minHeight = `${minLines * 1.5}em`
  const maxHeight = `${maxLines * 1.5}em`

  return (
    <div className="overflow-hidden rounded-md border border-gray-300 focus-within:border-blue-500 focus-within:ring-2 focus-within:ring-blue-200">
      <CodeMirror
        value={value}
        onChange={onChange}
        extensions={extensions}
        readOnly={readOnly}
        basicSetup={{
          lineNumbers,
          foldGutter: true,
          highlightActiveLine: !readOnly,
          bracketMatching: true,
          closeBrackets: true,
          autocompletion: true,
          tabSize,
        }}
        minHeight={minHeight}
        maxHeight={maxHeight}
        className="text-sm"
      />
    </div>
  )
}
```

### Read-Only Code Display

```tsx
import CodeMirror from '@uiw/react-codemirror'
import { json } from '@codemirror/lang-json'

function CodePreview({ code, language }: { code: string; language: string }) {
  return (
    <div className="overflow-hidden rounded-lg border bg-gray-50">
      <CodeMirror
        value={code}
        readOnly
        editable={false}
        extensions={[getLanguageExtension(language)]}
        basicSetup={{
          lineNumbers: true,
          highlightActiveLine: false,
          foldGutter: false,
        }}
        className="text-sm"
      />
    </div>
  )
}
```

## Language Support

### Available Languages

| Language   | Import                        | Extension Call                     | Notes                                               |
| ---------- | ----------------------------- | ---------------------------------- | --------------------------------------------------- |
| JavaScript | `@codemirror/lang-javascript` | `javascript()`                     | Supports JSX with `{ jsx: true }`                   |
| TypeScript | `@codemirror/lang-javascript` | `javascript({ typescript: true })` | Supports TSX with `{ typescript: true, jsx: true }` |
| JSON       | `@codemirror/lang-json`       | `json()`                           | Built-in validation                                 |
| HTML       | `@codemirror/lang-html`       | `html()`                           | Embedded CSS/JS highlighting                        |
| CSS        | `@codemirror/lang-css`        | `css()`                            | Property/value completion                           |
| SQL        | `@codemirror/lang-sql`        | `sql()`                            | Use `sql({ dialect: PostgreSQL })` for Sovrium      |
| Markdown   | `@codemirror/lang-markdown`   | `markdown()`                       | Code block highlighting                             |
| Python     | `@codemirror/lang-python`     | `python()`                         | Indentation-aware                                   |
| YAML       | `@codemirror/lang-yaml`       | `yaml()`                           | Sovrium config file format                          |

### Language Resolution Helper

Map Sovrium's `code` field `language` property to CodeMirror extensions:

```typescript
import { javascript } from '@codemirror/lang-javascript'
import { json } from '@codemirror/lang-json'
import { html } from '@codemirror/lang-html'
import { css } from '@codemirror/lang-css'
import { sql, PostgreSQL } from '@codemirror/lang-sql'
import { markdown } from '@codemirror/lang-markdown'
import { python } from '@codemirror/lang-python'
import { yaml } from '@codemirror/lang-yaml'
import type { LanguageSupport } from '@codemirror/language'

const LANGUAGE_MAP: Record<string, () => LanguageSupport> = {
  javascript: () => javascript(),
  typescript: () => javascript({ typescript: true }),
  jsx: () => javascript({ jsx: true }),
  tsx: () => javascript({ typescript: true, jsx: true }),
  json: () => json(),
  html: () => html(),
  css: () => css(),
  sql: () => sql({ dialect: PostgreSQL }),
  markdown: () => markdown(),
  python: () => python(),
  yaml: () => yaml(),
}

export function getLanguageExtension(language: string): LanguageSupport {
  const factory = LANGUAGE_MAP[language.toLowerCase()]
  if (!factory) {
    // Fallback to plain text (no language extension)
    return javascript() // Reasonable default
  }
  return factory()
}
```

### Lazy Loading Languages

For applications that support many languages, lazy-load to reduce initial bundle size:

```typescript
async function loadLanguage(language: string): Promise<LanguageSupport> {
  switch (language) {
    case 'javascript':
    case 'typescript':
    case 'jsx':
    case 'tsx': {
      const { javascript } = await import('@codemirror/lang-javascript')
      return javascript({
        typescript: language === 'typescript' || language === 'tsx',
        jsx: language === 'jsx' || language === 'tsx',
      })
    }
    case 'json': {
      const { json } = await import('@codemirror/lang-json')
      return json()
    }
    case 'sql': {
      const { sql, PostgreSQL } = await import('@codemirror/lang-sql')
      return sql({ dialect: PostgreSQL })
    }
    case 'python': {
      const { python } = await import('@codemirror/lang-python')
      return python()
    }
    case 'yaml': {
      const { yaml } = await import('@codemirror/lang-yaml')
      return yaml()
    }
    default: {
      const { javascript } = await import('@codemirror/lang-javascript')
      return javascript()
    }
  }
}
```

## Integration with TanStack Query

Fetch code content from the server and persist changes:

```tsx
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import CodeMirror from '@uiw/react-codemirror'
import { useState, useEffect } from 'react'

interface CodeRecord {
  id: string
  code: string
  language: string
}

function ServerCodeEditor({ recordId, fieldName }: { recordId: string; fieldName: string }) {
  const queryClient = useQueryClient()

  const { data, isPending, isError } = useQuery<CodeRecord>({
    queryKey: ['record', recordId, 'field', fieldName],
    queryFn: async () => {
      const res = await fetch(`/api/tables/snippets/records/${recordId}`)
      const record = await res.json()
      return {
        id: record.id,
        code: record[fieldName] ?? '',
        language: record.language ?? 'javascript',
      }
    },
  })

  const [localValue, setLocalValue] = useState('')

  useEffect(() => {
    if (data?.code) {
      setLocalValue(data.code)
    }
  }, [data?.code])

  const saveMutation = useMutation({
    mutationFn: async (code: string) => {
      const res = await fetch(`/api/tables/snippets/records/${recordId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ [fieldName]: code }),
      })
      if (!res.ok) throw new Error('Failed to save code')
      return res.json()
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['record', recordId] })
    },
  })

  if (isPending) {
    return (
      <div className="flex h-[200px] items-center justify-center rounded-lg border bg-gray-50">
        <p className="text-gray-500">Loading editor...</p>
      </div>
    )
  }

  if (isError) {
    return (
      <div className="flex h-[200px] items-center justify-center rounded-lg border bg-red-50">
        <p className="text-red-500">Failed to load code</p>
      </div>
    )
  }

  return (
    <div className="space-y-2">
      <div className="overflow-hidden rounded-lg border">
        <CodeMirror
          value={localValue}
          onChange={setLocalValue}
          extensions={[getLanguageExtension(data?.language ?? 'javascript')]}
          basicSetup={{ lineNumbers: true }}
          height="300px"
          className="text-sm"
        />
      </div>
      <button
        onClick={() => saveMutation.mutate(localValue)}
        disabled={saveMutation.isPending}
        className="rounded bg-blue-600 px-4 py-2 text-sm text-white hover:bg-blue-700 disabled:opacity-50"
      >
        {saveMutation.isPending ? 'Saving...' : 'Save'}
      </button>
    </div>
  )
}
```

## Sovrium-Specific Patterns

### Code Field Type Mapping

Sovrium's `code` field type (type literal: `'code'`) maps directly to CodeMirror configuration:

| Code Field Property   | CodeMirror Equivalent                | Description                               |
| --------------------- | ------------------------------------ | ----------------------------------------- |
| `language` (required) | `getLanguageExtension(language)`     | Syntax highlighting and language features |
| `lineNumbers`         | `basicSetup.lineNumbers`             | Show line number gutter                   |
| `readOnly`            | `readOnly` prop + `editable={false}` | Prevent editing                           |
| `minLines`            | `minHeight` (calculated)             | Minimum editor height                     |
| `maxLines`            | `maxHeight` (calculated)             | Maximum editor height (scrolls beyond)    |
| `tabSize` (1-8)       | `EditorState.tabSize.of(n)`          | Indentation width                         |

**PostgreSQL Storage**: The `code` field stores its value as `TEXT` in PostgreSQL. CodeMirror operates on the string value directly with no transformation needed.

### Presentation Layer Only

CodeMirror is strictly a presentation-layer component:

- **Editor rendering**: React components in `src/presentation/render/`
- **Code content**: Fetched via TanStack Query from API endpoints (stored as TEXT in PostgreSQL)
- **Language detection**: Determined by the `code` field's `language` property from the domain schema
- **Persistence**: Via React Hook Form submissions or TanStack Query mutations
- **Validation**: Code content validation (if any) happens in Effect.ts application layer, not in the editor

### Theme Integration

Use Sovrium's theme variables for editor styling:

```tsx
import { EditorView } from '@codemirror/view'

const sovriumTheme = EditorView.theme({
  '&': {
    fontSize: '14px',
    fontFamily: 'var(--font-mono, ui-monospace, monospace)',
  },
  '.cm-content': {
    caretColor: 'var(--color-primary, #3b82f6)',
  },
  '.cm-cursor': {
    borderLeftColor: 'var(--color-primary, #3b82f6)',
  },
  '&.cm-focused .cm-selectionBackground, .cm-selectionBackground': {
    backgroundColor: 'var(--color-primary-light, #dbeafe)',
  },
  '.cm-activeLine': {
    backgroundColor: 'var(--color-muted, #f9fafb)',
  },
  '.cm-gutters': {
    backgroundColor: 'var(--color-surface, #f3f4f6)',
    borderRight: '1px solid var(--color-border, #e5e7eb)',
  },
})

// Usage
<CodeMirror
  extensions={[sovriumTheme, getLanguageExtension('typescript')]}
  // ...
/>
```

### Integration with React Hook Form

For code fields in forms:

```tsx
import { Controller } from 'react-hook-form'
import CodeMirror from '@uiw/react-codemirror'

function CodeFieldFormInput({
  name,
  control,
  language,
  readOnly,
}: {
  name: string
  control: Control
  language: string
  readOnly?: boolean
}) {
  return (
    <Controller
      name={name}
      control={control}
      render={({ field, fieldState }) => (
        <div>
          <div className="overflow-hidden rounded-md border border-gray-300 focus-within:border-blue-500 focus-within:ring-2 focus-within:ring-blue-200">
            <CodeMirror
              value={field.value ?? ''}
              onChange={field.onChange}
              onBlur={field.onBlur}
              readOnly={readOnly}
              extensions={[getLanguageExtension(language)]}
              basicSetup={{ lineNumbers: true }}
              height="200px"
              className="text-sm"
            />
          </div>
          {fieldState.error && (
            <p className="mt-1 text-sm text-red-600">{fieldState.error.message}</p>
          )}
        </div>
      )}
    />
  )
}
```

## Key Differences from Generic Usage

- **React wrapper**: Always use `@uiw/react-codemirror` instead of direct `EditorView` instantiation
- **Code field type**: Language mode is determined by the `code` field's `language` property in the domain schema, not by user choice at runtime
- **PostgreSQL TEXT storage**: Code is stored as plain TEXT; no special serialization needed
- **Tailwind for container**: Style the wrapper `div` with Tailwind; use CodeMirror themes for editor internals
- **Server data via TanStack Query**: Code content is fetched and saved via API, not managed locally
- **Effect.ts for validation**: Content validation rules live in the application layer, not in the editor
- **SQL dialect**: Always use `PostgreSQL` dialect when instantiating the SQL language mode
- **No SSR rendering**: CodeMirror requires a DOM; render a placeholder on the server and hydrate on the client

## Best Practices for Sovrium

1. **Memoize extensions** with `useMemo` to prevent unnecessary editor recreation on re-renders
2. **Use `basicSetup` prop** on `@uiw/react-codemirror` for common defaults (line numbers, bracket matching, folding)
3. **Set explicit height** via `height`, `minHeight`, or `maxHeight` props to prevent layout shifts
4. **Use `getLanguageExtension()` helper** to map the `code` field's `language` property to the correct extension
5. **Debounce onChange** for large documents to avoid excessive state updates and re-renders
6. **Lazy-load language packages** if supporting many languages to reduce initial bundle size
7. **Use `readOnly` and `editable={false}` together** for truly non-interactive code display
8. **Apply Sovrium theme extension** for consistent styling with the application's design system
9. **Handle loading states** when fetching code from the server (show a skeleton, not a blank editor)
10. **Use `EditorState.tabSize.of(n)`** to respect the `code` field's `tabSize` configuration (1-8)

## Common Pitfalls

- Do not create extensions arrays inline in JSX (causes editor recreation on every render); memoize with `useMemo`
- Do not forget to handle the `undefined` case for code content (pass empty string `''` to `value`)
- Do not use CodeMirror for SSR; it requires a browser DOM (render a `<pre>` placeholder on the server)
- Do not import all language packages eagerly if only one or two are used; lazy-load to reduce bundle size
- Do not set both `height` and `minHeight`/`maxHeight` simultaneously (use one strategy or the other)
- Do not forget `editable={false}` alongside `readOnly` for read-only display (prevents cursor and selection)
- Do not use `sql()` without specifying the `PostgreSQL` dialect (defaults may not match Sovrium's database syntax)
- Do not mutate the `extensions` array between renders; always create a new array reference when configuration changes

## References

- Documentation: https://codemirror.net/docs/
- React wrapper: https://uiw.gitee.io/react-codemirror/
- GitHub (core): https://github.com/codemirror/dev
- GitHub (React wrapper): https://github.com/uiwjs/react-codemirror
- Language packages: https://codemirror.net/docs/community/
- Migration from v5: https://codemirror.net/docs/migration/
- System guide: https://codemirror.net/docs/guide/
- Extension examples: https://codemirror.net/examples/
