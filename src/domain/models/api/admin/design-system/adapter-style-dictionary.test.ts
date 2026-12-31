/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { decodeSafe } from '@/domain/kernel/config-parsing/decode'
import { styleDictionaryConfigSchema } from './adapter-style-dictionary'

const decode = decodeSafe(styleDictionaryConfigSchema)

describe('styleDictionaryConfigSchema', () => {
  test('decodes the config the bundle adapter is to write', () => {
    expect(
      decode({
        source: ['../../tokens/base.tokens.json'],
        platforms: {
          css: {
            transformGroup: 'css',
            buildPath: 'build/css/',
            files: [{ destination: 'variables.css', format: 'css/variables' }],
          },
        },
      }).success
    ).toBe(true)
  })

  test('decodes an upstream config with several platforms and a glob source', () => {
    expect(
      decode({
        source: ['tokens/**/*.json'],
        platforms: {
          scss: {
            transformGroup: 'scss',
            buildPath: 'build/scss/',
            files: [{ destination: '_variables.scss', format: 'scss/variables' }],
          },
          android: {
            transformGroup: 'android',
            buildPath: 'build/android/',
            files: [{ destination: 'font_dimens.xml', format: 'android/fontDimens' }],
          },
        },
      }).success
    ).toBe(true)
  })

  test('refuses a config with no source', () => {
    expect(decode({ source: [], platforms: {} }).success).toBe(false)
  })

  test('refuses a file entry with no format', () => {
    expect(
      decode({
        source: ['tokens.json'],
        platforms: { css: { files: [{ destination: 'variables.css' }] } },
      }).success
    ).toBe(false)
  })
})
