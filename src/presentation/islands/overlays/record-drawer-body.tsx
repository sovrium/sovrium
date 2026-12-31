/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What a record drawer's surface holds between its title and its close
 * button: a linked record stacked over the one it was reached from, the one
 * state for a record the reader cannot see, a generic sheet's tabs, menu and
 * footer, or the declared sheet's body.
 */

import { useCallback, useMemo, type ComponentProps, type ReactElement } from 'react'
import { DrawerContent } from './record-drawer-content'
import { GenericSheetBody } from './record-drawer-generic'
import { LoadedRecordContext } from './record-drawer-held-names'
import { ReadFailed } from './record-drawer-read-failed'
import { SharedWithYou } from './record-drawer-shared-line'
import { StackedRecordBody } from './record-drawer-stacked'
import type { DrawerLabels, RecordDrawerIslandProps } from './record-drawer-island'
import type { RecordSheet } from './use-record-drawer-sheet'

const DEFAULT_NOT_FOUND_LABEL = 'This record could not be found.'

/**
 * A record the records API answers `404` — missing, or one its reader may not
 * read — shows the same state either way: nothing to edit, nothing to save.
 */
function NotFound({ label }: { readonly label: string | undefined }): ReactElement {
  return <p className="text-muted-foreground text-sm">{label ?? DEFAULT_NOT_FOUND_LABEL}</p>
}

/** The drawer's body, under « Shared with you · {level} » when a share names its reader. */
export function DrawerBody(input: {
  readonly props: RecordDrawerIslandProps
  readonly labels: DrawerLabels
  readonly sheet: RecordSheet
}): ReactElement {
  const words = input.props.shareWords
  const level = input.sheet.sharedLevel
  if (words === undefined || level === undefined) return <SheetBody {...input} />
  return (
    <>
      <SharedWithYou
        words={words}
        level={level}
      />
      <SheetBody {...input} />
    </>
  )
}

/** The sheet's own body — see the module note. */
function SheetBody({
  props,
  labels,
  sheet,
}: {
  readonly props: RecordDrawerIslandProps
  readonly labels: DrawerLabels
  readonly sheet: RecordSheet
}): ReactElement {
  const { content, drawer, title, stacked, setStacked } = sheet
  const save = useMemo(
    () => ({ label: labels.save, saving: labels.saving, run: content.onSave }),
    [labels.save, labels.saving, content.onSave]
  )
  const generic = useMemo(() => ({ ...content, hideSave: true }), [content])
  const back = useCallback(() => setStacked(undefined), [setStacked])
  if (stacked !== undefined && props.generic !== undefined) {
    return (
      <StackedRecordBody
        pick={stacked}
        from={title}
        words={props.generic.words}
        save={save}
        actionStrings={props.actionStrings}
        readFailedLabel={props.readFailedLabel}
        retryLabel={props.retryLabel}
        onBack={back}
      />
    )
  }
  if (drawer.notFound) return <NotFound label={props.notFoundLabel} />
  if (sheet.readFailed)
    return (
      <ReadFailed
        label={props.readFailedLabel}
        retryLabel={props.retryLabel}
        onRetry={sheet.retry}
      />
    )
  return (
    <LoadedSheetBody
      props={props}
      sheet={sheet}
      content={generic}
      save={save}
    />
  )
}

/**
 * A loaded record's body, under the context naming the record it holds: the
 * declared sheet's content, or a generic sheet's tabs, menu and footer.
 */
function LoadedSheetBody({
  props,
  sheet,
  content,
  save,
}: {
  readonly props: RecordDrawerIslandProps
  readonly sheet: RecordSheet
  readonly content: ComponentProps<typeof GenericSheetBody>['content']
  readonly save: ComponentProps<typeof GenericSheetBody>['save']
}): ReactElement {
  const { drawer, title, setStacked } = sheet
  return (
    <LoadedRecordContext.Provider value={sheet.content.record}>
      {props.generic === undefined || props.table === undefined ? (
        <DrawerContent {...sheet.content} />
      ) : (
        <GenericSheetBody
          generic={props.generic}
          table={props.table}
          recordId={drawer.recordId}
          creating={drawer.creating}
          title={title}
          content={content}
          save={save}
          cancelLabel={props.builtInLabels?.cancel}
          onClose={sheet.content.onClose}
          onPick={setStacked}
          sharedLevel={sheet.sharedLevel}
        />
      )}
    </LoadedRecordContext.Provider>
  )
}
