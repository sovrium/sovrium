/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Schema Priority Calculator Unit Tests
 *
 * Tests for spec ID priority calculation, ensuring correct ordering
 * for TDD automation queue processing (file-by-file, regressions last).
 */

import { describe, test, expect } from 'bun:test'
import { calculateSpecPriority, getFeaturePathFromSpecId } from './schema-priority-calculator'

describe('getFeaturePathFromSpecId', () => {
  test('extracts feature path from APP spec ID', () => {
    expect(getFeaturePathFromSpecId('APP-VERSION-001')).toBe('app/version')
  })

  test('extracts feature path from nested spec ID', () => {
    expect(getFeaturePathFromSpecId('APP-THEME-COLORS-001')).toBe('app/theme/colors')
  })

  test('extracts feature path from pages spec ID', () => {
    expect(getFeaturePathFromSpecId('APP-PAGES-ACCESS-001')).toBe('app/pages/access')
    expect(getFeaturePathFromSpecId('APP-PAGES-AUTH-001')).toBe('app/pages/auth')
    expect(getFeaturePathFromSpecId('APP-PAGES-DATA-001')).toBe('app/pages/data')
    expect(getFeaturePathFromSpecId('APP-PAGES-CRUD-001')).toBe('app/pages/crud')
    expect(getFeaturePathFromSpecId('APP-PAGES-INTERACTIVE-001')).toBe('app/pages/interactive')
    expect(getFeaturePathFromSpecId('APP-PAGES-DATATABLE-001')).toBe('app/pages/datatable')
  })

  test('strips REGRESSION suffix', () => {
    expect(getFeaturePathFromSpecId('APP-PAGES-ACCESS-REGRESSION')).toBe('app/pages/access')
    expect(getFeaturePathFromSpecId('APP-PAGES-ACCESS-REGRESSION-001')).toBe('app/pages/access')
  })
})

describe('calculateSpecPriority - file-grouped ordering', () => {
  const storageS3File = 'specs/app/storage/s3.spec.ts'
  const storageLocalFile = 'specs/app/storage/local.spec.ts'
  const storageByteaFile = 'specs/app/storage/bytea.spec.ts'

  test('all specs from the same file are grouped together', () => {
    const s3_001 = calculateSpecPriority('APP-BUCKETS-S3-001', { file: storageS3File, line: 29 })
    const s3_002 = calculateSpecPriority('APP-BUCKETS-S3-002', { file: storageS3File, line: 41 })
    const s3_003 = calculateSpecPriority('APP-BUCKETS-S3-003', { file: storageS3File, line: 53 })
    const local_001 = calculateSpecPriority('APP-BUCKETS-LOCAL-001', {
      file: storageLocalFile,
      line: 93,
    })

    // All S3 specs should be consecutive (no interleaving with other files)
    expect(s3_001).toBeLessThan(s3_002)
    expect(s3_002).toBeLessThan(s3_003)

    // S3 and LOCAL should not interleave (they're in different files)
    const s3Max = Math.max(s3_001, s3_002, s3_003)
    const localMin = local_001
    expect(s3Max).not.toBe(localMin)
  })

  test('numbered specs come before regression within the same file', () => {
    const spec_001 = calculateSpecPriority('APP-BUCKETS-S3-001', { file: storageS3File, line: 29 })
    const spec_002 = calculateSpecPriority('APP-BUCKETS-S3-002', { file: storageS3File, line: 41 })
    const regression = calculateSpecPriority('APP-BUCKETS-S3-REGRESSION', {
      file: storageS3File,
      line: 100,
    })

    expect(spec_001).toBeLessThan(regression)
    expect(spec_002).toBeLessThan(regression)
  })

  test('regression always after numbered specs even with lower line number', () => {
    const regression = calculateSpecPriority('APP-BUCKETS-S3-REGRESSION', {
      file: storageS3File,
      line: 10,
    })
    const spec_001 = calculateSpecPriority('APP-BUCKETS-S3-001', {
      file: storageS3File,
      line: 200,
    })

    expect(spec_001).toBeLessThan(regression)
  })

  test('specs are ordered by line number within a file', () => {
    const specAtLine50 = calculateSpecPriority('APP-BUCKETS-S3-005', {
      file: storageS3File,
      line: 50,
    })
    const specAtLine100 = calculateSpecPriority('APP-BUCKETS-S3-001', {
      file: storageS3File,
      line: 100,
    })

    expect(specAtLine50).toBeLessThan(specAtLine100)
  })

  test('different files produce different groupings', () => {
    const s3 = calculateSpecPriority('APP-BUCKETS-S3-001', { file: storageS3File, line: 1 })
    const local = calculateSpecPriority('APP-BUCKETS-LOCAL-001', {
      file: storageLocalFile,
      line: 1,
    })
    const bytea = calculateSpecPriority('APP-BUCKETS-BYTEA-001', {
      file: storageByteaFile,
      line: 1,
    })

    const priorities = [s3, local, bytea]
    const unique = new Set(priorities)
    expect(unique.size).toBe(3)
  })

  test('different features are ordered by FEATURES.md priority', () => {
    // API-HEALTH has lower priority number (3) than APP-STORAGE (1003)
    const health = calculateSpecPriority('API-HEALTH-001', {
      file: 'specs/api/health.spec.ts',
      line: 10,
    })
    const storage = calculateSpecPriority('APP-BUCKETS-S3-001', {
      file: storageS3File,
      line: 10,
    })

    expect(health).toBeLessThan(storage)
  })

  test('all specs within same feature file complete before another feature', () => {
    // Multiple specs in health file
    const health_001 = calculateSpecPriority('API-HEALTH-001', {
      file: 'specs/api/health.spec.ts',
      line: 10,
    })
    const health_005 = calculateSpecPriority('API-HEALTH-005', {
      file: 'specs/api/health.spec.ts',
      line: 200,
    })
    // First spec in a later-priority feature
    const storage_001 = calculateSpecPriority('APP-BUCKETS-S3-001', {
      file: storageS3File,
      line: 1,
    })

    expect(health_001).toBeLessThan(health_005)
    expect(health_005).toBeLessThan(storage_001)
  })
})
