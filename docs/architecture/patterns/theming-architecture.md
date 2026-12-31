# Theming Architecture Pattern

## Overview

Sovrium's theming system implements a **Domain-Driven CSS Compilation Pattern** that bridges functional domain models with Tailwind CSS v4's `@theme` directive. This pattern ensures type-safe, configuration-driven styling while maintaining strict layer-based architecture boundaries.

**Key Characteristics**:

- **Domain Layer**: Theme models define design tokens as pure data structures (Effect Schema)
- **Infrastructure Layer**: CSS compiler transforms domain models into Tailwind CSS at runtime
- **Zero Variable Substitution**: No `$theme.spacing` in className props - direct Tailwind utilities only
- **Immutable Compilation**: Functional CSS generation with in-memory caching via Effect.Ref

---

## Why This Pattern Exists

### Problem Statement

Traditional theme systems suffer from:

1. **Runtime variable substitution complexity** - Parsing `className="p-$theme.spacing"` requires complex AST transformations
2. **Type safety gaps** - String-based theme references (`$theme.colors.primary`) lack compile-time validation
3. **Architecture violations** - Direct coupling between presentation layer and theme infrastructure
4. **Performance overhead** - Per-component theme lookups slow down rendering

### Solution: Domain-Driven CSS Compilation

Sovrium's approach solves these problems by:

1. **Pure Domain Models** (Domain Layer)
   - Theme configuration defined as immutable Effect Schemas
   - No coupling to CSS generation logic (pure data)
   - Enforces semantic naming and validation rules

2. **Compile-Time CSS Generation** (Infrastructure Layer)
   - Transforms domain theme models into Tailwind `@theme` CSS once at server startup
   - Generates CSS variables (`--color-primary`, `--spacing-section`) accessible via Tailwind utilities
   - Caches compiled CSS in memory (Effect.Ref) for zero-cost subsequent requests

3. **Direct Tailwind Utilities** (Presentation Layer)
   - Components use standard Tailwind classes: `className="bg-primary p-section"`
   - No variable substitution - Tailwind resolves `bg-primary` to `var(--color-primary)`
   - Type-safe via TypeScript and ESLint (standard Tailwind validation)

---

## Architecture Layers Integration

```
┌─────────────────────────────────────────────────────────────────┐
│ PRESENTATION LAYER (UI Components)                              │
│  - React components use Tailwind utilities: "bg-primary"        │
│  - NO theme variable substitution ($theme.x)                    │
│  - Tailwind CSS resolves utilities to CSS variables             │
├─────────────────────────────────────────────────────────────────┤
│ APPLICATION LAYER (Use Cases)                                   │
│  - compileCSS use case orchestrates CSS generation              │
│  - Reads App domain model, triggers infrastructure compiler     │
├─────────────────────────────────────────────────────────────────┤
│ DOMAIN LAYER (Theme Models) - PURE                              │
│  ✅ Theme schema (Effect Schema with validation)                │
│  ✅ Design tokens: colors, fonts, spacing, animations, etc.     │
│  ✅ Zero dependencies on infrastructure or presentation         │
├─────────────────────────────────────────────────────────────────┤
│ INFRASTRUCTURE LAYER (CSS Compiler)                             │
│  - compileCSS(): Transforms domain Theme → Tailwind @theme CSS  │
│  - In-memory cache (Effect.Ref) for compiled CSS                │
│  - PostCSS + Tailwind v4 plugin for CSS processing              │
└─────────────────────────────────────────────────────────────────┘
```

### Dependency Flow (Enforced by ESLint boundaries)

```
Presentation (Tailwind utilities) → Application (compileCSS) → Domain (Theme) ← Infrastructure (CSS Compiler)
```

**Critical Rule**: Domain layer theme models depend on NOTHING. Infrastructure reads domain models but never modifies them.

---

## Implementation Details

### 1. Domain Layer: Theme Models

**Location**: `src/domain/models/app/design/`

**Why in Domain Layer**:

- Theme configuration represents **business domain knowledge** (brand identity, design system)
- Pure data structures with validation rules (no side effects)
- Shared across all layers (presentation needs theme, infrastructure compiles it)
- Follows "Domain is the truth" principle - theme is a core domain concept

**Structure**:

```typescript
// src/domain/models/app/theme.ts
export const ThemeSchema = Schema.Struct({
  colors: Schema.optional(ColorsConfigSchema), // Visual identity
  fonts: Schema.optional(FontsConfigSchema), // Typography
  spacing: Schema.optional(SpacingConfigSchema), // Layout rhythm
  animations: Schema.optional(AnimationsConfigSchema), // Motion design
  breakpoints: Schema.optional(BreakpointsConfigSchema), // Responsive
  shadows: Schema.optional(ShadowsConfigSchema), // Elevation
  borderRadius: Schema.optional(BorderRadiusConfigSchema), // Corners
})
```

**Key Design Decisions**:

1. **All properties optional** - Supports minimal themes (colors-only) or comprehensive design systems (all 7 categories)
2. **Effect Schema validation** - Ensures semantic naming, valid CSS values, progressive scales
3. **Immutable by design** - `readonly` enforced via ESLint `functional/prefer-immutable-types`

**Example Theme Configuration**:

```typescript
const theme: Theme = {
  colors: {
    primary: '#007bff',
    'primary-hover': '#0056b3',
    text: '#212529',
  },
  spacing: {
    section: '4rem',
    gap: '1rem',
  },
  fonts: {
    body: {
      family: 'Inter',
      fallback: 'sans-serif',
    },
  },
}
```

