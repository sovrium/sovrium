/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import {
  captureCliCommand,
  cleanupTempConfigFile,
  createTempConfigFile,
} from '@/specs/fixtures/cli'
import type { Locator, Page } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E specs for `$param.<name>` reaching every string a page is made of, not
 * only its rows bindings.
 *
 * Source: src/presentation/render/resolve/route-param-binding.ts
 * Source: src/domain/models/app/pages/page-binding-validation.ts
 *
 * A rows endpoint's `:placeholder` and a `dataSource.filter[].value` cover READING. An
 * object-scoped surface also has to WRITE — it interpolates the selection into an upload target and
 * into per-row download and delete URLs — and it has to hand the selection to an island through
 * serialized props. None of those is a data source.
 *
 * The substitution therefore walks every STRING LEAF of the page, exactly as
 * the `$query.<name>` pass already does. That symmetry is the design: a
 * reference is legal wherever a string is, and is checked wherever a string is.
 *
 * `page.meta` is in reach too (`-006`): a page's title and description resolve `$param.*` and
 * `$app.*` — directly, and inside the `$t:` translation they name — so an object page can name its
 * object in the browser tab. The two families that move together are `$app`
 * (`APP-PAGES-APP-VARS-014`) and `$param`; `$query` stays out of the head, where a reader-typed
 * value has no business being echoed into an indexed title.
 *
 * A segment that BEGINS an address (`-009` … `-012`) is the visitor choosing where the address
 * goes, so it is held to the rule a record value beginning an address follows: written only when it
 * is a web address or a path on this site, the address left empty otherwise, in HTML content, in a
 * template's content, in a component's address properties and in the address fields a component
 * declares of its own. A segment after the author's own text (`/go/$param.step`) is filled whatever
 * it holds: the author chose the scheme.
 *
 * A filled value belongs in TEXT and in an attribute VALUE (`-013` … `-015`).
 * In an author's HTML it is never written where the browser reads it as
 * something else: a `<script>` or `<style>` element, a `style` attribute, an
 * event handler, an `srcdoc`, a tag or attribute name, an SVG animation value.
 * There it is written empty, and `sovrium validate` says so and names what to
 * use instead (a data attribute the script reads, a component property). An
 * unquoted address the check refuses is written as an empty address, so the
 * author's next attribute stays an attribute. A reference a value carries is
 * text: no later pass fills it (`-016`).
 *
 * DELIBERATELY OUT OF REACH, and pinned below so the boundary does not drift:
 *  - `app.systemSources[]` — a catalogue entry has no host page whose `path`
 *    could declare the segment, which is the same reason `param` is absent
 *    from that schema.
 *  - The endpoint `:placeholder` grammar (`system.param`) is a DIFFERENT
 *    spelling and keeps its own resolver; it mirrors the client's own
 *    `buildDetailEndpointUrl`.
 */

const ADMIN = { email: 'admin@example.com', password: 'AdminPass123!', name: 'Bucket Admin' }

/**
 * An object-scoped page shaped like the Buckets console: the selected object
 * names the upload target, the per-row delete target, and an island's props.
 */
const bucketScopedApp = {
  name: 'route-param-beyond-rows-app',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [
    {
      id: 1,
      name: 'documents',
      fields: [
        { name: 'filename', type: 'single-line-text' },
        { name: 'bucket', type: 'single-line-text' },
      ],
    },
  ],
  pages: [
    {
      id: 'bucket-files',
      name: 'bucket-files',
      path: '/buckets/:bucket',
      meta: { lang: 'en-US', title: 'Files', description: 'Files of the named bucket' },
      components: [
        {
          type: 'file-upload',
          props: { id: 'bucket-upload' },
          uploadAction: '/api/admin/buckets/$param.bucket/files',
        },
        {
          type: 'table',
          props: { id: 'files-grid' },
          dataSource: {
            table: 'documents',
            filter: [{ field: 'bucket', operator: 'eq', value: '$param.bucket' }],
          },
          columns: [
            { field: 'filename', label: 'File' },
            {
              type: 'actions',
              label: 'Actions',
              actions: [
                {
                  label: 'Delete',
                  action: {
                    type: 'fetch',
                    method: 'DELETE',
                    url: '/api/buckets/$param.bucket/files/$record.filename',
                  },
                },
              ],
            },
          ],
        },
        {
          type: 'container',
          props: {
            id: 'bucket-panel',
            'data-island': 'shared-filter-select',
            'data-island-props': '{"sourceId":"files-grid","scope":"$param.bucket"}',
          },
        },
      ],
    },
  ],
} as const

/**
 * Two object pages naming their segment in the HEAD — one directly, one through
 * the `$t:` translation its title names — for -006.
 */
const paramInMetaApp = {
  name: 'param-in-meta-app',
  languages: {
    default: 'en',
    supported: [{ code: 'en', locale: 'en-US', label: 'English', direction: 'ltr' }],
    translations: {
      en: {
        'meta.folder': 'Folder $param.folder — $app.label',
        'meta.folderBlurb': 'Everything filed under $param.folder',
      },
    },
  },
  tables: [
    {
      name: 'documents',
      fields: [{ name: 'filename', type: 'single-line-text' }],
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
    },
  ],
  pages: [
    {
      id: 'bucket-files',
      name: 'bucket-files',
      path: '/buckets/:bucket',
      meta: {
        lang: 'en-US',
        title: 'Files of $param.bucket',
        description: 'The files kept in $param.bucket',
      },
      components: [{ type: 'text', content: 'Bucket $param.bucket' }],
    },
    {
      id: 'folder',
      name: 'folder',
      path: '/folders/:folder',
      meta: { lang: 'en-US', title: '$t:meta.folder', description: '$t:meta.folderBlurb' },
      components: [{ type: 'text', content: 'Folder $param.folder' }],
    },
  ],
} as const

