/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import {
  TEMPLATE_VAR_PATTERN,
  ENV_VAR_PATTERN,
  CONNECTION_REF_PATTERN,
  TEMPLATE_EXPRESSION_PATTERN,
  TemplateStringSchema,
  TEMPLATE_CONTEXT_ANNOTATION,
  TEMPLATE_CONTEXTS,
  templateBodySchema,
  ALL_HELPERS,
  TEXT_HELPERS,
  NUMBER_HELPERS,
  DATE_HELPERS,
  COLLECTION_HELPERS,
  DOCUMENT_HELPERS,
} from './template'

describe('TEMPLATE_VAR_PATTERN', () => {
  test('should match simple template variables', () => {
    expect(TEMPLATE_VAR_PATTERN.test('{{step.property}}')).toBe(true)
    expect(TEMPLATE_VAR_PATTERN.test('{{trigger.data.email}}')).toBe(true)
    expect(TEMPLATE_VAR_PATTERN.test('{{loop.item.name}}')).toBe(true)
  })

  test('should not match plain text', () => {
    expect(TEMPLATE_VAR_PATTERN.test('hello world')).toBe(false)
  })
})

describe('ENV_VAR_PATTERN', () => {
  test('should match env variable references', () => {
    expect(ENV_VAR_PATTERN.test('$env.API_KEY')).toBe(true)
    expect(ENV_VAR_PATTERN.test('$env.SLACK_WEBHOOK_URL')).toBe(true)
  })

  test('should not match non-env references', () => {
    expect(ENV_VAR_PATTERN.test('$connection.slack')).toBe(false)
  })
})

describe('CONNECTION_REF_PATTERN', () => {
  test('should match connection references', () => {
    expect(CONNECTION_REF_PATTERN.test('$connection.my-openai')).toBe(true)
    expect(CONNECTION_REF_PATTERN.test('$connection.slack-oauth')).toBe(true)
  })

  test('should not match env references', () => {
    expect(CONNECTION_REF_PATTERN.test('$env.API_KEY')).toBe(false)
  })
})

describe('TEMPLATE_EXPRESSION_PATTERN', () => {
  test('should match helper expressions', () => {
    expect(TEMPLATE_EXPRESSION_PATTERN.test('{{uppercase trigger.data.name}}')).toBe(true)
    expect(TEMPLATE_EXPRESSION_PATTERN.test('{{now}}')).toBe(true)
  })

  test('should match simple variables', () => {
    expect(TEMPLATE_EXPRESSION_PATTERN.test('{{step.property}}')).toBe(true)
  })
})

describe('TemplateStringSchema', () => {
  test('should accept any string', () => {
    const result = Schema.decodeSync(TemplateStringSchema)('Hello, {{trigger.data.name}}!')
    expect(result).toBe('Hello, {{trigger.data.name}}!')
  })

  test('should accept plain strings', () => {
    const result = Schema.decodeSync(TemplateStringSchema)('plain text')
    expect(result).toBe('plain text')
  })

  test('should reject non-strings', () => {
    expect(() => Schema.decodeUnknownSync(TemplateStringSchema)(123)).toThrow()
  })
})

describe('Helper constants', () => {
  test('TEXT_HELPERS should include common text helpers', () => {
    expect(TEXT_HELPERS).toContain('uppercase')
    expect(TEXT_HELPERS).toContain('lowercase')
    expect(TEXT_HELPERS).toContain('trim')
  })

  test('NUMBER_HELPERS should include arithmetic helpers', () => {
    expect(NUMBER_HELPERS).toContain('add')
    expect(NUMBER_HELPERS).toContain('round')
  })

  test('DATE_HELPERS should include date helpers', () => {
    expect(DATE_HELPERS).toContain('now')
    expect(DATE_HELPERS).toContain('formatDate')
  })

  test('ALL_HELPERS should contain all categories', () => {
    expect(ALL_HELPERS.length).toBeGreaterThan(50)
    expect(ALL_HELPERS).toContain('uppercase')
    expect(ALL_HELPERS).toContain('round')
    expect(ALL_HELPERS).toContain('now')
  })

  test('declares the document helpers, and chunk as a collection helper', () => {
    expect(DOCUMENT_HELPERS).toEqual(['pageBreak', 'image', 'qrcode', 't', 'formQuestion'])
    expect(COLLECTION_HELPERS).toContain('chunk')
    ;['chunk', 'pageBreak', 'image', 'qrcode', 't', 'formQuestion'].forEach((name) => {
      expect(ALL_HELPERS.filter((helper) => helper === name)).toHaveLength(1)
    })
  })

  test('ALL_HELPERS declares no name twice', () => {
    expect(new Set(ALL_HELPERS).size).toBe(ALL_HELPERS.length)
  })
})

describe('templateBodySchema', () => {
  test('decodes a plain string, like any template string', () => {
    const decode = Schema.decodeUnknownSync(templateBodySchema('html'))
    expect(decode('<h1>{{invoice.number}}</h1>')).toBe('<h1>{{invoice.number}}</h1>')
  })

  test('carries the escaping mode under the templateContext annotation, for every mode', () => {
    // The generic pre-render skip table is derived from this annotation, so a
    // variant that lost it would be pre-rendered without escaping.
    TEMPLATE_CONTEXTS.forEach((context) => {
      const annotations = templateBodySchema(context).ast.annotations ?? {}
      expect(annotations[TEMPLATE_CONTEXT_ANNOTATION]).toBe(context)
      expect(String(annotations['description'])).toContain('data only')
    })
  })

  test('the plain TemplateStringSchema carries no templateContext', () => {
    const annotations = TemplateStringSchema.ast.annotations ?? {}
    expect(annotations[TEMPLATE_CONTEXT_ANNOTATION]).toBeUndefined()
  })
})

/**
 * The manual's helper reference is hand-written (each helper needs its
 * arguments and an example, which the name lists do not carry), so this is
 * what keeps it from falling behind the declared surface. It spans the
 * helper articles: Template Helpers and its family pages (numbers, dates,
 * lists, logic) for the helpers every template has, and Document Template
 * Helpers for those only a document or email template has. Read from
 * disk, not imported: the docs manifests import the same files as paths, and
 * Bun caches one module per path whatever the import attribute.
 */
const readArticle = (file: string): string => readFileSync(join(import.meta.dir, file), 'utf8')
const templateHelpersArticle = [
  'template-helpers.docs.md',
  'template-number-helpers.docs.md',
  'template-date-helpers.docs.md',
  'template-list-helpers.docs.md',
  'template-logic-helpers.docs.md',
]
  .map(readArticle)
  .join('\n')
const documentTemplateHelpersArticle = readArticle('document-template-helpers.docs.md')

/** A name counts once it opens a code span, so `t` is not satisfied by `trim`. */
const documents = (article: string, name: string): boolean =>
  article.includes(`\`${name} `) || article.includes(`\`${name}\``)

const eitherArticleDocuments = (name: string): boolean =>
  documents(templateHelpersArticle, name) || documents(documentTemplateHelpersArticle, name)

describe('Template Helpers article', () => {
  test('names every declared helper, across its parts', () => {
    expect(ALL_HELPERS.filter((name) => !eitherArticleDocuments(name))).toEqual([])
    expect(eitherArticleDocuments('toTimezone')).toBe(false)
  })

  test('the document-only helpers are described in Document Template Helpers', () => {
    expect(
      DOCUMENT_HELPERS.filter((name) => !documents(documentTemplateHelpersArticle, name))
    ).toEqual([])
  })
})
