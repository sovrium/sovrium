/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * An element with its attributes and its content, for the parts the client
 * runtime draws without React. An attribute left `undefined` is not set; text
 * is appended as text, never read as markup.
 */
export const makeElement = <K extends keyof HTMLElementTagNameMap>(
  tag: K,
  attributes: Readonly<Record<string, string | undefined>>,
  ...content: readonly (string | Node)[]
): HTMLElementTagNameMap[K] => {
  const element = document.createElement(tag)
  Object.entries(attributes).forEach(([name, value]) => {
    if (value !== undefined) element.setAttribute(name, value)
  })
  element.append(...content)
  return element
}
