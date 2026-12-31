/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { renderToStaticMarkup } from 'react-dom/server'
import { FormTrackers } from './form-trackers'
import type { App } from '@/domain/models/app'
import type { Form } from '@/domain/models/app/forms'

const form = {
  id: 1,
  name: 'demo-request',
  title: 'Request a demo',
  submitTo: { table: 'demo_requests' },
  fields: [],
  analytics: {
    trackers: [{ provider: 'meta-pixel', id: '000000000000000', consent: 'marketing' }],
  },
} as unknown as Form

const app = {
  name: 'kestrel-software',
  consent: {
    purposes: [{ id: 'marketing', label: 'Marketing', description: 'Campaigns.' }],
    policyHref: '/privacy',
  },
  forms: [form],
} as unknown as App

const markup = (carriesToken: boolean): string =>
  renderToStaticMarkup(
    <FormTrackers
      app={app}
      form={form}
      lang="en"
      framed={false}
      carriesToken={carriesToken}
    />
  )

describe('FormTrackers', () => {
  test("holds the form's trackers on a plain serve of its own page", () => {
    expect(markup(false)).toContain('data-form-tracker="meta-pixel"')
    expect(markup(false)).toContain('connect.facebook.net')
  })

  test('draws no tracker and names no provider on a serve carrying a key to answers', () => {
    const drawn = markup(true)
    expect(drawn).not.toContain('data-form-tracker')
    expect(drawn).not.toContain('facebook')
  })
})
