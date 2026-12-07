/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Layer } from 'effect'
import { UploadSpools } from '@/application/ports/services/upload-spools'
import { openUploadSpool } from './upload-spool'

/** {@link UploadSpools} over files in a private directory of the system's temporary directory. */
export const UploadSpoolsLive = Layer.succeed(
  UploadSpools,
  UploadSpools.of({ open: openUploadSpool })
)
