/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Where the module a page loads when it is refused for having been drawn in
 * another organisation is published: under a name that carries the first eight
 * hex digits of its SHA-256, as the form runtime's does
 * (`forms/form-runtime-asset.ts`), so a release that changes it publishes it
 * under a new name.
 */

import { ORGANIZATION_CHANGED_SCRIPT } from './organization-changed-script'

const digest = new Bun.CryptoHasher('sha256').update(ORGANIZATION_CHANGED_SCRIPT).digest('hex')

/** The path the head script of a page imports the module from. */
export const ORGANIZATION_CHANGED_ASSET_PATH = `/assets/organization-changed-${digest.slice(0, 8)}.js`
