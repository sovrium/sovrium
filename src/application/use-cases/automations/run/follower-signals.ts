/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import type { ExecuteAutomationRunInput } from './types'

/** What a caller following a run is told as admission goes: its row, its slot, or no row at all. */
export type FollowerSignals = Pick<
  ExecuteAutomationRunInput,
  'onPersisted' | 'onAdmitted' | 'onUnrecorded'
>

/** The signals a caller following a run gave, handed on as given: an unset one stays unset. */
export const handedSignals = (signals: FollowerSignals): FollowerSignals => ({
  ...(signals.onPersisted === undefined ? {} : { onPersisted: signals.onPersisted }),
  ...(signals.onAdmitted === undefined ? {} : { onAdmitted: signals.onAdmitted }),
  ...(signals.onUnrecorded === undefined ? {} : { onUnrecorded: signals.onUnrecorded }),
})
