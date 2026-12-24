/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import type { AutomationContext } from './shared'

/**
 * Whether what the run answers is shown to whoever started it: a person who
 * started it by hand, or whoever pressed a button in an app with no sign-in,
 * where the run acts as the system. A write refused because another record
 * holds the value reads to them as any refused write.
 *
 * It says who READS the run, never who it acts as: that is `startedByHand`
 * and `startedAsGuest` alone. A run nobody started (a schedule, a webhook, a
 * record event) is shown to no starter.
 */
export const isShownToStarter = (
  automation: Pick<AutomationContext, 'startedByHand' | 'shownToPresser'> | undefined
): boolean => automation?.startedByHand === true || automation?.shownToPresser === true
