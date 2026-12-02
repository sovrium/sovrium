/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import CharacterCount from '@tiptap/extension-character-count'
import Image from '@tiptap/extension-image'
import Link from '@tiptap/extension-link'
import Placeholder from '@tiptap/extension-placeholder'
import { Table, TableRow, TableCell, TableHeader } from '@tiptap/extension-table'
import { useEditor, EditorContent, type Editor, type Extensions } from '@tiptap/react'
import StarterKit from '@tiptap/starter-kit'
import { useCallback, useEffect, useMemo, useRef } from 'react'
import { fillPlaceholders } from '@/domain/kernel/format/placeholder-format'
import { computeFormFieldLabelClasses } from '@/presentation/design/form-layout-classes'
import {
  computeRichTextBodyBoxClasses,
  computeRichTextBodyClasses,
  computeRichTextCounterClasses,
  computeRichTextFrameClasses,
  computeRichTextOverLimitClasses,
  computeRichTextPlaceholderClasses,
} from '@/presentation/design/rich-text-editor-default-classes'
import { DEFAULT_TOOLBAR, slashMenuItemsFor } from './actions'
import { useDomInputSync, useOverLimit, usePasteImage, useSlashMenu } from './hooks'
import { insertImageAtCursor, uploadImageToBucket } from './image-helpers'
import { SlashMenu } from './slash-menu'
import { Toolbar } from './toolbar'
import type { RichTextEditorFieldProps, RichTextFormControl } from './props'

/**
 * Length of the empty Tiptap document HTML (`<p></p>`). Subtracted from the
 * raw `editor.view.dom.innerHTML.length` so the visible character counter
 * matches what the user typed, as the keystroke stop counts. The over-limit
 * line and the record form's submit check count the whole HTML instead, as
 * the server stores it.
 */
const RICH_TEXT_EMPTY_DOC_LENGTH = '<p></p>'.length // 7

/**
 * The contenteditable is the element that takes the text, so it is the one
 * text box: it carries the input group's `input-group-control` slot (the frame
 * rings while the body has focus, not while a toolbar button does), the id the
 * label's `for` names, and its name, read from the label drawn above it.
 */
function bodyEditorProps(id: string, labelId: string) {
  return {
    attributes: {
      'data-slot': 'input-group-control',
      id,
      'aria-labelledby': labelId,
      'aria-multiline': 'true',
    },
  }
}

/** The ids of the field's label and of the text box it names. */
const idsOf = (name: string) => ({
  editorId: `rich-text-${name}-editor`,
  labelId: `rich-text-${name}-label`,
})

/**
 * A hosted form's text box: the contenteditable itself is the multi-line
 * text box, carrying the field's id, its name and its help text, so the focus
 * a reader moves into it lands on the element the label and the form's error
 * marks name. `aria-invalid` and the error's id are the form script's to add.
 */
function formBodyProps(control: RichTextFormControl, label: string) {
  return {
    attributes: {
      'data-slot': 'input-group-control',
      id: control.id,
      role: 'textbox',
      'aria-multiline': 'true',
      'aria-label': label,
      ...(control.describedBy === undefined ? {} : { 'aria-describedby': control.describedBy }),
      ...(control.required === true ? { 'aria-required': 'true' } : {}),
    },
  }
}

/** The label above the editor, unless a hosted form draws its own. */
function FieldLabel({
  id,
  htmlFor,
  text,
  hidden,
}: {
  readonly id: string
  readonly htmlFor: string
  readonly text: string
  readonly hidden: boolean
}) {
  if (hidden) return undefined
  return (
    <label
      id={id}
      htmlFor={htmlFor}
      className={computeFormFieldLabelClasses()}
    >
      {text}
    </label>
  )
}