### 2. Infrastructure Layer: CSS Compiler

**Location**: `src/infrastructure/css/compiler.ts`

**Why in Infrastructure Layer**:

- Performs I/O (PostCSS processing, file system access for Tailwind config)
- External dependency on Tailwind CSS plugin
- Side effects (CSS compilation, caching)
- NOT pure business logic (domain concern)

**Core Function**:

```typescript
export const compileCSS = (app?: App): Effect.Effect<CompiledCSS, CSSCompilationError>
```

**Process Flow**:

1. **Extract Theme**: Read `app.design` from domain model
2. **Generate @theme CSS**: Transform theme tokens into Tailwind v4 `@theme` directive
   ```css
   @theme {
     --color-primary: #007bff;
     --spacing-section: 4rem;
     --font-body: Inter, sans-serif;
   }
   ```
3. **PostCSS Processing**: Run Tailwind CSS plugin to expand utilities
4. **Cache Result**: Store compiled CSS in Effect.Ref (in-memory cache)

**Caching Strategy**:

```typescript
// Functional cache using Effect.Ref (immutable state management)
const cssCache = Ref.unsafeMake<Map<string, CompiledCSS>>(new Map())

// Cache key: JSON hash of theme (same theme = same CSS)
function getThemeCacheKey(theme?: Theme): string {
  return JSON.stringify(theme || {})
}
```

**Why In-Memory Cache**:

- CSS compilation is expensive (~100-300ms for full Tailwind build)
- Theme changes are rare (design system updates, not per-request)
- Functional state management via Effect.Ref (no mutations)
- Cache invalidation: New theme hash = new cache entry

### 3. Presentation Layer: Tailwind Utilities

**Why No Variable Substitution**:

**❌ Rejected Approach** (Variable Substitution):

```typescript
// This was REMOVED - complexity without benefits
<div className="p-$theme.spacing bg-$theme.colors.primary" />
```

**Problems**:

