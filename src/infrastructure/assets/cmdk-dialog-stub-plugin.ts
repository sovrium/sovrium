/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import type { BunPlugin } from 'bun'

/** The namespace the stub module is loaded from: never a file on disk. */
const STUB_NAMESPACE = 'sovrium-cmdk-dialog-stub'

/**
 * What cmdk's `Command.Dialog` renders when someone draws it in an island: a
 * plain refusal naming the component to use instead. Nothing in Sovrium draws
 * it, so no visitor ever reaches this line.
 */
const STUB_SOURCE = [
  'const refuse = () => {',
  '  throw new Error(',
  `    "cmdk's Command.Dialog is not in the island bundle: draw the palette's overlay with ` +
    `CommandDialog from parts/command-primitives (a Base UI dialog)."`,
  '  )',
  '}',
  'export const Root = refuse',
  'export const Portal = refuse',
  'export const Overlay = refuse',
  'export const Content = refuse',
].join('\n')

/**
 * True when the importer is cmdk itself, read from its path in `node_modules`.
 *
 * @param importer - The absolute path of the module that imports the dialog.
 * @returns Whether that module belongs to the `cmdk` package.
 */
export const isCmdkImporter = (importer: string): boolean =>
  /[\\/]node_modules[\\/]cmdk[\\/]/.test(importer)

/**
 * Bun.build plugin that drops cmdk's Radix dialog stack from the island bundle.
 *
 * cmdk 1.1 builds its exported `Command` object with
 * `Object.assign(Root, { …, Dialog })`, and its `Command.Dialog` is a Radix
 * dialog (`import * as Dialog from '@radix-ui/react-dialog'`). A bundler keeps
 * an `Object.assign` call, so every island that draws the command menu shipped
 * that whole stack: the Radix dialog, dismissable layer, focus scope, portal,
 * presence, `react-remove-scroll` and `aria-hidden`, about 45 KB of minified
 * code. Sovrium never draws `Command.Dialog`: the palette's overlay is its own
 * Base UI dialog (`CommandDialog` in `islands/parts/command-primitives.tsx`),
 * and two dialog stacks on one page would fight over focus and scroll locking.
 *
 * The plugin resolves `@radix-ui/react-dialog`, when cmdk imports it, to a
 * four-export stub whose components refuse to render. Everything a visitor
 * sees is unchanged: the menu, its input, list, groups and items come from
 * cmdk's root, which never touches the dialog. Any other importer of the
 * package resolves normally.
 *
 * Applied wherever the island bundle is built, through
 * `codemirror-dedupe-plugin.ts`, the plugin every island build path already
 * passes to `Bun.build`.
 */
export const cmdkDialogStubPlugin: BunPlugin = {
  name: 'cmdk-dialog-stub',
  setup(build) {
    build.onResolve({ filter: /^@radix-ui\/react-dialog$/ }, (args) =>
      isCmdkImporter(args.importer)
        ? { path: 'react-dialog', namespace: STUB_NAMESPACE }
        : undefined
    )
    build.onLoad({ filter: /.*/, namespace: STUB_NAMESPACE }, () => ({
      contents: STUB_SOURCE,
      loader: 'js',
    }))
  },
}
