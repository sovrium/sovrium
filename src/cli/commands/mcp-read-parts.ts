/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { posix } from 'node:path'
import {
  partialReadRefusal,
  servedFilePart,
} from '@/application/use-cases/config/config-mcp-read-parts'
import type {
  ConfigToolOutcome,
  ConfigWriteOperations,
} from '@/application/use-cases/config/config-mcp-tool-call'
import type { ByteRange } from '@/domain/kernel/format/answer-window'

/** The file a read answered, under the path it answers; `undefined` when it answered none. */
const readFileOf = (
  read: ConfigToolOutcome
): Parameters<typeof partialReadRefusal>[0] | undefined => {
  if (read.kind !== 'result') return undefined
  const { path, content, sha256 } = read.payload as Readonly<Record<string, unknown>>
  return typeof path === 'string' && typeof content === 'string' && typeof sha256 === 'string'
    ? { path, content, sha256 }
    : undefined
}

/**
 * What one stdio session served of each file it answered in parts, per file
 * and digest, so a write of a file read only in part can be refused
 * (`config-mcp-read-parts.ts` says why). One per session, never shared: a
 * second client reading the same file starts from nothing.
 *
 * A class, like the transport's other bookkeeping, so a small record can be
 * written plainly.
 */
export class ReadPartsLedger {
  private readonly served = new Map<string, ReadonlyArray<ByteRange>>()

  /** Remember the part a `_config_read_file` answer served, when it was one. */
  note(outcome: ConfigToolOutcome, args: Readonly<Record<string, unknown>>): void {
    const part = servedFilePart(outcome, args)
    if (part === undefined) return
    const key = ReadPartsLedger.keyOf(part.path, part.sha256)
    this.served.set(key, [...(this.served.get(key) ?? []), part.range])
  }

  /**
   * The refusal a `_config_write_file` earns when this session read the file
   * at `expectedSha` only in part, or `undefined` to let the write go on. The
   * file is read again to know its parts, and to know the path a read answers
   * for it, which is the one its parts were remembered under; when it no longer
   * has that digest the write's own stale-digest check answers instead.
   */
  async refusalFor(
    write: ConfigWriteOperations | undefined,
    args: Readonly<Record<string, unknown>>
  ): Promise<ConfigToolOutcome | undefined> {
    const { path, expectedSha } = args
    if (write === undefined || typeof path !== 'string' || typeof expectedSha !== 'string')
      return undefined
    if (this.served.size === 0) return undefined
    const file = readFileOf(await write.readFile(path))
    // Compared as the write compares it: the digest's case and spaces do not count.
    if (file === undefined || file.sha256 !== expectedSha.trim().toLowerCase()) return undefined
    const served = this.served.get(ReadPartsLedger.keyOf(file.path, file.sha256))
    return served === undefined ? undefined : partialReadRefusal(file, served)
  }

  /**
   * One key per file and digest. Letter case is left out: on a volume that
   * ignores it two spellings are one file, and elsewhere two files with the
   * same digest hold the same bytes, so what was read of one was read of both.
   */
  private static keyOf(path: string, sha256: string): string {
    return `${sha256}:${posix.normalize(path.replaceAll('\\', '/')).toLowerCase()}`
  }
}
