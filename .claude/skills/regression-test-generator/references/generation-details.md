# Generation details

Read from `SKILL.md` § "Generation Phase" when writing the steps: how a step is named, which assertions a step keeps, how fixtures and page configs merge, and how the regression id is derived.

**Contents:** Step Naming Convention · Assertion Strategy · Fixture Consolidation · Page Configuration Merging · Output Format · Generated Regression Test · Spec ID Generation for Regression

### Step Naming Convention

Format: `'{SPEC-ID}: {ShortDescription}'`

**Transformation Rules**:
- Remove "should" from description
- Capitalize first letter
- Shorten to ~50 characters max
- Use imperative form

**Examples**:
| @spec Description | Step Name |
|-------------------|-----------|
| `should validate 6-digit hex colors at build time` | `Validate 6-digit hex colors` |
| `should render button with primary background color` | `Render button with primary background` |
| `should create visual hierarchy through tonal variation` | `Create visual hierarchy through tone` |

### Assertion Strategy

**Include in regression** (Essential assertions):
- ✅ Core functionality verification
- ✅ CSS compilation success
- ✅ Element visibility checks
- ✅ Basic computed style checks

**Exclude from regression** (Keep in @spec only):
- ❌ Snapshot assertions (`toHaveScreenshot`, `toMatchAriaSnapshot`) — banned outright, see [`special-cases.md`](special-cases.md) § "Snapshots"
- ❌ Exhaustive style property checks
- ❌ Edge case validations
- ❌ Duplicate/redundant assertions

**Rationale**: Regression tests validate workflow integration, not exhaustive criteria. Keep @spec tests for complete acceptance criteria.

### Fixture Consolidation

Determine minimal fixture set:

```typescript
// Analyze all specs
const allFixtures = new Set<string>()
specs.forEach(spec => spec.fixtures.forEach(f => allFixtures.add(f)))

// Common fixture combinations:
// - { page, startServerWithSchema } - UI tests
// - { page, startServerWithSchema, executeQuery } - DB tests
// - { page, startServerWithSchema, signUp, signIn } - Auth tests
```

### Page Configuration Merging

Merge `pages` configurations intelligently:

```typescript
// Input: Multiple specs with different page configs
const spec1 = { pages: [{ sections: [{ type: 'div', props: { 'data-testid': 'a' } }] }] }
const spec2 = { pages: [{ sections: [{ type: 'button', props: { 'data-testid': 'b' } }] }] }

// Output: Merged page with all sections
const merged = {
  pages: [{
    name: 'home',
    path: '/',
    meta: { lang: 'en-US', title: 'Test', description: 'Test page' },
    sections: [
      { type: 'div', props: { 'data-testid': 'a' } },
      { type: 'button', props: { 'data-testid': 'b' } },
      // ... all sections needed by all specs
    ]
  }]
}
```

## Output Format

### Generated Regression Test

```typescript
// At the end of the spec file, after all @spec tests

// ============================================================================
// REGRESSION TEST (@regression)
// ONE OPTIMIZED test verifying components work together efficiently
// Generated from {N} @spec tests - covers: {brief list}
// ============================================================================

test(
  '{PREFIX}-{FEATURE}-REGRESSION: user can complete full {feature} workflow',
  { tag: '@regression' },
  async ({ page, startServerWithSchema }) => {
    await test.step('Setup: Start server with comprehensive configuration', async () => {
      await startServerWithSchema({
        // Comprehensive merged configuration
      })
    })

    await test.step('{SPEC-001}: {Description}', async () => {
      // Actions and essential assertions
    })

    await test.step('{SPEC-002}: {Description}', async () => {
      // Actions and essential assertions
    })

    // ... continue for all @spec tests
  }
)
```

### Spec ID Generation for Regression

The regression test spec ID follows the pattern:
`{PREFIX}-{FEATURE}-REGRESSION`

**Examples**:
| @spec Pattern | Regression ID |
|---------------|---------------|
| `APP-THEME-COLORS-001` to `015` | `APP-THEME-COLORS-REGRESSION` |
| `API-AUTH-SIGN-UP-001` to `010` | `API-AUTH-SIGN-UP-REGRESSION` |
| `MIG-CHECKSUM-001` to `005` | `MIG-CHECKSUM-REGRESSION` |

The regression ID is derived from the common prefix of all @spec IDs, replacing the number with `REGRESSION`.
