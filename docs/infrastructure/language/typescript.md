# TypeScript Configuration and Type Checking

## Overview

**TypeScript Compiler**: ^6.0.3
**Configuration**: Optimized for Bun's bundler mode with strict type safety

**Note**: TypeScript is a **production** dependency (`typescript: ^6.0.3`), not a devDependency — the compiled binary embeds its `lib.*.d.ts` corpus for the in-binary automation validator.

> **The type check is `bun check`, not this package** ([ADR-044](../../architecture/decisions/044-bun-check-typecheck-gate.md), 2026-10-11). `bun run typecheck`, the quality `TypeScript` gate and CI run `bun check --no-pretty`, Bun 1.4.3's port of the TypeScript 7 checker. It reads `tsconfig.json`, uses every core and keeps no cache. On this repository it takes about 1.7 s and 2.4 GB, against 60 s and 5.3 GB for a cold `tsc --noEmit`, with identical output. TypeScript 6 (this package) is still needed for everything that EMITS or uses the compiler API: the Declaration Emit gate, the release `.d.ts`, `build-types.ts`, the in-binary code-action validator and `typescript-eslint`.
>
> **⚠️ `tsc` on PATH is TypeScript 7, not this package.** `@effect/tsgo` (the `Effect Diagnostics` quality step) only discovers a compiler of major version ≥ 7, so TypeScript 7 is installed alongside as the npm alias `@typescript/native`. Its `bin.tsc` wins the binlink, so `node_modules/.bin/tsc`, `bunx tsc` and a bare `tsc` resolve to **7.1.2**. Since the root tsconfig dropped `baseUrl`, TypeScript 7 no longer refuses the config with `TS5102`: it type-checks, with the same semantics as `bun check`. That is acceptable for `--noEmit` and wrong for any emit.
>
> A second, unrelated trap lives in the same area: the Effect Diagnostics `plugins` entry is kept in
> **`tsconfig.tsgo.json`**, never in `tsconfig.json`, because a checkout predating ADR-026 still carries a
> patched `node_modules/typescript/lib/_tsc.js` that would load the plugin during a plain `tsc --noEmit`
> and perturb its exit code on a tree with zero type errors.
>
> **Every TypeScript 6 invocation must address the binary by path: `./node_modules/typescript/bin/tsc`** (exported as `TSC_BIN` from `scripts/lib/typescript-check-outcome.ts`), with `NODE_OPTIONS=--max-old-space-size=12288` (`tscChildEnv()`). The commands below that name `tsc` use that spelling for exactly this reason. TypeScript stays at 6 because TS 7 removes the JS compiler API — see [ADR-027](../../architecture/decisions/027-effect-diagnostics-via-tsgo.md).

## Critical Distinction: Execution vs Type Checking

### Bun Runtime

- **Purpose**: Executes TypeScript directly WITHOUT type checking
- **Speed**: Very fast (~4x faster than Node.js)
- **Use case**: Development, production, testing

### `bun check` (the type check) and TypeScript 6 (emit)

- **`bun check`**: validates types without emitting, in about 2 s here. Used pre-commit, in CI and by `bun run quality`.
- **TypeScript 6 (`TSC_BIN`)**: the declaration emit and the compiler API. Slow (about 60 s cold), so it is never the type check.

**Both are needed**: Bun to execute, `bun check` for type safety, TypeScript 6 for `.d.ts` emit and its API.

## The Two-Phase Workflow

1. **Development/Execution**: `bun run index.ts` - Fast execution, no type checking
2. **Validation**: `bun run typecheck` (`bun check --no-pretty`) - type checking, no execution

## tsconfig.json Configuration

### Key Settings

