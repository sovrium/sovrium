/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { FileExtractAudioActionSchema } from './extract-audio'

describe('FileExtractAudioActionSchema', () => {
  const decode = Schema.decodeUnknownSync(FileExtractAudioActionSchema)

  test('decodes a step naming only its source', () => {
    const result = decode({
      name: 'audioDuCompteRendu',
      type: 'file',
      operator: 'extractAudio',
      props: { source: '{{steps.upload.key}}' },
    })
    expect(result.operator).toBe('extractAudio')
    expect(result.props.source).toBe('{{steps.upload.key}}')
    expect(result.props.destination).toBeUndefined()
  })

  test('decodes a step naming its destination', () => {
    const result = decode({
      name: 'audioDuCompteRendu',
      type: 'file',
      operator: 'extractAudio',
      props: {
        source: 'recordings/reunion-lundi.mp4',
        destination: 'recordings/audio/reunion-lundi.m4a',
      },
    })
    expect(result.props.destination).toBe('recordings/audio/reunion-lundi.m4a')
  })

  test('refuses a step with no source', () => {
    expect(() =>
      decode({
        name: 'bad',
        type: 'file',
        operator: 'extractAudio',
        props: { destination: 'recordings/audio/reunion-lundi.m4a' },
      })
    ).toThrow()
  })

  test('declares no format: the output container follows the source', () => {
    // GIVEN: the props struct's own keys — the closed list `sovrium validate`
    // checks a config against, which is what refuses `format: mp3`
    const props = FileExtractAudioActionSchema.fields.props
    const keys = Object.keys(props.fields).toSorted()

    // THEN: exactly the source and the destination, and no codec choice
    expect(keys).toEqual(['destination', 'source'])
  })

  test('rejects another operator', () => {
    expect(() =>
      decode({
        name: 'bad',
        type: 'file',
        operator: 'extractText',
        props: { source: 'recordings/reunion-lundi.mp4' },
      })
    ).toThrow()
  })
})
