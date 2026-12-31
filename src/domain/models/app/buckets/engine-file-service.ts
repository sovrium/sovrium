/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Whose a stored file is to read: the feature of the engine that keeps it, or
 * the bucket's alone.
 *
 * A file in an engine folder follows its feature wherever it is kept, except a
 * browser screenshot: in the `system` bucket it follows its run, and in a
 * bucket the author named, that bucket's permissions are the author's answer.
 */

import { engineFolderOf, type EngineFolder } from '@/domain/kernel/identity/storage-key'
import { isSystemBucketName } from './bucket-identity'

/**
 * The feature whose rule decides who reads the file `bucketName` keeps at
 * `key`, or `undefined` when the bucket's permissions decide alone.
 */
export const engineOwnerOf = (bucketName: string, key: string): EngineFolder | undefined => {
  const folder = engineFolderOf(key)
  return folder === 'run-screenshot' && !isSystemBucketName(bucketName) ? undefined : folder
}
