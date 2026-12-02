/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * How long a magic link lives, in minutes, on every app: what the sign-in
 * plugin enforces and what the magic-link mail states. A fixed lifetime, not
 * an option: a link is a credential sitting in a mailbox.
 */
export const MAGIC_LINK_LIFETIME_MINUTES = 15
