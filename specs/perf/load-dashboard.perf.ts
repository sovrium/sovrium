/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { LOAD_SERVER_ENV, gotoSettled, measureHeavyPage } from './_load-measure'
import { loadShape, settleStatistics } from './_load-run'
import { recordKpiTruth, scalar } from './_load-truth'
import { measureReturnVisits } from './_perf-scenarios'
import { NAV_PAGES, workspaceApp, workspaceSeed } from './shapes/load-workspace'

/**
 * Load shape `load-dashboard`: one page holding 8 KPIs, 4 charts, 3 grids and
 * a list over the large tables, its drawn KPI figures checked against the
 * database; navigation between two heavy pages a sidebar joins; then the same
 * dashboard over a workspace whose project table carries the field types real
 * apps carry (a person, a creator, a file, a button), cold and
 * warm, to see whether the read cache still keeps it. Report-only.
 */
loadShape('load-dashboard', {}, async ({ fixtures, record, scale, dialect }) => {
  const { page, createAuthenticatedAdmin, executeQuery, startServerWithSchema } = fixtures
  await createAuthenticatedAdmin()
  await measureHeavyPage(page, '/dashboard', 'dashboard', record)

  // The figures the dashboard drew, beside what the tables hold.
  const q = (sql: string) => () => scalar(executeQuery, sql)
  await gotoSettled(page, '/dashboard')
  await recordKpiTruth(
    page,
    'dashboard-truth',
    {
      Projects: q('SELECT COUNT(*) AS n FROM projects'),
      'Active projects': q("SELECT COUNT(*) AS n FROM projects WHERE status = 'active'"),
      Budget: q('SELECT SUM(budget) AS n FROM projects'),
      'Average budget': q('SELECT AVG(budget) AS n FROM projects'),
      Requests: q('SELECT COUNT(*) AS n FROM requests'),
      'Hours logged': q('SELECT SUM(hours) AS n FROM requests'),
      'Line amount': q('SELECT SUM(amount) AS n FROM request_lines'),
      Companies: q('SELECT COUNT(*) AS n FROM companies'),
    },
    record
  )

  try {
    await measureReturnVisits(
      page,
      {
        home: { path: NAV_PAGES[0].path, title: NAV_PAGES[0].title },
        away: { link: NAV_PAGES[1].title, title: NAV_PAGES[1].title },
        homeLink: NAV_PAGES[0].title,
      },
      record
    )
  } catch (error) {
    record('navigation', 'error', 1)
    console.log(`perf navigation: ${String(error).slice(0, 400)}`)
  }

  // The same pages over the fields real apps carry.
  try {
    await startServerWithSchema(workspaceApp({ realFields: true }), {
      databaseEngine: dialect,
      freshDatabase: true,
      env: LOAD_SERVER_ENV,
      serverStartMaxAttempts: 1200,
    })
    for (const statement of workspaceSeed(scale)) await executeQuery(statement)
    await settleStatistics(executeQuery, dialect, record, 'real-fields')
  } catch (error) {
    record('real-fields', 'boot-error', 1)
    console.log(`perf real-fields boot: ${String(error).slice(0, 400)}`)
    return
  }
  await createAuthenticatedAdmin()
  await measureHeavyPage(page, '/dashboard', 'dashboard-real-fields', record)
  await measureHeavyPage(page, '/projects', 'projects-list-real-fields', record)
})
