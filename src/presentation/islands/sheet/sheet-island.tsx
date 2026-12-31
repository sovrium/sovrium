/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * spreadsheet island: the `sheet` field of one record, edited in place. The
 * server mounts it only for a reader of the field, with the document as she
 * may read it; `writable` is set only when she may also write it, and only
 * then is any editing control drawn (the Formula bar, typing into a cell, the
 * header menus, Add sheet, renaming a tab). Every edit is a batch sent to the
 * operations endpoint (`use-sheet-document.ts`); the endpoint stays the judge.
 *
 * Keys on the grid: the arrows (to the headers too), Home and End (with Ctrl
 * or ⌘ the sheet's first and last cell), PageUp and PageDown move; Enter or
 * F2 edits the selected cell and typing replaces it; in a cell, Enter saves
 * and goes down, Tab saves and goes right (Shift the other way), Escape puts
 * it back; Delete empties it; on a header, Enter, Space, ArrowDown, Shift+F10
 * or the menu key opens its menu. Tab outside an edit leaves the grid.
 */

import { useId, useMemo, type ReactElement } from 'react'
import { SheetDrawnClasses } from './sheet-classes'
import {
  cancelDraft,
  isCellPlace,
  pressCell,
  runEditorKey,
  runGridKey,
  saveDown,
} from './sheet-commands'
import { SheetDataButton, SheetDataOverlay } from './sheet-data-tools'
import { spellcheckOf, type Batch } from './sheet-edits'
import { SheetFormulaBar } from './sheet-formula-bar'
import { SheetGrid } from './sheet-grid'
import { SheetHeaderMenu } from './sheet-header-menu'
import { statusLineOf } from './sheet-save-status'
import { SheetTabs } from './sheet-tabs'
import { SheetToolButtons, SheetToolOverlays } from './sheet-toolbar'
import { errorDescriptionOf, sheetWordsOf } from './sheet-words'
import { useSheetDataTools } from './use-sheet-data-tools'
import { useSayingSubmit, useSheetDocument, type Heard } from './use-sheet-document'
import { useSheetEngine } from './use-sheet-engine'
import { gridDrawOf, useSheetWorkbook } from './use-sheet-workbook'
import type { SheetCommandContext } from './sheet-commands'
import type { SheetWords } from './sheet-words'
import type { SheetWorkbook } from './use-sheet-workbook'
import type { SheetDocument } from '@/domain/models/app/tables/fields/field-types/advanced/sheet-field-document'

/** What the area over the tabs works with: the document shown and how to change it. */
interface AreaInput {
  readonly document: SheetDocument
  readonly strings: Readonly<Record<string, string>> | undefined
  readonly submit: (operations: Batch, saying?: string, heard?: Heard) => boolean
}

export interface SheetIslandProps {
  readonly table: string
  readonly recordId: string
  readonly field: string
  readonly document: SheetDocument
  readonly writable?: boolean
  readonly maxCells: number
  readonly maxBytes: number
  /** The `spreadsheet.*` words in the page language, where they differ from English. */
  readonly uiStrings?: Readonly<Record<string, string>>
  /** The tool buttons' and menus' classes with their types' entries (`SheetDrawnClasses`). */
  readonly drawnClasses?: Readonly<Record<string, string>>
}

/** The selected cell's editor while text is typed into the cell itself. */
const cellEditingOf = (
  context: SheetCommandContext,
  words: SheetWords,
  document: SheetDocument
) => {
  const { cursor, address } = context
  const { draft } = cursor
  if (draft?.origin !== 'cell') return undefined
  return {
    label: words('spreadsheet.cell', { address }),
    text: draft.text,
    spellcheck: spellcheckOf(document, draft.text),
    onChange: (text: string) => cursor.setDraft({ text, origin: 'cell' }),
    onKeyDown: runEditorKey.bind(undefined, context),
  }
}

/** The grid of the sheet shown, in the panel its tab controls. */
function SheetPanel({
  context,
  words,
  workbook,
  panelId,
  area,
}: {
  readonly context: SheetCommandContext
  readonly words: SheetWords
  readonly workbook: SheetWorkbook
  readonly panelId: string
  readonly area: AreaInput
}): ReactElement {
  const { sheet, cursor, stored, writable } = context
  const draw = gridDrawOf(context, workbook, words)
  return (
    <div
      role="tabpanel"
      id={panelId}
      aria-labelledby={`${panelId}-tab-${sheet.id}`}
    >
      <SheetGrid
        {...{ sheet, writable, draw }}
        selection={cursor.selection}
        editing={cellEditingOf(context, words, area.document)}
        describeError={(code) => errorDescriptionOf(words, code)}
        focusTurn={cursor.focusTurn}
        onPageRows={workbook.setPageRows}
        onPress={(to, extend) => pressCell(context, to, extend)}
        onOpen={writable ? () => cursor.begin(stored, 'cell') : undefined}
        onKeyDown={(event) => runGridKey(context, event)}
      />
    </div>
  )
}

/**
 * The Formula bar and a writer's Data menu over the grid of the sheet shown,
 * in the panel its tab controls.
 */
function SheetArea({
  context,
  words,
  workbook,
  panelId,
  area,
}: {
  readonly context: SheetCommandContext
  readonly words: SheetWords
  readonly workbook: SheetWorkbook
  readonly panelId: string
  readonly area: AreaInput
}): ReactElement {
  const { sheet, cursor, stored, writable } = context
  const content = cursor.draft?.text ?? stored
  const { selection } = cursor
  const selected = context.range.multi ? workbook.name : undefined
  const tools = useSheetDataTools({
    ...area,
    sheet,
    selection,
    selected,
    words,
    announce: context.announce,
  })
  return (
    <>
      <SheetFormulaBar
        words={words}
        address={workbook.name}
        content={content}
        spellcheck={spellcheckOf(area.document, content)}
        writable={writable && isCellPlace(cursor.selection)}
        onGo={workbook.go}
        onChange={(text) => cursor.setDraft({ text, origin: 'bar' })}
        onCommit={() => saveDown(context)}
        onCancel={() => cancelDraft(context)}
      >
        <SheetToolButtons {...{ find: workbook.find, format: workbook.format, writable, words }} />
        {writable && (
          <SheetDataButton
            tools={tools}
            words={words}
          />
        )}
      </SheetFormulaBar>
      <SheetPanel {...{ context, words, workbook, panelId, area }} />
      <SheetToolOverlays
        {...{ find: workbook.find, format: workbook.format, strings: area.strings }}
        prefill={workbook.name}
      />
      {writable && (
        <SheetDataOverlay
          tools={tools}
          strings={area.strings}
        />
      )}
    </>
  )
}

export default function SheetIsland(props: SheetIslandProps): ReactElement | null {
  const { table, recordId, field, maxCells, maxBytes } = props
  const writable = props.writable === true
  const words = useMemo(() => sheetWordsOf(props.uiStrings), [props.uiStrings])
  const target = useMemo(() => ({ table, recordId, field }), [table, recordId, field])
  const limits = useMemo(() => ({ maxCells, maxBytes }), [maxCells, maxBytes])
  const sheetDocument = useSheetDocument(target, props.document, limits, words)
  const { document, notice, status, submit, announce } = sheetDocument
  // What the status line says once the last change is saved: a clean-up's counts, or `Saved.`
  const { saying, submitSaying } = useSayingSubmit(submit)
  const workbook = useSheetWorkbook({ document, writable, words, submit: submitSaying, announce })
  const area = useMemo(
    () => ({ document, strings: props.uiStrings, submit: submitSaying }),
    [document, props.uiStrings, submitSaying]
  )
  const panelId = useId()
  const preloadEngine = useSheetEngine(document, writable)
  const { context, menu } = workbook
  if (context === undefined) return null
  return (
    <SheetDrawnClasses value={props.drawnClasses}>
      <div
        data-slot="spreadsheet-editor"
        className="relative flex flex-col gap-2"
        onPointerDownCapture={preloadEngine}
      >
        <SheetArea
          {...{ context, words, workbook, panelId }}
          area={area}
        />
        <SheetTabs
          {...{ words, writable, panelId, renaming: workbook.renaming }}
          sheets={document.sheets}
          active={context.sheet.id}
          onShow={workbook.show}
          onRename={workbook.setRenaming}
          onRenamed={workbook.rename}
          onAdd={workbook.add}
          status={statusLineOf(status, saying, words)}
        />
        <p
          role="alert"
          className="text-destructive min-h-5 text-sm"
        >
          {notice}
        </p>
        {menu !== undefined && (
          <SheetHeaderMenu
            menu={menu}
            onClose={workbook.closeMenu}
          />
        )}
      </div>
    </SheetDrawnClasses>
  )
}