/**
 * A partner's onboarding step, `/next/:step`, whose next address is the matched segment: written
 * into author HTML, into a template a placement fills, into a link's and an image's properties, and
 * into the address fields a badge and an avatar declare of their own. One link per sink places the
 * segment after the author's own text, the control that keeps that position filled. For -009 …
 * -012.
 */
const nextStepApp = {
  name: 'partner-next-step',
  components: [
    {
      name: 'next-step-card',
      type: 'container',
      content:
        '<p><a data-testid="template-next" href="$next">Continue</a> <a data-testid="template-written" href="/go/$next">Go</a></p>',
    },
  ],
  pages: [
    {
      id: 'next-step',
      name: 'next-step',
      path: '/next/:step',
      meta: { lang: 'en-US', title: 'Next step', description: 'Where the onboarding goes next' },
      components: [
        {
          type: 'container',
          content:
            '<div><a data-testid="content-next" href="$param.step">Continue</a> <a data-testid="content-written" href="/go/$param.step">Go</a> <img data-testid="content-picture" src="$param.step" alt="Step"> <img data-testid="content-candidates" srcset="$param.step 2x" alt="Step"> <form data-testid="content-form" action="$param.step" method="get"><button>Send</button></form></div>',
        },
        { component: 'next-step-card', vars: { next: '$param.step' } },
        {
          type: 'link',
          props: { 'data-testid': 'prop-next', href: '$param.step' },
          children: ['Continue'],
        },
        {
          type: 'image',
          props: { 'data-testid': 'prop-picture', src: '$param.step', alt: 'Step' },
        },
        {
          type: 'link',
          props: { 'data-testid': 'prop-written', href: '/go/$param.step' },
          children: ['Go'],
        },
        {
          type: 'container',
          props: { 'data-testid': 'root-options' },
          children: [
            { type: 'badge', content: 'Continue', href: '$param.step' },
            { type: 'avatar', src: '$param.step', initials: 'NS' },
          ],
        },
        {
          type: 'container',
          props: { 'data-testid': 'root-written' },
          children: [{ type: 'badge', content: 'Go', href: '/go/$param.step' }],
        },
      ],
    },
  ],
} as const

/**
 * Route values that would choose the scheme of an address: a script address,
 * the same in mixed case, and an inline document.
 */
const SCHEME_VALUES = ['javascript:openHours()', 'JaVaScRiPt:openHours()', 'data:text/plain,hours']

/** Route values an address may open on: a web address and a path on this site. */
const ADDRESS_VALUES = ['https://partner.example/welcome', '/welcome']

/** Open the next-step page for one route value, the value written as one segment. */
const openNextStep = async (page: Page, value: string): Promise<void> => {
  const response = await page.goto(`/next/${encodeURIComponent(value)}`)
  expect(response?.status()).toBe(200)
}

/** The address `attribute` of `locator`'s element is empty, or the element has none. */
const expectEmptyAddress = async (
  locator: Locator,
  attribute: 'href' | 'src' | 'srcset' | 'action'
): Promise<void> => {
  await expect(locator).toBeAttached()
  expect((await locator.getAttribute(attribute)) ?? '').toBe('')
}

/**
 * An author's HTML content placing the matched segment in every place that is
 * read as something other than text or an attribute value: script, CSS, an
 * event handler, an inline document, a tag name, an attribute name and an SVG
 * animation value. Such a config is refused (-013 … -015), so no page ever
 * places the value there.
 */
const REFUSED_MARKUP_CONTENT = [
  '<div>',
  '<script>window.markupScript = "seen:$param.value"; window.markupTemplate = `seen:$param.value`;</script>',
  '<style>[data-testid="toned"]{font-style:italic;color:$param.value}</style>',
  '<p data-testid="toned">Toned</p>',
  '<p data-testid="styled" style="font-style: italic; color: $param.value">Styled</p>',
  `<button data-testid="handler" type="button" onclick="window.markupClicked = 'seen:$param.value'">Track</button>`,
  `<iframe data-testid="frame" srcdoc="<p id='inner'>seen:$param.value</p>"></iframe>`,
  '<a data-testid="named" href="/home" $param.value>Home</a>',
  '<h-$param.value data-testid="tagged">Tagged</h-$param.value>',
  '<svg width="10" height="10"><a href="/home"><set data-testid="svg-set" attributeName="href" to="$param.value"/><rect width="10" height="10"/></a></svg>',
  '</div>',
].join('')

/**
 * The places a filled value may take: text, a data attribute, and an unquoted
 * address the address check reads (-015). The address is written only when it
 * is a web address or a path on this site.
 */
const PLACED_MARKUP_CONTENT = [
  '<div>',
  '<p data-testid="placed" data-step=$param.value>Step $param.value</p>',
  '<a data-testid="bare" href=$param.value title="Bare">Bare</a>',
  '</div>',
].join('')

/**
 * The markup page, placing the segment where a value may go, and a list page
 * echoing its segment beside each row, for -015 and -016.
 */
const markupContextsApp = {
  name: 'markup-contexts',
  tables: [
    {
      id: 1,
      name: 'tickets',
      fields: [
        { name: 'title', type: 'single-line-text' },
        { name: 'code', type: 'single-line-text' },
      ],
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
    },
  ],
  pages: [
    {
      id: 'markup',
      name: 'markup',
      path: '/markup/:value',
      meta: { lang: 'en-US', title: 'Markup', description: 'Where a value may land' },
      components: [{ type: 'container', content: PLACED_MARKUP_CONTENT }],
    },
    {
      id: 'echo',
      name: 'echo',
      path: '/echo/:step',
      meta: { lang: 'en-US', title: 'Echo', description: 'The step beside each ticket' },
      components: [
        {
          type: 'list',
          props: { id: 'tickets' },
          dataSource: { table: 'tickets' },
          children: [
            { type: 'text', props: { 'data-testid': 'ticket-title' }, content: '$record.title' },
            { type: 'text', props: { 'data-testid': 'echo' }, content: 'Step $param.step' },
          ],
        },
      ],
    },
  ],
} as const

