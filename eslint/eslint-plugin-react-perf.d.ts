/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

// Shim for eslint-plugin-react-perf v3.3.3 which ships without TypeScript
// declarations (no `types` field in its package.json). Without this shim,
// `tsc --noEmit` raises TS7016 on the default import in
// `eslint/ecoconception.config.ts`. The plugin is loaded by ESLint at
// runtime and its return value is cast via `as any` at the use site, so
// we only need a presence-only declaration here.
declare module 'eslint-plugin-react-perf'
