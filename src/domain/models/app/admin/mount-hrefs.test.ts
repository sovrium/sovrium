/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  CONSOLE_ROOT_SENTINEL,
  mountHref,
  prefixMountHrefs,
  rewriteConsoleRootHrefs,
  rewriteConsoleRootPath,
  toMountPath,
} from './mount-hrefs'

describe('mountHref', () => {
  test('joins a mount-relative path onto the base', () => {
    expect(mountHref('/_admin', '/login')).toBe('/_admin/login')
    expect(mountHref('/ops', '/tables/contacts')).toBe('/ops/tables/contacts')
  })

  test('collapses the root so the base never gains a trailing slash', () => {
    // `/_admin/` and `/_admin` are different URLs to a router; the console
    // links its own home as the bare base.
    expect(mountHref('/_admin', '/')).toBe('/_admin')
    expect(mountHref('/ops', '/')).toBe('/ops')
  })

  test('the root followed by a query or a fragment keeps no trailing slash', () => {
    expect(mountHref('/_admin', '/?q=which%20runs')).toBe('/_admin?q=which%20runs')
    expect(mountHref('/ops', '/#top')).toBe('/ops#top')
    expect(mountHref('/_admin', '/runs?status=failed')).toBe('/_admin/runs?status=failed')
  })
})

describe('toMountPath', () => {
  test('maps the mount root and its trailing-slash twin onto the app home', () => {
    expect(toMountPath('/_admin', '/_admin')).toBe('/')
    expect(toMountPath('/_admin', '/_admin/')).toBe('/')
    expect(toMountPath('/ops', '/ops')).toBe('/')
  })

  test('strips the base from a deep path', () => {
    expect(toMountPath('/_admin', '/_admin/tables/contacts')).toBe('/tables/contacts')
    expect(toMountPath('/ops', '/ops/tables/contacts')).toBe('/tables/contacts')
  })

  test('round-trips with mountHref', () => {
    for (const base of ['/_admin', '/ops', '/internal/console']) {
      for (const relative of ['/', '/login', '/tables/contacts']) {
        expect(toMountPath(base, mountHref(base, relative))).toBe(relative)
      }
    }
  })
})

