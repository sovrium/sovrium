# Code-Action Sandbox Surface

The `runTypescript` code action exposes a fixed set of globals to operator-authored
code. That surface is declared **twice**, in two layers that cannot import each
other, and the two declarations answer different questions:

| #   | Declaration                                               | Where                                                           | Answers                                                                  |
| --- | --------------------------------------------------------- | --------------------------------------------------------------- | ------------------------------------------------------------------------ |
| 1   | The `sandbox` object literal handed to `vm.createContext` | `src/application/use-cases/automations/action-handlers/code.ts` | What user code can **reach** at execution time                           |
| 2   | `CODE_CONTEXT_PRELUDE`                                    | `src/infrastructure/automations/typescript-validator/layer.ts`  | What user code may **name** without failing type-check at server startup |

## Rationale

The two cannot be collapsed into one source of truth, and it is worth being
precise about why — the obvious "just share a list" fix does not work:

- Declaration 1 needs real **value bindings** (`console`, `JSON`, `Buffer`, …).
  A list of names cannot produce them; the object literal must be written out.
- Declaration 2 needs **type declarations**, and most globals need none. `URL`,
  `Map`, `Symbol`, `setTimeout` and the rest are already declared by the
  TypeScript standard library, which the validator loads from the embedded
  corpus. Re-declaring them in the prelude would duplicate — and can conflict
  with — the lib types.

So the prelude declares exactly the globals the **pinned** lib does not:
`Buffer`, `console`, `URL`, `URLSearchParams`, `setTimeout`, `clearTimeout` and
`crypto`.

Neither layer may import the other (`application` → `infrastructure` for
behaviour is closed; see the layer-architecture note in `CLAUDE.md`), which is
what leaves the coupling unenforced by the type system.

## The `lib` pin

`compilerOptions()` in the validator
(`src/infrastructure/automations/typescript-validator/layer.ts`) pins `lib: ['lib.es2020.d.ts']`. This is
load-bearing, not tidiness.

Leaving `lib` unset makes a bare `target: ES2020` load `lib.es2020.full.d.ts`,
which chains in `lib.dom.d.ts`. A code action does not run in a DOM, so that
default would declare `document`, `window`, `localStorage` and the rest of the DOM to operator code
that can reach none of it: the "declared but ungranted" failure mode below. With the pin, the
resolvable set is exactly the granted allowlist.

Two consequences worth stating plainly:

- Adding a global is always a **deliberate act**. Anything outside ES2020
  must be written into the prelude, so the prelude is the complete statement
  of the non-ES surface.
- Five granted globals (`console`, `URL`, `URLSearchParams`,
  `setTimeout`, `clearTimeout`) are declared **only** in `lib.dom.d.ts`, so the prelude writes them
  by hand. Their shapes are honest **subsets**, like `Buffer`'s (see "What this does not cover").

The embedded corpus ships every `lib.*.d.ts` TypeScript provides, so the pinned
file resolves identically in source mode and in the compiled binary.

## The failure modes

Both directions of drift are silent at edit time and loud in production:

**Granted but undeclared** (runtime has it, prelude does not). Every config whose
code action names the global **fails to boot**: `TSValidationError: Cannot find
name 'X'`. This is not a degraded feature — the listener never binds. It is also
expensive to diagnose, because tsc names a language builtin and suggests
`npm i --save-dev @types/node`, advice that cannot possibly help: the compiler
runs in-process at server startup, not in the operator's editor.

**Declared but ungranted** (prelude has it, runtime does not). The mirror, and
worse: the config type-checks at startup, boots cleanly, ships, and then dies
with a `ReferenceError` at request time — in production, where no gate catches it.

## Enforcement

`Sandbox Globals Drift` — `scripts/drift/check-sandbox-globals-drift.ts`, run by
`bun run quality` inside the Global Drift Check gate
(`scripts/quality/check-drift.ts`); skip flag `--skip-sandbox-globals-drift`.

It asserts **resolvability**, not list equality. Both declarations are read from
the AST, then every runtime global is compiled inside a synthetic code action by
the **real** validator — the real prelude, the real compiler options, the real
embedded lib corpus. If it compiles, an operator can use it; if it does not, boot
breaks.

This shape matters. A "the two lists must be equal" check would be wrong, because
most runtime globals correctly have no prelude entry. Making equality work would
need a hand-maintained "these are fine without a declaration" allowlist — a third
list, going stale silently, which is the exact failure being guarded against.

Four assertions, reported together rather than fail-fast (one edit commonly
trips more than one, and short-circuiting would cost two remediation rounds):

1. **Runtime → compile-time** — every granted global compiles.
2. **Compile-time → runtime** — every ambient **value** the prelude declares
   (`declare const` / `function` / `var` / `class`) is granted. `interface` and
   `type` are exempt: they create no runtime binding.
3. **Hint honesty** — `SANDBOX_GLOBAL_NAMES` in the validator, quoted verbatim to
   the operator on an unresolved name, matches the runtime allowlist.
4. **Host-surface honesty** — for a curated list of dangerous host names
   (`HOST_PROBE_NAMES`), each either type-checks **and** resolves at runtime, or
   fails to type-check. The forbidden middle is precisely the production
   `ReferenceError`. Runtime reachability is probed by executing a **bare
   reference** inside a `vm.createContext` built from the AST-extracted
   allowlist — never `typeof`, which returns `'undefined'` for an unbound name
   without throwing and would make the whole assertion pass vacuously.

Assertion 4 reads a **curated sample**. The `lib` pin keeps the declared set small and stable, so a
regression shows up as a name crossing columns. A `MIN_HOST_PROBE_NAMES` floor fails loud if the
list shrinks.

The mirror question — enumerating everything reachable at runtime — is
deliberately **not** asserted. `vm.createContext` supplies the whole V8 intrinsic
set (`Reflect`, `Proxy`, `BigInt`, `globalThis`, `parseInt`, …), and no
hand-written enumeration of that survives a Bun/V8 bump; it would be exactly the
third-list-that-goes-stale failure this design rejects everywhere else.

## Adding a global

1. Add the binding to the `sandbox` literal in `code.ts`.
2. Add its name to `SANDBOX_GLOBAL_NAMES` in the validator (operator hint).
3. Run `bun run scripts/drift/check-sandbox-globals-drift.ts`. If it reports the global
   as unresolvable, the default lib does not declare it — add an ambient
   `declare const` / `declare function` to `CODE_CONTEXT_PRELUDE`, plus whatever
   interface its shape needs. If the check passes, **do not** add a declaration:
   duplicating a lib type can conflict with it.

## What this does not cover

The check is about names. The prelude's hand-written declarations
(`Buffer`, `console`, `URL`, `URLSearchParams`, `crypto`, …) each describe a
subset of the real host API, and that is the **safe** direction: a member the declaration omits
fails at boot, where it is loud.

Two rules for whoever edits the grant:

- `crypto` is bound to WebCrypto (`globalThis.crypto`), matching the prelude's `Crypto` interface,
  never to `node:crypto`, whose shape differs.
- It stays a **shorthand** property in the `sandbox` literal, because `extractSandboxGlobals` reads
  shorthand properties.

## Related

- `docs/infrastructure/language/typescript.md` — compiler configuration
- `scripts/drift/check-embedded-ts-version-drift.ts` — the sibling guard on the same
  validator's other input, the embedded lib corpus version
