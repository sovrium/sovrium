/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The desktop sessions this process made, and whether its desktop channel is
 * armed. The read of a stored session accepts a desktop session only when
 * both hold (`desktop-session-reads.ts`): a row this process did not make (a
 * deletion that did not finish, a copied data folder started elsewhere, a
 * second process on the same database) or a row read while no server serves
 * the desktop app signs no one in. Deleting the rows is the clean-up; this
 * ledger is the control.
 *
 * It lives as long as the process: one desktop channel per process
 * (`processDesktopChannel`), and the servers a process runs one after the
 * other share it. Session tokens are only ever compared, never written out.
 */

/** What the session reads, the issuer and the server boot ask of the ledger. */
export interface DesktopSessionLedger {
  /** Record a desktop session this process made. */
  readonly record: (token: string) => void
  /** Whether a desktop session row with `token` may sign someone in now. */
  readonly accepts: (token: string) => boolean
  /** Arm the ledger while a server serves the desktop app; the step returned disarms it. */
  readonly arm: () => () => void
  /** Forget every desktop session made so far: none signs anyone in again. Whether any was made. */
  readonly forget: () => boolean
}

/** A fresh ledger: nothing made, not armed. */
export const makeDesktopSessionLedger = (): DesktopSessionLedger => {
  const issued = new Set<string>()
  const armings = new Set<object>()
  return {
    record: (token) => {
      issued.add(token)
    },
    accepts: (token) => armings.size > 0 && issued.has(token),
    arm: () => {
      const arming = {}
      armings.add(arming)
      return () => {
        armings.delete(arming)
      }
    },
    forget: () => {
      const held = issued.size > 0
      issued.clear()
      return held
    },
  }
}

/** This process's ledger. */
export const processDesktopSessionLedger: DesktopSessionLedger = makeDesktopSessionLedger()
