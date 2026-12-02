/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { TYPESET_CSS } from '@/infrastructure/css/generated-css-assets.generated'

/**
 * Typeset: how rendered prose reads — the body of a markdown page, the
 * `content-prose` article, and (in its own lane) a chat answer.
 *
 * Two sheets, kept apart on purpose:
 *
 *  1. **shadcn/ui's `typeset.css`, unchanged.** Vendored byte for byte at
 *     `src/presentation/design/typeset/typeset.css` and embedded through
 *     `generated-css-assets.generated.ts`, which `bun run build:css-assets` refuses to
 *     write unless the copy equals the registry snapshot. It sits in
 *     `@layer components` behind `:where()`, so any utility on an element wins
 *     over it, and it leaves every element carrying a `data-slot` (a component:
 *     a code block frame, a button) to its own styles.
 *  2. **Sovrium's presets, below.** The two presets shadcn's Typeset page shows,
 *     as classes beside `typeset`, and one reset the vendored file cannot carry.
 *
 * Plain CSS, like the code-block and rich-text sheets beside it: Typeset styles
 * markup the author writes (markdown) and never names a utility, so the
 * candidate scan has nothing to find and the rules must be emitted as text.
 */

/**
 * The presets, and the paragraph reset.
 *
 *  - `typeset-docs`: a 15px text with 1.5em between blocks — documentation.
 *  - `typeset-chat`: 1em between blocks and a 1.6 leading — a chat answer,
 *    which reads as a message and not as an article. It also keeps the
 *    bubble's text size at every width, where the vendored sheet sets an
 *    article an eighth larger below 48rem.
 *  - The base layer sizes every `p` for chrome (14px), and the vendored sheet
 *    styles a paragraph's margins but never its size, so a paragraph inside a
 *    Typeset container would read at the chrome size under a 15px preset. Inside
 *    the container it inherits the container's size and line height instead.
 *
 *  - `typeset-docs` also reads the app's type scale: running text takes the
 *    `body` step, the title the `h1` step and a section heading the `h2` step,
 *    size and leading alike, at every width (the vendored sheet's larger phone
 *    text never applies to a declared step). Each read falls back to the
 *    vendored value, so an app that declares no step renders as before.
 *
 * In `@layer components` after the vendored sheet, so a preset's custom
 * properties beat `.typeset`'s defaults on source order at equal specificity,
 * and a utility on the container still beats both. The heading rules leave
 * out what the vendored sheet leaves out (components and `not-typeset` blocks).
 */
const DOCS_HEADING_SCOPE =
  ':not(:where(.not-typeset, [data-not-typeset], .not-typeset *, [data-not-typeset] *, [data-slot], [data-slot] *))'

const TYPESET_PRESETS = `@layer components {
  .typeset-docs {
    --typeset-size: 15px;
    --typeset-flow: 1.5em;
    --typeset-leading: var(--text-body--line-height, 1.75);
    font-size: var(--text-body, calc(var(--typeset-size) * 1.125));
    @media (min-width: 48rem), print {
      font-size: var(--text-body, var(--typeset-size));
    }
  }
  .typeset-docs :where(h1)${DOCS_HEADING_SCOPE} {
    font-size: var(--text-h1, 1.75em);
    line-height: var(--text-h1--line-height, 1.3);
  }
  .typeset-docs :where(h2)${DOCS_HEADING_SCOPE} {
    font-size: var(--text-h2, 1.25em);
    line-height: var(--text-h2--line-height, 1.4);
  }
  .typeset-chat {
    --typeset-flow: 1em;
    --typeset-leading: 1.6;
    font-size: var(--typeset-size);
  }
  .typeset :where(p) {
    font-size: inherit;
    line-height: inherit;
  }
}`

/**
 * The Typeset stylesheet: the vendored sheet, then the presets. Emitted only
 * for an app that sets prose (see `appSetsTypeset`); every other app's
 * stylesheet is byte-identical to what it was before Typeset existed.
 */
export const generateTypesetStyles = (): string => `${TYPESET_CSS}\n${TYPESET_PRESETS}`
