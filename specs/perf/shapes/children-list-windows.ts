/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Shape `children-list-windows`: a list drawn from `children`, paged by Load
 * more through a window in the page address (DEC-1821 Amendment 2), each row
 * drawing the project's own tasks through a nested list filtered by the row's id.
 *
 * What it holds is the cost of one window change once the page has loaded: one
 * request (the list's region, drawn by the server), no document load, and on
 * the server the list's rows and its one count plus one batched read for the
 * nested list, the same statements a warm load of the first window runs. The
 * list is public, so no statement is identity.
 */

/** Projects listed, more than two windows of {@link CLW_PAGE_SIZE}. */
export const CLW_PROJECTS = 9

/** Rows per window. */
export const CLW_PAGE_SIZE = 3

/** The page holding the list. */
export const CLW_PATH = '/projects'

/** Its heading. */
export const CLW_TITLE = 'Projects'

/** The two tasks of each project, named after it. */
const TASKS_PER_PROJECT = 2

export const childrenListWindowsApp = {
  name: 'perf-children-list-windows',
  tables: [
    {
      id: 1,
      name: 'projects',
      permissions: { read: 'all' as const },
      fields: [{ id: 1, name: 'name', type: 'single-line-text' as const }],
    },
    {
      id: 2,
      name: 'tasks',
      permissions: { read: 'all' as const },
      fields: [
        { id: 1, name: 'title', type: 'single-line-text' as const },
        { id: 2, name: 'project_id', type: 'integer' as const },
      ],
    },
  ],
  pages: [
    {
      name: 'projects',
      path: CLW_PATH,
      meta: { lang: 'en-US', title: CLW_TITLE, description: 'Projects and their tasks' },
      components: [
        { type: 'text' as const, element: 'h1' as const, content: CLW_TITLE },
        {
          type: 'list' as const,
          props: { id: 'projects' },
          dataSource: {
            table: 'projects',
            sort: [{ field: 'name', direction: 'asc' as const }],
            pagination: { pageSize: CLW_PAGE_SIZE, style: 'loadMore' as const },
          },
          children: [
            {
              type: 'container' as const,
              props: { 'data-testid': 'project-row' },
              children: [
                { type: 'text' as const, element: 'h2' as const, content: '$record.name' },
                {
                  type: 'list' as const,
                  dataSource: {
                    table: 'tasks',
                    sort: [{ field: 'title', direction: 'asc' as const }],
                    filter: [{ field: 'project_id', operator: 'eq' as const, value: '$record.id' }],
                  },
                  children: [
                    {
                      type: 'text' as const,
                      element: 'span' as const,
                      props: { 'data-testid': 'task-title' },
                      content: '$record.title',
                    },
                  ],
                },
              ],
            },
          ],
        },
      ],
    },
  ],
}

/** A project's name, `Project 01` …, so name order is id order. */
const projectName = (id: number): string => `Project ${String(id).padStart(2, '0')}`

/** The projects in name order, each with its tasks. */
export const childrenListWindowsSeed = (): readonly string[] => {
  const ids = Array.from({ length: CLW_PROJECTS }, (_, i) => i + 1)
  const tasks = ids.flatMap((id) =>
    Array.from(
      { length: TASKS_PER_PROJECT },
      (_, t) => `('${projectName(id)} task ${String.fromCharCode(97 + t)}', ${id})`
    )
  )
  return [
    `INSERT INTO projects (id, name) VALUES ${ids.map((id) => `(${id}, '${projectName(id)}')`).join(', ')}`,
    `INSERT INTO tasks (title, project_id) VALUES ${tasks.join(', ')}`,
  ]
}