describe('prefixMountHrefs', () => {
  /**
   * `showWhen.section` is a path into the mounted app, so it moves with the
   * mount exactly as the hrefs beside it do.
   *
   * Left out of the walk, a gated sidebar entry on the mounted console is
   * compared against `/_admin/…` and never matches: the row is simply not
   * there, on every page, with nothing logged. That silence is the whole reason
   * the key is in the list.
   */
  test('moves a sidebar showWhen.section onto the base', () => {
    const sidebar = {
      type: 'sidebar',
      groups: [
        {
          items: [
            { href: '/design/tokens', showWhen: { section: '/design' } },
            {
              href: '/design',
              children: [{ href: '/design/ui-kit', showWhen: { section: '/design/ui-kit' } }],
            },
          ],
        },
      ],
    }
    expect(prefixMountHrefs(sidebar, '/ops')).toEqual({
      type: 'sidebar',
      groups: [
        {
          items: [
            { href: '/ops/design/tokens', showWhen: { section: '/ops/design' } },
            {
              href: '/ops/design',
              children: [
                { href: '/ops/design/ui-kit', showWhen: { section: '/ops/design/ui-kit' } },
              ],
            },
          ],
        },
      ],
    })
  })

  /**
   * `section` reads generically, so the guard against over-reach is asserted
   * rather than argued: only a value beginning with `/` is a path, and
   * `design.spacing.section` — the one other schema key spelled this way —
   * holds a Tailwind class run.
   */
  test('leaves a `section` that is not a path alone', () => {
    const design = { spacing: { section: 'py-16 sm:py-20' } }
    expect(prefixMountHrefs(design, '/ops')).toEqual(design)
  })

  test('rewrites href and navigate at any depth', () => {
    const page = {
      path: '/login',
      components: [
        {
          type: 'form',
          props: { onSuccess: { navigate: '/' } },
          children: [{ type: 'link', props: { href: '/forgot-password' } }],
        },
      ],
    }

    expect(prefixMountHrefs(page, '/ops')).toEqual({
      path: '/login',
      components: [
        {
          type: 'form',
          props: { onSuccess: { navigate: '/ops' } },
          children: [{ type: 'link', props: { href: '/ops/forgot-password' } }],
        },
      ],
    })
  })

  test('leaves the JSON API and other server-global paths alone', () => {
    // `endpoint` is mounted once for the whole server, outside every console
    // mount — prefixing it would point the component at a 404.
    const node = {
      endpoint: '/api/admin/search',
      props: { href: '/api/openapi.json', to: '/assets/output.css' },
    }
    expect(prefixMountHrefs(node, '/ops')).toEqual(node)
  })

  test('leaves external and protocol-relative targets alone', () => {
    const node = {
      props: { href: 'https://sovrium.com', navigate: '//evil.example/path', to: '#section' },
    }
    expect(prefixMountHrefs(node, '/ops')).toEqual(node)
  })

  // A bare `path` is NOT a navigation value — see the three tests below, which
  // say what decides it. The node here carries no `type: 'navigate'`, so its
  // `path` is a page route and stays put; that is the rule this asserts, not
  // "the key `path` is never rewritten".
  test('does not touch a non-navigation key that happens to hold a path', () => {
    const node = { pattern: '/*', path: '/login', href: '/login' }
    expect(prefixMountHrefs(node, '/ops')).toEqual({
      pattern: '/*',
      path: '/login',
      href: '/ops/login',
    })
  })

  /**
   * `NavigateAction.path` is a link, and it has to move with the mount.
   *
   * The console's operator menu spells "My account" as
   * `{ type: 'navigate', path: '/profile' }`, and the menu island renders that
   * value straight into `<a href>`. Left where it is authored, a mounted
   * console offers the operator a link to the HOST's `/profile` — which on
   * almost every operator app is nothing at all, so the row 404s out of the
   * console with nothing logged. Same silence as the `showWhen.section` case
   * above, and the same cause: a navigation value the walk could not see.
   *
   * The walk reads the surrounding action: `path` moves only under a `type:
   * 'navigate'` node, never as a bare key. The two tests below hold that.
   */
  test("moves a navigate action's path onto the base", () => {
    const menu = {
      type: 'dropdown-menu',
      menuItems: [
        { label: 'My account', action: { type: 'navigate', path: '/profile' } },
        { label: 'Duplicate', action: { type: 'navigate', path: '/design-system' } },
      ],
    }
    expect(prefixMountHrefs(menu, '/ops')).toEqual({
      type: 'dropdown-menu',
      menuItems: [
        { label: 'My account', action: { type: 'navigate', path: '/ops/profile' } },
        { label: 'Duplicate', action: { type: 'navigate', path: '/ops/design-system' } },
      ],
    })
  })

  /**
   * The reason `path` cannot simply join the key set, asserted rather than
   * argued — the same discipline the `section` pair above follows.
   *
   * `path` is spelled in at least five unrelated places in `AppSchema`, and
   * unlike `design.spacing.section` several of them hold values that DO begin
   * with `/`, so the leading-slash test rescues nothing:
   *
   *  - `page.path` and `form.path` are ROUTES, matched against the request
   *    AFTER `toMountPath` has stripped the base. Prefix one and the mount
   *    looks up `/profile` against a page declaring `/_admin/profile`: every
   *    console page 404s.
   *  - `agents[].knowledge[].path` and a file action's `path` are storage
   *    locations, not URLs. A mount base in front of one addresses nothing.
   *
   * So what decides the rewrite is the surrounding action, not the key name.
   */
  test('leaves page routes, form routes and storage paths alone', () => {
    const app = {
      pages: [{ name: 'profile', path: '/profile' }],
      forms: [{ name: 'journey', path: '/journey' }],
      agents: [{ name: 'helper', knowledge: [{ path: '/handbook/onboarding.md' }] }],
    }
    expect(prefixMountHrefs(app, '/ops')).toEqual(app)
  })

  /**
   * The console authors two external `navigate` items (the feedback and
   * bug-report links to GitHub). They are targets on another origin, so the
   * same `isMountLocalPath` guard that protects every other key protects them —
   * asserted because the console really ships them, so an over-broad rule would
   * rewrite a live row into `/ops/https:/...`.
   */
  test("leaves a navigate action's external target alone", () => {
    const menu = {
      menuItems: [
        {
          label: 'Report a bug',
          action: { type: 'navigate', path: 'https://github.com/sovrium/sovrium/issues/new' },
        },
      ],
    }
    expect(prefixMountHrefs(menu, '/ops')).toEqual(menu)
  })
})

describe('rewriteConsoleRootHrefs', () => {
  test('is an exact identity on the default mount', () => {
    // `/_admin` is the only base the console is served at, so this identity is
    // what makes the rewrite a no-op on every path the product takes.
    const node = { props: { href: '/_admin/tables', navigate: '/_admin' } }
    expect(rewriteConsoleRootHrefs(node, CONSOLE_ROOT_SENTINEL)).toBe(node)
  })

  test('re-points absolute console links at another base', () => {
    const node = {
      props: { href: '/_admin/tables/contacts', navigate: '/_admin' },
      children: [{ props: { url: '/_admin/users/invitations' } }],
    }
    expect(rewriteConsoleRootHrefs(node, '/ops')).toEqual({
      props: { href: '/ops/tables/contacts', navigate: '/ops' },
      children: [{ props: { url: '/ops/users/invitations' } }],
    })
  })

  test('leaves a link that merely starts with the same letters alone', () => {
    // `/_administration` is not inside `/_admin`; a bare `startsWith` would
    // claim it and silently relocate an operator's own route.
    const node = { props: { href: '/_administration' } }
    expect(rewriteConsoleRootHrefs(node, '/ops')).toEqual(node)
  })

  test('is idempotent for a non-default base', () => {
    const once = rewriteConsoleRootHrefs({ props: { href: '/_admin/tables' } }, '/ops')
    expect(rewriteConsoleRootHrefs(once, '/ops')).toEqual(once)
  })
})

describe('rewriteConsoleRootPath', () => {
  test('moves the console root, its query and its subpaths onto another mount', () => {
    expect(rewriteConsoleRootPath('/_admin', '/ops')).toBe('/ops')
    expect(rewriteConsoleRootPath('/_admin?q=x', '/ops')).toBe('/ops?q=x')
    expect(rewriteConsoleRootPath('/_admin/runs', '/ops')).toBe('/ops/runs')
  })

  test('leaves a path that only shares the prefix untouched', () => {
    expect(rewriteConsoleRootPath('/_administer', '/ops')).toBe('/_administer')
  })
})
