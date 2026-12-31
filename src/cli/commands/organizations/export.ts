/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * `sovrium organizations export <id> --output <file>`: the same ZIP an owner
 * downloads, with every record and file whoever may read them in the app. It
 * is written beside its destination and takes its name once whole, so a file
 * of that name is always a complete one.
 */

import { existsSync } from 'node:fs'
import { mkdir, open, rename, rm, type FileHandle } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import { Data, Effect, Stream } from 'effect'
import { refuse } from '@/cli/commands/app-prelude'
import { printLine } from '@/infrastructure/logging/cli-output'
import { logWarning } from '@/infrastructure/logging/logger'
import { onInstall } from './install'
import type { App } from '@/domain/models/app'

/** The archive could not be written to the disk. */
class ArchiveWriteError extends Data.TaggedError('ArchiveWriteError')<{
  readonly cause: unknown
}> {}

/** Readable by its owner alone: it holds a customer's records. */
const PRIVATE_FILE = 0o600

const writeAll = <E, R>(file: FileHandle, bytes: Stream.Stream<Uint8Array, E, R>) =>
  Stream.runForEach(bytes, (chunk) =>
    Effect.tryPromise({
      try: () => file.appendFile(chunk),
      catch: (cause) => new ArchiveWriteError({ cause }),
    })
  )

/** The files no storage holds any more, by the names their records give them. */
const leftOutLine = (names: readonly string[]): string =>
  `${String(names.length)} of its files ${names.length === 1 ? 'is' : 'are'} no longer in the storage and not in the ZIP: ${names.join(', ')}`

/** `export <id> --output <file>`: write one organisation, open or closed, as one ZIP. */
export const exportOrganization = (app: App, id: string, output: string): Promise<void> =>
  onInstall(app, async (run) => {
    const target = resolve(process.cwd(), output)
    if (existsSync(target)) {
      return refuse(`Error: ${target} already exists. Name another file. Nothing was written.`)
    }
    const { exportOrganizationAsOperator } =
      await import('@/application/use-cases/auth/export-organization')
    const archive = await run(exportOrganizationAsOperator(app, id))
    if (archive === undefined) {
      return refuse(
        `Error: No organisation holding records has the id ${id}. \`sovrium organizations list\` prints them.`
      )
    }
    const partial = `${target}.partial`
    await mkdir(dirname(target), { recursive: true })
    try {
      const file = await open(partial, 'w', PRIVATE_FILE)
      try {
        await run(writeAll(file, archive.bytes))
      } finally {
        await file.close()
      }
      await rename(partial, target)
    } finally {
      await rm(partial, { force: true })
    }
    printLine(`Exported ${id} to ${target}`)
    const leftOut = await run(archive.filesLeftOut)
    if (leftOut.length > 0) logWarning(leftOutLine(leftOut))
  })
