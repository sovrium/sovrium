/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for SESSION-BOUND TEXT — render the signed-in caller's OWN session
 * field declaratively.
 *
 * Source: docs/user-stories/as-developer/pages/interactivity/interactive-patterns.md
 *   → US-PAGES-INTERACTIVITY-INTERACTIVE-PATTERNS-SESSION-TEXT
 * Schema: src/domain/models/app/pages/components/session-binding.ts → sessionFields
 *   src/domain/models/app/pages/components/component-types/content/text.ts (mixes in `session`)
 *
 * What this proves (the generic capability, on a PLAIN auth'd app — no admin):
 *   1. a `text` component `session: email` renders the SIGNED-IN caller's OWN email
 *      (resolved client-side from GET /api/auth/get-session) — "logged in as X";
 *   2. `session: name` renders the display name, AND the `$session.email` token in a
 *      `text` `content` interpolates the same session value (the reusable token form);
 *   3. an ANONYMOUS visitor sees NOTHING — the value is the CALLER's own session,
 *      never server-rendered or leaked across users.
 *
 * ─── `-004 … -007`: THE OPTIONAL SEGMENT, AND WHERE IT LANDS ───────────────
 *
 * `-004 … -007` hold the `[ … ]` optional segment that lets a token carry its own punctuation, so
 * `Welcome[, $session.name]` reads `Welcome` for a caller the session cannot name instead of
 * `Welcome, ` with a dangling comma. Contract + rationale: `session-binding.ts`, and the story
 * section "A token cannot carry its own punctuation, so a segment does".
 *
 * The server serves
 *   `<h1 data-session-template="Welcome[, $session.name]">Welcome</h1>`
 * — the MARKER carries the whole template (that is what the browser fills from,
 * and it is why the "no `$session.` in the bytes" assertions below exclude that
 * one attribute), while the rendered placeholder is a sentence rather than the `Welcome[, ]` a
 * token-only strip would leave:
 *
 *   - `text-components.tsx` → `resolveSessionBinding` DROPS each group whole for
 *     its SSR placeholder;
 *   - `session-resolver.ts` → `resolveSessionTemplate` drops a group whose
 *     tokens resolve empty and unwraps the brackets otherwise.
 *
 * The two are ONE pure `template × session → string` function, written once in
 * `src/presentation/design/session-template.ts` and shared — the neutral leaf,
 * because `render/` and `islands/` may not import each other and a grammar
 * written twice changes the text's SHAPE on hydration. The server is simply the
 * anonymous case (`resolveSessionTemplate(template, undefined)`), so there is no
 * second code path to keep honest. `resolvedOrAbsent` in `session-resolver.ts`
 * is the existing precedent for the rule that makes it work — an empty
 * resolution is an ABSENCE, not a value — which the avatar rungs already
 * depend on.
 */

const USER = { email: 'alice@example.com', password: 'AlicePass123!', name: 'Alice Johnson' }

/**
 * A caller whose stored DISPLAY NAME really does carry angle brackets — the
 * account shape security rule S2 is about, and the only fixture that separates
 * a text-node write from an `innerHTML` one.
 *
 * Sign-up strips markup out of a name, so the name is submitted entity-encoded and the account
 * holds the characters. A name with no element in it (`Bobby & Sons`) would not do: a text write
 * and an `innerHTML` write would read the same. The first assertion doubles as the fixture's own
 * control: a name stored any other way fails it loudly.
 */
const MARKUP_USER = {
  email: 'bobby@example.com',
  password: 'BobbyPass123!',
  /** What `POST /api/auth/sign-up/email` receives. */
  submittedName: 'Bobby &lt;b&gt;Tables&lt;/b&gt;',
  /** What the account therefore holds, and what the session envelope returns. */
  storedName: 'Bobby <b>Tables</b>',
}

/**
 * The OPTIONAL-SEGMENT app: four nodes, one per rule of the grammar.
 *
 * Deliberately its own config rather than four more nodes on `sessionTextApp`.
 * That page is the subject of `-003`, which asserts the served body contains no
 * identity at all; growing it would make a failure there ambiguous between the
 * binding leaking and this grammar leaking.
 *
 * `$session.image` is the ABSENT-FIELD probe, and it is honest rather than
 * synthetic: the `{ user }` envelope `GET /api/auth/get-session` returns carries
 * `email` / `name` / `role` / `id` and no picture, so a fully signed-in caller
 * resolves it to nothing. It is what lets `-005` prove the segment is dropped
 * for a caller who HAS a session — the anonymous case alone would leave the
 * "signed in but unnameable" branch untested, and that branch is the one the rule is about.
 */
const optionalSegmentApp = {
  name: 'session-optional-segment-app',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  pages: [
    {
      id: '1',
      name: 'greeting',
      path: '/',
      meta: { lang: 'en-US', title: 'Greeting', description: 'A session-bound greeting' },
      components: [
        {
          type: 'text',
          element: 'h1',
          props: { id: 'greet-name', 'data-testid': 'greet-name' },
          content: 'Welcome[, $session.name]',
        },
        {
          type: 'text',
          element: 'h2',
          props: { id: 'greet-absent', 'data-testid': 'greet-absent' },
          content: 'Welcome[, $session.image]',
        },
        {
          type: 'text',
          element: 'p',
          props: { id: 'bracket-literal', 'data-testid': 'bracket-literal' },
          content: 'Status [draft] — nothing to resolve',
        },
        {
          type: 'text',
          element: 'p',
          props: { id: 'bare-token', 'data-testid': 'bare-token' },
          content: 'Signed in as $session.email',
        },
      ],
    },
  ],
} as const

/**
 * A PLAIN auth'd app rendering the caller's own identity three ways: a `session: email`
 * span, a `session: name` span, and a `$session.email` token inside text content. The
 * page is public so an anonymous visit can prove the value is session-scoped (renders
 * nothing for an anon caller).
 */
const sessionTextApp = {
  name: 'session-bound-text-app',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  pages: [
    {
      id: '1',
      name: 'identity',
      path: '/',
      meta: { lang: 'fr-FR', title: 'Mon identité', description: 'Mon identité' },
      components: [
        { type: 'text', element: 'h2', content: 'Mon identité' },
        {
          type: 'text',
          element: 'span',
          props: { id: 'who-email', 'data-testid': 'who-email' },
          session: 'email',
        },
        {
          type: 'text',
          element: 'span',
          props: { id: 'who-name', 'data-testid': 'who-name' },
          session: 'name',
        },
        {
          type: 'text',
          element: 'p',
          props: { id: 'who-content', 'data-testid': 'who-content' },
          content: 'Connecté en tant que $session.email',
        },
        {
          // The THIRD session-bound surface. `src` and `label` are ordinary
          // `Schema.String`, so a `$session.` token sits in either with no
          // schema change — see `-008`.
          type: 'avatar',
          props: { id: 'who-avatar', 'data-testid': 'who-avatar' },
          src: '$session.image',
          label: '$session.name',
        },
      ],
    },
  ],
} as const

/**
 * A newsroom that names its roles: `editor` declares a translated label,
 * `field-reporter` declares none, and `viewer` is a role every app carries.
 * Its one page states the caller's role twice — as `session: roleLabel` and as
 * the `$session.roleLabel` token — so `-009` reads both surfaces at once.
 */
const roleLabelApp = {
  name: 'newsroom-roles-app',
  auth: {
    strategies: [{ type: 'emailAndPassword' }],
    roles: [
      { name: 'editor', label: '$t:roles.editor', level: 50 },
      { name: 'field-reporter', level: 30 },
    ],
  },
  languages: {
    default: 'en',
    supported: [
      { code: 'en', locale: 'en-US', label: 'English', direction: 'ltr' },
      { code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' },
    ],
    translations: {
      en: { 'roles.editor': 'Desk editor' },
      fr: { 'roles.editor': 'Secrétaire de rédaction' },
    },
  },
  pages: [
    {
      id: '1',
      name: 'desk',
      path: '/',
      meta: { lang: 'en-US', title: 'Desk', description: 'The newsroom desk' },
      components: [
        {
          type: 'text',
          element: 'span',
          props: { 'data-testid': 'who-role' },
          session: 'roleLabel',
        },
        {
          type: 'text',
          element: 'p',
          props: { 'data-testid': 'who-role-sentence' },
          content: 'Signed in as $session.roleLabel',
        },
      ],
    },
  ],
} as const

/** An auth table's name on the engine this test runs on. */
function authUserTable(): string {
  const engine = (test.info() as unknown as { _databaseEngine?: string })._databaseEngine
  return engine === 'sqlite' ? 'auth_user' : 'auth."user"'
}

test.describe('US-PAGES-INTERACTIVITY-INTERACTIVE-PATTERNS-SESSION-TEXT: text bound to the signed-in caller’s own session field', () => {
  test(
    "APP-PAGES-INTERACTIVE-SESSION-TEXT-001: a text with session: email renders the signed-in caller's OWN email",
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, createAuthenticatedUser }) => {
      // GIVEN: a signed-in user on the identity page
      await startServerWithSchema(sessionTextApp)
      await createAuthenticatedUser(USER)

      // WHEN: the page renders the session-bound email text
      await page.goto('/')

      // THEN: the span shows the caller's OWN email (resolved from the session).
      await expect(page.getByTestId('who-email')).toHaveText(USER.email)
    }
  )

  test(
    'APP-PAGES-INTERACTIVE-SESSION-TEXT-002: session: name renders the display name, and the $session.email token in content interpolates the session value',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, createAuthenticatedUser }) => {
      // GIVEN: a signed-in user
      await startServerWithSchema(sessionTextApp)
      await createAuthenticatedUser(USER)

      // WHEN: the page renders the session-bound name + the $session.email token
      await page.goto('/')

      // THEN: session: name renders the display name...
      await expect(page.getByTestId('who-name')).toHaveText(USER.name)

      // ...and the $session.email token inside text content resolves to the same
      // session value.
      await expect(page.getByTestId('who-content')).toHaveText(`Connecté en tant que ${USER.email}`)
    }
  )

  test(
    "APP-PAGES-INTERACTIVE-SESSION-TEXT-003: an anonymous visitor sees nothing — the value is the caller's OWN session, never leaked or static",
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the same page but NO sign-in (an anonymous visitor)
      await startServerWithSchema(sessionTextApp)

      // WHEN: the anonymous visitor opens the page
      await page.goto('/')

      // THEN: the session-bound text shows nothing — there is no caller identity to
      // render, proving the value is resolved per-caller from the session (never a
      // static or cross-user value). An anonymous caller must render empty, NOT some other user's
      // email.
      await expect(page.getByTestId('who-email')).toHaveText('')
      await expect(page.locator('body')).not.toContainText(USER.email)
    }
  )

  test(
    'APP-PAGES-INTERACTIVE-SESSION-TEXT-004: a caller the session can name reads the whole optional segment',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, createAuthenticatedUser }) => {
      // GIVEN: a signed-in caller whose account carries a display name, on a
      // greeting authored as `Welcome[, $session.name]`.
      await startServerWithSchema(optionalSegmentApp)
      await createAuthenticatedUser(USER)

      // WHEN: the caller opens the greeting page.
      await page.goto('/')

      // THEN: the segment survives whole — its literal comma AND the resolved
      // name, in one heading. `toHaveText` rather than `toContainText` because what this guards
      // against is an EXTRA character, not a missing one: a `Welcome, Alice Johnson,` or a
      // `Welcome,, Alice Johnson` would satisfy a containment check.
      await expect(page.getByTestId('greet-name')).toHaveText(`Welcome, ${USER.name}`)

      // AND: the brackets that expressed the grammar are gone from what a
      // reader sees. They are a config-author's notation, not copy — a page
      // rendering `Welcome[, Alice Johnson]` would pass the assertion above if
      // it were written as a containment check, which is why this is separate.
      //
      // Scoped to the two GREETINGS rather than to `body`, because the same
      // page deliberately renders `Status [draft]` — brackets that are ordinary
      // punctuation and MUST survive, which is the whole subject of `-007`. A
      // body-wide check asserts the exact opposite of that spec on the same
      // document, so one of the two could never pass. `-024` in
      // `specs/admin/dashboard/overview.spec.ts` already scopes this check to
      // the greeting element; this matches it.
      for (const id of ['greet-name', 'greet-absent']) {
        await expect(page.getByTestId(id)).not.toContainText('[')
        await expect(page.getByTestId(id)).not.toContainText(']')
      }
    }
  )

  test(
    'APP-PAGES-INTERACTIVE-SESSION-TEXT-005: a segment whose token resolves empty is removed with its literals, on the server and in the browser alike',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, createAuthenticatedUser }) => {
      // GIVEN: the greeting page, opened first by nobody at all.
      await startServerWithSchema(optionalSegmentApp)

      // WHEN: the served document is read the way a reader with no JavaScript
      // reads it — the bytes, before any session is fetched.
      const served = await (await page.request.get('/')).text()

      // THEN: the bytes carry a complete sentence. The dangling comma is the
      // whole defect, so it is asserted directly: `Welcome,` must not appear
      // anywhere in the document, and `Welcome` must.
      expect(served).toContain('Welcome')
      expect(served).not.toContain('Welcome,')

      // AND: nothing that looks like an unresolved binding is served either —
      // a token left in the bytes is the other way this renders as visible
      // notation rather than as copy.
      //
      // The `data-session-template` attribute is excluded, and it is the ONE
      // exclusion: it is the marker the client fills FROM, so a document
      // carrying no token at all is a document the browser can never resolve,
      // and `-001`/`-002` would fail with it gone. It holds the config author's own template —
      // public config, never a caller's data — and it is an attribute, so it is not "what a reader
      // sees", which is what this assertion is about. Everything outside it must be free of tokens.
      const readable = served.replaceAll(/ data-session-template="[^"]*"/g, '')
      expect(readable).not.toContain('$session.')

      // WHEN: an anonymous visitor actually loads the page and the client
      // resolver runs against no session.
      await page.goto('/')

      // THEN: both greetings read the bare literal — no comma, no `undefined`,
      // and no email substituted for the missing name.
      await expect(page.getByTestId('greet-name')).toHaveText('Welcome')
      await expect(page.getByTestId('greet-absent')).toHaveText('Welcome')

      // WHEN: a fully signed-in caller — one the session CAN name — loads the
      // same page.
      await createAuthenticatedUser(USER)
      await page.goto('/')

      // THEN: the segment bound to a field the envelope does not carry is still
      // dropped whole, which is the branch the anonymous case cannot reach: a
      // caller with a session, and nothing to put in this sentence.
      await expect(page.getByTestId('greet-absent')).toHaveText('Welcome')

      // AND: the caller IS named where the field exists. Without this control
      // the two assertions above are satisfied by a resolver that drops every
      // segment unconditionally.
      await expect(page.getByTestId('greet-name')).toHaveText(`Welcome, ${USER.name}`)
    }
  )

  /**
   * The S2 rung of the grammar: a resolved value is written, never parsed.
   *
   * See `MARKUP_USER` for why the name is submitted entity-encoded.
   */
  test(
    'APP-PAGES-INTERACTIVE-SESSION-TEXT-006: a display name carrying markup is written as characters, never as elements',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, createAuthenticatedUser }) => {
      // GIVEN: a signed-in caller whose STORED display name carries angle
      // brackets. The name is user-controlled data reaching a heading, which is
      // exactly the shape security rule S2 governs.
      await startServerWithSchema(optionalSegmentApp)
      await createAuthenticatedUser({
        email: MARKUP_USER.email,
        password: MARKUP_USER.password,
        name: MARKUP_USER.submittedName,
      })

      // WHEN: the greeting resolves that name into the segment.
      await page.goto('/')

      // THEN: the reader sees the characters the account holds. `toHaveText`
      // reads the rendered TEXT, so a name that had been parsed as markup would
      // read `Welcome, Bobby Tables` here and fail on the missing tags. This
      // assertion is also the fixture's own control: it only passes if the
      // brackets survived sign-up, so the test cannot go quietly vacuous.
      await expect(page.getByTestId('greet-name')).toHaveText(`Welcome, ${MARKUP_USER.storedName}`)

      // AND: no element was created from it. This is the assertion that catches
      // an implementation reaching for `innerHTML` — the text check above can
      // be satisfied by markup that renders to the same visible string, but an
      // injected `<b>` cannot hide from a locator. It holds because `fillSessionText` writes with
      // `replaceChildren(string)`, whose string argument becomes a text node and cannot yield an
      // element.
      await expect(page.locator('#greet-name b')).toHaveCount(0)
    }
  )

  test(
    'APP-PAGES-INTERACTIVE-SESSION-TEXT-007: brackets are a segment only where a session token lives inside them',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the greeting page opened anonymously — the harshest case for
      // back-compat, since every session token resolves to nothing and a
      // too-eager grammar would eat the most copy here.
      await startServerWithSchema(optionalSegmentApp)

      // WHEN: the page renders copy that merely USES brackets.
      await page.goto('/')

      // THEN: the brackets are copy and survive verbatim. Square brackets are
      // ordinary punctuation in English and French prose, and a grammar that
      // silently deleted `[draft]` would corrupt existing pages nobody edited.
      await expect(page.getByTestId('bracket-literal')).toHaveText(
        'Status [draft] — nothing to resolve'
      )

      // AND: a bare token OUTSIDE any group is resolved to the empty string for a caller with no
      // session, leaving its surrounding literal in place. The grammar is additive; every page
      // written against the token form reads the same.
      await expect(page.getByTestId('bare-token')).toHaveText('Signed in as')
    }
  )

  test(
    "APP-PAGES-INTERACTIVE-SESSION-TEXT-008: an avatar bound to $session.image draws the caller's own picture, falls back to initials, and names nobody in the served bytes",
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, createAuthenticatedUser }) => {
      // ─── THE THIRD SURFACE, AND THE SCHEMA QUESTION IT SETTLES ────────────
      //
      // `hydrateSessionBindings` fills `[data-session-template]` AND
      // `[data-session-avatar]`, and only the first had a criterion here. The
      // second is the one the operator console's profile header needs, so it is
      // worth stating plainly what it does and does not require.
      //
      // `SessionFieldSchema` is `email | name | role | id`, and it gates ONE
      // thing: the `session:` FIELD on a `text` component. The `$session.<field>`
      // TOKEN is a string convention — `resolveSessionTemplate` reads the field
      // off the envelope dynamically and validates nothing against that enum —
      // and `avatar.src` / `avatar.label` are ordinary `Schema.String`. The
      // published envelope contract (`userSchema`) already carries `image`. So
      // `src: '$session.image'` needs NO schema widening, and this test is what
      // says so rather than a comment claiming it.
      //
      // The enum does not admit `image`: it would permit `session: image`, which renders a URL as
      // body text.
      //
      // GIVEN: a signed-in caller whose account carries NO picture. Its own app
      // rather than `sessionTextApp`, because setting a picture has to go
      // through `POST /api/account/avatar` — `avatar-url-guard.ts` refuses a
      // foreign URL written straight to `update-user` (400), which is
      // `API-ACCOUNT-AVATAR-007`'s subject — and that route needs a declared
      // `avatars` bucket on this app.
      await startServerWithSchema({
        ...sessionTextApp,
        name: 'session-avatar-app',
        buckets: [{ name: 'avatars', public: true }],
      })
      await createAuthenticatedUser(USER)

      // WHEN: the page renders
      await page.goto('/')
      const avatar = page.getByTestId('who-avatar')

      // THEN: the chain lands on initials derived from the caller's own name —
      // the rung most people meet, and the reason the type exists over a bare
      // `image`. `AJ` for `Alice Johnson`.
      await expect(avatar.locator('[data-avatar-initials]')).toHaveText('AJ')
      await expect(avatar.locator('[data-avatar-image]')).toHaveCount(0)

      // AND — the rule this side has to get right that a text substitution does
      // not: an unresolved token is an ABSENCE, never a literal. A `$session.`
      // surviving into `src` is requested as a relative URL and painted as a
      // broken image, which is a visible defect where the same token in text is
      // merely ugly.
      const unresolvedBefore = await avatar.innerHTML()
      expect(unresolvedBefore).not.toContain('$session.')

      // WHEN: the caller sets a picture, through the route that mints the URL
      const upload = await page.request.post('/api/account/avatar', {
        multipart: {
          file: {
            name: 'me.png',
            mimeType: 'image/png',
            buffer: Buffer.from(
              'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
              'base64'
            ),
          },
        },
      })
      expect(upload.status()).toBe(201)
      await page.reload()

      // THEN: the first rung wins and the initials are gone. Both halves: a
      // chain that ADDED the image beside the initials would satisfy a bare
      // visibility check on either one.
      await expect(avatar.locator('[data-avatar-image]')).toHaveAttribute(
        'src',
        /^\/api\/buckets\/avatars\/files\//
      )
      await expect(avatar.locator('[data-avatar-initials]')).toHaveCount(0)

      // AND — THE INVARIANT THE WHOLE MECHANISM EXISTS FOR. The SERVED bytes
      // name nobody: no picture URL, no display name. The SSR pass is
      // session-less by design, which is what lets the page be cached without
      // carrying one reader's face to the next.
      const served = await (await page.request.get('/')).text()
      expect(served).not.toContain('/api/buckets/avatars/files/')
      expect(served).not.toContain(USER.name)
    }
  )

  test(
    "APP-PAGES-INTERACTIVE-SESSION-TEXT-009: session: roleLabel and $session.roleLabel read the caller's role as the app calls it — its translated label, the built-in words, or its name made readable — and get-session carries the same words",
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, signUp, signIn, signOut, executeQuery }) => {
      // GIVEN: the newsroom, and Alice holding the `editor` role it labels
      await startServerWithSchema(roleLabelApp)
      await signUp(USER)
      await executeQuery(
        `UPDATE ${authUserTable()} SET role = 'editor' WHERE email = '${USER.email}'`
      )
      await signIn({ email: USER.email, password: USER.password })

      // WHEN: she opens the desk
      await page.goto('/')

      // THEN: both surfaces read the label the app declares, in her language
      await expect(page.getByTestId('who-role')).toHaveText('Desk editor')
      await expect(page.getByTestId('who-role-sentence')).toHaveText('Signed in as Desk editor')

      // AND: the session envelope carries those words, beside the role's name
      const session = (await (await page.request.get('/api/auth/get-session')).json()) as {
        readonly user?: { readonly role?: string; readonly roleLabel?: string }
      }
      expect(session.user?.role).toBe('editor')
      expect(session.user?.roleLabel).toBe('Desk editor')

      // WHEN: she reads the app in French
      const saved = await page.request.post('/api/auth/update-user', {
        data: { language: 'fr-FR' },
      })
      expect(saved.status()).toBe(200)
      await page.goto('/')

      // THEN: the label is the French translation of the same key
      await expect(page.getByTestId('who-role')).toHaveText('Secrétaire de rédaction')

      // WHEN: a reporter whose role declares no label signs in, on a browser
      // that no longer carries Alice's French: her language choice is also
      // kept in the `sovrium_language` cookie, which signing out leaves in
      // place, and the readings below are the English words
      await signOut()
      await page.context().clearCookies({ name: 'sovrium_language' })
      const reporter = { email: 'remi@example.com', password: 'RemiPass123!', name: 'Rémi Duval' }
      await signUp(reporter)
      await executeQuery(
        `UPDATE ${authUserTable()} SET role = 'field-reporter' WHERE email = '${reporter.email}'`
      )
      await signIn({ email: reporter.email, password: reporter.password })
      await page.goto('/')

      // THEN: the role reads as its name made readable, never the raw identifier
      await expect(page.getByTestId('who-role')).toHaveText('Field reporter')

      // WHEN: a reader holding the `viewer` role every app carries signs in
      await signOut()
      const reader = { email: 'vera@example.com', password: 'VeraPass123!', name: 'Vera Holm' }
      await signUp(reader)
      await executeQuery(
        `UPDATE ${authUserTable()} SET role = 'viewer' WHERE email = '${reader.email}'`
      )
      await signIn({ email: reader.email, password: reader.password })
      await page.goto('/')

      // THEN: the role reads in the built-in words for it
      await expect(page.getByTestId('who-role')).toHaveText('Viewer')

      // AND (control): the served bytes name no role — the value is filled in
      // the browser from the caller's own session, as every session field is
      const served = await (await page.request.get('/')).text()
      expect(served).not.toContain('Viewer')
    }
  )

  // ==========================================================================
  // REGRESSION (@regression) — one optimized workflow over the session-bound text
  // capability (session field + $session token), behaviour-only.
  //
  // `-004 … -007` (the `[ … ]` optional-segment grammar) join below. Each step reboots its own
  // server with `optionalSegmentApp`, kept separate from `sessionTextApp` above for the same reason
  // the two configs are separate in the @spec tests: growing `sessionTextApp` would make a `-003`
  // failure ambiguous between the plain session binding leaking and the bracket grammar leaking.
  // ==========================================================================
  test(
    'APP-PAGES-INTERACTIVE-SESSION-TEXT-REGRESSION: a signed-in caller sees their own email + name + the resolved $session token; an anonymous caller sees nothing',
    { tag: ['@regression', '@domain:pages'] },
    async ({
      page,
      startServerWithSchema,
      createAuthenticatedUser,
      signUp,
      signIn,
      signOut,
      executeQuery,
    }) => {
      await startServerWithSchema(sessionTextApp)

      await test.step('APP-PAGES-INTERACTIVE-SESSION-TEXT-003: anonymous caller renders no session value', async () => {
        await page.goto('/')
        await expect(page.getByTestId('who-email')).toHaveText('')
        await expect(page.locator('body')).not.toContainText(USER.email)
      })

      await test.step('APP-PAGES-INTERACTIVE-SESSION-TEXT-001 + APP-PAGES-INTERACTIVE-SESSION-TEXT-002: a signed-in caller sees their own email, name, and the resolved $session.email token', async () => {
        await createAuthenticatedUser(USER)
        await page.goto('/')
        await expect(page.getByTestId('who-email')).toHaveText(USER.email)
        await expect(page.getByTestId('who-name')).toHaveText(USER.name)
        await expect(page.getByTestId('who-content')).toHaveText(
          `Connecté en tant que ${USER.email}`
        )
      })

      // ONE reboot for all four, not one each: `startServerWithSchema` re-boots
      // onto the SAME database, so a second `createAuthenticatedUser(USER)`
      // after the step above answers 422 USER_ALREADY_EXISTS. The caller is
      // moved between steps with signIn/signOut instead, which is also what
      // lets the anonymous halves below be genuinely anonymous.
      await startServerWithSchema(optionalSegmentApp)

      await test.step('APP-PAGES-INTERACTIVE-SESSION-TEXT-004: a caller the session can name reads the whole optional segment', async () => {
        await signIn({ email: USER.email, password: USER.password })
        await page.goto('/')

        await expect(page.getByTestId('greet-name')).toHaveText(`Welcome, ${USER.name}`)
        for (const id of ['greet-name', 'greet-absent']) {
          await expect(page.getByTestId(id)).not.toContainText('[')
          await expect(page.getByTestId(id)).not.toContainText(']')
        }
      })

      await test.step('APP-PAGES-INTERACTIVE-SESSION-TEXT-005: an empty segment is removed with its literals, served and rendered', async () => {
        await signOut()

        // The bytes as a reader with no JavaScript gets them. The dangling
        // comma is the whole defect, so it is asserted directly.
        const served = await (await page.request.get('/')).text()
        expect(served).toContain('Welcome')
        expect(served).not.toContain('Welcome,')

        // `data-session-template` is the ONE exclusion: it is the marker the
        // client fills FROM, so a document carrying no token at all could
        // never resolve in the browser.
        const readable = served.replaceAll(/ data-session-template="[^"]*"/g, '')
        expect(readable).not.toContain('$session.')

        await page.goto('/')
        await expect(page.getByTestId('greet-name')).toHaveText('Welcome')
        await expect(page.getByTestId('greet-absent')).toHaveText('Welcome')

        // And the same boot names the caller once there IS one — so the
        // removal above is the token resolving empty, not the segment being
        // dropped unconditionally.
        await signIn({ email: USER.email, password: USER.password })
        await page.goto('/')
        await expect(page.getByTestId('greet-absent')).toHaveText('Welcome')
        await expect(page.getByTestId('greet-name')).toHaveText(`Welcome, ${USER.name}`)
      })

      await test.step('APP-PAGES-INTERACTIVE-SESSION-TEXT-006: a display name carrying markup is written as characters', async () => {
        // A different caller, so this one IS a sign-up rather than a sign-in.
        await createAuthenticatedUser({
          email: MARKUP_USER.email,
          password: MARKUP_USER.password,
          name: MARKUP_USER.submittedName,
        })
        await page.goto('/')

        await expect(page.getByTestId('greet-name')).toHaveText(
          `Welcome, ${MARKUP_USER.storedName}`
        )
        await expect(page.locator('#greet-name b')).toHaveCount(0)
      })

      await test.step('APP-PAGES-INTERACTIVE-SESSION-TEXT-007: brackets are a segment only where a session token lives inside them', async () => {
        // Anonymous is the harshest case for back-compat: every session token
        // resolves to nothing, so a too-eager grammar eats the most copy here.
        await signOut()
        await page.goto('/')

        await expect(page.getByTestId('bracket-literal')).toHaveText(
          'Status [draft] — nothing to resolve'
        )
        await expect(page.getByTestId('bare-token')).toHaveText('Signed in as')
      })

      // The THIRD surface the same mechanism fills. A third boot rather than a
      // fourth config above: the avatar needs a declared `avatars` bucket, and
      // the table shape is `sessionTextApp`'s, which this database was created
      // from — so schema evolution has nothing to reconcile.
      await test.step('APP-PAGES-INTERACTIVE-SESSION-TEXT-008: a session-bound avatar lands on derived initials and names nobody in the bytes', async () => {
        await startServerWithSchema({
          ...sessionTextApp,
          name: 'session-avatar-app',
          buckets: [{ name: 'avatars', public: true }],
        })
        await signIn({ email: USER.email, password: USER.password })
        await page.goto('/')

        // The rung most callers meet — initials derived from their own name,
        // `AJ` for `Alice Johnson` — which is what the type earns over a bare
        // `image`.
        const avatar = page.getByTestId('who-avatar')
        await expect(avatar.locator('[data-avatar-initials]')).toHaveText('AJ')
        await expect(avatar.locator('[data-avatar-image]')).toHaveCount(0)

        // And the rule this surface has to get right that a text substitution
        // does not: an unresolved token is an ABSENCE, never a literal. A
        // `$session.` left in `src` is fetched as a relative URL and painted as
        // a broken image.
        expect(await avatar.innerHTML()).not.toContain('$session.')
        expect(await (await page.request.get('/')).text()).not.toContain(USER.email)
      })

      // A fourth boot: the role words need an app that declares its roles and
      // translates their labels, and a fresh database to hold their holders.
      await test.step('APP-PAGES-INTERACTIVE-SESSION-TEXT-009: the session names the caller role as the app calls it, in their language', async () => {
        await startServerWithSchema(roleLabelApp, { freshDatabase: true })
        await signUp(USER)
        await executeQuery(
          `UPDATE ${authUserTable()} SET role = 'editor' WHERE email = '${USER.email}'`
        )
        await signIn({ email: USER.email, password: USER.password })
        await page.goto('/')
        await expect(page.getByTestId('who-role')).toHaveText('Desk editor')
        await expect(page.getByTestId('who-role-sentence')).toHaveText('Signed in as Desk editor')
        await page.request.post('/api/auth/update-user', { data: { language: 'fr-FR' } })
        await page.goto('/')
        await expect(page.getByTestId('who-role')).toHaveText('Secrétaire de rédaction')
        await executeQuery(
          `UPDATE ${authUserTable()} SET role = 'field-reporter' WHERE email = '${USER.email}'`
        )
        const session = (await (await page.request.get('/api/auth/get-session')).json()) as {
          readonly user?: { readonly roleLabel?: string }
        }
        expect(session.user?.roleLabel).toBe('Field reporter')
        expect(await (await page.request.get('/')).text()).not.toContain('Field reporter')
      })

      // A fifth boot: the page that answers a missing address, on a fresh database.
      await test.step('APP-PAGES-INTERACTIVE-SESSION-TEXT-010: a $session token on the /404 page reads the signed-in caller’s own session, and its optional segment is dropped for an anonymous visitor, never printed raw', async () => {
        await startServerWithSchema(notFoundWithSessionApp, { freshDatabase: true })
        await signUp(USER)
        await signIn({ email: USER.email, password: USER.password })
        expect((await page.goto('/drafts/2026-10'))?.status()).toBe(404)
        await expect(page.getByTestId('greeting')).toHaveText(`Nothing here, ${USER.name}`)
        await expect(page.getByTestId('role-line')).toHaveText(
          'Back to the desk — signed in as Member'
        )
        await signOut()
        await page.goto('/drafts/2026-10')
        await expect(page.getByTestId('greeting')).toHaveText('Nothing here')
        await expect(page.getByTestId('role-line')).toHaveText('Back to the desk')
        await expect(page.locator('body')).not.toContainText('$session')
      })
    }
  )
})

