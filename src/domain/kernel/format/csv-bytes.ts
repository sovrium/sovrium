/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { utf16Encoding } from '@/domain/kernel/identity/markup-root'

/**
 * The text of a CSV file, whatever spreadsheet saved it: UTF-16 when the file
 * starts with its mark ("Unicode text" in Excel), else UTF-8, else
 * windows-1252, what older versions of Excel write.
 *
 * The encoding is read from the bytes rather than asked for. An accented
 * windows-1252 byte (0x80-0xFF) is never a valid standalone UTF-8 sequence, so
 * a fatal UTF-8 decode separates the two on its own, and whoever hands the file
 * over never has to know which one it is. A mark is not part of the text.
 */
export const decodeCsvBytes = (bytes: Uint8Array): string => {
  const wide = utf16Encoding(bytes)
  if (wide !== undefined) return new TextDecoder(wide).decode(bytes)
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  } catch {
    return new TextDecoder('windows-1252').decode(bytes)
  }
}
