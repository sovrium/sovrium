/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The code of the stub an import writes for a step it cannot translate: the
 * original quoted as comments, above an empty `execute`.
 */

/** Whatever ends a line in JavaScript. */
const LINE_END = /\r\n|[\n\r\u2028\u2029]/

/**
 * Text as comment lines, one per line it holds. A `$env.NAME` in it is written
 * `$env .NAME`: words of the original, not a variable the configuration reads.
 */
const commentLines = (text: string): readonly string[] =>
  text
    .replace(/\$env(?=\.)/g, () => '$env ')
    .split(LINE_END)
    .map((line) => `// ${line}`)

/** Every line of the header and the original, as the comments of a stub `execute`. */
export const codeStub = (header: string, original: string): string =>
  [
    ...commentLines(`TODO: ${header}`),
    '// The original is kept below as comments; it is never run. Rewrite it in TypeScript,',
    '// then switch the automation on.',
    '//',
    ...commentLines(original),
    'async function execute(context: CodeContext) {',
    '  return {}',
    '}',
  ].join('\n')
