/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { validateAllKnowledgeReferences } from './knowledge-validation'

describe('validateAllKnowledgeReferences', () => {
  test('passes when there are no agents', () => {
    expect(validateAllKnowledgeReferences({})).toBe(true)
  })

  test('passes when knowledge references valid text-like fields', () => {
    const result = validateAllKnowledgeReferences({
      tables: [
        {
          name: 'faq',
          fields: [
            { name: 'question', type: 'single-line-text' },
            { name: 'answer', type: 'long-text' },
          ],
        },
      ],
      agents: [
        {
          name: 'support',
          knowledge: { tables: [{ table: 'faq', fields: ['question', 'answer'] }] },
        },
      ],
    })
    expect(result).toBe(true)
  })

  test('rejects a knowledge reference to a non-existent table (APP-AI-RAG-TABLE-011)', () => {
    const result = validateAllKnowledgeReferences({
      tables: [{ name: 'faq', fields: [{ name: 'answer', type: 'long-text' }] }],
      agents: [{ name: 'a', knowledge: { tables: [{ table: 'nonexistent', fields: ['x'] }] } }],
    })
    expect(result).toMatch(/does not exist|not found/)
  })

  test('rejects a knowledge reference to a non-existent field (APP-AI-RAG-TABLE-011)', () => {
    const result = validateAllKnowledgeReferences({
      tables: [{ name: 'faq', fields: [{ name: 'answer', type: 'long-text' }] }],
      agents: [{ name: 'a', knowledge: { tables: [{ table: 'faq', fields: ['missing'] }] } }],
    })
    expect(result).toMatch(/does not exist/)
  })

  test('rejects a non-text field type as a knowledge source (APP-AI-RAG-TABLE-003)', () => {
    const result = validateAllKnowledgeReferences({
      tables: [
        {
          name: 'products',
          fields: [
            { name: 'name', type: 'single-line-text' },
            { name: 'price', type: 'number' },
          ],
        },
      ],
      agents: [
        { name: 'a', knowledge: { tables: [{ table: 'products', fields: ['name', 'price'] }] } },
      ],
    })
    expect(result).toMatch(/field type|text|knowledge/)
  })

  test('accepts rich-text and markdown field types', () => {
    const result = validateAllKnowledgeReferences({
      tables: [
        {
          name: 'docs',
          fields: [
            { name: 'body', type: 'rich-text' },
            { name: 'notes', type: 'markdown' },
          ],
        },
      ],
      agents: [
        { name: 'a', knowledge: { tables: [{ table: 'docs', fields: ['body', 'notes'] }] } },
      ],
    })
    expect(result).toBe(true)
  })

  test('rejects a viewer agent embedding a table without viewer read access (APP-AI-RAG-TABLE-006)', () => {
    const result = validateAllKnowledgeReferences({
      tables: [{ name: 'secrets', fields: [{ name: 'value', type: 'single-line-text' }] }],
      agents: [
        {
          name: 'viewer-agent',
          role: 'viewer',
          knowledge: { tables: [{ table: 'secrets', fields: ['value'] }] },
        },
      ],
    })
    expect(result).toMatch(/permission|access|RBAC/)
  })

  test('allows a member agent to embed a table without explicit permissions (APP-AI-RAG-TABLE-006)', () => {
    const result = validateAllKnowledgeReferences({
      tables: [{ name: 'faq', fields: [{ name: 'answer', type: 'long-text' }] }],
      agents: [
        {
          name: 'support',
          role: 'member',
          knowledge: { tables: [{ table: 'faq', fields: ['answer'] }] },
        },
      ],
    })
    expect(result).toBe(true)
  })

  test('allows a viewer agent when the table grants viewers explicit read access (APP-AI-RAG-TABLE-006)', () => {
    const result = validateAllKnowledgeReferences({
      tables: [
        {
          name: 'public-faq',
          fields: [{ name: 'answer', type: 'long-text' }],
          permissions: { read: 'all' },
        },
      ],
      agents: [
        {
          name: 'viewer-agent',
          role: 'viewer',
          knowledge: { tables: [{ table: 'public-faq', fields: ['answer'] }] },
        },
      ],
    })
    expect(result).toBe(true)
  })
})