/**
 * APP-PAGES-INTERACTIVE-SESSION-TEXT-010 — session text on the page that answers
 * a missing address.
 *
 * The not-found page carries the session seam every other page carries: the server placeholder and
 * the browser fill both run there. The capability is the platform's — a session token on an app's
 * `/404` page — so it is proved here, on a plain app; the console spec only re-reads it.
 */
const notFoundWithSessionApp = {
  name: 'newsroom',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  pages: [
    {
      name: 'home',
      path: '/',
      meta: { lang: 'en-US', title: 'Desk', description: 'The desk' },
      components: [{ type: 'text' as const, element: 'h1' as const, content: 'The desk' }],
    },
    {
      name: 'not-found',
      path: '/404',
      meta: { lang: 'en-US', title: 'Not found', description: 'Missing route' },
      components: [
        { type: 'text' as const, element: 'h1' as const, content: 'Page not found' },
        {
          type: 'text' as const,
          element: 'p' as const,
          props: { 'data-testid': 'greeting' },
          content: 'Nothing here[, $session.name]',
        },
        {
          type: 'text' as const,
          element: 'p' as const,
          props: { 'data-testid': 'role-line' },
          content: 'Back to the desk[ — signed in as $session.roleLabel]',
        },
      ],
    },
  ],
}

