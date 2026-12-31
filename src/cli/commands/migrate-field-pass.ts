/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * `sovrium migrate [config] --encrypt-fields | --decrypt-fields`.
 *
 * The one road from plain text to an envelope for the values a write-only field
 * held before it declared `encrypted`, and back for a field no longer
 * declaring it. It is a command and never a boot step: an operator runs it once,
 * on a database whose schema is already migrated, with the instance's key in
 * reach. It prints counts, names a row it stops on, and never prints a value.
 *
 * Every database import is dynamic, for the invariant `migrate.ts` states: no
 * import here may reach the app layer.
 */

import { refuseCommand } from '@/cli/runtime/run-command'
import { inflect, printDocument, printProgress } from '@/infrastructure/logging/cli-output'
import type { App } from '@/domain/models/app'
import type { EncryptedFieldPassDirection } from '@/infrastructure/database/table-queries/encrypted-field-migration'
import type { CliBlock } from '@/infrastructure/logging/cli-output'

/** The report: one line per field, or the line saying there was nothing to do. */
const passBlock = (
  direction: EncryptedFieldPassDirection,
  outcomes: ReadonlyArray<{
    readonly table: string
    readonly field: string
    readonly rewritten: number
  }>
): CliBlock =>
  outcomes.length === 0
    ? [
        {
          glyph: 'ok',
          text:
            direction === 'encrypt'
              ? 'No field declares encrypted: nothing to encrypt.'
              : 'No write-only field is without encrypted: nothing to decrypt.',
        },
      ]
    : outcomes.map((outcome) => ({
        glyph: 'ok' as const,
        text: `${outcome.table}.${outcome.field}: ${inflect(outcome.rewritten, 'value')} ${direction === 'encrypt' ? 'encrypted' : 'decrypted'}.`,
      }))

/**
 * Run the field pass over `app`'s database. A value it cannot read stops it,
 * naming the table, the field and the record; any other failure is reported as
 * an unreachable database by the caller.
 */
export const runFieldPass = async (
  app: App,
  direction: EncryptedFieldPassDirection
): Promise<void> => {
  const { parseDatabaseDialectConfig } =
    await import('@/domain/models/process-env/database/database-dialect')
  const { getDb } = await import('@/infrastructure/database/drizzle/db')
  const { EncryptedFieldPassNoKey, EncryptedFieldPassStop, runEncryptedFieldPass } =
    await import('@/infrastructure/database/table-queries/encrypted-field-migration')

  printProgress(direction === 'encrypt' ? 'Encrypting fields' : 'Decrypting fields')
  const { dialect } = parseDatabaseDialectConfig(process.env)
  const outcomes = await runEncryptedFieldPass(getDb(), dialect, app, direction).catch(
    (error: unknown) => {
      if (error instanceof EncryptedFieldPassNoKey) {
        return refuseCommand({
          headline: 'No encryption key is configured, so the field pass did not run.',
          detail: [error.message],
          guidance:
            'Set SOVRIUM_ENCRYPTION_KEY to the key the server uses (or point SOVRIUM_DATA_DIR at its data directory), then run the command again.',
        })
      }
      if (!(error instanceof EncryptedFieldPassStop)) throw error
      return refuseCommand({
        headline: 'The field pass stopped on a value it cannot read.',
        detail: [error.message],
        guidance:
          'Check SOVRIUM_ENCRYPTION_KEY is the key these values were written with, or restore the record, then run the command again: values already rewritten are skipped.',
      })
    }
  )
  printDocument([passBlock(direction, outcomes)])
}
