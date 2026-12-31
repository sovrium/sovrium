/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { addressForDisplay, capabilityOf, reportedHost, toEnvName } from './capability-url-service'

describe('capabilityOf', () => {
  test('names a URL that is a credential', () => {
    expect(capabilityOf('https://me:pw@api.example.com/x')).toBe('credentials in the address')
    expect(capabilityOf('https://api.example.com/x?api_key=abc')).toBe('a secret in the query')
    expect(capabilityOf('https://api.example.com/x?Token=abc')).toBe('a secret in the query')
    expect(capabilityOf('https://api.example.com/x?sig=1&q=2')).toBe('a secret in the query')
    expect(capabilityOf('https://hooks.zapier.com/hooks/catch/123/abc/')).toBe(
      'a Zapier catch hook'
    )
    expect(capabilityOf('https://hook.eu1.make.com/abcdef')).toBe('a Make webhook')
    expect(capabilityOf('https://hook.us2.make.celonis.com/abcdef')).toBe('a Make webhook')
    expect(capabilityOf('https://n8n.example.com/webhook/3f0c-leads')).toBe('an n8n webhook')
    expect(capabilityOf('https://acme.app.n8n.cloud/webhook-test/abc')).toBe('an n8n webhook')
    expect(capabilityOf('https://hooks.slack.com/services/T0A1/B0B2/x9y8z7')).toBe(
      'a Slack incoming webhook'
    )
    expect(capabilityOf('https://chat.example.com/services/T000/B000/XXXX')).toBe(
      'a Slack incoming webhook'
    )
  })

  test('leaves an ordinary address, or one that is not a URL, alone', () => {
    expect(capabilityOf('https://api.example.com/v1/contacts?page=2')).toBeUndefined()
    expect(capabilityOf('https://api.example.com/webhooks')).toBeUndefined()
    expect(capabilityOf('https://zapier.com/apps')).toBeUndefined()
    expect(capabilityOf('https://api.example.com/services/billing')).toBeUndefined()
    expect(capabilityOf('not a url')).toBeUndefined()
    expect(capabilityOf('mailto:me@example.com?token=1')).toBeUndefined()
  })
})

describe('reportedHost', () => {
  test('quotes the host only', () => {
    expect(reportedHost('https://me:pw@hooks.zapier.com/hooks/catch/1/x?token=s')).toBe(
      'hooks.zapier.com'
    )
    expect(reportedHost('nonsense')).toBe('its destination')
  })
})

describe('toEnvName', () => {
  test('spells words as one env variable name', () => {
    expect(toEnvName('weekly-digest', 'post_results', 'url')).toBe('WEEKLY_DIGEST_POST_RESULTS_URL')
    expect(toEnvName('webflow webhook', 'Café Form', '', 'url')).toBe(
      'WEBFLOW_WEBHOOK_CAFE_FORM_URL'
    )
    expect(toEnvName('2nd', 'url')).toBe('URL_2ND_URL')
  })
})

describe('addressForDisplay', () => {
  test('keeps only the scheme and host of a URL, whatever it carried', () => {
    expect(addressForDisplay('postgres://admin:s3cret@db.example.com:5432/app')).toBe(
      'postgres://db.example.com:5432/…'
    )
    expect(addressForDisplay('https://hooks.zapier.com/hooks/catch/1/abc?token=x')).toBe(
      'https://hooks.zapier.com/…'
    )
    expect(addressForDisplay('https://example.com')).toBe('https://example.com')
  })

  test('repeats anything that is not a URL as written', () => {
    expect(addressForDisplay('crm-export.zip')).toBe('crm-export.zip')
    expect(addressForDisplay('notion:abc')).toBe('notion:abc')
  })
})
