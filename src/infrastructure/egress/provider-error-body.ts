/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { redactStringContent } from '@/domain/models/import/code-credential-redaction-service'

/** How much of a provider's error body an error message keeps. */
const KEPT_CHARACTERS = 200

/**
 * The part of a provider's error body an error message may carry: every
 * credential shape removed first (a provider can quote the key it refused),
 * then cut to its first 200 characters, so a cut never splits a key past the
 * redaction.
 */
export const providerErrorBody = (body: string): string =>
  redactStringContent(body).code.slice(0, KEPT_CHARACTERS)
