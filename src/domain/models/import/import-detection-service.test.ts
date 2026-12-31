/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { detectImportTools } from './import-detection-service'

describe('detectImportTools', () => {
  test('reads spreadsheets by extension', () => {
    expect(detectImportTools({ extension: '.csv' })).toEqual(['csv'])
    expect(detectImportTools({ extension: '.xlsx' })).toEqual(['xlsx'])
  })

  test('reads an n8n export by its shape, and nothing from a stray JSON file', () => {
    const workflow = { nodes: [{ type: 'n8n-nodes-base.webhook' }], connections: {} }
    expect(detectImportTools({ extension: '.json', json: [workflow] })).toEqual(['n8n'])
    expect(detectImportTools({ extension: '.json', json: { name: 'x', version: '1' } })).toEqual([])
  })

  test('reads a Retool workflow export by its block graph and Transit template', () => {
    const block = { uuid: 'u1', pluginId: 'startTrigger', blockType: 'webhook' }
    const workflow = { name: 'x', blockData: [block], templateData: '[]' }
    expect(detectImportTools({ extension: '.json', json: workflow })).toEqual(['retool-workflows'])
    expect(
      detectImportTools({ extension: '.json', json: { ...workflow, templateData: {} } })
    ).toEqual([])
  })

  test('reads page exports by their entry names', () => {
    expect(
      detectImportTools({
        extension: '.zip',
        zipEntries: ['Workspace/Home 0123456789abcdef0123456789abcdef.html'],
      })
    ).toEqual(['notion'])
    expect(
      detectImportTools({ extension: '.zip', zipEntries: ['index.html', 'css/site.webflow.css'] })
    ).toEqual(['webflow'])
  })

  test('reads a Baserow workspace export by its manifest and application members', () => {
    const application = `database__${'a'.repeat(32)}_${'b'.repeat(64)}.json`
    expect(
      detectImportTools({
        extension: '.zip',
        zipEntries: ['manifest.json', 'manifest_signature.json', application, 'x_file.png'],
      })
    ).toEqual(['baserow'])
    expect(
      detectImportTools({ extension: '.zip', zipEntries: ['manifest.json', application] })
    ).toEqual([])
  })

  test('matches nothing for a text file', () => {
    expect(detectImportTools({ extension: '.txt' })).toEqual([])
  })

  test('reads a PDF, a Word file, a Markdown file and a picture as a document', () => {
    for (const extension of ['.pdf', '.docx', '.odt', '.md', '.png', '.jpeg', '.webp'])
      expect(detectImportTools({ extension })).toEqual(['document'])
  })
})

describe('detectImportTools on a tool-shaped CSV', () => {
  test('reads a Zapier Tables download and a Webflow collection export by their headers', () => {
    expect(
      detectImportTools({
        extension: '.csv',
        csvHeader: ['tables_record_id', 'tables_created_at', 'tables_updated_at', 'Name'],
      })
    ).toEqual(['zapier-tables'])
    expect(
      detectImportTools({ extension: '.csv', csvHeader: ['Name', 'Collection ID', 'Item ID'] })
    ).toEqual(['webflow'])
    expect(detectImportTools({ extension: '.csv', csvHeader: ['Name', 'Email'] })).toEqual(['csv'])
  })
})

describe('detectImportTools on a Zapier export', () => {
  test('reads a Zap export file, an API-dump Zap and the Export my data ZIP', () => {
    expect(
      detectImportTools({
        extension: '.json',
        json: { metadata: { version: 2 }, zaps: [{ id: 1, title: 'Zap', nodes: {} }] },
      })
    ).toEqual(['zapier'])
    expect(
      detectImportTools({
        extension: '.json',
        json: { id: 1, steps: [{ selected_api: 'WebHookCLIAPI@1.0.0', action: 'hook_v2' }] },
      })
    ).toEqual(['zapier'])
    expect(
      detectImportTools({ extension: '.zip', zipEntries: ['Zapfile.json', 'task_history_1.csv'] })
    ).toEqual(['zapier'])
  })
})