function buildExtensions(placeholder?: string, maxLength?: number, onForm = false): Extensions {
  return [
    // StarterKit ships a `link` of its own, so registering the standalone
    // extension beside it made Tiptap log `Duplicate extension names found:
    // ['link']` on every single mount. The standalone one is the registration
    // that stays, because it carries the `openOnClick: false` this editor
    // needs — a link inside an editable body is something you place the caret
    // in, not something you navigate away through — so StarterKit's is
    // switched off instead. Same shape as the CodeBlock/CodeBlockLowlight
    // guidance in `[internal ref]`.
    StarterKit.configure({ link: false }),
    Link.configure({ openOnClick: false }),
    // A hosted form's answer keeps no image, so its editor has no image node to hold one.
    ...(onForm ? [] : [Image]),
    Table.configure({ resizable: true }),
    TableRow,
    TableCell,
    TableHeader,
    ...(placeholder ? [Placeholder.configure({ placeholder })] : []),
    // A hosted form never stops her typing: it says when she passes the bound, as the server refuses.
    ...(maxLength ? [CharacterCount.configure({ limit: onForm ? null : maxLength })] : []),
  ]
}

export function RichTextEditorField({
  name,
  value,
  onChange,
  toolbar: toolbarItems = DEFAULT_TOOLBAR,
  placeholder,
  maxLength,
  displayLabel,
  imageBucket,
  words,
  formControl,
  disabled = false,
}: RichTextEditorFieldProps) {
  // The built-in `system` bucket stores an image whose field names no bucket.
  const bucket = imageBucket ?? 'system'
  const fileInputRef = useRef<HTMLInputElement>(null)
  const editorRef = useRef<Editor | null>(null)

  const extensions = buildExtensions(placeholder, maxLength, formControl !== undefined)
  const accessibleLabel = displayLabel ?? name
  const { editorId, labelId } = idsOf(name)
  const editorProps = useMemo(
    () =>
      formControl
        ? formBodyProps(formControl, accessibleLabel)
        : bodyEditorProps(editorId, labelId),
    [formControl, accessibleLabel, editorId, labelId]
  )
  const editor = useEditor({
    extensions,
    editorProps,
    content: value,
    onUpdate: ({ editor: ed }) => {
      onChange(name, ed.getHTML())
    },
  })
  editorRef.current = editor
  // A field its condition turns off is read, not typed in, until it turns on again.
  useEffect(() => editor?.setEditable(!disabled), [editor, disabled])

  // Re-sync editor content when the `value` prop changes (used by the update
  // form for round-trip rehydration — [internal ref]).
  useEffect(() => {
    if (!editor) return
    if (editor.getHTML() !== value && value !== undefined) {
      editor.commands.setContent(value, { emitUpdate: false })
    }
  }, [editor, value])

  const onImageButtonClick = useCallback(() => {
    fileInputRef.current?.click()
  }, [])

  const onFileChange = useCallback(
    async (e: React.ChangeEvent<HTMLInputElement>) => {
      const { target } = e
      const file = target.files?.[0]
      // Reset the input so the same file can be re-selected
      target.value = ''
      if (!file || !editorRef.current) return
      const url = await uploadImageToBucket(file, bucket)
      if (url) insertImageAtCursor(editorRef.current, url)
    },
    [bucket]
  )

  const slashState = useSlashMenu({ editor, toolbar: toolbarItems, onImageButtonClick, words })
  // A hosted form offers no image upload: a pasted image is not sent anywhere.
  usePasteImage({ editor, bucket: formControl ? undefined : bucket })
  const domLength = useDomInputSync({ editor, name, onChange })

  // The character counter renders the bigger of:
  //  - Tiptap's internal character count (covers normal user typing), and
  //  - the editor's raw DOM `innerHTML.length` (covers content smuggled in
  //    via `el.innerHTML = ...` — see `useDomInputSync` above and test 006).
  // Tiptap wraps empty content as `<p></p>` (RICH_TEXT_EMPTY_DOC_LENGTH
  // characters), so we subtract that baseline before comparing.
  const counter = (() => {
    if (!maxLength || !editor) return undefined
    const tiptapCount = editor.storage.characterCount?.characters?.() ?? 0
    const display = Math.max(tiptapCount, Math.max(0, domLength - RICH_TEXT_EMPTY_DOC_LENGTH))
    // Reaching the cap is what `maxLength` refuses further keystrokes at, so
    // that is where the counter has to change tone: the refusal is silent
    // otherwise, and an editor that stops accepting input without saying why
    // reads as broken rather than as full. `>=` and not `>` — the reader is
    // stopped AT the limit, not one character past it.
    return (
      <div
        data-character-count
        className={computeRichTextCounterClasses({ atLimit: display >= maxLength })}
      >
        {display}/{maxLength}
      </div>
    )
  })()

  // The bound is counted on the HTML the answer is posted and stored as, as the
  // server and the column's database check count it: the line shows exactly
  // when the answer would be refused.
  const overLimit = useOverLimit({
    editor,
    length: domLength,
    maxLength,
    mark: formControl !== undefined,
  })

  // The placeholder text needs to be rendered as a real text node (not just
  // a CSS pseudo-element) so that the spec's `toContainText` assertion finds
  // it. We hide it once the editor has content.
  const isEmpty = editor ? editor.isEmpty : true
  // The visible field name is a `<label>` whose id names the contenteditable
  // (`aria-labelledby`), so `getByLabel(/<name>/i)` and a screen reader both
  // reach the body that takes the text, the same way as for a plain-text field.
  return (
    <div data-rich-text-field={name}>
      <FieldLabel
        id={labelId}
        htmlFor={editorId}
        text={accessibleLabel}
        hidden={formControl !== undefined}
      />
      <div
        role="group"
        data-slot="input-group"
        className={computeRichTextFrameClasses()}
      >
        <Toolbar
          editor={editor}
          items={toolbarItems}
          onImageButtonClick={onImageButtonClick}
          words={words}
        />
        {/*
          The body and its prompt share a `relative` box, and that box is the
          fix rather than a wrapper for tidiness. The frame is `flex flex-col`,
          where an absolutely positioned child's static position is the
          container's content-box corner — so a prompt anchored to the FRAME
          landed on the toolbar and painted across its buttons. Anchored to the
          body instead, it starts on the first line of text, which is where a
          prompt for text belongs.

          The slash menu stays OUTSIDE this box on purpose: it is anchored to
          the frame, which is what puts it over the editor rather than inside
          the scroll of the text it is being typed into.
        */}
        <div className={computeRichTextBodyBoxClasses()}>
          <EditorContent
            editor={editor}
            // Over the limit, the group's own invalid rule edges the frame.
            aria-invalid={overLimit || undefined}
            data-slot="rich-text-editor-body"
            // `rte` is the content stylesheet
            // (`infrastructure/css/theme/rich-text-styles.ts`), which replaced
            // Tailwind Typography here in wave R-E. Typography is a good
            // stylesheet for an article and the wrong one for a field: it pinned
            // its own palette and its own type scale, so a themed app moved
            // every surface around the editor and none of the text inside it.
            // Two of the four classes that used to sit here existed only to claw
            // individual colours back — one for the dark ground, one because a
            // bold run was painted a fixed near-black that vanished on it.
            // Emphasis is a WEIGHT now: a bold run takes the same ink as the
            // paragraph around it, so one token moves all of the body at once.
            // Do not spell a Typography variable name in this file — the CSS
            // candidate corpus harvests identifiers out of comments, so naming
            // one adds a candidate and makes the generated assets drift.
            className={computeRichTextBodyClasses()}
          />
          {placeholder && isEmpty && (
            <div
              data-rich-text-placeholder
              className={computeRichTextPlaceholderClasses()}
            >
              {placeholder}
            </div>
          )}
        </div>
        <SlashMenu
          state={slashState}
          items={slashMenuItemsFor(toolbarItems, words)}
          emptyLabel={words?.['richText.noMatches']}
        />
        {counter}
        {overLimit && (
          <div
            role="alert"
            data-form-error={name}
            className={computeRichTextOverLimitClasses()}
          >
            {fillPlaceholders(
              words?.['richText.overLimit'] ?? 'Content exceeds maximum of {max} characters',
              { max: maxLength ?? 0 }
            )}
          </div>
        )}
      </div>
      {/* Hidden file input — clicking the toolbar's image button opens the
          system file picker, which the test asserts via `waitForEvent('filechooser')`. */}
      <input
        ref={fileInputRef}
        type="file"
        accept="image/*"
        hidden
        aria-hidden="true"
        tabIndex={-1}
        onChange={onFileChange}
      />
      {/* Hidden input mirrors the editor value for native form submissions and
          for E2E selectors that target the field by `[name="..."]`. */}
      <input
        type="hidden"
        name={name}
        value={value}
        readOnly
        disabled={disabled}
      />
    </div>
  )
}
