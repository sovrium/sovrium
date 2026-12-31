/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { journalValueText } from '@/domain/models/app/automations/run-write-restamp-service'
import type { EntryValues, RunWriteTarget } from './run-write-journal'
import type { RunWriteCascadeChild } from '@/application/ports/repositories/automations/run-write-journal-methods'
import type { FileStoredForWrite } from '@/application/ports/services/files-stored-for-write'

/**
 * The text a completed journal entry keeps: the values before and after, then
 * only what the write has of the rest: the files it stored, the ones it
 * replaced, the records its deletion took along, a translation's memory.
 */
export const entryText = (entry: {
  readonly values: EntryValues
  readonly target: RunWriteTarget
  readonly files: readonly FileStoredForWrite[]
  readonly children: readonly RunWriteCascadeChild[]
}): string => {
  const { files, children } = entry
  const { translationMemory, filesLetGo = [] } = entry.target
  return journalValueText({
    ...entry.values,
    ...(files.length === 0 ? {} : { files }),
    ...(filesLetGo.length === 0 ? {} : { filesLetGo }),
    ...(children.length === 0 ? {} : { children }),
    ...(translationMemory === undefined ? {} : { translationMemory }),
  })
}
