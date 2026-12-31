/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The console's held COPIES of library blocks, which `Console Block Parity`
 * (`scripts/drift/check-console-block-parity.ts`, gate 10 of the shadcn parity
 * migration) holds to the block they were installed from. Data only, on the
 * model of Chart Palette Drift's `PALETTE_COPIES`.
 *
 * The console installs library blocks, never imports them:
 * `src/admin/config/**` may not import `src/library/**`, so a page carries a
 * literal copy of the block's tree with its bindings filled in. Each copy is
 * registered here in the `chore(quality):` that follows its `feat(admin):`
 * install:
 *
 *   - `file`         — the console file holding the copy;
 *   - `exportName`   — the `const` the copy is (an object literal; anything
 *                      else throws, because a copy the reader cannot read is
 *                      a copy nobody compared);
 *   - `block`        — the library slug (`block/<slug>`);
 *   - `version`      — the Sovrium version it was installed at;
 *   - `params`       — optional: the parameters the copy was installed with,
 *                      as `library add` recorded them on the copy's
 *                      `# sovrium-library-params:` line (resolved values,
 *                      `defaultFromConfig` included). With it, the block is
 *                      built with each declared `default` overlaid by these;
 *                      without it, with `{}` and NO default applied — so a
 *                      parametrised copy must carry its row's `params`, or
 *                      the param-dependent structure is never built;
 *   - `copyAt`       — optional: where the copy sits INSIDE the registered
 *                      export, as a dotted path (`children.2`; no wildcards),
 *                      when the export is a template that holds more than the
 *                      copy. A path that does not resolve THROWS. The export
 *                      may also be a default import of a sibling `.json`
 *                      template, which the gate reads from that file;
 *   - `at`           — optional: for a copy of PART of a block (one section
 *                      card of `dashboard-01`), the dotted path to that part
 *                      in the block's build (`children.1.children.0`; no
 *                      wildcards). The copy is compared with, and hashed
 *                      over, that subtree, and `bindingPaths` are relative to
 *                      it. A path that does not resolve THROWS. Several rows
 *                      may share one block and one `at`;
 *   - `hash`         — the first 12 hex of sha256 over the block's MASKED
 *                      build at that version (at `params` when set, and of the
 *                      `at` subtree when set); it also sits in the copy's
 *                      marker line `// sovrium-library: block/<slug>@<version>#<hash>`;
 *   - `bindingPaths` — the paths taken out of the structural compare on both
 *                      sides: data sources, labels and `$t` keys, routes,
 *                      ids, test ids. A path ending on a KEY drops that key
 *                      (it may exist on one side only); a path ending on an
 *                      array INDEX masks the element (length still compares).
 *                      `*` matches every array index or key.
 *
 * NEVER EMPTY: the gate's floor is "≥ 1 copy, else throw" — an empty registry
 * would hold nothing and pass.
 */

export interface ConsoleBlockCopy {
  readonly file: string
  readonly exportName: string
  readonly block: string
  readonly version: string
  readonly hash: string
  readonly bindingPaths: readonly string[]
  readonly params?: Readonly<Record<string, string>>
  readonly at?: string
  readonly copyAt?: string
}

