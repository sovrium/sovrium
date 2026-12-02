/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * `SOVRIUM_CONSOLE_ALLOWED_NETWORKS`, read from the environment: the networks
 * the operator console answers. The reading is the domain's
 * (`process-env/console-allowed-networks.ts`); this module refuses a malformed
 * value at boot and hands the ranges to the console's network gate.
 */

import {
  CONSOLE_ALLOWED_NETWORKS_VAR,
  parseConsoleAllowedNetworks,
} from '@/domain/models/process-env/console-allowed-networks'
import type { NetworkRange } from '@/domain/kernel/url/network-range'

/** An environment as the readers take it. */
type EnvSource = Readonly<Record<string, string | undefined>>

/** The refusal of a malformed value, naming the variable and the entry, or `undefined`. */
export const validateConsoleNetworksEnv = (source: EnvSource = process.env): string | undefined => {
  const reading = parseConsoleAllowedNetworks(source[CONSOLE_ALLOWED_NETWORKS_VAR])
  return reading.ok ? undefined : reading.refusal
}

/**
 * The networks the console answers, or `undefined` when it is not limited. A
 * value the boot would refuse reads as NO network, so a malformed value that
 * somehow reached a request closes the console rather than opening it.
 */
export const consoleAllowedRanges = (
  source: EnvSource = process.env
): readonly NetworkRange[] | undefined => {
  const reading = parseConsoleAllowedNetworks(source[CONSOLE_ALLOWED_NETWORKS_VAR])
  return reading.ok ? reading.ranges : []
}
