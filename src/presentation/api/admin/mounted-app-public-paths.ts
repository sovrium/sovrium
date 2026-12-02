/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import type { EmbeddedAppMount } from '@/application/ports/contracts/embedded-app-mount'

/**
 * Whether a path is reachable without a session, for THIS mount.
 *
 * The sign-in card and the recovery pair are public on every instance: losing
 * outgoing mail must never cost the operator their way in, and a bookmarked
 * recovery address is told in words why nothing can be mailed (the page gates
 * its own form on the `email` runtime capability) rather than answered 404.
 */
export const isPublicMountPath = (mount: EmbeddedAppMount, path: string): boolean =>
  mount.publicPaths.has(path)
