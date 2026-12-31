/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, test } from 'bun:test'
import {
  COMPUTER_OPEN_FILE_TYPES,
  computerFolderNamesOf,
  computerPathRefusal,
  isComputerFolderName,
  isComputerOpenFileType,
  isComputerOpenUrl,
} from './computer-path-service'

interface Vectors {
  readonly openUrls: readonly { readonly url: string; readonly ok: boolean }[]
  readonly openFileTypes: readonly string[]
  readonly openFileNames: readonly { readonly name: string; readonly ok: boolean }[]
  readonly folderNames: readonly { readonly name: string; readonly ok: boolean }[]
}

/** The shared vectors the desktop app's own checks replay (ADR-115 D4, D6). */
const vectors = JSON.parse(
  readFileSync(
    join(import.meta.dir, '../../../../../../../desktop/src-tauri/computer-channel-vectors.json'),
    'utf8'
  )
) as Vectors

describe('the open rules, against the shared vectors', () => {
  test('an address opens exactly when the desktop app opens it', () => {
    expect(vectors.openUrls.length).toBeGreaterThan(0)
    for (const { url, ok } of vectors.openUrls)
      expect([url, isComputerOpenUrl(url)]).toEqual([url, ok])
  })

  test('the document types are the desktop app ones, and a name is read from its last dot', () => {
    expect(COMPUTER_OPEN_FILE_TYPES).toEqual(vectors.openFileTypes)
    for (const { name, ok } of vectors.openFileNames) {
      expect([name, isComputerOpenFileType(name)]).toEqual([name, ok])
    }
  })

  test('a folder name follows the same grammar on both sides', () => {
    for (const { name, ok } of vectors.folderNames) {
      expect([name, isComputerFolderName(name)]).toEqual([name, ok])
    }
  })
})

describe('isComputerOpenUrl beyond the shared vectors', () => {
  test('refuses a backslash, which the system may read as a credential separator', () => {
    expect(isComputerOpenUrl('http://good.example\\@evil.example/')).toBe(false)
  })

  test('refuses a mailto field other than to, cc, bcc, subject and body', () => {
    expect(isComputerOpenUrl('mailto:ada@example.com?attach=/Users/ada/secret.pdf')).toBe(false)
    expect(isComputerOpenUrl('mailto:ada@example.com?Subject=Hi&cc=bob@example.com')).toBe(true)
  })
})

describe('computerPathRefusal', () => {
  test('accepts a plain relative path', () => {
    expect(computerPathRefusal('2026/november.csv')).toBeUndefined()
    expect(computerPathRefusal('scan-1.pdf')).toBeUndefined()
  })

  test('refuses every shape that could leave the folder', () => {
    for (const path of [
      '',
      '../private.txt',
      '/tmp/receipt.pdf',
      '\\receipt.pdf',
      'C:/receipt.pdf',
      'c:receipt.pdf',
      '2026//receipt.pdf',
      './a.pdf',
      'a/..',
      'scan\u0007.pdf',
      'a\nb.pdf',
      'a\\b.pdf',
    ]) {
      expect([path, computerPathRefusal(path) !== undefined]).toEqual([path, true])
    }
  })
})

describe('computerFolderNamesOf', () => {
  test('collects folder and toFolder of every computer step, once each, sorted, loops and templates included', () => {
    const names = computerFolderNamesOf({
      automations: [
        {
          actions: [
            { name: 'a', type: 'computer', operator: 'write', props: { folder: 'quotes' } },
            {
              name: 'b',
              type: 'loop',
              operator: 'each',
              props: {
                actions: [
                  {
                    name: 'c',
                    type: 'computer',
                    operator: 'move',
                    props: { folder: 'bank', toFolder: 'paid' },
                  },
                ],
              },
            },
            { name: 'd', type: 'computer', operator: 'read', props: { folder: 'quotes' } },
            { name: 'e', type: 'file', operator: 'upload', props: { folder: 'nope' } },
          ],
        },
      ],
      actions: [
        { action: { name: 'f', type: 'computer', operator: 'list', props: { folder: 'scans' } } },
      ],
    })
    expect(names).toEqual(['bank', 'paid', 'quotes', 'scans'])
  })

  test('collects the folders the folder triggers watch and the agents are granted', () => {
    const names = computerFolderNamesOf({
      automations: [
        {
          trigger: { type: 'folder', folder: 'scans' },
          actions: [
            { name: 'a', type: 'computer', operator: 'write', props: { folder: 'quotes' } },
          ],
        },
        { triggers: [{ type: 'folder', folder: 'inbox' }, { type: 'cron' }], actions: [] },
      ] as never,
      agents: [{ tools: { computer: { folders: ['contracts', 'quotes'] } } }, { tools: {} }],
    })
    expect(names).toEqual(['contracts', 'inbox', 'quotes', 'scans'])
  })

  test('names nothing for an app with no computer step', () => {
    expect(computerFolderNamesOf({})).toEqual([])
  })
})
