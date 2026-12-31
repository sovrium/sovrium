/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { handleComputerExport, handleComputerImport } from './bucket-bridge'
import { handleComputerClipboard } from './clipboard'
import {
  handleComputerCopy,
  handleComputerList,
  handleComputerMove,
  handleComputerRead,
  handleComputerWrite,
} from './files'
import { handleComputerKeepAwake } from './keep-awake'
import { handleComputerNotify } from './notify'
import { handleComputerOpen } from './open'
import { handleComputerPrint } from './print'
import { handleComputerSearch } from './search'
import { handleComputerStatus } from './status'
import type { ActionHandler } from '../shared'

/**
 * The `computer` family's handlers, by key: the machine the engine runs on
 * (ADR-115). Each needs the family switched on (`SOVRIUM_COMPUTER_ACCESS`).
 */
export const COMPUTER_HANDLERS: ReadonlyArray<readonly [string, ActionHandler]> = [
  ['computer/notify', handleComputerNotify],
  ['computer/keepAwake', handleComputerKeepAwake],
  ['computer/list', handleComputerList],
  ['computer/read', handleComputerRead],
  ['computer/write', handleComputerWrite],
  ['computer/move', handleComputerMove],
  ['computer/copy', handleComputerCopy],
  ['computer/import', handleComputerImport],
  ['computer/export', handleComputerExport],
  ['computer/open', handleComputerOpen],
  ['computer/search', handleComputerSearch],
  ['computer/print', handleComputerPrint],
  ['computer/clipboard', handleComputerClipboard],
  ['computer/status', handleComputerStatus],
]
