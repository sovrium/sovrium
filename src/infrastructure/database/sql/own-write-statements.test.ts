/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { onlySteers, plainlyReads } from './own-write-statements'

/**
 * Every statement shape the abandonment of a request is held against: a plain
 * read may be cancelled, anything else never. A wrong "read" is the dangerous
 * mistake; a wrong "write" only costs a cancel.
 */
describe('which statements plainly read (and may be cancelled)', () => {
  test.each([
    'select * from orders',
    '  SELECT 1',
    '-- a report\nselect count(*) from orders',
    '/* leading */ select 1',
    'with recent as (select * from orders) select * from recent',
    'values (1), (2)',
    'table orders',
    '(select id from a) union (select id from b)',
    'select * from orders for update',
    'select * from orders for no key update',
    'select updated_at from orders',
    'select pg_advisory_xact_lock(42)',
    "select set_config('role', 'reader', true)",
    'select * from orders;',
  ])('%p is a read', (statement) => {
    expect(plainlyReads(statement)).toBe(true)
  })

  test.each([
    'insert into orders (id) values (1)',
    'update orders set paid = true',
    'delete from orders',
    'merge into orders using x on true when matched then do nothing',
    'with moved as (insert into archive select * from orders returning *) select * from moved',
    'with gone as (delete from orders returning id) select count(*) from gone',
    'with x as (select 1 for update) update orders set paid = true',
    'select * into orders_copy from orders',
    "select nextval('orders_id_seq')",
    "select setval('orders_id_seq', 10)",
    "select pg_notify('changes', 'orders')",
    'select pg_advisory_lock(42)',
    'select pg_try_advisory_lock(42)',
    'select pg_advisory_unlock(42)',
    'select pg_advisory_unlock_all()',
    'select lo_unlink(42)',
    'select pg_terminate_backend(42)',
    'select 1; delete from orders',
    'select 1; call archive_orders()',
    'select * from "insert"',
    'call archive_orders()',
    "copy orders from '/tmp/orders.csv'",
    'do $$ begin delete from orders; end $$',
    'truncate orders',
    'lock table orders',
    '/* a /* nested */ comment */ select 1',
    'explain analyze select 1',
    'begin',
    'commit',
  ])('%p is not', (statement) => {
    expect(plainlyReads(statement)).toBe(false)
  })
})

describe('which statements only steer their session or transaction (never a write, never cancelled)', () => {
  test.each([
    'begin',
    'COMMIT',
    'rollback',
    'savepoint sp0',
    'set local statement_timeout = 1000',
    'reset role',
    'listen changes',
    "notify changes, 'orders'",
    'discard temp',
    'explain select * from orders',
  ])('%p steers', (statement) => {
    expect(onlySteers(statement)).toBe(true)
  })

  test.each([
    'explain analyze insert into orders (id) values (1)',
    'explain (analyse) delete from orders',
    'set role reader; delete from orders',
    'select 1',
    'insert into orders (id) values (1)',
  ])('%p does not', (statement) => {
    expect(onlySteers(statement)).toBe(false)
  })
})