1. Requires runtime AST parsing of className strings
2. No TypeScript autocomplete for theme paths
3. Hard to validate (ESLint can't check `$theme.spacing` exists)
4. Performance overhead (parse every className prop)

**✅ Current Approach** (Direct Tailwind Utilities):

```typescript
// Clean, type-safe, performant
<div className="p-section bg-primary" />
```

**Benefits**:

1. **Standard Tailwind** - No custom syntax to learn
2. **TypeScript autocomplete** - IDE suggests `bg-primary` from generated CSS
3. **ESLint validation** - Tailwind ESLint plugin validates utilities exist
4. **Zero runtime cost** - Tailwind resolves `bg-primary` to `var(--color-primary)` at build time

**How It Works**:

```css
/* Generated by CSS Compiler */
@theme {
  --color-primary: #007bff;
  --spacing-section: 4rem;
}

/* Tailwind expands utilities */
.bg-primary {
  background-color: var(--color-primary);
}
.p-section {
  padding: var(--spacing-section);
}
```

**Component Usage**:

```tsx
// src/presentation/render/elements/hero-section.tsx
export function HeroSection() {
  return (
    <section className="p-section bg-primary">
      <h1 className="font-heading text-foreground">Welcome</h1>
    </section>
  )
}
```

---

## Enforcement Mechanisms

### ESLint Boundaries Enforcement

**Layer Isolation** (Enforced by `eslint-plugin-boundaries`):

```typescript
// eslint/boundaries.config.ts
{
  from: ['domain-model-app'], // Theme is in domain/models/app/theme/
  allow: ['domain-model-app'], // Can only import other domain models
  message: 'Domain violation: Theme models must be pure (no infrastructure/presentation dependencies)'
}

{
  from: ['infrastructure-css'], // CSS compiler
  allow: ['domain-model-app'], // Can read theme models
  message: 'Infrastructure violation: CSS compiler reads domain models (unidirectional dependency)'
}
```

**What This Prevents**:

- ❌ Theme models importing CSS compiler logic (domain → infrastructure violation)
- ❌ CSS compiler modifying theme models (infrastructure should read, not write)
- ❌ Presentation layer importing CSS compiler directly (use application layer)

### Functional Programming Enforcement

**Immutability** (Enforced by `eslint-plugin-functional`):

```typescript
// eslint/functional.config.ts
{
  'functional/prefer-immutable-types': ['error', {
    enforcement: 'ReadonlyShallow',
  }],
  'functional/immutable-data': ['error', {
    ignoreImmediateMutation: false,
  }],
}
```

**What This Enforces**:

- ✅ Theme models are `readonly` (cannot mutate `theme.colors.primary = '#new'`)
- ✅ CSS compiler uses immutable transformations (no `theme.colors.push()`)
- ✅ Cache updates use functional patterns (`new Map([...cache, [key, value]])`)

**Example Enforcement**:

```typescript
// ❌ ESLint Error: functional/immutable-data
theme.colors.primary = '#new-color'

// ✅ Correct: Create new theme object
const updatedTheme = { ...theme, colors: { ...theme.colors, primary: '#new-color' } }
```

### TypeScript Strict Mode

**Type Safety** (Enforced by `tsconfig.json`):

```json
{
  "strict": true,
  "strictNullChecks": true,
  "noImplicitAny": true
}
```

**What This Enforces**:

- ✅ Theme models have explicit types (no `any`)
- ✅ Optional theme properties handled correctly (`theme?.colors`)
- ✅ CSS compiler input/output types validated

---

## Best Practices

### 1. Theme Configuration

**✅ DO: Use Semantic Naming**

```typescript
const theme = {
  colors: {
    primary: '#007bff',
    'primary-hover': '#0056b3',
    text: '#212529',
    background: '#ffffff',
  },
}
```

**❌ DON'T: Use Arbitrary Names**

```typescript
const theme = {
  colors: {
    blue1: '#007bff',
    blue2: '#0056b3',
  },
}
```

**Why**: Semantic names communicate intent. `primary-hover` tells developers this is a hover state color.

### 2. Progressive Scales

**✅ DO: Use Numbered Scales for Grays**

```typescript
const theme = {
  colors: {
    'gray-100': '#f8f9fa',
    'gray-500': '#adb5bd',
    'gray-900': '#212529',
  },
}
```

**❌ DON'T: Use Non-Progressive Naming**

```typescript
const theme = {
  colors: {
    'light-gray': '#f8f9fa',
    'medium-gray': '#adb5bd',
    'dark-gray': '#212529',
  },
}
```

**Why**: Numbered scales (100-900) are industry standard (Tailwind, Material Design) and easier to extend.

### 3. Minimal Themes

**✅ DO: Start Simple, Grow as Needed**

```typescript
// Phase 1: Colors only
const minimalTheme = {
  colors: { primary: '#007bff' },
}

// Phase 2: Add typography
const extendedTheme = {
  colors: { primary: '#007bff' },
  fonts: { body: { family: 'Inter' } },
}
```

**❌ DON'T: Over-Engineer Upfront**

```typescript
// Premature complexity - most projects don't need all 7 categories immediately
const theme = {
  colors: {/* 50 colors */},
  fonts: {/* 10 font families */},
  spacing: {/* 20 spacing values */},
  animations: {/* 30 animations */},
  // ...
}
```

**Why**: Theme complexity should match project needs. Start minimal, extend when patterns emerge.

### 4. CSS Variable Naming

**✅ DO: Follow Tailwind Conventions**

```typescript
// CSS compiler generates: --color-primary, --spacing-section
const theme = {
  colors: { primary: '#007bff' },
  spacing: { section: '4rem' },
}
```

**❌ DON'T: Use Non-Standard Prefixes**

```typescript
// Would generate: --theme-color-primary (breaks Tailwind utilities)
// Not supported by current compiler
```

**Why**: Tailwind utilities expect `--color-*`, `--spacing-*` naming. Custom prefixes break utility resolution.

---

## Common Pitfalls

### 1. Attempting Variable Substitution in className

**❌ PITFALL**:

```tsx
<div className="p-$theme.spacing" />
```

**Error**: Variable substitution is NOT supported. This will render literally as `class="p-$theme.spacing"`.

**✅ SOLUTION**:

```tsx
// Define spacing in theme
const theme = { spacing: { section: '4rem' } }

// Use Tailwind utility
<div className="p-section" />
```

**Why**: Tailwind utilities are generated at compile-time. Runtime variable substitution would require custom AST parsing.

### 2. Mutating Theme Models

**❌ PITFALL**:

```typescript
// ESLint error: functional/immutable-data
theme.colors.primary = '#new-color'
```

**✅ SOLUTION**:

```typescript
// Create new theme object
const updatedTheme = {
  ...theme,
  colors: { ...theme.colors, primary: '#new-color' },
}
```

**Why**: Theme models are immutable. Mutations break functional programming principles and can cause cache invalidation issues.

### 3. Direct Infrastructure Imports in Presentation

**❌ PITFALL**:

```typescript
// src/presentation/render/elements/button.tsx
import { compileCSS } from '@/infrastructure/css/compiler' // ❌ Layer violation
```

**Error**: ESLint boundaries error - Presentation cannot import Infrastructure directly.

**✅ SOLUTION**:

```typescript
// Presentation uses Application layer use cases
import { getCompiledCSS } from '@/application/use-cases/css'
```

**Why**: Layer-based architecture requires Presentation → Application → Infrastructure flow.

### 4. Assuming Immediate CSS Updates

**❌ PITFALL**:

```typescript
// Update theme
app.design.colors.primary = '#new-color'

// Expect CSS to update immediately
// Reality: CSS cache still has old compiled CSS
```

**✅ SOLUTION**:

```typescript
// Updating theme requires recompiling CSS
const updatedApp = { ...app, theme: newTheme }
const newCSS = await Effect.runPromise(compileCSS(updatedApp))
```

**Why**: CSS compilation happens at server startup. Theme changes require cache invalidation and recompilation.

### 5. Joining Two Conflicting Utilities

**❌ PITFALL**:

```typescript
const classes = ['border border-transparent', isOutlined && 'border-border'].join(' ')
```

**✅ SOLUTION**:

```typescript
import { cn } from '@/presentation/design/class-merge'

const classes = cn('border border-transparent', isOutlined && 'border-border')
```

**Why**: `.join(' ')` keeps both classes, and the order of the stylesheet, not the order of the class list, picks the winner. Emit only one of the two, or merge them with `cn()` on the server. When you check the result, read the computed style in light and in dark, not the class list.

---

## Testing Strategy

### Domain Layer Tests (Unit Tests - Bun Test)

**Location**: `src/domain/models/app/design/*.test.ts`

**What to Test**:

- ✅ Schema validation (valid colors, fonts, spacing)
- ✅ Edge cases (empty theme, minimal theme, comprehensive theme)
- ✅ Error messages (invalid color format, invalid spacing value)

**Example**:

```typescript
// src/domain/models/app/theme/colors.test.ts
test('ColorValueSchema validates hex colors', () => {
  const validHex = '#007bff'
  const result = Schema.decodeUnknownSync(ColorValueSchema)(validHex)
  expect(result).toBe(validHex)
})

test('ColorValueSchema rejects invalid hex colors', () => {
  const invalidHex = 'not-a-color'
  expect(() => Schema.decodeUnknownSync(ColorValueSchema)(invalidHex)).toThrow()
})
```

### Infrastructure Layer Tests (Unit Tests - Bun Test)

**Location**: `src/infrastructure/css/compiler.test.ts`

**What to Test**:

- ✅ CSS generation (theme → Tailwind @theme CSS)
- ✅ Caching logic (same theme = same CSS, different theme = different CSS)
- ✅ Error handling (invalid theme, PostCSS errors)

**Example**:

```typescript
// src/infrastructure/css/compiler.test.ts
test('compileCSS generates Tailwind @theme CSS', async () => {
  const app = {
    name: 'test-app',
    theme: { colors: { primary: '#007bff' } },
  }

  const result = await Effect.runPromise(compileCSS(app))
  expect(result.css).toContain('--color-primary: #007bff')
})
```

### E2E Tests (Playwright)

**Location**: `specs/app/theme/*.spec.ts`

**What to Test**:

- ✅ Visual regression (screenshot comparisons)
- ✅ CSS output (verify compiled CSS serves correctly)
- ✅ Component rendering (Tailwind utilities apply theme correctly)

**Example**:

```typescript
// specs/app/theme/theme.spec.ts
test('APP-THEME-001: should validate theme with colors as the only design token category', async ({
  page,
}) => {
  // GIVEN: minimal theme with colors only
  // WHEN: page renders
  // THEN: CSS contains color definitions AND element renders with correct styles

  const cssResponse = await page.request.get('/assets/output.css')
  const css = await cssResponse.text()
  expect(css).toContain('--color-primary: #007bff')

  const element = page.locator('[data-testid="color-primary"]')
  const bgColor = await element.evaluate((el) => getComputedStyle(el).backgroundColor)
  expect(bgColor).toBe('rgb(0, 123, 255)') // #007bff
})
```

---

## Performance Considerations

### CSS Compilation Cost

**Benchmark** (on typical machine):

- Initial compilation (no cache): ~100-300ms
- Cached retrieval: <1ms (in-memory Map lookup)
- Theme hash computation: <5ms (JSON.stringify)

**Optimization Strategy**:

1. **Compile once at startup** - Server initialization includes CSS compilation
2. **Cache in-memory** - Effect.Ref provides functional, zero-cost cache access
3. **Hash-based invalidation** - New theme = new hash = new cache entry (old cache retained until GC)

### When to Worry About Performance

**✅ OK**:

- 1-5 themes per application (typical use case)
- Theme updates every few weeks/months (design system evolution)

**⚠️ CONCERN**:

- 100+ themes (multi-tenant SaaS with per-customer themes)
- Theme updates every request (dynamic theming based on user preferences)

**Solution for High-Volume Scenarios**:

- Pre-compile CSS for known themes (build-time compilation)
- Implement LRU cache eviction (currently cache never evicts)
- Consider CDN caching for compiled CSS (serve from edge)

---

## Migration Guide

### From Variable Substitution to Direct Utilities

**Before** (Variable Substitution - NOT SUPPORTED):

```tsx
<div className="p-$theme.spacing bg-$theme.colors.primary" />
```

**After** (Direct Tailwind Utilities):

```tsx
// 1. Define theme
const theme = {
  spacing: { section: '4rem' },
  colors: { primary: '#007bff' },
}

// 2. Use Tailwind utilities
<div className="p-section bg-primary" />
```

**Migration Steps**:

1. Identify all `$theme.*` references in className props
2. Extract theme token names (e.g., `$theme.spacing` → `section`)
3. Update theme configuration to include those tokens
4. Replace variable references with Tailwind utilities
5. Run `bun test:e2e:domain theming` (and the domain of each surface you restyled) to verify visual consistency

---

## The default design source: shadcn/ui's registry snapshot

**Status**: decided by [ADR-045](../decisions/045-shadcn-as-the-design-system.md) (D1, D4, D12),
landing across the phases of the shadcn parity programme. Where this section and the code
disagree before the P3 flip, the code describes today and this section describes the target;
each paragraph below says which.

**The binary's design system is shadcn/ui, 100 %**: base-nova on Base UI with the Geist preset.
Nothing Sovrium-branded ships as a default, and no default value is hand-authored in this
repository. A Sovrium opinion about a default is a change to which registry version is pinned.

### The pipeline

```
scripts/baselines/shadcn-registry/      pinned copy of shadcn's registry items for base-nova
  manifest.json                         version, item URLs, sha256 per file, pull date
  index.json, colors/neutral.json,
  font-geist.json, tailwind.css,
  registry.json, gallery indexes
        │
        ▼  scripts/build/shadcn-registry-to-design-source.ts   (the transformer)
typed design source object
        │
        ▼  scripts/build/generate-default-design.ts           (the existing generator)
six derivations:
  default-theme-layer.generated.ts      the override surface the stylesheet emits
  tokens.generated.ts                   the island fallback catalogue
  inherited-tokens.generated.ts         the console's inherited-token projection
  default-design.generated.ts           a flat resolved view for gates
  desktop/src/tokens.generated.css      the desktop shell's copy
  desktop/src/theme.generated.css       the shell's @theme inline map (ADR-092 A2)
```

The snapshot is a `scripts/baselines/` artefact held by a gate, not a `vendor/` subtree
([ADR-031](../decisions/031-vendor-foundational-dependencies-as-squashed-subtrees.md)): it is
data the build reads, never source anyone reads for implementation detail. It is re-pulled only
in the commit that bumps the `shadcn` devDependency. **Shadcn Registry Drift** (planned) asserts
that the declared version equals the manifest's, that each snapshot file's hash equals the
manifest's, and that the five derivations are byte-equal to a fresh transformer and generator
run. Change the pin, never a generated file.

**Since the P3 flip** this is how the default is built: the hand-authored console source (the
console's `design.ts`) is deleted, and `bun run build:default-design` reads the snapshot
through the transformer (`scripts/build/shadcn-registry-to-design-source.ts`), which completes it
with a TEMPORARY Sovrium remainder (`scripts/build/sovrium-design-remainder*.ts`) for the roles
shadcn does not define, until the alias layer is deleted.

### Variable names

From the flip, the engine's value layer is spelled exactly as shadcn's `globals.css` spells it
(`--background`, `--foreground`, `--primary`, `--primary-foreground`, `--muted`, `--border`,
`--ring`, `--chart-1` … `--chart-5`, `--sidebar-*`, `--radius`). `design.colors` keys map
straight onto them through a shadcn-named map (`DESIGN_COLOR_VARS`, which replaces
`COLOR_TO_SV_TOKEN`). The Sovrium-only `--sv-*` names are retired: during the port they are
emitted as a **temporary alias layer** (`--sv-<role>: var(--<shadcn>)`), each listed with its
`deleteBy` release in a `superseded-tokens.json` ledger under `scripts/baselines/` (created
empty in P1), and the layer is deleted in
P10 together with the `sv-` helper of `css-var.ts`. A new recipe reads the shadcn name.

**Today**, every island recipe and the override surface still read `--sv-*`; the sections below
describe that mechanism, which keeps its shape and changes its names.

### Customisation contract

An app customises everything through four keys, globally and per component, and nothing else:
`design` (the global values), `design.components` (per component type), `classes` (named class
recipes) and `className` (one element). `contract-tenant-override.spec.ts` and
`specs/design/*` are the proof.

The console is no exception. It declares no `design`, renders on the native default and
inherits the host app's whole `design`, sizes included, like any page the instance serves
([ADR-045](../decisions/045-shadcn-as-the-design-system.md) D12.2, restored by
[A5](../decisions/045-shadcn-as-the-design-system.md#a5-2026-11-29--d122-restored-and-the-engine-text-ladder-moves-to-the-tailwind-defaults-supersedes-a4) on 2026-11-29,
DEC-1689). A4's scale of its own, ruled on 2026-11-09, was withdrawn before it reached a release.

---

## Var-with-fallback authoring convention

**Status**: locked by [DEC-026](../../user-stories/decisions.md) (2026-05-26). Supersedes the theme-layer-as-default-source posture from [DEC-025](../../user-stories/decisions.md) Rule #3.

Every styled color / radius / shadow / motion property in `src/presentation/islands/**/*.tsx` is authored as a Tailwind arbitrary-value class whose value is a `var(--X, <literal>)` expression. The CSS variable name is the **override hook**; the literal is the **prestyled default** that ships inside the island bundle.

> **Retiring.** The `sv-` prefix is replaced by shadcn's names (see § The default design source); what follows describes the mechanism as it stands until each family is ported.

> **The `sv-` prefix belongs to COLOUR, and only to colour.** `withVarFallback` prepends `--` to whatever name it is given and nothing else, so `v('sv-radius-md', …)` emits `var(--sv-radius-md, …)` — and **`--sv-radius-*` and `--sv-shadow-*` are emitted nowhere**. A recipe spending them always fell through to its inline literal, which is why a declared `design.radius` reached the stylesheet and then reached nothing: measured 4px against an intended 17px. The radius and elevation ramps land under the plain `--radius-*` / `--shadow-*` names, so that is what a recipe reads. Corrected 2026-09-09 (wave F1); `scripts/drift/check-design-tokens.ts` dropped its `radius-`/`shadow-` exemption in the same change, so a new `v('sv-radius-…')` now fails the Design Token Drift gate with "the design source never declares it" — which is exactly true.

```tsx
import { cn } from '@/presentation/design/class-merge'
import { withVarFallback as v, TOKENS as T } from '@/presentation/design/css-var'

<button
  className={cn(
    // Colour → `sv-` prefixed override hook
    `bg-[${v('sv-primary', T.primary)}]`,
    `text-[${v('sv-primary-fg', T.primaryFg)}]`,
    // Radius / elevation → the plain ramp names; there is no `sv-` hook
    `rounded-[${v('radius-md', T.radiusMd)}]`,
    `shadow-[${v('shadow-md', T.shadowMd)}]`,
    `hover:translate-y-[-1px]`,
    `transition-[transform,box-shadow] duration-150`,
    // Layout / spacing → raw Tailwind (no fallback needed)
    'flex h-9 items-center gap-2 px-4 py-2'
  )}
>
```

### Why this works

| Concern                    | Mechanism                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| -------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Override precedence**    | `var(--sv-primary, fallback)` resolves `--sv-primary` FIRST; only falls through to the literal when the var is unset. An `app.design.colors.primary` author key reaches `--sv-primary` through `generateAuthorSvBridge` (`theme-generators.ts`, keyed by `COLOR_TO_SV_TOKEN`), so tenant overrides STILL win over the inline fallback. Note this is NOT `ROLE_TOKEN_BRIDGE`'s doing: since DEC-060 registered the `--color-*` names as canonical aliases, most roles in that constant resolve to their neutral default DIRECTLY, because reading the author key back would form a custom-property cycle.                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| **Whitespace + Tailwind**  | Tailwind's arbitrary-value parser splits on whitespace, so spaces inside OKLCH (`oklch(0.62 0.18 265)`) or multi-stop shadows must be `_`. The `withVarFallback` helper rewrites every space → `_`; the browser CSS tokenizer un-escapes `_` back to a space when resolving the var.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| **Broken-boot resilience** | If the theme layer fails to load (binary missing assets, dev-mode HMR glitch, partial theme override), the island still renders with the Sovrium design because the OKLCH literal is bundled into the island module.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| **Palette cohesion**       | The numbers are declared ONCE, in the pinned shadcn registry snapshot read through the transformer (since the P3 flip; before it, the hand-authored console `design.ts`, now deleted); every surface is generated from it by `bun run build:default-design`: the `--sv-*` override surface (`default-theme-layer.generated.ts`), the island fallback catalogue (`tokens.generated.ts`), the console's inherited-token projection (`inherited-tokens.generated.ts`) and a flat resolved view for gates (`default-design.generated.ts`). `scripts/drift/check-design-tokens.ts` compares those derivations back to the transformer's output rather than to each other — it resolves `var()` chains instead of skipping them, which is what made nineteen long-standing island/layer divergences visible; each is now a declared `islandFallback` in the source. Change a value in the SOURCE and regenerate; never edit a generated file. Visual changes come from how islands COMPOSE tokens (hover-lift, elevation tiers, motion), not from new palette values. |

### What goes through the helper vs. stays raw

| Class kind                                                                                     | Authoring                                              |
| ---------------------------------------------------------------------------------------------- | ------------------------------------------------------ |
| Background color, text color, border color, accent color, fill, stroke, focus-ring color       | `<prefix>-[${v('sv-X', T.X)}]` via `withVarFallback`   |
| Border radius                                                                                  | `rounded-[${v('radius-X', T.radiusX)}]` — **no `sv-`** |
| Box shadow (raised)                                                                            | `shadow-[${v('shadow-X', T.shadowX)}]` — **no `sv-`**  |
| Box shadow (flat)                                                                              | **emit nothing** — see below                           |
| Transition duration, transition timing-function                                                | `duration-[${v('sv-duration-X', T.durationX)}]`        |
| `flex`, `grid`, `block`, `hidden`, `items-*`, `justify-*`, `gap-*`, `w-*`, `h-*`, `p-*`, `m-*` | Raw Tailwind utility (`flex h-9 px-4 py-2 gap-2`)      |
| Font size, font weight (display intent only)                                                   | Raw Tailwind utility (`text-sm font-medium`)           |

`duration-` keeps its `sv-` prefix and is the reason the "fallback-only" idea still exists: `--sv-duration-fast` is likewise emitted nowhere, but that is a decision rather than a defect — the value comes from a `@theme` registration without the indirection, and the entry in `check-design-tokens.ts` records "tenants cannot override this through `--sv-*` today". `radius-`/`shadow-` were on that list too and were removed, because there the exemption described a hook nobody had ever intended to withhold.

**A flat surface emits no shadow class at all** — not `shadow-none`, and not `v('shadow-none', …)`. Tailwind v4 composes `box-shadow` from five custom properties including `--tw-ring-shadow`, and `none` is legal only when it stands alone: setting `--tw-shadow: none` made the whole declaration invalid, the browser dropped it, and every Sovrium button silently lost its `focus-visible:ring-2` keyboard focus ring. Tailwind's own `shadow-none` is not the escape either — Sovrium overrides it with `box-shadow: none !important` in its utilities layer, which kills the ring harder. Emitting nothing leaves `--tw-shadow` at its `@property` initial value, paints flat, and lets the ring be the only entry in the list. The full measurement is on `SHADOW_FLAT` in `src/presentation/design/button-default-classes.ts`.

Layout / spacing stays raw because (a) Tailwind's spacing scale is already an indirection via `--spacing-*`, (b) tenants almost never need to override spacing per-element, and (c) the existing theme layer's `@theme { --spacing-* }` block is a perfectly reasonable override surface for the rare spacing-override case.

### Central catalog

All OKLCH literals, radii, shadows, motion easings, and the typography stack are DERIVED from the design source (the shadcn registry snapshot since the P3 flip, read through the transformer) into `tokens.generated.ts`, and re-exported by [`src/presentation/design/css-var.ts`](../../../src/presentation/design/css-var.ts), which owns `withVarFallback` and the prose. Islands import `withVarFallback` (alias `v`) and `TOKENS` (alias `T`) and never inline a raw OKLCH expression outside that catalogue. This keeps palette cohesion across every island: a palette change is ONE change at the source (a registry snapshot bump) and every island picks it up.

### Override precedence summary

```
1. app.design.colors.primary →  mints --color-primary  →  bridged to --sv-primary    (wins)
2. default-theme-layer.ts    →  sets --sv-primary explicitly                          (wins if no app override)
3. Island fallback           →  oklch(...) literal inside var(--sv-primary, oklch(...))  (last resort)
```

From the flip the three layers are unchanged and the names are shadcn's: `design.colors.primary`
reaches `--primary` through `DESIGN_COLOR_VARS`, the generated layer sets `--primary`, and the
island reads `var(--primary, oklch(...))`.

The island's OKLCH literal NEVER overrides a higher precedence layer — it only renders when both higher layers are absent. This is why DEC-026 calls the theme layer "override-only": even after Phase-5 slim, an author who wants a custom palette edits `app.design.*` and gets the same behavior they had before.

### `ECO_DESIGN_LAYER=off` boundary: light-only parity, dark requires the layer

DEC-026's "override-only" framing holds **for light mode only**. The island recipes carry exactly one inline literal per styled property — the **LIGHT** default (`TOKENS` in [`src/presentation/design/css-var.ts`](../../../src/presentation/design/css-var.ts) are explicitly the light-mode palette). Dark mode is implemented **entirely** inside the override surface: the `:where(.dark, [data-theme='dark'])` arm (`V1_ROOT_DARK`) flips the `--sv-*` vars at runtime.

`ECO_DESIGN_LAYER=off` demotes that whole override surface — including the `.dark` arm. The consequences are intentional:

| Mode  | `ECO_DESIGN_LAYER` unset → `on`           | `ECO_DESIGN_LAYER=off`                                                |
| ----- | ----------------------------------------- | --------------------------------------------------------------------- |
| Light | Inline LIGHT literals (layer re-asserts)  | Inline LIGHT literals — **identical** to layer-on (override-only)     |
| Dark  | `.dark` arm flips `--sv-*` → DARK palette | `var(--sv-X, LIGHT)` finds `--sv-X` unset → paints **LIGHT** literals |

So under `ECO_DESIGN_LAYER=off`, prestyled islands render their light-mode values **even in OS/`.dark` dark mode**. **Dark theming requires the design/token layer (`ECO_DESIGN_LAYER=on`, the default).** This is a deliberate eco-conception tradeoff, not a bug: `=off` is the frugal opt-out that intentionally sheds the themed override surface, and adding inline dark defaults to all ~176 recipes was rejected as a broad, low-value change.

The contract is pinned by [`specs/design-system/contract-without-theme-layer.spec.ts`](../../../specs/design-system/contract-without-theme-layer.spec.ts), which asserts: (1) layer-off light ≡ layer-on light, (2) layer-off dark ≡ layer-off light (light literals, not the dark cascade), and (3) layer-on dark ≠ layer-off dark (proving the override surface is load-bearing for dark). See also [ADR-013 (ecoconception as platform property)](../decisions/013-ecoconception-as-platform-property.md) for the `ECO_*` env-var posture.

---

## Self-hosted fonts

Sovrium's sovereignty promise rules out a font CDN in production: no third-party request, no
operator IP leaked to a font host, no dependency on an external service that could change its
terms or disappear. Every web font ships inside the binary, with its licence text under
`licenses/`.

### What ships

The default typeface is shadcn's base-nova `font-geist` preset ([ADR-045](../decisions/045-shadcn-as-the-design-system.md)
D4): `'Geist Variable', sans-serif` on `--font-sans` and Geist Mono on `--font-mono`, from
`@fontsource-variable/geist` and `@fontsource-variable/geist-mono` (OFL-1.1,
`licenses/OFL-1.1-geist.txt`). The P3 flip selected Geist and deleted the IBM Plex Sans Variable
and JetBrains Mono Variable faces that were the default before it, together with their licence
texts and notice rows. The SVG rasterizer embeds static Geist Regular and Bold
(`src/infrastructure/assets/geist-sans-woff2.ts`), because resvg ignores variation axes.

The `@font-face` rules live in `src/infrastructure/css/theme/fonts/`, one module per family,
assembled into `SELF_HOSTED_FONT_FACES` by
[`self-hosted-font-faces.ts`](../../../src/infrastructure/css/theme/fonts/self-hosted-font-faces.ts)
and emitted on **both** the layer-on and the `ECO_DESIGN_LAYER=off` paths: under layer-off the
islands render from their inline token fallbacks, but the face must still exist for them.
`default-theme-layer.test.ts` asserts the token layer itself carries no `@font-face` and no
`.woff2`, and that each face names its served file and no `base64` payload.

### Served as woff2 files

Each face is a separate file, served at `/assets/fonts/<name>-<hash>.woff2`:

| Piece                | Where                                                                                                                                                                                                                                                                                    |
| -------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| The bytes            | `src/infrastructure/assets/fonts/*.woff2`, embedded with `with { type: 'file' }` by [`web-fonts.ts`](../../../src/infrastructure/assets/web-fonts.ts) (a `/$bunfs/` path in the compiled binary, read by `Bun.file()`)                                                                   |
| The names and hashes | [`web-font-files.ts`](../../../src/infrastructure/css/theme/fonts/web-font-files.ts), free of file imports so the stylesheet assembler and the `<head>` can read it without pulling a font into a bundle. The hash is written there and `web-fonts.test.ts` recomputes it from the bytes |
| The route            | `setupWebFontRoutes` (`route-setup/embedded-asset-routes.ts`), `font/woff2`, `public, max-age=31536000, immutable` for the current hash in every environment; a known face under a stale hash gets the current bytes under the short header; anything else is a 404                      |
| The reference        | `url('fonts/<name>-<hash>.woff2')`, RELATIVE to the stylesheet, which is always served from `/assets/`. A static export under a base path keeps resolving it, because the HTML base-path rewrite never reads the CSS                                                                     |
| The preload          | `<link rel="preload" as="font" type="font/woff2" crossorigin>` for Geist Sans only (`sans-font-preload.tsx`), on every page and the standalone form page, unless the design declares a `sans` or `body` family                                                                           |
| Static export        | the current names are LITERAL routes, so `sovrium build` writes them under `assets/fonts/` beside the stylesheet                                                                                                                                                                         |
| The console          | `/_admin` links the same root-mounted files; its stylesheet carries the same rules                                                                                                                                                                                                       |

### Why files rather than base64 in the stylesheet

Until #189 the two faces were inlined into every stylesheet as base64, about 74 KB of it. The
reasons recorded for that no longer held:

1. **"The binary cannot read font files at runtime."** It can: `with { type: 'file' }` embeds a
   file and `Bun.file()` reads the `$bunfs` path, as the SVG rasterizer's Geist and the
   design-system sample media already did.
2. **"PDF export needs the fonts inside the CSS."** It never read page CSS. The document renderer
   takes the author's HTML, and Gotenberg strips every non-`data:` URL it is handed
   (`export/gotenberg-css-references.ts`); SVG export embeds its own woff2.
3. **"It saves a request."** It cost more than it saved: every page downloaded the mono face
   whether or not it drew monospace text, and the font bytes were re-downloaded with the
   stylesheet, which changes with every design or engine change while the fonts almost never do.

As files, the sans face is fetched once (preloaded, so it starts with the stylesheet), the mono
face only on a page that draws monospace text, and both stay cached across stylesheet changes. The
island-free default render went from 428,454 to 387,940 bytes on the 2026-10-14 reading
(`specs/ecoconception/default-render-page-weight.spec.ts` holds the dated figures).
`font-display: swap` keeps text visible while a face loads.

### Sourcing

The bytes come from the `@fontsource-variable` distributions, which publish already-subset
per-script woff2 builds, so no local subsetting step is needed. Variable faces are preferred: one
file covers the whole weight axis. To refresh or extend coverage, take the upstream subset (for
example Greek, Cyrillic or extended diacritics), add it as a file under
`src/infrastructure/assets/fonts/`, give it a row in `web-font-files.ts` and `web-fonts.ts` with
its hash, a `unicode-range` on its `@font-face` rule so a page fetches it only when it draws those
characters, and re-measure.

### Eco budget

A face no longer weighs on the stylesheet, so the budget is the page's: the page-weight specs in
`specs/ecoconception/` count every font file a page fetches. Per
[ADR-023](../decisions/023-performance-first-default-ecoconception-opt-in.md) D3, a face that is
both smaller and better ships natively rather than behind a frugality toggle.

### Rules

- **No CDN at run time, ever.** This applies to `src/templates/` too: a template config never links
  a Google Fonts URL.
- **The licence ships**: the OFL text under `licenses/` for every embedded family, with a
  `THIRD_PARTY_NOTICES` row (`scripts/build/generate-embedded-licenses.ts`) so
  `sovrium licenses` prints it; `Third-Party License Drift` fails a font module that names no
  such file, and a font file under `src/infrastructure/assets/fonts/` that no module imports.
- **Variable over static** where the family offers it, except for the SVG rasterizer, which
  needs static weights.
- **Latin subset by default.** Extend deliberately, with a `unicode-range`, and re-measure.
- **Never back into the stylesheet.** A face inlined as base64 is downloaded by every page
  with every stylesheet change.

---

## Related Documentation

- **Layer-Based Architecture**: `@docs/architecture/layer-based-architecture.md`
- **Functional Programming Principles**: `@docs/architecture/functional-programming.md`
- **ESLint Boundaries Configuration**: `@docs/infrastructure/quality/eslint.md`
- **Effect Schema Validation**: `@docs/infrastructure/framework/effect.md`
- **Tailwind CSS Integration**: `@docs/infrastructure/ui/tailwind.md`

---

## Revision History

| Date       | Version | Changes                                                                                                                                                                                                                                   |
| ---------- | ------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 2025-11-10 | 1.0.0   | Initial documentation of theming architecture                                                                                                                                                                                             |
| 2026-05-26 | 1.1.0   | Added "Var-with-fallback authoring convention" section per DEC-026 (prestyled-by-default islands; theme layer becomes override-only — supersedes DEC-025 Rule #3)                                                                         |
| 2026-06-02 | 1.2.0   | Clarified DEC-026 `ECO_DESIGN_LAYER=off` boundary: override-only parity holds for LIGHT only; dark theming requires the design/token layer (`=on`). Cross-linked the re-scoped contract spec.                                             |
| 2026-10-12 | 2.0.0   | ADR-045: the default design source is shadcn/ui's pinned registry snapshot (pipeline, gate, shadcn variable names, `--sv-*` alias retirement, customisation contract); the self-hosted fonts rule moved here from the deleted `fonts.md`. |
