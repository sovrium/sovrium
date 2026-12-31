/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { classifyInstallMethod, type InstallMethod } from '@/domain/kernel/identity/install-method'

/**
 * Detect how Sovrium was installed to choose the right update strategy.
 *
 * `SOVRIUM_INSTALL_METHOD` short-circuits detection. It is how the official
 * Docker image and the desktop app declare themselves, the test seam that lets
 * every branch be exercised on a CI runner without the matching package manager
 * present, and an escape hatch for operators whose layout fools the path-based
 * detection in `classifyInstallMethod`.
 */
export const detectInstallMethod = (): InstallMethod =>
  classifyInstallMethod({
    execPath: process.execPath,
    override: process.env.SOVRIUM_INSTALL_METHOD,
  })