```json
{
  "compilerOptions": {
    // Environment & Features
    "lib": ["ESNext", "DOM", "DOM.Iterable"], // Latest JavaScript features + DOM types for React
    "target": "ESNext", // No downleveling needed
    "module": "Preserve", // Preserves original module syntax
    "moduleDetection": "force", // Treat all files as modules
    "jsx": "react-jsx", // JSX support (if React is added)
    "allowJs": true, // Allow JavaScript files

    // Bundler Mode (Bun-specific)
    "moduleResolution": "bundler", // Bun's resolution algorithm
    "allowImportingTsExtensions": true, // Can import .ts files directly
    "verbatimModuleSyntax": true, // Explicit import/export syntax
    "noEmit": true, // CRITICAL: Bun handles execution, not tsc

    // Type Safety (Strict Mode)
    "strict": true, // Enable all strict type-checking options
    "skipLibCheck": true, // Skip type checking of declaration files
    "noFallthroughCasesInSwitch": true, // Prevent switch fallthrough bugs
    "noUncheckedIndexedAccess": true, // Array/object access returns T | undefined
    "noImplicitOverride": true, // Explicit override keyword required

    // Additional Strictness (enabled for code quality)
    "noUnusedLocals": true, // Detect unused local variables for code cleanliness
    "noUnusedParameters": false, // Allow unused parameters (disabled for incomplete test stubs)
    "noPropertyAccessFromIndexSignature": false // Allow obj['prop'] syntax
  }
}
```

### Why noEmit is Critical

- `noEmit: true` prevents tsc from generating JavaScript files
- Bun executes TypeScript directly at runtime (no compilation needed)
- tsc is ONLY used for static type validation, not for building
- This separation allows: Fast execution (Bun) + Comprehensive type checking (tsc)

## Import Conventions

```typescript
// CORRECT - Bun allows .ts extensions
import { something } from './module.ts'

// CORRECT - Type-only imports must be explicit
import type { SomeType } from './types.ts'

// INCORRECT - Don't omit extensions
import { something } from './module' // ❌
```

## Running Type Checks

### Via npm Script (Recommended)

```bash
bun run typecheck
```

### Direct Commands

```bash
# The gate itself
bun check --no-pretty

# One file and everything it imports
bun check src/index.ts

# Every error, ungrouped (above 50, identical errors are grouped by default)
bun check --no-pretty --all

# TypeScript 6, for comparing semantics with the gate (slow, needs the heap)
NODE_OPTIONS=--max-old-space-size=12288 ./node_modules/typescript/bin/tsc --noEmit
```

## Understanding --noEmit Flag

- **Critical for Bun projects**: Prevents tsc from generating .js files
- **Why it matters**: Bun executes TypeScript directly; tsc-generated files would be redundant
- **Type checking only**: tsc validates types but doesn't produce output
- **Configuration**: Set in tsconfig.json (`"noEmit": true`) and reinforced via CLI flag

## Type Checking vs Execution Comparison

| Aspect              | Bun Runtime                         | TypeScript Compiler (tsc)               |
| ------------------- | ----------------------------------- | --------------------------------------- |
| **Speed**           | Very fast (~4x faster than Node.js) | Slow (type analysis is expensive)       |
| **Type Checking**   | None (skipped for performance)      | Comprehensive (all type rules enforced) |
| **Purpose**         | Execute code, run application       | Validate types, catch errors            |
| **Output**          | Program execution, side effects     | Error messages, type diagnostics        |
| **When to Use**     | Development, production, testing    | Pre-commit, CI/CD, manual checks        |
| **Files Generated** | None                                | None (with --noEmit)                    |
| **Typical Time**    | Milliseconds                        | Seconds (depends on project size)       |

## Common Type Errors Caught by tsc

```typescript
// Example type errors tsc will catch that Bun runtime won't:

// 1. Type mismatches
const num: number = 'string' // Error: Type 'string' not assignable to 'number'

// 2. Missing properties
interface User {
  name: string
  age: number
}
const user: User = { name: 'Alice' } // Error: Property 'age' is missing

// 3. Undefined access (with noUncheckedIndexedAccess)
const items = [1, 2, 3]
const item = items[10] // Type: number | undefined (must handle undefined)

// 4. Incorrect function calls
function greet(name: string) {}
greet(42) // Error: Argument of type 'number' not assignable to 'string'

// 5. Type inference issues
const value = Math.random() > 0.5 ? 'text' : 42
const length = value.length // Error: Property 'length' does not exist on 'number'
```

