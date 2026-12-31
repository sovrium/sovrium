/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { createHash } from 'node:crypto'
import { describe, expect, test } from 'bun:test'
import { SESSION_MARK_ATTRIBUTE } from '@/presentation/api/middleware/session-mark'
import { READER_HEADER } from '@/presentation/api/runtime/content-partial'
import { loadsInFull } from '@/presentation/render/page/main-region'
import {
  isPartialEligible,
  pagePartialInParts,
  pagePartialOf,
  readerKeyOf,
  READER_STAMP_ATTRIBUTE,
  stampReader,
} from './page-partial'
import type { SessionInfo } from '@/domain/models/app/auth/session-info'
import type { Page } from '@/domain/models/app/pages'

const SECRET = Buffer.from('a server secret for the test')
const ada: SessionInfo = { userId: 'user-ada', role: 'member', groups: ['sales', 'ops'] }
const keyOf = (session: SessionInfo | undefined): string => readerKeyOf(session, SECRET)

describe('the reader key', () => {
  test('is the same for the same reader, whatever order her groups were read in', () => {
    expect(keyOf(ada)).toBe(keyOf({ ...ada, groups: ['ops', 'sales'] }))
  })

  test('changes with anything a page may be drawn from, not only the person and role', () => {
    const variants: readonly SessionInfo[] = [
      { ...ada, userId: 'user-bob' },
      { ...ada, role: 'admin' },
      { ...ada, groups: ['sales'] },
      { ...ada, effectiveRoles: ['engineer'] },
      { ...ada, attributes: { region: 'north' } },
      { ...ada, language: 'fr' },
      { ...ada, isUnrestricted: true },
      { ...ada, emailVerified: true },
      { ...ada, email: 'ada@example.com' },
      { ...ada, twoFactorEnabled: true },
      { ...ada, signInMethod: 'passkey' },
      { ...ada, guestAccount: true },
      { ...ada, byKey: true },
    ]
    const keys = new Set([keyOf(ada), ...variants.map(keyOf)])
    expect(keys.size).toBe(variants.length + 1)
  })

  test('is the same when she changes the name she shows or the mail she asks for', () => {
    const renamed: SessionInfo = {
      ...ada,
      name: 'Ada Lovelace',
      notifyAutomationAlerts: false,
      notifyWeeklyDigest: true,
    }
    expect(keyOf(renamed)).toBe(keyOf(ada))
    expect(keyOf({ ...renamed, name: 'Ada' })).toBe(keyOf(ada))
  })

  test('ignores what a session carries beyond its declared facts, such as a picture', () => {
    const withPicture = { ...ada, image: 'https://example.com/ada.png' } as SessionInfo
    expect(keyOf(withPicture)).toBe(keyOf(ada))
  })

  test('names another person with the very same rights differently', () => {
    const full: SessionInfo = {
      ...ada,
      email: 'team@example.com',
      effectiveRoles: ['engineer'],
      attributes: { region: 'north' },
      language: 'fr',
    }
    expect(keyOf({ ...full, userId: 'user-bob' })).not.toBe(keyOf(full))
  })

  test('cannot be told from a guess without the server secret', () => {
    const guessed = createHash('sha256').update('user-ada\nmember').digest('base64url').slice(0, 22)
    expect(keyOf(ada)).not.toBe(guessed)
    expect(readerKeyOf(ada, Buffer.from('another deployment'))).not.toBe(keyOf(ada))
  })

  test('is opaque and safe inside an attribute', () => {
    expect(keyOf(ada)).toMatch(/^[\w-]{22}$/)
    expect(keyOf(ada)).not.toContain('user-ada')
  })

  test('names every visitor alike', () => {
    expect(keyOf(undefined)).toBe('anonymous')
  })
})

describe('the stamp on a whole document', () => {
  const html =
    '<body><a href="#main-content">Skip</a><main id="main-content" tabindex="-1">x</main>'
  const drawn = { reader: 'k1', mark: 'm1' }

  test('names the reader and the session mark on the region the tab keeps', () => {
    expect(stampReader(html, drawn, { cacheControl: 'private, no-cache' })).toContain(
      `<main id="main-content" ${READER_STAMP_ATTRIBUTE}="k1" ${SESSION_MARK_ATTRIBUTE}="m1" tabindex="-1">`
    )
  })

  test('has an empty reader on an answer no cache may store, so the tab never keeps it', () => {
    const stamped = stampReader(html, drawn, { cacheControl: 'private, no-store' })
    expect(stamped).toContain(`${READER_STAMP_ATTRIBUTE}=""`)
    expect(stamped).toContain(`${SESSION_MARK_ATTRIBUTE}="m1"`)
  })

  test('leaves a page answering no partial, or holding no region, as drawn', () => {
    expect(stampReader(html, undefined, { cacheControl: 'private, no-cache' })).toBe(html)
    expect(stampReader('<main>x</main>', drawn, { cacheControl: 'private, no-cache' })).toBe(
      '<main>x</main>'
    )
  })
})

