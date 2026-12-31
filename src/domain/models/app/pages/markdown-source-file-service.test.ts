/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  contentDirDeclarations,
  isMarkdownSourceFile,
  markdownFileDeclarations,
  missingContentDirWarning,
  missingMarkdownFileWarning,
  outsideContentDirWarning,
  outsideMarkdownFileWarning,
} from './markdown-source-file-service'

describe('isMarkdownSourceFile', () => {
  test('a .md path is markdown, in any case', () => {
    expect(isMarkdownSourceFile('content/about.md')).toBe(true)
    expect(isMarkdownSourceFile('content/Legal.MD')).toBe(true)
    expect(isMarkdownSourceFile('../shared/notes.Md')).toBe(true)
  })

  test('any other extension is not', () => {
    expect(isMarkdownSourceFile('content/booking-widget.html')).toBe(false)
    expect(isMarkdownSourceFile('App.json')).toBe(false)
    expect(isMarkdownSourceFile('content/about.mdx')).toBe(false)
    expect(isMarkdownSourceFile('content/md')).toBe(false)
  })
})

describe('markdownFileDeclarations', () => {
  test('lists every page reading its body from markdown.file', () => {
    expect(
      markdownFileDeclarations([
        { name: 'notes', markdown: { file: 'content/note.md' } },
        { name: 'home' },
        { name: 'about', markdown: { content: '# About' } },
      ])
    ).toEqual([{ page: 'notes', file: 'content/note.md' }])
  })

  test('leaves out a page whose inline content wins over its file', () => {
    expect(
      markdownFileDeclarations([
        { name: 'faq', markdown: { content: '# FAQ', file: 'content/faq.md' } },
      ])
    ).toEqual([])
  })

  test('an app without pages declares nothing', () => {
    expect(markdownFileDeclarations(undefined)).toEqual([])
  })
})

describe('missingMarkdownFileWarning', () => {
  test('names the page and the path', () => {
    const warning = missingMarkdownFileWarning({ page: 'notes', file: 'content/note.md' })
    expect(warning).toContain('"notes"')
    expect(warning).toContain('content/note.md')
    expect(warning).toContain('does not exist')
  })
})

describe('contentDirDeclarations', () => {
  test('lists every contentDir page with its position in pages', () => {
    expect(
      contentDirDeclarations([
        { name: 'home' },
        { name: 'notes-fr', contentDir: { directory: 'content/notes/fr' } },
      ])
    ).toEqual([{ index: 1, page: 'notes-fr', directory: 'content/notes/fr' }])
  })

  test('an app without pages declares nothing', () => {
    expect(contentDirDeclarations(undefined)).toEqual([])
  })
})

describe('missingContentDirWarning', () => {
  test('names the page by its position and the directory, on one line', () => {
    const warning = missingContentDirWarning({
      index: 1,
      page: 'notes-fr',
      directory: 'content/notes/fr',
    })
    expect(warning).toContain('pages[1].contentDir.directory content/notes/fr does not exist')
    expect(warning).not.toContain('\n')
  })
})

describe('the warnings for a path that leads outside the app', () => {
  test('name the page and the path, on one line', () => {
    const file = outsideMarkdownFileWarning({ page: 'notes', file: 'content/note.md' })
    expect(file).toContain('"notes" reads its markdown from content/note.md')
    expect(file).toContain('outside the app')
    expect(file).not.toContain('\n')

    const directory = outsideContentDirWarning({
      index: 1,
      page: 'notes-fr',
      directory: 'content/notes/fr',
    })
    expect(directory).toContain('pages[1].contentDir.directory content/notes/fr leads outside')
    expect(directory).toContain('"notes-fr"')
    expect(directory).not.toContain('\n')
  })
})
