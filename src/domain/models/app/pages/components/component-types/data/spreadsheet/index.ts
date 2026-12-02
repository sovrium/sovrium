/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

// One path out: `fields.ts` imports every sub-schema of `./schema`, so the
// barrel names `./fields` and `./schema`'s bindings are reached through it.
export * from './fields'
export * from './schema'
