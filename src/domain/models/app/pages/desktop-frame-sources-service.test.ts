/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { FORM_EMBED_PLAYER_ORIGINS } from '@/domain/models/app/forms/form-media-service'
import {
  DESKTOP_FRAME_ORIGIN_LIMIT,
  desktopFrameSources,
  framedSiteOrigin,
} from './desktop-frame-sources-service'

const page = (components: readonly unknown[]) => ({ pages: [{ components }] })

/** A page framing `count` distinct sites, and one video. */
const manySites = (count: number) =>
  page([
    { type: 'video', props: { src: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ' } },
    ...Array.from({ length: count }, (_, index) => ({
      type: 'iframe',
      props: { src: `https://site${String(index)}.example.com/embed` },
    })),
  ])

describe('framedSiteOrigin', () => {
  test('keeps the origin of an https address on a public host name', () => {
    expect(framedSiteOrigin('https://www.openstreetmap.org/export/embed.html?bbox=2.33')).toBe(
      'https://www.openstreetmap.org'
    )
    expect(framedSiteOrigin('https://maps.example.com:8443/x')).toBe(
      'https://maps.example.com:8443'
    )
  })

  test('refuses http, credentials, local or private hosts, IP addresses and wildcards', () => {
    for (const address of [
      'http://www.openstreetmap.org/',
      'https://user:secret@maps.example.com/',
      'https://localhost/',
      'https://studio.localhost/',
      'https://127.0.0.1/',
      'https://192.168.1.20/',
      'https://[::1]/',
      'https://8.8.8.8/',
      'https://*.example.com/',
      'https://intranet/',
      'https://printer.local/',
      'https://nas.office.local/status',
      'https://wiki.corp.internal/',
      'https://router.home.arpa/',
      '/embeds/booking',
      '$record.website',
      'not an address',
      42,
      undefined,
    ]) {
      expect(framedSiteOrigin(address)).toBeUndefined()
    }
  })
})

describe('desktopFrameSources', () => {
  test("names 'self', the engine's players, and the sites the pages' frames and videos open", () => {
    const { sources } = desktopFrameSources(
      page([
        { type: 'video', props: { src: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ' } },
        { type: 'video', props: { src: 'https://vimeo.com/76979871' } },
        { type: 'video', props: { src: '/media/kiln.mp4' } },
        {
          type: 'section',
          children: [{ type: 'iframe', props: { src: 'https://www.openstreetmap.org/x' } }],
        },
      ])
    )
    expect(sources[0]).toBe("'self'")
    expect(sources).toEqual(
      expect.arrayContaining([
        ...FORM_EMBED_PLAYER_ORIGINS,
        'https://www.youtube.com',
        'https://player.vimeo.com',
        'https://www.openstreetmap.org',
      ])
    )
    expect(new Set(sources).size).toBe(sources.length)
  })

  test('adds the storage origin when it passes, and nothing for a local or unparsable one', () => {
    expect(desktopFrameSources({}, 'https://files.atelier.example').sources).toContain(
      'https://files.atelier.example'
    )
    expect(desktopFrameSources({}, 'http://127.0.0.1:9000')).toEqual({
      sources: ["'self'", ...FORM_EMBED_PLAYER_ORIGINS],
    })
    expect(desktopFrameSources({}, 'nonsense').sources).toEqual([
      "'self'",
      ...FORM_EMBED_PLAYER_ORIGINS,
    ])
  })

  test('an http, local or wildcard frame address adds nothing and breaks nothing', () => {
    const { sources } = desktopFrameSources(
      page([
        { type: 'iframe', props: { src: 'http://maps.example.com/' } },
        { type: 'iframe', props: { src: 'https://nas.local/' } },
        { type: 'iframe', props: { src: 'https://127.0.0.1:4000/' } },
        { type: 'iframe', props: { src: 'https://*.example.com/' } },
        { type: 'iframe', props: { src: '/embeds/booking' } },
        { type: 'iframe', props: {} },
      ])
    )
    expect(sources).toEqual(["'self'", ...FORM_EMBED_PLAYER_ORIGINS])
  })

  test('lists every origin up to the limit', () => {
    const players = FORM_EMBED_PLAYER_ORIGINS.length + 1
    const { sources, overLimit } = desktopFrameSources(
      manySites(DESKTOP_FRAME_ORIGIN_LIMIT - players)
    )
    expect(overLimit).toBeUndefined()
    expect(sources).toHaveLength(DESKTOP_FRAME_ORIGIN_LIMIT + 1)
  })

  test("over the limit, lists only 'self' and the players, and says how many there were", () => {
    const players = FORM_EMBED_PLAYER_ORIGINS.length + 1
    const named = DESKTOP_FRAME_ORIGIN_LIMIT - players + 1
    const { sources, overLimit } = desktopFrameSources(manySites(named), 'https://files.example')
    expect(DESKTOP_FRAME_ORIGIN_LIMIT).toBe(64)
    expect(overLimit).toBe(named + players + 1)
    expect(sources).toEqual(["'self'", ...FORM_EMBED_PLAYER_ORIGINS, 'https://www.youtube.com'])
  })

  test("names the site a frame in a card's footer opens", () => {
    const frame = { type: 'iframe', props: { src: 'https://maps.example.com/shop' } }
    const { sources } = desktopFrameSources(
      page([{ type: 'card', footer: [{ type: 'container', children: [frame] }] }])
    )
    expect(sources).toContain('https://maps.example.com')
  })
})
