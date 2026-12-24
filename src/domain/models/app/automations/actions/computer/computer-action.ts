/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Schema } from 'effect'
import { ComputerClipboardActionSchema } from './clipboard'
import { ComputerCopyActionSchema } from './copy'
import { ComputerExportActionSchema } from './export'
import { ComputerImportActionSchema } from './import'
import { ComputerKeepAwakeActionSchema } from './keep-awake'
import { ComputerListActionSchema } from './list'
import { ComputerMoveActionSchema } from './move'
import { ComputerNotifyActionSchema } from './notify'
import { ComputerOpenActionSchema } from './open'
import { ComputerPrintActionSchema } from './print'
import { ComputerReadActionSchema } from './read'
import { ComputerSearchActionSchema } from './search'
import { ComputerStatusActionSchema } from './status'
import { ComputerWriteActionSchema } from './write'

/**
 * Computer Action — typed operations on the machine Sovrium runs on, one
 * operator per verb.
 *
 * A folder is named, never located: the person grants it in the desktop app,
 * or the operator binds it on a server with `SOVRIUM_COMPUTER_FOLDER_<NAME>`.
 *
 * No key of the config switches the family on: it is on in the desktop app and
 * off elsewhere unless the operator sets `SOVRIUM_COMPUTER_ACCESS=on`. A config
 * holding these steps starts everywhere; a step that cannot act fails with a
 * code saying why.
 */
export const ComputerActionSchema = Schema.Union([
  ComputerNotifyActionSchema,
  ComputerKeepAwakeActionSchema,
  ComputerListActionSchema,
  ComputerReadActionSchema,
  ComputerWriteActionSchema,
  ComputerMoveActionSchema,
  ComputerCopyActionSchema,
  ComputerImportActionSchema,
  ComputerExportActionSchema,
  ComputerOpenActionSchema,
  ComputerSearchActionSchema,
  ComputerPrintActionSchema,
  ComputerClipboardActionSchema,
  ComputerStatusActionSchema,
]).pipe(
  Schema.annotate({
    identifier: 'ComputerAction',
    title: 'Computer Action',
    description:
      'Act on the computer Sovrium runs on: show a notification on its screen, keep it awake while the run works, work on files in a folder the person granted (list, read, write, move, copy, search by name), pass files between such a folder and a bucket (import, export), open a web page, an email or a document, print a document on the default printer, put text on the clipboard (never read it), or read whether the machine is on mains power and online (status). On in the desktop app, off elsewhere unless the operator turns it on; a step that cannot act fails with a code that starts its message.',
  })
)

/** @public */
export type ComputerAction = Schema.Schema.Type<typeof ComputerActionSchema>
