/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  languageDisplayName,
  sourceStepPhrase,
  sourceTypePhrase,
  toolDisplayName,
  toolPossessive,
} from './source-display-name-service'

describe('toolDisplayName', () => {
  test('spells each tool as its makers do', () => {
    expect(toolDisplayName('airtable')).toBe('Airtable')
    expect(toolDisplayName('typeform')).toBe('Typeform')
    expect(toolDisplayName('n8n')).toBe('n8n')
    expect(toolDisplayName('google-sheets')).toBe('Google Sheets')
  })

  test('makes the possessive of a name ending in s with an apostrophe alone', () => {
    expect(toolPossessive('notion')).toBe("Notion's")
    expect(toolPossessive('retool-workflows')).toBe("Retool Workflows'")
  })
})

describe('sourceStepPhrase', () => {
  test('names the app and the action, the raw id in parentheses', () => {
    expect(sourceStepPhrase('n8n', 'n8n-nodes-base.merge')).toBe(
      "n8n's Merge node (n8n-nodes-base.merge)"
    )
    expect(sourceStepPhrase('zapier', 'SlackCLIAPI', 'channel_message')).toBe(
      `Zapier's Slack step "channel message" (SlackCLIAPI channel_message)`
    )
    expect(sourceStepPhrase('make', 'slack:CreateMessage', 'CreateMessage')).toBe(
      `Make's Slack module "create message" (slack:CreateMessage)`
    )
  })
})

describe('sourceTypePhrase', () => {
  test('splits each tool source type into its app and its action', () => {
    expect(sourceTypePhrase('zapier', 'SlackCLIAPI channel_message')).toBe(
      `Zapier's Slack step "channel message" (SlackCLIAPI channel_message)`
    )
    expect(sourceTypePhrase('make', 'util:TextAggregator')).toBe(
      `Make's Tools module "text aggregator" (util:TextAggregator)`
    )
    expect(sourceTypePhrase('n8n', 'n8n-nodes-base.googleSheets')).toBe(
      "n8n's Google Sheets node (n8n-nodes-base.googleSheets)"
    )
  })
})

describe('languageDisplayName', () => {
  test('writes a language as its name, and anything else as code', () => {
    expect(languageDisplayName('javascript')).toBe('JavaScript')
    expect(languageDisplayName('python')).toBe('Python')
    expect(languageDisplayName('other')).toBe('code')
  })
})
