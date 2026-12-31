/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import type { AddedInto } from './added-identity-service'

/** An app that holds nothing and has no database yet, for the tests of what is added to one. */
export const EMPTY_APP: AddedInto = { app: '', tables: [], stored: { kind: 'none' } }
