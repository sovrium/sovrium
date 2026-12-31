# Report templates

The shapes of the three reports this skill writes: the `--check` analysis, the success report and the error report. Read from `SKILL.md` § "Maintenance Mode" and § "Report Format".

## Check report (`--check`)

```markdown
## Regression Test Analysis

**File**: specs/app/theme/colors.spec.ts
**@spec tests found**: 15
**Existing @regression test**: Yes (APP-THEME-COLORS-016)

### Status: ⚠️ NEEDS UPDATE

**Missing from regression** (3 specs):
- APP-THEME-COLORS-016: New spec added after regression
- APP-THEME-COLORS-017: New spec added after regression
- APP-THEME-COLORS-018: New spec added after regression

**Outdated steps** (1 spec):
- APP-THEME-COLORS-005: Assertion changed in @spec

**Waiting for GREEN** (not folded, 1 spec):
- APP-THEME-COLORS-019: still `test.fixme`

**Boots**: APP-THEME-COLORS-REGRESSION boots 3 times (review above 9)

**Recommendation**: Run with --update to synchronize
```

### Success Report

```markdown
## Regression Test Generated

**File**: specs/app/theme/colors.spec.ts
**@spec tests**: 15
**Regression ID**: APP-THEME-COLORS-REGRESSION

### Generated Test

```typescript
test(
  'APP-THEME-COLORS-REGRESSION: user can complete full colors workflow',
  { tag: '@regression' },
  async ({ page, startServerWithSchema }) => {
    // 15 steps generated
  }
)
```

### Coverage

| Spec ID | Step Name | Assertions |
|---------|-----------|------------|
| APP-THEME-COLORS-001 | Validate 6-digit hex colors | 3 |
| APP-THEME-COLORS-002 | Validate hex colors with opacity | 2 |
| ... | ... | ... |

### Configuration

**Schema properties merged**: theme.colors (15 colors)
**Page sections merged**: 8 elements
**Fixtures required**: page, startServerWithSchema
```

### Error Report

```markdown
## Regression Test Generation Failed

**File**: specs/app/theme/colors.spec.ts
**Error**: CONFLICTING_SCHEMA_CONFIGS

### Details

The following @spec tests have conflicting schema configurations that cannot be merged:

1. **APP-THEME-COLORS-005** requires: `theme.colors.primary: 'hsl(210, 100%, 50%)'`
2. **APP-THEME-COLORS-011** requires: `theme.colors.primary: '#007bff'`

### Resolution Options

1. **Multi-Server Strategy**: Generate regression with multiple server starts
2. **Exclude Conflicts**: Generate regression excluding conflicting specs
3. **Manual Review**: Review @spec tests for potential consolidation

Run with `--multi-server` to use Strategy 1.
```
