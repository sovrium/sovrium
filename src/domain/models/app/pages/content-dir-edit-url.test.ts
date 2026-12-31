/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { buildContentDirEditUrl } from './content-dir-edit-url'

/**
 * Unit tests for `buildContentDirEditUrl` — the pure template → href
 * interpolation for the docs-article "Edit this page" affordance
 * The file-I/O + rendering consumers are
 * covered by the E2E surface (edit-this-page.spec.ts).
 */

describe('buildContentDirEditUrl', () => {
  test('interpolates all three placeholders', () => {
    expect(
      buildContentDirEditUrl({
        template: 'https://github.com/acme/repo/edit/main/docs/{lang}/{path}',
        slug: 'getting-started',
        lang: 'fr',
      })
    ).toBe('https://github.com/acme/repo/edit/main/docs/fr/getting-started.md')
  })

  test('substitutes {slug} with the resolved slug', () => {
    expect(
      buildContentDirEditUrl({
        template: 'https://github.com/acme/repo/edit/main/docs/{slug}.md',
        slug: 'getting-started',
      })
    ).toBe('https://github.com/acme/repo/edit/main/docs/getting-started.md')
  })

  test('{path} resolves to {slug}.md', () => {
    expect(
      buildContentDirEditUrl({
        template: 'https://example.com/edit/{path}',
        slug: 'guides/setup',
      })
    ).toBe('https://example.com/edit/guides/setup.md')
  })

  test('{lang} interpolates to an empty string when lang is undefined', () => {
    expect(
      buildContentDirEditUrl({
        template: 'https://example.com/edit/{lang}/{slug}.md',
        slug: 'installation',
      })
    ).toBe('https://example.com/edit//installation.md')
  })

  test('{lang} interpolates to the provided locale', () => {
    expect(
      buildContentDirEditUrl({
        template: 'https://example.com/edit/{lang}/{slug}.md',
        slug: 'installation',
        lang: 'en',
      })
    ).toBe('https://example.com/edit/en/installation.md')
  })

  test('a template with no placeholders passes through verbatim', () => {
    expect(
      buildContentDirEditUrl({
        template: 'https://example.com/contribute',
        slug: 'getting-started',
        lang: 'fr',
      })
    ).toBe('https://example.com/contribute')
  })

  test('interpolates repeated placeholders (each occurrence)', () => {
    expect(
      buildContentDirEditUrl({
        template: '{lang}/{slug}#{slug}',
        slug: 'a',
        lang: 'fr',
      })
    ).toBe('fr/a#a')
  })

  // ── issueUrl reuse (contentDir.issueUrl, US contribution-footer) ───────────
  // `contentDir.issueUrl` is interpolated by THIS same helper, but its
  // placeholders are OPTIONAL — a bare issue-tracker URL with no placeholder is a
  // valid target. The two cases below lock that the shared helper serves issueUrl:
  // a placeholdered template interpolates, and a bare URL passes through verbatim.
  test('issueUrl reuse: a placeholdered issue template interpolates {slug}', () => {
    expect(
      buildContentDirEditUrl({
        template: 'https://github.com/acme/repo/issues/new?title=Docs:%20{slug}',
        slug: 'installation',
      })
    ).toBe('https://github.com/acme/repo/issues/new?title=Docs:%20installation')
  })

  test('issueUrl reuse: a bare issue URL with no placeholder passes through verbatim', () => {
    expect(
      buildContentDirEditUrl({
        template: 'https://github.com/acme/repo/issues/new',
        slug: 'installation',
        lang: 'en',
      })
    ).toBe('https://github.com/acme/repo/issues/new')
  })
})
