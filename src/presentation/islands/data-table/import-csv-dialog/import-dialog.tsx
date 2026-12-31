/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { useState } from 'react'
import { ImportWordsContext } from './import-words'
import { ImportCsvDialog } from '.'
import type { ComponentProps, ReactElement } from 'react'

interface ImportDialogProps extends Omit<
  ComponentProps<typeof ImportCsvDialog>,
  'isImporting' | 'setIsImporting'
> {
  /** The dialog's words in the page language, where they differ from English. */
  readonly words: Readonly<Record<string, string>>
}

/**
 * The import dialog with its words, a chunk of its own: a page holding an
 * Import button downloads the button, and the dialog when it is first opened.
 *
 * Closed, the wizard is taken down with everything it holds, so each opening is
 * a new import. One still running is kept until it is done, and shown by the
 * next opening.
 */
export default function ImportDialog({
  words,
  ...dialog
}: ImportDialogProps): ReactElement | undefined {
  const [isImporting, setIsImporting] = useState(false)
  if (!dialog.open && !isImporting) return undefined
  return (
    <ImportWordsContext.Provider value={words}>
      <ImportCsvDialog
        {...dialog}
        isImporting={isImporting}
        setIsImporting={setIsImporting}
      />
    </ImportWordsContext.Provider>
  )
}
