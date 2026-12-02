/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The text an `ssh/command` step keeps of one output, from the bytes kept.
 *
 * The cap counts bytes, so a cut can land inside a multi-byte UTF-8
 * character. When the output was cut, an incomplete sequence at its end is
 * dropped rather than replaced: the kept text never ends on a replacement
 * character the program did not write. An output that was not cut is
 * decoded as it is, its own invalid bytes replaced as any decoding does.
 */

const decoder = new TextDecoder('utf-8')

/** How many bytes the UTF-8 sequence led by `byte` takes, or 0 when it leads none. */
const sequenceLength = (byte: number): number => {
  if (byte < 0x80) return 1
  if (byte >= 0xf0 && byte <= 0xf7) return 4
  if (byte >= 0xe0) return 3
  if (byte >= 0xc0) return 2
  return 0
}

/** `bytes` without an incomplete UTF-8 sequence at its end. */
export const withoutBrokenUtf8Tail = (bytes: Uint8Array): Uint8Array => {
  // The last three bytes at most can belong to a sequence still open at the end.
  const lastLead = [1, 2, 3, 4]
    .map((back) => bytes.length - back)
    .filter((index) => index >= 0)
    .find((index) => sequenceLength(bytes[index] as number) !== 0)
  if (lastLead === undefined) return bytes
  const needed = sequenceLength(bytes[lastLead] as number)
  return lastLead + needed > bytes.length ? bytes.subarray(0, lastLead) : bytes
}

/** The text kept of one output: decoded, a broken tail dropped when the output was cut. */
export const keptOutputText = (bytes: Uint8Array, cut: boolean): string =>
  decoder.decode(cut ? withoutBrokenUtf8Tail(bytes) : bytes)
