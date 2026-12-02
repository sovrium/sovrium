/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { useCallback, useMemo, useRef, useState } from 'react'
import { useAnnouncedValue, useFieldTurnedOff } from '../hooks/use-announced-value'
import { RichTextFieldBoundary } from '../parts/crud-form/rich-text-field-boundary'
import type { RichTextFormControl } from '../parts/rich-text-editor-field/props'
import type { ReactElement } from 'react'

/**
 * `rich-text-editor` — the Tiptap editor of a `rich-text` field, addressed by a
 * page component instead of derived from a column.
 *
 * ─── THIS ISLAND IS THIN ON PURPOSE ────────────────────────────────────────
 *
 * It owns the value, the toolbar ORDER and nothing else. The editor itself —
 * the toolbar, the slash menu, the character counter, the image upload — is the
 * same `RichTextEditorField` the crud-form and the grid's inline cell editor
 * mount, reached through the same `RichTextFieldBoundary`, so all three
 * download ONE Tiptap chunk (~848 KB) between them and a page carrying none of
 * them downloads no part of it.
 *
 * Deferring through `useDeferredComponent` rather than `React.lazy` is not a
 * style choice: Suspense disconnects a suspended subtree's effects, and Tiptap's
 * cleanup destroys the editor on a 1 ms timer when that happens. The full
 * mechanism is on `useDeferredComponent`; the consequence here is that the
 * boundary must stay the entry point.
 *
 * ─── NO SUBMIT CONTROL, AND THAT IS A SAFETY PROPERTY ──────────────────────
 *
 * The value goes into a hidden input under the declared `name` — the one
 * `RichTextEditorField` already renders — and whatever form encloses the
 * component submits it, exactly as an `input` does. The component posts nothing
 * itself and wraps itself in no `<form>`. As a hosted form's question, it tells
 * the form each time its text changes, as a text area would.
 *
 * That is what lets this type be CATALOGUED. Four `schema-*-editor` types were
 * deleted in wave C1 for mounting the same library behind a Save button that
 * POSTed into the records API — [internal ref] A3 clause 2 forbids a write path inside
 * a preview frame, and [internal ref] D3 keeps the config-editing plane in paid Cloud.
 * A Save button here would put this type in that company.
 */

/**
 * The engine's fixed button order — the order `RichTextActionSchema` declares
 * its literals in, which is also the order `TOOLBAR_ACTIONS` is written in.
 *
 * `toolbar` selects WHICH actions exist, never where they sit. Two reasons it is
 * normalised here rather than left to the config: a toolbar whose order followed
 * the array would move under a reader who edited one entry of it, and the twelve
 * buttons are a keyboard the reader learns the shape of — Bold is on the left in
 * every editor they have ever used.
 *
 * Spelled out rather than imported from the editor's own `actions.ts`: that
 * module is inside the Tiptap chunk's directory, and importing a constant from
 * it to decide an ORDER would tie this island's tiny closure to the editor's for
 * a twelve-string list. The pairing is pinned by the schema, which enumerates
 * the same twelve.
 */
const ACTION_ORDER = [
  'bold',
  'italic',
  'strike',
  'heading',
  'list',
  'ordered-list',
  'code-block',
  'blockquote',
  'link',
  'image',
  'table',
  'horizontal-rule',
] as const

/** What an omitted `toolbar` offers — the six the field editor already ships. */
const DEFAULT_ACTIONS: readonly string[] = [
  'bold',
  'italic',
  'heading',
  'list',
  'link',
  'code-block',
]

interface RichTextEditorIslandProps {
  readonly className?: string
  readonly label?: string
  readonly name?: string
  readonly value?: string
  readonly toolbar?: readonly string[]
  readonly placeholder?: string
  readonly maxLength?: number
  readonly imageBucket?: string
  /** The editor's words in the page language, where they differ from English. */
  readonly words?: Readonly<Record<string, string>>
  /** A hosted form's question: the page draws the label; the text box takes its id. */
  readonly form?: boolean
  readonly id?: string
  readonly describedBy?: string
  readonly required?: boolean
  /** What was typed in the form's text area before the island mounted, by name. */
  readonly initialValues?: Readonly<Record<string, string>>
}

/**
 * Where the editor starts: the value it was served, or what the reader typed
 * in the form's text area before it mounted, read as the server reads it.
 */
const startingValue = (props: RichTextEditorIslandProps): string => {
  const served = props.value ?? ''
  const typed = props.initialValues?.[props.name ?? '']
  if (typed === undefined || typed === served) return served
  // A tag is `<` and a letter, `/` or `!`, as the server's `holdsHtmlTag` reads one.
  return /<[a-z/!]/i.test(typed) ? typed : typedAsHtml(typed)
}

/**
 * Plain text typed in the form's text area before the editor mounted, as the
 * editor's HTML: a paragraph for each run between blank lines, a `<br>` for each
 * line break, escaped by the browser itself (`append` writes text). The server
 * reads the answer again whatever the editor posts.
 */
const typedAsHtml = (typed: string): string =>
  typed
    .split(/\r?\n[ \t]*\r?\n\s*/)
    .filter((run) => run.trim() !== '')
    .map((run) => {
      const paragraph = document.createElement('p')
      run
        .trim()
        .split(/\r?\n/)
        .forEach((line, index) => {
          if (index > 0) paragraph.append(document.createElement('br'))
          paragraph.append(line)
        })
      return paragraph.outerHTML
    })
    .join('')

/** A hosted form's text box: its id, its help text, whether it is required. */
const formControlOf = (props: RichTextEditorIslandProps): RichTextFormControl | undefined =>
  props.form === true && props.id !== undefined
    ? {
        id: props.id,
        ...(props.describedBy === undefined ? {} : { describedBy: props.describedBy }),
        ...(props.required === true ? { required: true } : {}),
      }
    : undefined

export default function RichTextEditorIsland(props: RichTextEditorIslandProps): ReactElement {
  const { className, label, name, toolbar, placeholder, maxLength, imageBucket, words } = props
  const [html, setHtml] = useState(() => startingValue(props))
  const [formControl] = useState(() => formControlOf(props))
  const root = useRef<HTMLDivElement>(null)
  useAnnouncedValue(root, html, formControl === undefined ? undefined : name)
  const off = useFieldTurnedOff(root, false)

  // The editor reports `(name, value)`; this component is the only consumer, so
  // the name is discarded rather than re-checked against the prop.
  const handleChange = useCallback((_name: string, next: string) => setHtml(next), [])

  // An EMPTY array is not an omitted one: `[]` means a toolbar-free editor,
  // where the slash menu is the only way to reach a block action. So the
  // fallback is applied before the ordering, not folded into it.
  const orderedToolbar = useMemo(() => {
    const requested = toolbar ?? DEFAULT_ACTIONS
    return ACTION_ORDER.filter((action) => requested.includes(action))
  }, [toolbar])

  return (
    <div
      ref={root}
      className={className}
    >
      <RichTextFieldBoundary
        name={name ?? ''}
        value={html}
        onChange={handleChange}
        toolbar={orderedToolbar}
        placeholder={placeholder}
        maxLength={maxLength}
        displayLabel={label ?? name}
        imageBucket={imageBucket}
        words={words}
        formControl={formControl}
        disabled={off}
      />
    </div>
  )
}
