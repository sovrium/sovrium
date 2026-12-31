/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Whether an agent declares an embed it has turned on: the ONE reading every
 * property takes of it. The agents' embed rule holds an embedded agent to read
 * tools only (`agents/embed-validation.ts`), and the automations' open-trigger
 * rule relies on that to say such an agent never writes
 * (`automations/open-trigger-service.ts`). Two readings that disagreed on an
 * embed spelled `{ enabled: 'true' }` would let one rule trust a guarantee the
 * other never made, so both read it here.
 */

import { isRecord } from '@/domain/kernel/config-parsing/plain-object'

/** True when `agent.embed` is an object whose `enabled` is exactly `true`. */
export const isEmbeddedAgent = (agent: { readonly embed?: unknown }): boolean =>
  isRecord(agent.embed) && agent.embed['enabled'] === true
