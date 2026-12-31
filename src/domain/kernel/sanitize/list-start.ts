/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The `<ol>` transform of the rich-text sanitizer: `start` says where a
 * numbered list opens, and is kept only as a whole number of at most nine
 * digits, so it can carry no address, script or style whatever was written.
 */
export const listStartOnly = (
  tagName: string,
  attribs: Readonly<Record<string, string>>
): { readonly tagName: string; readonly attribs: Record<string, string> } => {
  const { start, ...rest } = attribs
  return {
    tagName,
    attribs: start !== undefined && /^\d{1,9}$/.test(start) ? { ...rest, start } : rest,
  }
}
