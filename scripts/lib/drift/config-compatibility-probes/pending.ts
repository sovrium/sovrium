/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Probes written ahead of their removal: a later change removes the key and
 * writes the guide row. Until that row exists, `Config Compatibility` runs each
 * refused side expecting it still VALID (the key is still accepted) and reports
 * the probe as pending; a pending probe whose key is already refused, with no
 * row to say so, fails the gate. Once the row exists with the left cell below,
 * verbatim, the probe runs like any other and the scope line asks for it to be
 * moved into its area module.
 *
 * Empty this list as the rows land; a probe never stays here past its release.
 */

import type { ProbeEntry } from './shapes'

/** Empty: no removal is pending. */
export const PENDING_PROBES: readonly ProbeEntry[] = []