## When to Run Type Checks

1. **During Development** (optional, for real-time feedback):

   ```bash
   bun check --no-pretty   # ~2 s; re-run it rather than keeping a watcher
   ```

2. **Before Committing** (recommended):

   ```bash
   bun run typecheck  # Part of pre-commit checklist
   ```

3. **In CI/CD Pipeline** (critical):

   ```bash
   bun run typecheck  # Fail builds if type errors exist
   ```

4. **After Adding Dependencies** (recommended):

   ```bash
   bun run typecheck  # Verify type compatibility
   ```

5. **Before Production Deployment** (critical):
   ```bash
   bun run typecheck  # Final validation before release
   ```

## Type Check Failure Handling

### Example Output

```bash
src/index.ts:10:5 - error TS2322: Type 'string' is not assignable to type 'number'.

10     const age: number = '25'
       ~~~

Found 1 error in src/index.ts:10
```

### Resolution Steps

1. **Read the error message carefully** - tsc provides detailed diagnostics
2. **Locate the file and line number** - Navigate to the error location
3. **Understand the type mismatch** - Identify what types conflict
4. **Fix the code** - Update types, add type guards, or adjust logic
5. **Re-run type check** - Verify the fix: `bun run typecheck`

## IDE Integration

### VS Code (Built-in TypeScript Support)

- Type errors appear as red squiggles
- Hover over code to see inferred types
- Uses same tsconfig.json as tsc command
- Real-time type checking as you type
- No additional configuration needed

### WebStorm/IntelliJ IDEA

- Enable TypeScript Language Service in settings
- Automatic type checking on file save
- Type errors highlighted inline
- Uses project's tsconfig.json automatically

### Vim/Neovim (via Language Server Protocol)

```vim
" Using coc-tsserver or typescript-language-server
" Install: :CocInstall coc-tsserver
" Type checking happens automatically
```

## Performance Considerations

`bun check` is fast enough that it keeps no cache: every run is a whole-program check, so a
stale cache cannot answer for a tree that changed. `--threads=<n>` bounds its parallelism (measured:
3.0 s at four threads, 5.6 s at two). TypeScript 6 is only on the emit path, where
`tsconfig.declaration-check.json` and `tsconfig.build.json` keep their own `tsBuildInfoFile` caches.

## Running tsc in Sovrium

TypeScript is installed as `typescript: ^6.0.3`. Use these commands to run type checking:

- `bun run typecheck` — the canonical entry point; `bun check --no-pretty`
- `bun run typecheck:declarations` — TypeScript 6 by path, with the heap flag, over
  `tsconfig.declaration-check.json`
- `./node_modules/typescript/bin/tsc --noEmit` — TypeScript 6 invoked directly, for a semantics comparison

`bunx tsc` and `bun tsc` resolve `node_modules/.bin/tsc`, which this repo points at TypeScript 7
(see the note at the top of this document).

## Type Checking Best Practices

1. **Run type checks frequently** - Don't wait until pre-commit
2. **Use watch mode during development** - Catch errors immediately
3. **Never commit with type errors** - Fix all errors before committing
4. **Include typecheck in CI/CD** - Prevent type errors from reaching production
5. **Trust the type checker** - If tsc reports an error, there's likely a real issue
6. **Fix root causes, not symptoms** - Use proper types instead of `any` or `@ts-ignore`

## Integration with Bun

- Bun and tsc are **complementary**, not competing tools
- Bun handles **runtime execution** with maximum performance
- tsc handles **static validation** with maximum type safety
- Together they provide: Fast iteration + Comprehensive error detection

## References

- TypeScript documentation: https://www.typescriptlang.org/docs/
- tsconfig reference: https://www.typescriptlang.org/tsconfig
- Bun TypeScript guide: https://bun.sh/docs/runtime/typescript
