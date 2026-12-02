/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Which rows of a table a chat read may answer with: the reader's row scope
 * (`readerRowScope`, the one use case every row-scoped chat read asks), with
 * the rows the records list admits her read once per turn ({@link chatReaderRows}).
 * For an agent answering a person, the rows both row rules admit. Who reads,
 * and which tables and columns, is `chat-read-scope.ts`.
 */

import {
  readerRowScope,
  type ReaderRowScope,
} from '@/application/use-cases/tables/permissions/reader-row-scope'
import { chatReaderRows } from './chat-reader-rows'
import type { ChatReader, ChatReadRequirements } from './chat-read-scope'
import type { App } from '@/domain/models/app'
import type { Effect } from 'effect'

/** The rows of one table a chat read may answer with (`ReaderRowScope`). */
export type ChatRowScope = ReaderRowScope

/**
 * The rows of `tableName` a chat read for `reader` may answer with: for an
 * agent answering a person, the rows both row rules admit.
 */
export const resolveChatRowScope = (
  app: App | undefined,
  tableName: string,
  reader: ChatReader
): Effect.Effect<ChatRowScope, never, ChatReadRequirements> =>
  readerRowScope(app, reader, tableName, chatReaderRows)
