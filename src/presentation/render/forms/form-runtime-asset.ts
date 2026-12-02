/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Where the form runtime is published: one content-addressed script, fetched
 * once per page however many forms it draws, and kept by the browser for as
 * long as its bytes do not change.
 *
 * The name carries the first eight hex digits of the runtime's SHA-256, the
 * `-[a-z0-9]{8}.js` form the other content-hashed assets take, so a release
 * that changes the runtime publishes it under a new name and a cached page
 * never runs a stale copy. A static build writes it beside its pages only when
 * one of them names it (`ssg-adapter.ts`), so a site with no form carries none.
 */

import { FORM_RUNTIME_SCRIPT } from './form-runtime-script'

const digest = new Bun.CryptoHasher('sha256').update(FORM_RUNTIME_SCRIPT).digest('hex')

/** The path every form's bootstrap loads the runtime from. */
export const FORM_RUNTIME_ASSET_PATH = `/assets/form-runtime-${digest.slice(0, 8)}.js`