describe('the partial', () => {
  test('names its reader in a header and its session mark on its region', () => {
    const partial = pagePartialOf('<main id="main-content">x</main>', { reader: 'k1', mark: 'm1' })
    expect(partial?.headers[READER_HEADER]).toBe('k1')
    expect(partial?.body).toBe(`<main id="main-content" ${SESSION_MARK_ATTRIBUTE}="m1">x</main>`)
    expect(partial?.body).not.toContain(READER_STAMP_ATTRIBUTE)
  })
})

describe('the partial of a page drawing a banner and a footer of its own', () => {
  const html = [
    '<body><div data-page-banner="" style="display:contents"><header>Suppliers</header></div>',
    '<main id="main-content"><footer data-page-footer="">inside</footer></main>',
    '<div data-page-footer="" style="display:contents"><footer>Imprint</footer></div></body>',
  ].join('')
  const partial = pagePartialOf(html, { reader: 'k1', mark: 'm1' })

  test('carries them around its region, in the page’s order, each naming the session mark', () => {
    expect(partial?.body).toBe(
      [
        `<div data-page-banner="" ${SESSION_MARK_ATTRIBUTE}="m1" style="display:contents"><header>Suppliers</header></div>`,
        `<main id="main-content" ${SESSION_MARK_ATTRIBUTE}="m1"><footer data-page-footer="">inside</footer></main>`,
        `<div data-page-footer="" ${SESSION_MARK_ATTRIBUTE}="m1" style="display:contents"><footer>Imprint</footer></div>`,
      ].join('')
    )
  })

  test('a page drawing neither answers its region alone', () => {
    const plain = pagePartialOf('<p>before</p><main id="main-content">x</main><p>after</p>', {
      reader: 'k1',
      mark: 'm1',
    })
    expect(plain?.body).toBe(`<main id="main-content" ${SESSION_MARK_ATTRIBUTE}="m1">x</main>`)
  })
})

describe('a page drawing text a record holds', () => {
  const drawn = { reader: 'k1', mark: 'm1' }

  test('a record named after the footer’s attribute draws no footer: the partial is still sent in parts', () => {
    const named = 'data-page-footer=&quot;&quot; and data-page-banner=""'
    const html = `<body><main id="main-content"><h1>${named}</h1><p>data-page-footer="x"</p></main></body>`
    const parts = pagePartialInParts(html, drawn)
    expect(parts).toBeDefined()
    expect(parts?.opening('<html><body><main id="main-content"><h1>')).toBe(
      `<main id="main-content" ${SESSION_MARK_ATTRIBUTE}="m1"><h1>`
    )
    // A page that does draw one outside its region is sent whole, its footer with it.
    expect(
      pagePartialInParts(`${html}<div data-page-footer="">Imprint</div>`, drawn)
    ).toBeUndefined()
  })

  test('rich text given the region’s id, drawn before the region, is never taken for it', () => {
    const banner = '<div data-page-banner=""><p id="main-content">from a record</p></div>'
    const html = `<body>${banner}<main id="main-content" tabindex="-1">x</main></body>`
    const stamped = stampReader(html, drawn, { cacheControl: 'private, no-cache' })
    expect(stamped).toContain('<p id="main-content">from a record</p>')
    expect(stamped).toContain(
      `<main id="main-content" ${READER_STAMP_ATTRIBUTE}="k1" ${SESSION_MARK_ATTRIBUTE}="m1" tabindex="-1">`
    )
    expect(pagePartialOf(html, drawn)?.body).toBe(
      [
        `<div data-page-banner="" ${SESSION_MARK_ATTRIBUTE}="m1"><p id="main-content">from a record</p></div>`,
        `<main id="main-content" ${SESSION_MARK_ATTRIBUTE}="m1" tabindex="-1">x</main>`,
      ].join('')
    )
  })
})

describe('which pages answer a partial', () => {
  test('is the same rule as the region marker of a page that loads in full', () => {
    const pages = [
      { name: 'a', path: '/a' },
      { name: 'b', path: '/b', presence: true },
      { name: 'c', path: '/c', presence: false },
      { name: 'd', path: '/d', scripts: {} },
      { name: 'e', path: '/e', layout: { sidebar: {} } },
    ] as unknown as readonly Page[]
    pages.forEach((page) => expect(isPartialEligible(page)).toBe(!loadsInFull(page)))
    expect(isPartialEligible(undefined)).toBe(false)
  })
})
