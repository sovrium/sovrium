/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { buildPageViewTracker } from './page-view-tracker-service'
import { TRACKER_PRIVACY_GUARD, trackerConsentReader } from './privacy-signals-service'

describe('buildPageViewTracker', () => {
  test('is one self-invoking function that stops on a privacy signal before sending', () => {
    const script = buildPageViewTracker({
      endpoint: '/api/analytics/collect',
      appName: 'shop',
    })
    expect(script.startsWith('(function(){\n"use strict";\n')).toBe(true)
    expect(script.endsWith('})();')).toBe(true)
    const guard = script.indexOf(TRACKER_PRIVACY_GUARD)
    expect(guard).toBeGreaterThan(-1)
    expect(guard).toBeLessThan(script.indexOf('sendBeacon'))
  })

  test('escapes the endpoint and the app name as script-safe JSON strings', () => {
    const script = buildPageViewTracker({
      endpoint: '/collect"</script>',
      appName: 'a</script><script>alert(1)//',
    })
    expect(script).not.toContain('</script>')
    expect(script).toContain('var E="/collect\\"\\u003c/script\\u003e"')
  })

  test('declares only the endpoint and the app name, and runs the epilogue last', () => {
    const script = buildPageViewTracker({ endpoint: '/e', appName: 'app', epilogue: 'more();' })
    expect(script).toContain('var E="/e",A="app";\n')
    expect(script).not.toContain('sessionTimeout')
    expect(script).not.toContain('var D=')
    expect(script.endsWith('window.addEventListener("popstate",u);\nmore();\n})();')).toBe(true)
  })

  test('without an epilogue the sender is the last statement', () => {
    const script = buildPageViewTracker({
      endpoint: '/e',
      appName: 'app',
    })
    expect(script.endsWith('window.addEventListener("popstate",u);\n})();')).toBe(true)
  })

  test('declares the stored-choice reader and asks it before every page view', () => {
    const script = buildPageViewTracker({
      endpoint: '/e',
      appName: 'app',
    })
    const reader = script.indexOf(trackerConsentReader())
    const sender = script.indexOf('var u=function(){')
    const consentCheck = script.indexOf('if(K())return;', sender)
    expect(reader).toBeGreaterThan(script.indexOf(TRACKER_PRIVACY_GUARD))
    expect(sender).toBeGreaterThan(reader)
    expect(consentCheck).toBeGreaterThan(sender)
    expect(consentCheck).toBeLessThan(script.indexOf('sendBeacon'))
  })
})

/** Runs a tracker against a stub page, recording each beacon and each document listener. */
const runTracker = (prerendering: boolean) => {
  const beacons: string[] = []
  const listeners: Array<{ readonly type: string; readonly run: () => void }> = []
  const page = { prerendering, title: 'Home', referrer: '' }
  const document = {
    get prerendering() {
      return page.prerendering
    },
    title: page.title,
    referrer: page.referrer,
    addEventListener: (type: string, run: () => void) => {
      if (!listeners.some((listener) => listener.type === type && listener.run === run))
        listeners.push({ type, run })
    },
  }
  const navigator = {
    sendBeacon: (_endpoint: string, blob: Blob) => {
      beacons.push(String(blob.size))
      return true
    },
  }
  const script = buildPageViewTracker({
    endpoint: '/e',
    appName: 'app',
  })
  new Function('document', 'navigator', 'location', 'screen', 'history', 'window', script)(
    document,
    navigator,
    { pathname: '/', search: '' },
    { width: 1280, height: 800 },
    { pushState: () => undefined },
    { addEventListener: () => undefined }
  )
  const activate = (): void => {
    page.prerendering = false
    listeners.filter((listener) => listener.type === 'prerenderingchange').forEach((l) => l.run())
  }
  return { beacons, activate }
}

describe('buildPageViewTracker on a prerendered page', () => {
  test('sends nothing while the page is a prerender, then one page view once it is opened', () => {
    const { beacons, activate } = runTracker(true)
    expect(beacons).toHaveLength(0)
    activate()
    expect(beacons).toHaveLength(1)
  })

  test('sends the page view at once on a normal load', () => {
    const { beacons } = runTracker(false)
    expect(beacons).toHaveLength(1)
  })
})

describe('buildPageViewTracker with a consent hold', () => {
  const options = {
    endpoint: '/e',
    appName: 'a',
  }

  test('waits for the change event only when the app holds it', () => {
    const held = buildPageViewTracker({
      ...options,
      consentHold: { configVersion: 'purposes:analytics', expiresAfterDays: 180 },
    })
    expect(held).toContain('"purposes:analytics"')
    expect(held).toContain('sovrium:consent')
    expect(buildPageViewTracker(options)).not.toContain('sovrium:consent')
  })
})
