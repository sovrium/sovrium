/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { parsePositiveIntEnv } from '../positive-int-env'

/**
 * How many proposals one reviewed AI field keeps waiting at once, across the
 * whole table, unless the operator sets `AI_PROPOSALS_MAX_PER_FIELD`.
 *
 * At the ceiling a proposal whose turn comes asks the model nothing and the
 * field reads `failed`, naming the ceiling: a field nobody reviews cannot grow
 * a backlog of model answers without bound.
 */
export const DEFAULT_PROPOSALS_MAX_PER_FIELD = 10_000

/** The variable an operator sets the ceiling with, named in the `failed` error. */
export const PROPOSALS_CEILING_ENV = 'AI_PROPOSALS_MAX_PER_FIELD'

type EnvSnapshot = Readonly<Record<string, string | undefined>>

/** The waiting proposals one reviewed field may hold at once: a positive integer, else the default. */
export const resolveProposalCeiling = (env: EnvSnapshot): number =>
  parsePositiveIntEnv(env[PROPOSALS_CEILING_ENV]) ?? DEFAULT_PROPOSALS_MAX_PER_FIELD
