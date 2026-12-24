/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { isRecord } from '@/domain/kernel/config-parsing/plain-object'

/**
 * What a `computer/status` step answers ([internal ref] D3): the power source, the
 * battery level and whether the machine is online, as the system reported
 * them. A figure the system did not give is `unknown` or `null`, never a
 * guess: an adapter hands over what it read, and this shapes it.
 */

/** Where the machine draws its power from. */
export type ComputerPowerSource = 'mains' | 'battery' | 'unknown'

/** The step's output. */
export interface ComputerStatus {
  readonly power: {
    readonly source: ComputerPowerSource
    /** 0 to 100, or `null` when the system gives none (a desktop with no battery). */
    readonly batteryPercent: number | null
  }
  readonly network: {
    /** `null` when the system did not say. */
    readonly online: boolean | null
  }
}

const sourceOf = (value: unknown): ComputerPowerSource =>
  value === 'mains' || value === 'battery' ? value : 'unknown'

const percentOf = (value: unknown): number | null =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 100
    ? Math.round(value)
    : // eslint-disable-next-line unicorn/no-null -- the step's output is JSON a later step reads: `null` keeps the key, `undefined` would drop it
      null

/** The status an adapter read, whatever it left out, as the step answers it. */
export const computerStatusOutput = (read: unknown): ComputerStatus => {
  const power = isRecord(read) && isRecord(read['power']) ? read['power'] : {}
  const network = isRecord(read) && isRecord(read['network']) ? read['network'] : {}
  const { online } = network
  return {
    power: {
      source: sourceOf(power['source']),
      batteryPercent: percentOf(power['batteryPercent']),
    },
    // eslint-disable-next-line unicorn/no-null -- the step's output is JSON a later step reads: `null` keeps the key, `undefined` would drop it
    network: { online: typeof online === 'boolean' ? online : null },
  }
}