test.describe('Session text on the page that answers a missing address', () => {
  test(
    'APP-PAGES-INTERACTIVE-SESSION-TEXT-010: a $session token on the /404 page reads the signed-in caller’s own session, and its optional segment is dropped for an anonymous visitor, never printed raw',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, signUp, signIn, signOut }) => {
      // GIVEN: an app whose /404 page greets the caller by name and role
      await startServerWithSchema(notFoundWithSessionApp)
      await signUp(USER)
      await signIn({ email: USER.email, password: USER.password })

      // WHEN: the signed-in caller opens an address no page declares
      const missing = await page.goto('/drafts/2026-10')

      // THEN: the 404 page reads their own session, as any page does
      expect(missing?.status()).toBe(404)
      await expect(page.getByTestId('greeting')).toHaveText(`Nothing here, ${USER.name}`)
      await expect(page.getByTestId('role-line')).toHaveText(
        'Back to the desk — signed in as Member'
      )

      // WHEN: an anonymous visitor opens the same address
      await signOut()
      await page.goto('/drafts/2026-10')

      // THEN: each optional segment is dropped whole, and no token text remains
      await expect(page.getByTestId('greeting')).toHaveText('Nothing here')
      await expect(page.getByTestId('role-line')).toHaveText('Back to the desk')
      await expect(page.locator('main, body').first()).not.toContainText('$session')
      await expect(page.locator('body')).not.toContainText('[')
    }
  )
})
