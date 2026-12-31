/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Which page is a signing page: the one a signature flow opens its links on. It
 * is served in its signer's session alone, so the page renderer and a press of
 * one of its buttons both ask this first.
 */

import type { App } from '@/domain/models/app'

/** Whether the page named `pageName` is the signing page of a flow of `app`. */
export const isSigningPageName = (app: App, pageName: string): boolean =>
  (app.signatures ?? []).some((flow) => flow.surface.page === pageName)
