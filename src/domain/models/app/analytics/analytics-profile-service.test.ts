/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  SHARED_IDENTIFIERS,
  SHARED_VISITOR_IDENTIFIER,
  audienceOnlyProperties,
  minimiseEvent,
  originAndPath,
  profiledProperties,
  resolveAnalyticsProfile,
  withoutQuery,
} from './analytics-profile-service'

describe('resolveAnalyticsProfile', () => {
  test('defaults to audience-only when the profile is unset', () => {
    expect(resolveAnalyticsProfile(true)).toBe('audience-only')
    expect(resolveAnalyticsProfile({ retentionDays: 90 })).toBe('audience-only')
    expect(resolveAnalyticsProfile(undefined)).toBe('audience-only')
    expect(resolveAnalyticsProfile(false)).toBe('audience-only')
  })

  test('reads an explicit profile', () => {
    expect(resolveAnalyticsProfile({ profile: 'audience-only' })).toBe('audience-only')
    expect(resolveAnalyticsProfile({ profile: 'full' })).toBe('full')
  })
})

describe('withoutQuery and originAndPath', () => {
  test('drop the query string and fragment', () => {
    expect(withoutQuery('/pricing?plan=pro#top')).toBe('/pricing')
    expect(withoutQuery('/pricing#top')).toBe('/pricing')
    expect(withoutQuery('/pricing')).toBe('/pricing')
    expect(originAndPath('https://partner.example/landing?ref=x#reviews')).toBe(
      'https://partner.example/landing'
    )
    expect(originAndPath('https://user:secret@shop.example/a?b=c')).toBe('https://shop.example/a')
    expect(originAndPath('/relative?x=1')).toBe('/relative')
    expect(originAndPath('mailto:jane@example.com?subject=hi')).toBe('mailto:jane@example.com')
  })
})

