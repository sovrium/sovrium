/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { gotenbergPdfForm, sandboxForGotenberg } from './gotenberg-renderer'
import { bandTemplate, withoutNoscript } from './renderer-page-setup'
import { stripRemoteReferences } from './renderer-request-interception'

/**
 * No HTML handed to a rendering engine carries a `<noscript>` element: a
 * rewriter running with scripting on reads its content as raw text and cleans nothing inside, while a browser with scripts OFF parses
 * that content as markup — so a refresh or a stylesheet hidden in one would act.
 */

const HOSTILE =
  '<p>Quote Q-2026-17</p>' +
  '<noscript><meta http-equiv="refresh" content="0;url=http://10.0.0.5/refresh">' +
  '<link rel="stylesheet" href="http://10.0.0.5/x.css"><img src="http://10.0.0.5/n.png">' +
  'NOSCRIPT FALLBACK</noscript>' +
  '<p>Thank you</p>'

const expectInert = (html: string) => {
  expect(html).not.toMatch(/<noscript/i)
  expect(html).not.toContain('10.0.0.5')
  expect(html).not.toContain('NOSCRIPT FALLBACK')
  // The control: what sits around the element is kept.
  expect(html).toContain('<p>Quote Q-2026-17</p>')
  expect(html).toContain('<p>Thank you</p>')
}

describe('noscript removal', () => {
  test('Gotenberg receives the document with every noscript removed', () => {
    expectInert(sandboxForGotenberg(HOSTILE))
  })

  test('Gotenberg header and footer bands lose theirs too', () => {
    const form = gotenbergPdfForm('<p>x</p>', { headerHtml: HOSTILE, footerHtml: HOSTILE })
    const bands = form.files.filter((file) => file.name !== 'index.html')
    expect(bands).toHaveLength(2)
    bands.forEach((band) => expectInert(new TextDecoder().decode(band.bytes)))
  })

  test('the browser engine document loses it, whatever the remote-asset setting', async () => {
    expectInert(await stripRemoteReferences(HOSTILE))
    expect(await stripRemoteReferences(HOSTILE, () => true)).not.toMatch(/<noscript/i)
  })

  test('a header or footer printed by Chrome loses it', () => {
    expectInert(bandTemplate(HOSTILE))
  })

  test('an uppercase element is removed with what it holds', () => {
    expect(withoutNoscript('<div>a<NOSCRIPT><b>hidden</b></NOSCRIPT>d</div>')).toBe('<div>ad</div>')
  })

  test('markup a nested noscript would leave behind is cleaned as ordinary markup', () => {
    const html = sandboxForGotenberg(
      '<noscript><noscript></noscript><meta http-equiv="refresh" content="0;url=http://10.0.0.5/">' +
        '<link rel="stylesheet" href="http://10.0.0.5/x.css"></noscript><p>kept</p>'
    )
    expect(html).not.toMatch(/<noscript/i)
    expect(html).not.toContain('10.0.0.5')
    expect(html).toContain('<p>kept</p>')
  })
})
