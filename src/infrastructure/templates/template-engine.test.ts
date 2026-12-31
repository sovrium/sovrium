/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { isTemplateHelper, renderTemplate } from './template-engine'

describe('isTemplateHelper', () => {
  test('names a registered helper', () => {
    expect(isTemplateHelper('now')).toBe(true)
    expect(isTemplateHelper('today')).toBe(true)
  })

  test('does not name a path or an inherited key', () => {
    expect(isTemplateHelper('pickPlan')).toBe(false)
    expect(isTemplateHelper('hasOwnProperty')).toBe(false)
  })

  test('does not name a Handlebars built-in, even one Sovrium re-registers', () => {
    for (const name of ['each', 'if', 'unless', 'with', 'log', 'lookup', 'helperMissing']) {
      expect(isTemplateHelper(name), name).toBe(false)
    }
  })
})

describe('renderTemplate', () => {
  test('renders a helper and leaves an unknown path empty', () => {
    expect(renderTemplate('{{now}}', {})).toMatch(/^\d{4}-\d{2}-\d{2}T/)
    expect(renderTemplate('{{missing.path}}', {})).toBe('')
  })
})

describe('renderTemplate: a regex pattern must be written in the template', () => {
  const context = {
    trigger: { ref: 'INV-2026-0042', pattern: 'INV-\\d{4}-(\\d+)', prefix: 'INV' },
    $vars: { pattern: 'INV-\\d{4}-(\\d+)' },
  }

  test('a pattern read from a path is refused and kept verbatim', () => {
    const template = '{{regex trigger.ref trigger.pattern}}'
    expect(renderTemplate(template, context)).toBe(template)
  })

  test('a pattern built by a subexpression is refused and kept verbatim', () => {
    const template = '{{join (matchAll trigger.ref (concat trigger.prefix "-\\d+")) ","}}'
    expect(renderTemplate(template, context)).toBe(template)
  })

  test('a "…$var…" literal, prepared into a concat, is refused and kept verbatim', () => {
    // What `referenceAuthoredValues` makes of `{{regex trigger.ref "^$pattern"}}`.
    const template = '{{regex trigger.ref (concat "^" $vars.pattern)}}'
    expect(renderTemplate(template, context)).toBe(template)
  })

  test('a refused call nested in a block refuses the whole template', () => {
    const template = 'a {{#if trigger.ref}}{{regex trigger.ref trigger.pattern}}{{/if}} b'
    expect(renderTemplate(template, context)).toBe(template)
  })

  test('a pattern written as a quoted string still renders its match', () => {
    expect(renderTemplate('{{regex trigger.ref "INV-\\d{4}-(\\d+)"}}', context)).toBe('0042')
    expect(renderTemplate('{{join (matchAll "A-1 A-22" "A-\\d+") ","}}', context)).toBe('A-1,A-22')
  })

  test('the flags argument is unconstrained', () => {
    expect(renderTemplate('{{regex "abc" "B" f}}', { f: 'i' })).toBe('b')
  })
})