/**
 * The markup page placing the segment in every refused place, on the page and
 * through a card template receiving it as a placement value, for -014, -015.
 */
const refusedMarkupApp = {
  ...markupContextsApp,
  components: [
    {
      name: 'tone-card',
      type: 'container',
      content: '<p data-testid="card-styled" style="font-style: italic; color: $tone">Card</p>',
    },
  ],
  pages: [
    {
      id: 'markup',
      name: 'markup',
      path: '/markup/:value',
      meta: { lang: 'en-US', title: 'Markup', description: 'Where a value may land' },
      components: [
        { type: 'container', content: REFUSED_MARKUP_CONTENT },
        { component: 'tone-card', vars: { tone: '$param.value' } },
      ],
    },
  ],
}

/** Open the markup page for one route value, the value written as one segment. */
const openMarkup = async (page: Page, value: string): Promise<void> => {
  const response = await page.goto(`/markup/${encodeURIComponent(value)}`)
  expect(response?.status()).toBe(200)
}

/** A one-page app whose HTML content is `content`, on a path declaring `:value`. */
const markupApp = (
  content: string,
  templates: readonly Record<string, unknown>[] = [],
  placements: readonly Record<string, unknown>[] = []
): Record<string, unknown> => ({
  name: 'markup-placement',
  ...(templates.length > 0 && { components: templates }),
  pages: [
    {
      id: 'markup',
      name: 'markup',
      path: '/markup/:value',
      meta: { lang: 'en-US', title: 'Markup', description: 'Where a value may land' },
      components: [{ type: 'container', content }, ...placements],
    },
  ],
})

/** `sovrium validate` on `app`, written to a temporary file. */
const validateConfig = async (
  app: Record<string, unknown>
): Promise<{
  readonly stdout: string
  readonly stderr: string
  readonly exitCode: number | null
}> => {
  const configPath = await createTempConfigFile(JSON.stringify(app), 'json')
  try {
    return await captureCliCommand('validate', [configPath])
  } finally {
    await cleanupTempConfigFile(configPath)
  }
}

/** The `Warning:` lines of `output` that name `token`. */
const warningsNaming = (output: string, token: string): readonly string[] =>
  output.split('\n').filter((line) => line.startsWith('Warning:') && line.includes(token))

const seedDocuments = [
  "INSERT INTO documents (filename, bucket) VALUES ('report.pdf', 'invoices')",
  "INSERT INTO documents (filename, bucket) VALUES ('logo.png', 'assets')",
]

