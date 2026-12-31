/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  formRecordsAudio,
  pageCapturesMicrophone,
  pageGrantedFeatures,
} from './page-microphone-detection'
import type { App } from '@/domain/models/app'
import type { Form } from '@/domain/models/app/forms'
import type { Page } from '@/domain/models/app/pages'

const voiceNote = {
  name: 'voice-note',
  fields: [{ name: 'memo', inputType: 'attachment', recordAudio: {} }],
} as unknown as Form

const contact = {
  name: 'contact',
  fields: [{ name: 'message', inputType: 'textarea', defaultValue: 'data-captures-microphone' }],
} as unknown as Form

const siteVisit = {
  name: 'site-visit',
  submitTo: { table: 'visits' },
  fields: [{ kind: 'standalone', name: 'spot', inputType: 'location' }],
} as unknown as Form

const app = (extra: Record<string, unknown> = {}): App =>
  ({ name: 'demo', forms: [voiceNote, contact, siteVisit], ...extra }) as unknown as App

const page = (components: readonly unknown[]): Page =>
  ({ name: 'p', path: '/p', components }) as unknown as Page

describe('formRecordsAudio', () => {
  test('grants a form that declares recordAudio', () => {
    expect(formRecordsAudio(voiceNote)).toBe(true)
  })

  test('never grants from a VALUE, only from the recordAudio option', () => {
    expect(formRecordsAudio(contact)).toBe(false)
  })
})

describe('pageCapturesMicrophone', () => {
  test('no matched page, no grant', () => {
    expect(pageCapturesMicrophone(undefined, app())).toBe(false)
  })

  test('a live voice chat nested in children grants', () => {
    const p = page([
      { type: 'section', children: [{ type: 'ai-chat', agent: 'a', voiceInput: {} }] },
    ])
    expect(pageCapturesMicrophone(p, app())).toBe(true)
  })

  test('a chat without voiceInput, or a design-system specimen, does not grant', () => {
    const plain = page([{ type: 'ai-chat', agent: 'a' }])
    const specimen = page([
      { type: 'ai-chat', agent: 'a', voiceInput: {}, props: { specimen: true } },
    ])
    expect(pageCapturesMicrophone(plain, app())).toBe(false)
    expect(pageCapturesMicrophone(specimen, app())).toBe(false)
  })

  test('a voice chat reached through an app.components template grants', () => {
    const templated = app({
      components: [{ name: 'assistant', type: 'ai-chat', agent: 'a', voiceInput: {} }],
    })
    expect(pageCapturesMicrophone(page([{ $ref: 'assistant' }]), templated)).toBe(true)
  })

  test('an embedded formRef form grants only when it records', () => {
    expect(pageCapturesMicrophone(page([{ type: 'dialog', formRef: 'voice-note' }]), app())).toBe(
      true
    )
    expect(pageCapturesMicrophone(page([{ type: 'form', formRef: 'contact' }]), app())).toBe(false)
    expect(pageCapturesMicrophone(page([{ type: 'form', formRef: 'missing' }]), app())).toBe(false)
  })

  test('text that spells the old marker cannot grant', () => {
    const p = page([{ type: 'paragraph', content: '<div data-captures-microphone="">' }])
    expect(pageCapturesMicrophone(p, app())).toBe(false)
  })
})

describe('pageGrantedFeatures', () => {
  test('grants the location to a page placing a location form through a form node', () => {
    expect(pageGrantedFeatures(page([{ type: 'form', formRef: 'site-visit' }]), app())).toEqual([
      'geolocation',
    ])
  })

  test('grants the location to a page placing a location form through a dialog node', () => {
    expect(pageGrantedFeatures(page([{ type: 'dialog', formRef: 'site-visit' }]), app())).toEqual([
      'geolocation',
    ])
  })

  test('grants nothing to a page placing a form without a location question', () => {
    expect(pageGrantedFeatures(page([{ type: 'form', formRef: 'contact' }]), app())).toEqual([])
  })

  test('grants both, microphone first, through the one detector', () => {
    const both = page([
      { type: 'form', formRef: 'site-visit' },
      { type: 'dialog', formRef: 'voice-note' },
    ])
    expect(pageGrantedFeatures(both, app())).toEqual(['microphone', 'geolocation'])
  })
})