describe('minimiseEvent', () => {
  const pageView = {
    eventType: 'page_view',
    visitorHash: 'v',
    sessionHash: 's',
    properties: {
      path: '/jackets?size=m',
      title: 'Order history',
      referrerUrl: 'https://www.ecosia.org/search?q=x',
      referrerDomain: 'ecosia.org',
      utmSource: 'newsletter',
      screenWidth: 1280,
      deviceType: 'desktop',
      language: 'sv-SE',
    },
  }

  test('strips a page view to its audience fields and keeps its identifiers', () => {
    expect(minimiseEvent(pageView)).toEqual({
      eventType: 'page_view',
      visitorHash: 'v',
      sessionHash: 's',
      properties: {
        path: '/jackets',
        referrerDomain: 'ecosia.org',
        deviceType: 'desktop',
        language: 'sv-SE',
      },
    })
  })

  test("strips a page view's event name of its query string, as its path is", () => {
    const named = { ...pageView, eventName: '/jackets?size=m' }
    expect(minimiseEvent(named)?.eventName).toBe('/jackets')
    expect(minimiseEvent(minimiseEvent(named) ?? named)).toBeUndefined()
  })

  test('rewrites a page view whose only remaining query string is in its event name', () => {
    const named = {
      eventType: 'page_view',
      eventName: '/pricing?ref=newsletter',
      visitorHash: 'v',
      sessionHash: 's',
      properties: { path: '/pricing' },
    }
    expect(minimiseEvent(named)).toEqual({ ...named, eventName: '/pricing' })
  })

  test('keeps the event name of another event type, and a page view stored without one', () => {
    const click = {
      eventType: 'outbound_click',
      eventName: 'docs.example.org',
      visitorHash: 'v',
      sessionHash: 's',
      properties: { href: 'https://docs.example.org/a' },
    }
    expect(minimiseEvent(click)).toBeUndefined()
    expect(minimiseEvent({ ...pageView, eventName: null })?.eventName).toBeNull()
  })

  test('strips the query strings of an outbound click', () => {
    const minimised = minimiseEvent({
      eventType: 'outbound_click',
      visitorHash: 'v',
      sessionHash: 's',
      properties: {
        href: 'https://p.example/l?ref=1#r',
        hostname: 'p.example',
        pagePath: '/j?d=1',
      },
    })
    expect(minimised?.properties).toEqual({
      href: 'https://p.example/l',
      hostname: 'p.example',
      pagePath: '/j',
    })
    expect(minimised?.visitorHash).toBe('v')
  })

  test('keeps a link click to its slug, target and device, on the shared identifier', () => {
    expect(
      minimiseEvent({
        eventType: 'link_click',
        visitorHash: 'per-visitor',
        sessionHash: 'per-session',
        properties: {
          slug: 'winter',
          destination: 'https://shop.example/winter?coupon=X',
          targetIndex: 1,
          deviceType: 'mobile',
          browserName: 'Safari',
          osName: 'iOS',
          referrerUrl: 'https://instagram.com/p/abc',
          utmSource: 'instagram',
        },
      })
    ).toEqual({
      eventType: 'link_click',
      visitorHash: SHARED_VISITOR_IDENTIFIER,
      sessionHash: SHARED_VISITOR_IDENTIFIER,
      properties: {
        slug: 'winter',
        destination: 'https://shop.example/winter',
        targetIndex: 1,
        deviceType: 'mobile',
        browserName: 'Safari',
        osName: 'iOS',
      },
    })
  })

  test('drops the submission id of a form submission and moves it to the shared identifier', () => {
    const minimised = minimiseEvent({
      eventType: 'form_submission',
      visitorHash: 'digest',
      sessionHash: 'digest',
      properties: { formName: 'contact', formId: 1, submissionId: 'abc' },
    })
    expect(minimised?.properties).toEqual({ formName: 'contact', formId: 1 })
    expect(minimised?.visitorHash).toBe(SHARED_VISITOR_IDENTIFIER)
    expect(minimised?.sessionHash).toBe(SHARED_VISITOR_IDENTIFIER)
  })

  test('brings the session of a row on the shared identifier in line with it', () => {
    expect(
      minimiseEvent({
        eventType: 'qr_scan',
        visitorHash: SHARED_VISITOR_IDENTIFIER,
        sessionHash: 'windowed',
        properties: { slug: 'flyer', destination: 'https://shop.example/store', targetIndex: 0 },
      })
    ).toEqual({
      eventType: 'qr_scan',
      ...SHARED_IDENTIFIERS,
      properties: { slug: 'flyer', destination: 'https://shop.example/store', targetIndex: 0 },
    })
  })

  test('leaves alone a link, scan or form row written today under audience-only', () => {
    const written = [
      { eventType: 'link_click', properties: { slug: 'winter', targetIndex: 0 } },
      { eventType: 'qr_scan', properties: { slug: 'flyer', targetIndex: 1 } },
      { eventType: 'form_submission', properties: { formName: 'contact', formId: 1 } },
    ].map(({ eventType, properties }) => ({
      eventType,
      ...SHARED_IDENTIFIERS,
      properties: profiledProperties('audience-only', eventType, properties),
    }))
    expect(written.map(minimiseEvent)).toEqual([undefined, undefined, undefined])
  })

  test('changes nothing the second time, and leaves other event types alone', () => {
    const once = minimiseEvent(pageView)
    expect(once).toBeDefined()
    expect(minimiseEvent(once!)).toBeUndefined()
    const scan = {
      eventType: 'qr_scan',
      ...SHARED_IDENTIFIERS,
      properties: { slug: 'flyer', destination: 'https://shop.example/store', targetIndex: 0 },
    }
    expect(minimiseEvent(scan)).toBeUndefined()
    const track = { eventType: 'track', visitorHash: 'v', sessionHash: 's', properties: { a: 1 } }
    expect(minimiseEvent(track)).toBeUndefined()
  })
})

describe('profiledProperties', () => {
  const click = {
    slug: 'spring',
    destination: 'https://shop.example/sale?utm_source=mail#top',
    targetIndex: 1,
    deviceType: 'mobile',
    browserName: 'Firefox',
    osName: 'Android',
    referrerUrl: 'https://mail.example/inbox',
    utmSource: 'mail',
  }

  test('stores every property under full', () => {
    expect(profiledProperties('full', 'link_click', click)).toBe(click)
  })

  test('applies the same rule as the start-up sweep under audience-only', () => {
    const written = profiledProperties('audience-only', 'link_click', click)
    expect(written).toEqual({
      slug: 'spring',
      destination: 'https://shop.example/sale',
      targetIndex: 1,
      deviceType: 'mobile',
      browserName: 'Firefox',
      osName: 'Android',
    })
    expect(written).toEqual(audienceOnlyProperties('link_click', click))
    expect(
      minimiseEvent({
        eventType: 'link_click',
        visitorHash: SHARED_VISITOR_IDENTIFIER,
        sessionHash: SHARED_VISITOR_IDENTIFIER,
        properties: written,
      })
    ).toBeUndefined()
  })
})