test.describe('US-PAGES-DATA-COMPONENTS-DATA-BINDING-ROUTE-PARAM-BEYOND-ROWS: route param beyond rows sources', () => {
  test(
    'APP-PAGES-PARAM-BEYOND-ROWS-001: a row action URL is requested with the matched segment, never the literal reference',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, signIn, executeQuery }) => {
      // GIVEN: a per-row delete target interpolating the selected bucket
      await startServerWithSchema(bucketScopedApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await executeQuery(seedDocuments)

      const requested: string[] = []
      page.on('request', (request) => {
        if (request.method() === 'DELETE') requested.push(request.url())
      })

      // WHEN: the row action fires on the invoices bucket
      await page.goto('/buckets/invoices')
      await expect(page.getByRole('table')).toBeVisible()
      await page.getByRole('button', { name: 'Delete' }).first().click()

      // THEN: the substituted path was requested, and the reference never was
      await expect
        .poll(() => requested.some((url) => url.includes('/api/buckets/invoices/files/')))
        .toBe(true)
      expect(requested.filter((url) => url.includes('$param.'))).toEqual([])
    }
  )

  test(
    'APP-PAGES-PARAM-BEYOND-ROWS-002: an upload target carries the matched segment',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: an upload whose target names the selected bucket
      await startServerWithSchema(bucketScopedApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the page is served for the assets bucket
      await page.goto('/buckets/assets')

      // THEN: the delivered markup carries the substituted target. Asserted on
      // the rendered attribute rather than on a POST, so the test locks the
      // SUBSTITUTION and not the upload pipeline behind it.
      const html = await page.content()
      expect(html).toContain('/api/admin/buckets/assets/files')
      expect(html).not.toContain('$param.bucket')
    }
  )

  test(
    'APP-PAGES-PARAM-BEYOND-ROWS-003: serialised island props receive the matched segment',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: an island handed the selected object through its props
      await startServerWithSchema(bucketScopedApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the page is served for the invoices bucket
      await page.goto('/buckets/invoices')

      // THEN: the island's props hold the segment, not the reference — the
      // substitution must happen BEFORE serialisation, or the island is handed
      // a literal it can only send back to the server as one.
      const props = await page.locator('#bucket-panel').getAttribute('data-island-props')
      expect(props).toContain('"scope":"invoices"')
      expect(props).not.toContain('$param.')
    }
  )

  test(
    'APP-PAGES-PARAM-BEYOND-ROWS-004: substitution is server-side — no reference survives into the delivered HTML',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, signIn, executeQuery }) => {
      // GIVEN: a page interpolating the segment in three different positions
      await startServerWithSchema(bucketScopedApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await executeQuery(seedDocuments)

      // WHEN: the page is fetched
      await page.goto('/buckets/invoices')
      await expect(page.getByRole('table')).toBeVisible()

      // THEN: not one `$param.` reference reaches the client, in any position.
      // A reference that survived would be sent back to the server verbatim by
      // whatever consumed it.
      const html = await page.content()
      expect(html).not.toContain('$param.')
    }
  )

  test(
    'APP-PAGES-PARAM-BEYOND-ROWS-005: a reference the path does not declare is refused at boot, naming it and the path',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema }) => {
      // GIVEN/WHEN: an action URL naming a segment the path never declares. Were it to boot, the
      // button would POST to a path containing the literal text.
      const boot = startServerWithSchema({
        name: 'undeclared-action-param-app',
        tables: [
          {
            name: 'documents',
            fields: [{ name: 'filename', type: 'single-line-text' }],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
        pages: [
          {
            id: 'bucket-files',
            name: 'bucket-files',
            path: '/buckets/:bucket',
            meta: { lang: 'en-US', title: 'Files', description: 'Files' },
            components: [
              {
                type: 'table',
                dataSource: { table: 'documents' },
                columns: [
                  { field: 'filename' },
                  {
                    type: 'actions',
                    actions: [
                      {
                        label: 'Delete',
                        action: { type: 'fetch', url: '/api/buckets/$param.buckets/files' },
                      },
                    ],
                  },
                ],
              },
            ],
          },
        ],
      })

      // THEN: refused offline, naming the reference AND the path
      await expect(boot).rejects.toThrow(/\$param\.buckets/)
      await expect(boot).rejects.toThrow(/\/buckets\/:bucket/)
    }
  )

  test(
    'APP-PAGES-PARAM-BEYOND-ROWS-006: a page’s meta title and description name the matched segment, directly and through the $t: translation they name',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: an object page whose browser tab should name its object — the detail page of one
      // bucket, one component, one record. Two spellings, one per page, because they are resolved
      // on two different paths: a `$t:` title is translated after the page tree's substitution has
      // run, so a substitution reaching `meta` alone would leave the translated one a literal.
      //
      // A reader holding three tabs of one console, each titled "Component", could not tell them
      // apart.
      await startServerWithSchema(paramInMetaApp)

      // WHEN: the page spelling the reference directly is served
      const bucket = await (await page.request.get('/buckets/invoices')).text()

      // THEN: the SERVER's head names the segment — read off the body, so no
      // client repaint can make it pass — and no literal survives anywhere
      expect(bucket).toContain('<title>Files of invoices</title>')
      expect(bucket).toMatch(/<meta name="description" content="The files kept in invoices"/)
      expect(bucket).not.toContain('$param.')

      // AND: the document the reader holds says the same, beside a body
      // reference that resolved as it always has (the CONTROL that the page
      // matched its route at all)
      await page.goto('/buckets/invoices')
      await expect(page.getByText('Bucket invoices')).toBeVisible()
      await expect(page).toHaveTitle('Files of invoices')

      // WHEN: the page naming a translation is served for another segment
      const folder = await (await page.request.get('/folders/q3-reports')).text()

      // THEN: the translation's `$param` AND `$app` references both resolved —
      // the value of THIS request's segment, not the previous one's
      expect(folder).toContain('<title>Folder q3-reports — Param In Meta App</title>')
      expect(folder).toMatch(/<meta name="description" content="Everything filed under q3-reports"/)
      expect(folder).not.toContain('$param.')
      expect(folder).not.toContain('$app.')
    }
  )

  test(
    'APP-PAGES-PARAM-BEYOND-ROWS-007: a stored file whose key names folders is requested under those folders, each part of the key one path segment',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, signIn, executeQuery }) => {
      // GIVEN: a statement filed under two folders of the invoices bucket, its
      // name holding a space
      await startServerWithSchema(bucketScopedApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await executeQuery([
        "INSERT INTO documents (filename, bucket) VALUES ('statements/2026/q3 summary.pdf', 'invoices')",
      ])
      const requested: string[] = []
      page.on('request', (request) => {
        if (request.method() === 'DELETE') requested.push(new URL(request.url()).pathname)
      })

      // WHEN: its row's Delete is pressed
      await page.goto('/buckets/invoices')
      await page
        .getByRole('row', { name: /q3 summary\.pdf/ })
        .getByRole('button', { name: 'Delete' })
        .click()

      // THEN: the request names that file of that bucket — the folders kept as
      // folders, the name written as one segment
      await expect
        .poll(() => requested)
        .toEqual(['/api/buckets/invoices/files/statements/2026/q3%20summary.pdf'])
    }
  )

  test(
    'APP-PAGES-PARAM-BEYOND-ROWS-008: a matched segment is written into an address as one segment, in the upload target and in a row action alike',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, signIn, executeQuery }) => {
      // GIVEN: a bucket whose name holds a space
      await startServerWithSchema(bucketScopedApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await executeQuery([
        "INSERT INTO documents (filename, bucket) VALUES ('portrait.png', 'team photos')",
      ])
      const requested: string[] = []
      page.on('request', (request) => {
        if (request.method() === 'DELETE') requested.push(new URL(request.url()).pathname)
      })

      // WHEN: its page is opened
      await page.goto('/buckets/team%20photos')
      await expect(page.getByRole('row', { name: /portrait\.png/ })).toBeVisible()

      // THEN: the upload target names the bucket as one segment
      const html = await page.content()
      expect(html).toContain('/api/admin/buckets/team%20photos/files')
      expect(html).not.toContain('/api/admin/buckets/team photos/files')

      // AND: so does the address the row action requests
      await page.getByRole('button', { name: 'Delete' }).click()
      await expect.poll(() => requested).toEqual(['/api/buckets/team%20photos/files/portrait.png'])
    }
  )

  test(
    'APP-PAGES-PARAM-BEYOND-ROWS-009: a matched segment that begins an address in HTML content is written only when it is a web address or a path on this site',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a step page whose HTML content opens a link, an image, an image
      // candidate list and a form on the matched segment, beside a link that
      // places the segment after the author's own path
      await startServerWithSchema(nextStepApp)

      for (const value of SCHEME_VALUES) {
        // WHEN: the step is opened with a segment that names another scheme
        await openNextStep(page, value)

        // THEN: every address the segment begins is left empty
        await expectEmptyAddress(page.getByTestId('content-next'), 'href')
        await expectEmptyAddress(page.getByTestId('content-picture'), 'src')
        await expectEmptyAddress(page.getByTestId('content-candidates'), 'srcset')
        await expectEmptyAddress(page.getByTestId('content-form'), 'action')

        // AND (control): the segment after the author's own path is filled
        await expect(page.getByTestId('content-written')).toHaveAttribute('href', `/go/${value}`)
      }

      for (const value of ADDRESS_VALUES) {
        // WHEN: the step is opened with a web address, then a path on this site
        await openNextStep(page, value)

        // THEN: each address is written as the segment reads
        await expect(page.getByTestId('content-next')).toHaveAttribute('href', value)
        await expect(page.getByTestId('content-picture')).toHaveAttribute('src', value)
        await expect(page.getByTestId('content-candidates')).toHaveAttribute(
          'srcset',
          `${value} 2x`
        )
        await expect(page.getByTestId('content-form')).toHaveAttribute('action', value)
      }
    }
  )

  test(
    'APP-PAGES-PARAM-BEYOND-ROWS-010: a matched segment a placement passes to a template, which begins an address in the template content, is written only when it is a web address or a path on this site',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a step page placing a card template whose HTML content opens a
      // link on the value it is passed, the placement passing the matched segment
      await startServerWithSchema(nextStepApp)

      for (const value of SCHEME_VALUES) {
        // WHEN: the step is opened with a segment that names another scheme
        await openNextStep(page, value)

        // THEN: the template's link is left empty
        await expectEmptyAddress(page.getByTestId('template-next'), 'href')

        // AND (control): the template's path the value follows is filled
        await expect(page.getByTestId('template-written')).toHaveAttribute('href', `/go/${value}`)
      }

      for (const value of ADDRESS_VALUES) {
        // WHEN: the step is opened with a web address, then a path on this site
        await openNextStep(page, value)

        // THEN: the template's link carries it
        await expect(page.getByTestId('template-next')).toHaveAttribute('href', value)
      }
    }
  )

  test(
    "APP-PAGES-PARAM-BEYOND-ROWS-011: a matched segment that begins a link's address or an image's source is written only when it is a web address or a path on this site",
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a step page with a link and an image whose `href` and `src`
      // properties are the matched segment, and a link whose path the segment follows
      await startServerWithSchema(nextStepApp)

      for (const value of SCHEME_VALUES) {
        // WHEN: the step is opened with a segment that names another scheme
        await openNextStep(page, value)

        // THEN: the link has no address and the image no source
        await expectEmptyAddress(page.getByTestId('prop-next'), 'href')
        await expectEmptyAddress(page.getByTestId('prop-picture'), 'src')

        // AND (control): the path the author wrote is filled
        await expect(page.getByTestId('prop-written')).toHaveAttribute('href', `/go/${value}`)
      }

      for (const value of ADDRESS_VALUES) {
        // WHEN: the step is opened with a web address, then a path on this site
        await openNextStep(page, value)

        // THEN: the link and the image carry it
        await expect(page.getByTestId('prop-next')).toHaveAttribute('href', value)
        await expect(page.getByTestId('prop-picture')).toHaveAttribute('src', value)
      }
    }
  )

  test(
    "APP-PAGES-PARAM-BEYOND-ROWS-012: a matched segment that begins a badge's link or an avatar's picture is written only when it is a web address or a path on this site",
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a step page with a badge linking to the matched segment and an
      // avatar showing it, both through the address fields they declare of
      // their own, and a badge whose path the segment follows
      await startServerWithSchema(nextStepApp)
      const options = page.getByTestId('root-options')

      for (const value of SCHEME_VALUES) {
        // WHEN: the step is opened with a segment that names another scheme
        await openNextStep(page, value)

        // THEN: the badge is still drawn, with no address, and the avatar
        // shows no picture taken from the segment
        await expect(options.getByText('Continue')).toBeVisible()
        await expect(options.locator('[href]:not([href=""]), [src]:not([src=""])')).toHaveCount(0)

        // AND (control): the badge whose path the author wrote is filled
        await expect(page.getByTestId('root-written').locator('[href]')).toHaveAttribute(
          'href',
          `/go/${value}`
        )
      }

      for (const value of ADDRESS_VALUES) {
        // WHEN: the step is opened with a web address, then a path on this site
        await openNextStep(page, value)

        // THEN: the badge links to it and the avatar shows it
        await expect(options.locator(`[href="${value}"]`)).toHaveCount(1)
        await expect(options.locator(`[src="${value}"]`)).toHaveCount(1)
      }
    }
  )

  test(
    'APP-PAGES-PARAM-BEYOND-ROWS-013: sovrium validate refuses a value placed in HTML where it is read as script, CSS, a document, a name or an animation, and names what to use instead',
    { tag: ['@spec', '@domain:pages'] },
    async () => {
      // GIVEN: one config per place a filled value is not text there: a script,
      // a style element, a style attribute, an event handler, an inline
      // document, a tag name, an attribute name, an SVG animation value, and a
      // template whose script holds the value its placement passes
      const placed: ReadonlyArray<{
        readonly app: Record<string, unknown>
        readonly token: string
        readonly place: RegExp
      }> = [
        {
          app: markupApp('<script>window.step = "$param.value"</script>'),
          token: '$param.value',
          place: /<script> element/,
        },
        {
          app: markupApp('<style>p{color:$param.value}</style><p>Tone</p>'),
          token: '$param.value',
          place: /<style> element/,
        },
        {
          app: markupApp('<p style="color: $param.value">Tone</p>'),
          token: '$param.value',
          place: /style attribute/,
        },
        {
          app: markupApp(`<button onclick="track('$param.value')">Track</button>`),
          token: '$param.value',
          place: /event handler \(onclick\)/,
        },
        {
          app: markupApp('<iframe srcdoc="<p>$param.value</p>"></iframe>'),
          token: '$param.value',
          place: /srcdoc attribute/,
        },
        {
          app: markupApp('<h-$param.value>Title</h-$param.value>'),
          token: '$param.value',
          place: /tag name/,
        },
        {
          app: markupApp('<a href="/home" $param.value>Home</a>'),
          token: '$param.value',
          place: /attribute name/,
        },
        {
          app: markupApp(
            '<svg><a href="/home"><set attributeName="href" to="$param.value"/></a></svg>'
          ),
          token: '$param.value',
          place: /SVG animation value \(to\)/,
        },
        {
          app: markupApp(
            '<p>Steps</p>',
            [
              {
                name: 'step-script',
                type: 'container',
                content: '<script>window.step = "$step"</script>',
              },
            ],
            [{ component: 'step-script', vars: { step: '$param.value' } }]
          ),
          token: '$step',
          place: /<script> element/,
        },
      ]

      for (const { app, token, place } of placed) {
        // WHEN: the config is validated
        const { stdout, stderr, exitCode } = await validateConfig(app)

        // THEN: it is refused, with one line naming the value, the place,
        // that it would be written empty, and what to use instead, and no
        // warning left over
        expect(exitCode, `${stdout}\n${stderr}`).not.toBe(0)
        const refusals = `${stdout}\n${stderr}`
          .split('\n')
          .filter((line) => line.includes(token) && /written empty/.test(line))
        expect(refusals, `${stdout}\n${stderr}`).toHaveLength(1)
        expect(refusals[0]).toMatch(place)
        expect(refusals[0]).toMatch(/data attribute/)
        expect(warningsNaming(stderr, token)).toEqual([])
      }

      // AND (control): a value in text, in a quoted and an unquoted attribute
      // value, and at the head of an address validates, with no warning
      const ordinary = await validateConfig(
        markupApp(
          '<p title="Step $param.value" data-step=$param.value>Step $param.value</p><a href="$param.value">Next</a>'
        )
      )
      expect(ordinary.exitCode, `${ordinary.stdout}\n${ordinary.stderr}`).toBe(0)
      expect(warningsNaming(ordinary.stderr, '$param.value')).toEqual([])
    }
  )

  test(
    'APP-PAGES-PARAM-BEYOND-ROWS-014: a page placing a value in a script, a style element or attribute, an event handler or an inline document, on the page or through a template, does not start, and the start names every place',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: a page whose HTML content places the matched segment in a
      // script, a style element, a style attribute, an event handler and an
      // inline document, and a template placed with the segment that puts it
      // in a style attribute
      // WHEN: the app is started
      const refusal = await startServerWithSchema(refusedMarkupApp).then(
        () => undefined,
        (error: unknown) => String(error)
      )

      // THEN: the start is refused, naming each place the value would be
      // written empty in, the template's included, and the data attribute to use
      expect(refusal, 'the app started').toBeDefined()
      for (const place of [
        /\$param\.value is placed in a <script> element/,
        /\$param\.value is placed in a <style> element/,
        /\$param\.value is placed in a style attribute/,
        /\$param\.value is placed in an event handler \(onclick\)/,
        /\$param\.value is placed in an? srcdoc attribute/,
        /\$tone is placed in a style attribute/,
      ]) {
        expect(refusal).toMatch(place)
      }
      expect(refusal).toContain('data attribute')

      // AND (control): the same app placing the value in text, a data
      // attribute and an address starts
      await startServerWithSchema(markupContextsApp, { freshDatabase: true })
    }
  )

  test(
    'APP-PAGES-PARAM-BEYOND-ROWS-015: a page placing a value as a tag name, an attribute name or an SVG animation value does not start, and a refused unquoted address is written as an empty address',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a page whose HTML content places the matched segment as an
      // attribute name, in a tag name and as the value an SVG animation sets
      // WHEN: the app is started
      const refusal = await startServerWithSchema(refusedMarkupApp).then(
        () => undefined,
        (error: unknown) => String(error)
      )

      // THEN: the start is refused, naming each of those places
      expect(refusal, 'the app started').toBeDefined()
      expect(refusal).toMatch(/\$param\.value is placed in a tag name/)
      expect(refusal).toMatch(/\$param\.value is placed in an attribute name/)
      expect(refusal).toMatch(/\$param\.value is placed in an SVG animation value \(to\)/)

      // GIVEN: the page placing the segment at the head of an unquoted address
      await startServerWithSchema(markupContextsApp, { freshDatabase: true })

      // WHEN: the page is opened with a segment the address check refuses
      await openMarkup(page, 'javascript:void(0)')

      // THEN: the unquoted address is empty, and the author's next attribute
      // is still an attribute of its own
      const bare = page.getByTestId('bare')
      await expect(bare).toHaveAttribute('href', '')
      await expect(bare).toHaveAttribute('title', 'Bare')

      // AND (control): the segment is written in text and in the data attribute
      await expect(page.getByTestId('placed')).toHaveText('Step javascript:void(0)')
      await expect(page.getByTestId('placed')).toHaveAttribute('data-step', 'javascript:void(0)')
    }
  )

  test(
    'APP-PAGES-PARAM-BEYOND-ROWS-016: a reference carried inside a matched segment is written as text, never filled by a later pass',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a page listing tickets, each row echoing the matched segment,
      // and a ticket whose code the page never shows
      await startServerWithSchema(markupContextsApp)
      await executeQuery("INSERT INTO tickets (title, code) VALUES ('Broken login', 'ACCESS-7731')")

      // WHEN: the page is opened with a segment spelling a record reference
      const response = await page.goto(`/echo/${encodeURIComponent('$record.code')}`)
      expect(response?.status()).toBe(200)

      // THEN: the row is drawn (the control) and echoes the segment as written
      await expect(page.getByTestId('ticket-title')).toHaveText('Broken login')
      await expect(page.getByTestId('echo')).toHaveText('Step $record.code')

      // AND: the code the author never placed is nowhere on the page
      expect(await page.content()).not.toContain('ACCESS-7731')
    }
  )

  test(
    'APP-PAGES-PARAM-BEYOND-ROWS-REGRESSION: an object-scoped page interpolates its selection into every position and refuses an undeclared reference',
    { tag: ['@regression', '@domain:pages'] },
    async ({ page, startServerWithSchema, signIn, executeQuery }) => {
      await startServerWithSchema(bucketScopedApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await executeQuery(seedDocuments)

      const deleted: string[] = []
      page.on('request', (request) => {
        if (request.method() === 'DELETE') deleted.push(request.url())
      })

      await page.goto('/buckets/invoices')
      await expect(page.getByRole('table')).toBeVisible()

      await test.step('APP-PAGES-PARAM-BEYOND-ROWS-001: a row action URL carries the segment', async () => {
        await page.getByRole('button', { name: 'Delete' }).first().click()
        await expect
          .poll(() => deleted.some((url) => url.includes('/api/buckets/invoices/files/')))
          .toBe(true)
      })

      await test.step('APP-PAGES-PARAM-BEYOND-ROWS-002: the upload target carries the segment', async () => {
        expect(await page.content()).toContain('/api/admin/buckets/invoices/files')
      })

      await test.step('APP-PAGES-PARAM-BEYOND-ROWS-003: island props carry the segment', async () => {
        const props = await page.locator('#bucket-panel').getAttribute('data-island-props')
        expect(props).toContain('"scope":"invoices"')
      })

      await test.step('APP-PAGES-PARAM-BEYOND-ROWS-004: no reference survives into the HTML', async () => {
        expect(await page.content()).not.toContain('$param.')
      })

      await test.step('APP-PAGES-PARAM-BEYOND-ROWS-007: a file key keeps its folders, each part one segment', async () => {
        await executeQuery([
          "INSERT INTO documents (filename, bucket) VALUES ('statements/2026/q3 summary.pdf', 'invoices')",
        ])
        await page.goto('/buckets/invoices')
        await page
          .getByRole('row', { name: /q3 summary\.pdf/ })
          .getByRole('button', { name: 'Delete' })
          .click()
        await expect
          .poll(() => deleted.map((url) => new URL(url).pathname))
          .toContain('/api/buckets/invoices/files/statements/2026/q3%20summary.pdf')
      })

      await test.step('APP-PAGES-PARAM-BEYOND-ROWS-008: a matched segment is one segment of the upload target and of a row action address', async () => {
        await executeQuery([
          "INSERT INTO documents (filename, bucket) VALUES ('portrait.png', 'team photos')",
        ])
        await page.goto('/buckets/team%20photos')
        await expect(page.getByRole('row', { name: /portrait\.png/ })).toBeVisible()
        expect(await page.content()).toContain('/api/admin/buckets/team%20photos/files')
        await page.getByRole('button', { name: 'Delete' }).click()
        await expect
          .poll(() => deleted.map((url) => new URL(url).pathname))
          .toContain('/api/buckets/team%20photos/files/portrait.png')
      })

      await test.step('APP-PAGES-PARAM-BEYOND-ROWS-005: an undeclared reference is refused at boot', async () => {
        const boot = startServerWithSchema({
          name: 'undeclared-action-param-regression-app',
          tables: [
            {
              name: 'documents',
              fields: [{ name: 'filename', type: 'single-line-text' }],
              permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
            },
          ],
          pages: [
            {
              id: 'bucket-files',
              name: 'bucket-files',
              path: '/buckets/:bucket',
              meta: { lang: 'en-US', title: 'Files', description: 'Files' },
              components: [
                { type: 'file-upload', uploadAction: '/api/admin/buckets/$param.buckets/files' },
              ],
            },
          ],
        })
        await expect(boot).rejects.toThrow(/\$param\.buckets/)
      })

      await test.step('APP-PAGES-PARAM-BEYOND-ROWS-006: the head names the segment, directly and through $t:', async () => {
        await startServerWithSchema(paramInMetaApp, { freshDatabase: true })
        const bucket = await (await page.request.get('/buckets/invoices')).text()
        expect(bucket).toContain('<title>Files of invoices</title>')
        expect(bucket).toMatch(/<meta name="description" content="The files kept in invoices"/)
        expect(bucket).not.toContain('$param.')
        const folder = await (await page.request.get('/folders/q3-reports')).text()
        expect(folder).toContain('<title>Folder q3-reports — Param In Meta App</title>')
        expect(folder).not.toContain('$param.')
        expect(folder).not.toContain('$app.')
      })

      await startServerWithSchema(nextStepApp, { freshDatabase: true })

      await test.step('APP-PAGES-PARAM-BEYOND-ROWS-009: a segment that begins an address in HTML content is written only when it is a web address or a site path', async () => {
        for (const value of SCHEME_VALUES) {
          await openNextStep(page, value)
          await expectEmptyAddress(page.getByTestId('content-next'), 'href')
          await expectEmptyAddress(page.getByTestId('content-picture'), 'src')
          await expectEmptyAddress(page.getByTestId('content-candidates'), 'srcset')
          await expectEmptyAddress(page.getByTestId('content-form'), 'action')
          await expect(page.getByTestId('content-written')).toHaveAttribute('href', `/go/${value}`)
        }
        for (const value of ADDRESS_VALUES) {
          await openNextStep(page, value)
          await expect(page.getByTestId('content-next')).toHaveAttribute('href', value)
          await expect(page.getByTestId('content-picture')).toHaveAttribute('src', value)
          await expect(page.getByTestId('content-candidates')).toHaveAttribute(
            'srcset',
            `${value} 2x`
          )
          await expect(page.getByTestId('content-form')).toHaveAttribute('action', value)
        }
      })

      await test.step('APP-PAGES-PARAM-BEYOND-ROWS-010: a segment a placement passes to a template address is held the same way', async () => {
        for (const value of SCHEME_VALUES) {
          await openNextStep(page, value)
          await expectEmptyAddress(page.getByTestId('template-next'), 'href')
          await expect(page.getByTestId('template-written')).toHaveAttribute('href', `/go/${value}`)
        }
        for (const value of ADDRESS_VALUES) {
          await openNextStep(page, value)
          await expect(page.getByTestId('template-next')).toHaveAttribute('href', value)
        }
      })

      await test.step("APP-PAGES-PARAM-BEYOND-ROWS-011: a segment that begins a link's href or an image's src is held the same way", async () => {
        for (const value of SCHEME_VALUES) {
          await openNextStep(page, value)
          await expectEmptyAddress(page.getByTestId('prop-next'), 'href')
          await expectEmptyAddress(page.getByTestId('prop-picture'), 'src')
          await expect(page.getByTestId('prop-written')).toHaveAttribute('href', `/go/${value}`)
        }
        for (const value of ADDRESS_VALUES) {
          await openNextStep(page, value)
          await expect(page.getByTestId('prop-next')).toHaveAttribute('href', value)
          await expect(page.getByTestId('prop-picture')).toHaveAttribute('src', value)
        }
      })

      await test.step("APP-PAGES-PARAM-BEYOND-ROWS-012: a segment that begins a badge's link or an avatar's picture is held the same way", async () => {
        const options = page.getByTestId('root-options')
        for (const value of SCHEME_VALUES) {
          await openNextStep(page, value)
          await expect(options.getByText('Continue')).toBeVisible()
          await expect(options.locator('[href]:not([href=""]), [src]:not([src=""])')).toHaveCount(0)
          await expect(page.getByTestId('root-written').locator('[href]')).toHaveAttribute(
            'href',
            `/go/${value}`
          )
        }
        for (const value of ADDRESS_VALUES) {
          await openNextStep(page, value)
          await expect(options.locator(`[href="${value}"]`)).toHaveCount(1)
          await expect(options.locator(`[src="${value}"]`)).toHaveCount(1)
        }
      })

      await test.step('APP-PAGES-PARAM-BEYOND-ROWS-013: sovrium validate refuses a value placed where HTML reads it as script, naming the data attribute to use', async () => {
        const { stdout, stderr, exitCode } = await validateConfig(
          markupApp('<script>window.step = "$param.value"</script>')
        )
        expect(exitCode, `${stdout}\n${stderr}`).not.toBe(0)
        const refusals = `${stdout}\n${stderr}`
          .split('\n')
          .filter((line) => line.includes('$param.value') && /written empty/.test(line))
        expect(refusals).toHaveLength(1)
        expect(refusals[0]).toMatch(/<script> element/)
        expect(refusals[0]).toMatch(/data attribute/)
        expect(warningsNaming(stderr, '$param.value')).toEqual([])
      })

      await test.step('APP-PAGES-PARAM-BEYOND-ROWS-014 + APP-PAGES-PARAM-BEYOND-ROWS-015: a page placing a value where HTML reads it as code or a name does not start, naming every place', async () => {
        const refusal = await startServerWithSchema(refusedMarkupApp).then(
          () => undefined,
          (error: unknown) => String(error)
        )
        expect(refusal, 'the app started').toBeDefined()
        for (const place of [
          /\$param\.value is placed in a <script> element/,
          /\$param\.value is placed in a style attribute/,
          /\$param\.value is placed in an event handler \(onclick\)/,
          /\$tone is placed in a style attribute/,
          /\$param\.value is placed in a tag name/,
          /\$param\.value is placed in an attribute name/,
          /\$param\.value is placed in an SVG animation value \(to\)/,
        ]) {
          expect(refusal).toMatch(place)
        }
      })

      await startServerWithSchema(markupContextsApp, { freshDatabase: true })

      await test.step('APP-PAGES-PARAM-BEYOND-ROWS-016: a reference carried inside a matched segment is written as text', async () => {
        await executeQuery(
          "INSERT INTO tickets (title, code) VALUES ('Broken login', 'ACCESS-7731')"
        )
        const response = await page.goto(`/echo/${encodeURIComponent('$record.code')}`)
        expect(response?.status()).toBe(200)
        await expect(page.getByTestId('ticket-title')).toHaveText('Broken login')
        await expect(page.getByTestId('echo')).toHaveText('Step $record.code')
        expect(await page.content()).not.toContain('ACCESS-7731')
      })

      await test.step('APP-PAGES-PARAM-BEYOND-ROWS-015: a refused unquoted address is written as an empty address', async () => {
        await openMarkup(page, 'javascript:void(0)')
        const bare = page.getByTestId('bare')
        await expect(bare).toHaveAttribute('href', '')
        await expect(bare).toHaveAttribute('title', 'Bare')
        await expect(page.getByTestId('placed')).toHaveText('Step javascript:void(0)')
      })
    }
  )
})
