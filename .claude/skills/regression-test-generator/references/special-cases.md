# Special cases and validation rules

Read from `SKILL.md` before generating when the file has snapshots, database setup, authentication, stubbed requests or bare-navigation WHEN sections, and for the pre- and post-generation checks.

### Snapshots

Snapshot baselines are LIVE, per surface, behind a gate — the contract is
`.claude/rules/e2e-snapshots.md`. A `toHaveScreenshot` or `toMatchAriaSnapshot`
lives only in a surface's baselines file (`baselines.spec.ts` /
`*-baselines.spec.ts`), whose `test.describe` calls `requireSnapshotGate()` as
its first statement, so its tests are skipped unless `SOVRIUM_SNAPSHOTS=1`.

**In a baselines file**: the regression is where the baselines are minted —
the regenerator (`update-snapshots.yml`, Linux only) runs `@regression` tests
only. So carry every snapshot over: pixels belong to the regression alone, and
every ARIA name a `@spec` asserts must be re-asserted in a regression step, or
that baseline is never minted. Keep the `settleForSnapshot(page)` call before
each capture.

**In any other spec file** (the functional ones): emit no snapshot. If one
turns up in a `@spec` there, drop it rather than carrying it over, and use a
role or `data-testid` locator assertion for the structural "did it render"
check:

```typescript
// Structural check, in place of a snapshot
await expect(page.getByRole('table')).toBeVisible()
```

### Database-Dependent Tests

**Rule**: Include database setup in regression if any @spec uses it

```typescript
// If any @spec uses executeQuery
await test.step('Setup: Initialize database', async () => {
  await executeQuery('DELETE FROM records WHERE table_id = ...')
})
```

### Authentication-Required Tests

**Rule**: Include auth setup if any @spec requires authentication

```typescript
// If any @spec uses signUp/signIn
await test.step('Setup: Authenticate test user', async () => {
  await signUp({ email: 'test@example.com', password: 'Test123!' })
  await signIn({ email: 'test@example.com', password: 'Test123!' })
})
```

### Empty WHEN Sections

Some @spec tests have minimal WHEN sections (just navigation):

```typescript
// @spec test
// WHEN: user navigates to homepage
await page.goto('/')

// In regression: Combine with assertions in step
await test.step('APP-X-001: Verify homepage renders', async () => {
  await page.goto('/')
  await expect(page.locator('h1')).toBeVisible()
})
```

### Stubbed Requests

**Rule**: a `page.route` handler registered in one step stays active for every later step

End the step with `page.unroute` and the same pattern. Otherwise a later step reads the earlier
step's stub, and fails, or passes, for the wrong reason.

```typescript
await test.step('APP-X-004: Verify the refusal is shown', async () => {
  await page.route('**/api/tables/orders/records*', refuse)
  // … act and assert
  await page.unroute('**/api/tables/orders/records*')
})
```

## Validation Rules

### Pre-Generation Validation

1. **File exists**: Path resolves to a .spec.ts file
2. **Has @spec tests**: At least one `{ tag: '@spec' }` test found
3. **Spec ID format**: All specs follow `PREFIX-FEATURE-NNN` pattern
4. **GIVEN-WHEN-THEN**: All specs have identifiable sections
5. **No syntax errors**: File parses without TypeScript errors

### Post-Generation Validation

1. **TypeScript valid**: Generated test compiles without errors
2. **All specs covered**: Each @spec has a corresponding step
3. **Assertions present**: Each step has at least one assertion
4. **Fixtures resolved**: All used fixtures are in test signature
5. **No duplicates**: No duplicate steps or spec IDs