export const CONSOLE_BLOCK_COPIES: readonly ConsoleBlockCopy[] = [
  {
    file: 'src/admin/config/components/console-shell-frame.ts',
    exportName: 'consoleShellFrame',
    block: 'console-shell',
    version: '0.37.0',
    hash: 'ece95039b156',
    bindingPaths: [
      'name',
      'children.0.drawer.label',
      'children.0.props',
      'children.0.groups',
      'children.0.trigger.label',
      'children.0.header.0.children.2.content',
      'children.0.header.0.children.1.children.0.children.*.content',
      'children.0.header.0.children.1.children.0.children.1.props.data-testid',
      'children.0.header.0.children.1.children.0.children.1.props.className',
      'children.0.header.0.children.1.children.0.children.1.visibility',
      'children.0.header.0.children.1.children.1.content',
      'children.0.header.0.children.1.children.1.props.data-testid',
      'children.0.footer.0.triggerLabel',
      'children.0.footer.0.menuItems',
      'children.0.footer.0.props.data-testid',
      'children.0.footer.0.children.0.label',
      'children.0.footer.0.children.0.initials',
      'children.0.footer.0.children.0.src',
      'children.0.footer.0.children.0.props',
      'children.0.footer.0.children.1.children.0.children.0.content',
      'children.0.footer.0.children.1.children.0.children.0.session',
      'children.0.footer.0.children.1.children.0.children.0.props.data-testid',
      'children.0.footer.0.children.1.children.1.content',
      'children.0.footer.0.children.1.children.1.session',
      'children.0.footer.0.children.1.children.1.props.data-testid',
      'children.1.props.id',
      'children.1.props.data-admin-content',
      'children.1.children.0.props.data-testid',
      'children.1.children.0.children.0.breadcrumbItems',
      'children.1.children.0.children.0.derive',
      'children.1.children.0.children.0.home',
      'children.1.children.0.children.0.props.data-testid',
      'children.1.children.0.children.1.props.data-testid',
      'children.1.children.0.children.1.children.0.props.aria-label',
      'children.1.children.0.children.1.children.0.children.1.content',
      'children.1.children.0.children.1.children.1.props.data-testid',
      'children.1.children.0.children.1.children.2.props.data-testid',
      'children.1.children.0.children.1.children.3.props',
      'children.1.children.1',
      'children.1.children.0.children',
    ],
    params: {
      roleLabel: '$session.roleLabel',
      readOnlyRoleLabel: '$session.roleLabel',
      readOnlyNotice: '$t:admin.shell.readOnly',
      readOnlyShortNotice: '$t:admin.shell.readOnlyShort',
      showMenuLabel: 'true',
    },
  },
  {
    file: 'src/admin/config/components/console-shell-palette.ts',
    exportName: 'consoleShellPalette',
    block: 'command',
    version: '0.37.0',
    hash: '11d80c9163ba',
    bindingPaths: ['name', 'groups', 'search'],
  },
  {
    file: 'src/admin/config/components/console-login.ts',
    exportName: 'consoleLogin',
    block: 'login-03',
    version: '0.37.0',
    hash: '2d692db279be',
    bindingPaths: [
      'name',
      'props.data-admin-base-path',
      'children.0.children.0.children.0',
      'children.0.children.1.children.0.children.0.content',
      'children.0.children.1.children.0.children.1',
      'children.0.children.1.children.1.children.0.children',
      'children.0.children.1.children.0.children.2.props.data-testid',
      'render',
    ],
    params: { statusLine: '$t:admin.login.sessionEnded' },
  },
  {
    file: 'src/admin/config/components/console-password-card.ts',
    exportName: 'consolePasswordCard',
    block: 'login-03',
    version: '0.37.0',
    hash: '599c3676dc57',
    bindingPaths: [
      'name',
      'props.data-admin-base-path',
      'children.0.children.0.children.0',
      'children.0.children.1.children.0.children.*.content',
      'children.0.children.1.children.1.children.0.children',
      'render',
      'inputs',
    ],
  },
  {
    file: 'src/admin/config/components/console-password-card.ts',
    exportName: 'consolePasswordCard',
    block: 'login-03',
    version: '0.37.0',
    hash: '599c3676dc57',
    bindingPaths: [
      'name',
      'props.data-admin-base-path',
      'children.0.children.0.children.0',
      'children.0.children.1.children.0.children.*.content',
      'children.0.children.1.children.1.children.0.children',
      'render',
      'inputs',
    ],
  },
  {
    file: 'src/admin/config/components/console-dashboard-content.ts',
    exportName: 'consoleDashboardContent',
    block: 'dashboard-01',
    version: '0.37.0',
    at: 'children.1.children.1',
    hash: '2ccf14395ad7',
    bindingPaths: ['children', 'name', 'render'],
  },
  {
    file: 'src/admin/config/components/console-dashboard-content.ts',
    exportName: 'consoleDashboardContent',
    copyAt: 'children.2',
    block: 'dashboard-01',
    version: '0.37.0',
    at: 'children.1.children.1.children.0',
    hash: '296fe4c850d3',
    bindingPaths: [
      'children',
      'props.data-testid',
      'props.className',
      'props.role',
      'props.aria-label',
    ],
  },
  {
    file: 'src/admin/config/components/console-section-card.ts',
    exportName: 'consoleSectionCard',
    block: 'dashboard-01',
    version: '0.37.0',
    at: 'children.1.children.1.children.0.children.0',
    hash: '884b86d77032',
    bindingPaths: [
      'props',
      'footer',
      'children.0.label',
      'children.0.dataSource',
      'children.0.kpiAggregate',
      'children.0.kpiFormat',
      'children.0.description',
      'children.0.thresholds',
      'name',
      'render',
      'inputs',
    ],
  },
  {
    file: 'src/admin/config/components/console-grid.ts',
    exportName: 'consoleGrid',
    block: 'row-actions',
    version: '0.37.0',
    at: 'children.0.children.0',
    hash: 'fe05ef53d438',
    bindingPaths: [
      'props',
      'classes',
      'responsive',
      'visibility',
      'i18n',
      'dataSource',
      'autoSave',
      'search',
      'tableHeaders',
      'tableRows',
      'caption',
      'tableColumns',
      'columns',
      'columnsFrom',
      'selection',
      'pagination',
      'summary',
      'toolbar',
      'readOnly',
      'bulkActions',
      'rowHeight',
      'layout',
      'striped',
      'bordered',
      'rowColorField',
      'emptyMessage',
      'emptyDescription',
      'countLabel',
      'noMatchMessage',
      'showRowNumbers',
      'onRowClick',
      'phoneLayout',
      'rowExpand',
      'id',
      'name',
      'render',
      'inputs',
      'viewOptions',
    ],
  },
  {
    file: 'src/admin/config/components/console-record-sheet.ts',
    exportName: 'consoleRecordSheet',
    block: 'record-sheet',
    version: '0.37.0',
    at: 'children.0.children.1',
    hash: 'd970a65eef96',
    bindingPaths: [
      'name',
      'id',
      'props',
      'dataSource',
      'canEdit',
      'recordFields',
      'related',
      'actions',
      'render',
      'inputs',
    ],
  },
  {
    file: 'src/admin/config/components/console-records-toolbar.ts',
    exportName: 'consoleRecordsToolbar',
    block: 'data-table-toolbar',
    version: '0.38.0',
    params: {
      table: '$param.table',
      channel: 'records-filter',
      facetField: '',
      newSheet: 'record-detail-drawer',
      hideExportWhenEmpty: 'true',
      moreLabel: '$t:admin.common.more',
    },
    hash: '7c10b3ff4dfc',
    bindingPaths: [
      'name',
      'props.aria-label',
      'children.0.placeholder',
      'children.0.props.aria-label',
      'children.2.children.0.menuItems.*.label',
      'children.2.children.0.menuItems.*.action.bindTo',
      'children.2.children.0.menuItems.*.action.sharedFilter',
      'children.2.children.*.label',
      'children.2.children.*.visibility',
      'render',
    ],
  },
  {
    file: 'src/admin/config/components/console-toolbar-search.ts',
    exportName: 'consoleToolbarSearch',
    block: 'data-table-toolbar',
    version: '0.38.0',
    at: 'children.0',
    hash: '5e43986315ab',
    bindingPaths: ['placeholder', 'props.aria-label', 'publishes', 'name', 'render', 'inputs'],
  },
  {
    file: 'src/admin/config/components/console-ledger.ts',
    exportName: 'consoleLedger',
    block: 'data-table',
    version: '0.37.0',
    at: 'children.0.children.1',
    hash: '9cec907aa829',
    bindingPaths: [
      'props',
      'dataSource',
      'columns',
      'toolbar',
      'selection',
      'bulkActions',
      'pagination',
      'emptyMessage',
      'noMatchMessage',
      'name',
      'render',
      'inputs',
    ],
  },
  {
    file: 'src/admin/config/components/console-facts-card.ts',
    exportName: 'consoleFactsCard',
    block: 'dl-rows',
    version: '0.37.0',
    at: 'children.0',
    hash: 'ef5803964308',
    bindingPaths: [
      'props.data-testid',
      'children.0.children.*.content',
      'children.0.children.1.props.data-testid',
      'children.1',
      'name',
      'render',
      'inputs',
      'children',
    ],
  },
  {
    file: 'src/admin/config/components/console-page-header.ts',
    exportName: 'consolePageHeader',
    block: 'page-header',
    version: '0.42.0',
    params: { description: '' },
    hash: '262c5d9a1b99',
    bindingPaths: [
      'name',
      'props.data-design-kit-type',
      'children.0.content',
      'children.0.props.data-design-kit-type',
      'render',
      'inputs',
    ],
  },
  {
    file: 'src/admin/config/components/console-tabs.ts',
    exportName: 'consoleTabs',
    block: 'tabs-line',
    version: '0.37.0',
    hash: '6c84372866d0',
    bindingPaths: [
      'name',
      'defaultTab',
      'props',
      'panels',
      'children',
      'layout',
      'render',
      'inputs',
    ],
  },
]
