/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Replace a RUNNING Windows executable with a new one.
 *
 * Windows refuses to overwrite or delete an executable while it runs, but it
 * lets one be renamed. So the swap is: rename the running executable to
 * `<exe>.old`, write the new binary at the original path, and delete the
 * `.old` file on a later run, once nothing runs from it any more.
 *
 * The file-system calls are injected, so the sequence and its rollback are
 * tested on any platform; the command passes `node:fs/promises`.
 */

/** The three file-system calls the swap makes. */
export interface SwapFileSystem {
  readonly rename: (from: string, to: string) => Promise<void>
  readonly writeFile: (path: string, bytes: Uint8Array) => Promise<void>
  readonly unlink: (path: string) => Promise<void>
}

/** How the swap ended. */
export type SwapOutcome =
  | { readonly kind: 'replaced' }
  /** Nothing changed on disk: the running binary is still at its path. */
  | { readonly kind: 'unchanged'; readonly error: unknown }
  /** The new binary could not be written AND the old one could not be renamed back. */
  | { readonly kind: 'stranded'; readonly error: unknown; readonly oldPath: string }

/** Where the running binary is parked while the new one takes its path. */
export const oldBinaryPath = (binary: string): string => `${binary}.old`

/**
 * Delete the `.old` binary a previous update left behind, ignoring every failure.
 *
 * Best effort by design: the previous version may still be running (a server
 * started before the update), in which case Windows refuses the delete and the
 * next run tries again. An absent file is the common case and is not an error.
 */
export const removeLeftoverOldBinary = (binary: string, fs: SwapFileSystem): Promise<void> =>
  fs.unlink(oldBinaryPath(binary)).catch(() => undefined)

/**
 * Put `newBinary` at `binary`'s path while `binary` may be running.
 *
 * 1. Clear a leftover `.old` (best effort; a rename over a file that is not
 *    running replaces it anyway).
 * 2. Rename the current binary to `.old`. A failure here changes nothing.
 * 3. Write the new binary at the original path. On failure, remove whatever
 *    was partly written and rename `.old` back, so the command can say nothing
 *    was updated. Only when that rename back fails too is the outcome
 *    `stranded`, naming the `.old` path the operator must rename by hand.
 */
export const swapRunningBinary = async (
  newBinary: Uint8Array,
  binary: string,
  fs: SwapFileSystem
): Promise<SwapOutcome> => {
  const oldPath = oldBinaryPath(binary)
  await removeLeftoverOldBinary(binary, fs)

  const parked: unknown = await fs.rename(binary, oldPath).then(
    () => undefined,
    (error: unknown) => error ?? new Error(`Could not rename ${binary}.`)
  )
  if (parked !== undefined) return { kind: 'unchanged', error: parked }

  const written: unknown = await fs.writeFile(binary, newBinary).then(
    () => undefined,
    (error: unknown) => error ?? new Error(`Could not write ${binary}.`)
  )
  if (written === undefined) return { kind: 'replaced' }

  await fs.unlink(binary).catch(() => undefined)
  const restored = await fs.rename(oldPath, binary).then(
    () => true,
    () => false
  )
  return restored
    ? { kind: 'unchanged', error: written }
    : { kind: 'stranded', error: written, oldPath }
}
