# Action Type: Code

> **Feature Area**: Automations - Code Action
> **Schema**: `src/domain/models/app/automations/actions/code/index.ts`

## US-AUTOMATIONS-ACTIONS-CODE: Code Action with Typed Function Pattern

**As a** developer,
**I want to** configure code actions using a typed function declaration with a rich context object,
**so that** automations can execute custom logic with full IDE autocompletion and programmatic action helpers.

### Overview

The code action executes a developer-defined function inside a sandboxed runtime. The function receives a typed `CodeContext` object providing access to template-resolved input data, environment variables, structured logging, programmatic action helpers, and per-run metadata. This enables complex transformations, conditional logic, and multi-step orchestration that declarative actions alone cannot express.

**Key design principles**:

- **Typed function pattern** -- In TypeScript config files, developers write `code: String(function execute(context: CodeContext) { ... })`, which gives full IDE autocompletion during development and serializes to a string at runtime. **The transpiler erases the `: CodeContext` annotation before `String()` runs**, so the engine receives `async function execute(context)`. That is expected, not a defect: the validator re-attaches the annotation itself (see _Startup-Time Validation_)
- **Named function declaration** -- The code must be a function named `execute` receiving a single `context` parameter. The parameter's type annotation is **optional**; if present it must be exactly `CodeContext`
- **Explicit inputs only** -- Every value user code needs flows in through the action's declared `inputData`; trigger data and prior step outputs are not implicitly reachable
- **Sandboxed execution** -- Code runs in an isolated environment with no filesystem or network access outside of the provided `actions` API, and no third-party package imports

### Competitive Analysis

| Platform   | Code Execution Model                                          | NPM Support                             | Typing / DX                            |
| ---------- | ------------------------------------------------------------- | --------------------------------------- | -------------------------------------- |
| **Apify**  | Full TypeScript actors with `Actor.getInput<T>()` typed input | Full npm (actors are Node.js projects)  | Excellent -- full TypeScript, full IDE |
| **N8N**    | Code node with `NODE_FUNCTION_ALLOW_EXTERNAL` env var         | Allowlisted packages (self-hosted only) | Limited -- no type hints in editor     |
| **Zapier** | Code by Zapier with standard Node.js libs only                | No external npm packages                | Minimal -- web editor, no types        |
| **Make**   | JavaScript module with limited globals                        | No npm packages                         | Minimal                                |

**Sovrium approach**: Takes Apify's typed DX (the function receives a typed context) and pairs it with a Zapier/Make-style closed sandbox — no third-party npm packages, so a config is reproducible and air-gapped by construction with no install step, lockfile, or supply-chain surface. Everything a code action needs arrives through the declared `inputData` or the `actions` API. The `String(function ...)` pattern is unique to Sovrium -- it bridges TypeScript's static type checking with runtime string serialization. It works only because the validator tolerates the annotation loss that serialization forces; a validator demanding the annotation would reject every body this pattern can produce.

### Configuration

#### TypeScript Config (`app.ts`)

In TypeScript config files, the `String()` wrapper serializes the function to a string while preserving full IDE autocompletion and type checking during development:

```typescript
import type { AppConfig, CodeContext } from 'sovrium'

export default {
  automations: [
    {
      name: 'process-order',
      trigger: { type: 'record', table: 'orders', events: ['create'] },
      actions: [
        {
          name: 'transform',
          type: 'code',
          operator: 'runTypescript',
          props: {
            // String() serializes the function for runtime -- IDE gives full type checking!
            code: String(async function execute(context: CodeContext) {
              const { actions, log, inputData } = context

              const sorted = [...inputData.items].sort((a, b) => a.priority - b.priority)

              // Use programmatic action helpers
              const user = await actions.record.read({
                table: 'users',
                filter: {
                  conditions: [{ field: 'id', operator: 'equals', value: inputData.userId }],
                },
              })

              log.info('Processed order', { user: user.name, itemCount: sorted.length })
              return { fullName: user.name, sortedItems: sorted }
            }),
            inputData: {
              userId: '{{trigger.data.userId}}',
              items: '{{trigger.data.items}}',
            },
            timeout: 60000,
          },
        },
      ],
    },
  ],
} satisfies AppConfig
```

**How `String(function ...)` works**: JavaScript's `String()` constructor calls `.toString()` on the function, producing a string like `"async function execute(context) { ... }"`. During development the function is a real TypeScript function with full type checking; at runtime it becomes a string that the sandbox parses and executes. This is a standard JavaScript capability, not a Sovrium-specific language feature.

**The annotation is gone from that output, and cannot be otherwise.** A `.ts` config is transpiled before it runs, so `String()` sees the transpiled function and the `: CodeContext` you wrote is already erased. It could not survive: type annotations are not valid JavaScript, so any transpiler emitting them would emit a file that cannot run. One line reproduces it:

```bash
bun -e 'console.log(String(async function execute(c: {a:1}) { return 1 }))'
# async function execute(context) { ... }
```

This is why the parameter annotation is **optional** at validation time and synthesized by the validator rather than demanded from the author.

#### YAML Config (`app.yaml`)

In YAML config files, the function is written as a regular multiline string. No `String()` wrapper is needed -- YAML's block scalar syntax (`|`) handles multiline strings natively:

```yaml
automations:
  - name: process-order
    trigger:
      type: record
      table: orders
      events: [create]
    actions:
      - name: transform
        type: code
        operator: runTypescript
        props:
          code: |
            async function execute(context) {
              const { actions, log, inputData } = context
              const sorted = [...inputData.items].sort((a, b) => a.priority - b.priority)
              const user = await actions.record.read({
                table: 'users',
                filter: {
                  conditions: [{ field: 'id', operator: 'equals', value: inputData.userId }]
                }
              })
              log.info('Processed order', { user: user.name, itemCount: sorted.length })
              return { fullName: user.name, sortedItems: sorted }
            }
          inputData:
            userId: '{{trigger.data.userId}}'
            items: '{{trigger.data.items}}'
          timeout: 60000
```

### Context Object

The `execute` function receives a single `context` parameter with the following shape:

| Property    | Type   | Description                                                                                                                                          |
| ----------- | ------ | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| `inputData` | object | Template-resolved key-value pairs declared in the action's `inputData`                                                                               |
| `actions`   | object | Callable record: `actions.<name>(input?) => Promise<output>` invokes the named sibling action's handler with `input` shallow-merged into `inputData` |
| `env`       | object | Environment variables (from `$env.*` configuration); values are redacted in logs/errors                                                              |
| `log`       | object | Structured logging (`log.info()`, `log.warn()`, `log.error()`); arguments are redacted before persistence                                            |
| `run`       | object | Per-call metadata; `run.attempt` is the 1-indexed retry attempt number                                                                               |

These five properties are the **complete** context shape. In particular
`context.trigger` and `context.steps` are deliberately **not** exposed:
trigger data and prior step outputs reach user code only through the
action's declared `inputData` (where `{{trigger.data.*}}` and
`{{steps.<name>.<property>}}` templates resolve). That keeps a code action a
pure function of its declared inputs.

### Startup-Time Validation

The TypeScript body of every `runTypescript` action is validated when the
server boots. The HTTP listener does **not** bind unless the check succeeds
-- misconfigured automations cannot reach traffic time.

| Check                 | Failure surfaces as | When                                                                                 |
| --------------------- | ------------------- | ------------------------------------------------------------------------------------ |
| TypeScript validation | `TSValidationError` | Any `code` body fails in-process `tsc` against the ambient `CodeContext` declaration |

The validator prepends `declare const context: CodeContext` to each body
and runs `ts.createProgram` over a virtual file system. A failure carries
the synthetic file path, line, and column inside the user-authored body.

**The parameter annotation is synthesized, not required.** Before compiling,
the validator splices `: CodeContext` onto `execute`'s first parameter when the
author left it unannotated. This is what makes the `String(function ...)`
pattern usable at all -- transpilation erases the annotation, so an author who
writes it correctly still hands the engine an unannotated body -- and it is
also what lets a YAML block scalar be written the obvious way.

Synthesis is deliberately not the same as _skipping_ the check. With
`strict: false`, an unannotated parameter is `any` and every `context.<key>`
access would compile silently, which would discard the entire point of the
`runTypescript` operator. Because the annotation is inserted before `tsc` sees
the body, `context.log.debug` is still a startup failure whether or not the
author typed the annotation. `TS-005` is the acceptance criterion that holds
these two implementations apart; a validator that merely deleted the check
would pass `TS-003` and fail `TS-005`.

An annotation that IS present must still be exactly `CodeContext` (`TS-006`);
aliases and refinements remain out of scope, because the validator type-checks
against the prelude's declaration by name.

This shifts feedback from runtime ("first webhook hit") to boot time --
operators learn about a typo before the listener accepts traffic, and the
running fleet never serves a half-broken automation.

#### Standard-Library Types Are Reachable in Both Source and Binary Modes

User automations frequently reference TypeScript's built-in `lib.es*.d.ts`
generics — `Record<K, V>`, `Partial<T>`, `Pick<T, K>`, `Omit<T, K>`,
`Promise<T>`, `Map<K, V>`, `Set<T>`, `Array<T>` — to type their return
values, intermediate variables, and template literals. The validator MUST
resolve these identifiers regardless of how sovrium is deployed:

- From source (`bun run start`): the in-process `CompilerHost` reads
  `node_modules/typescript/lib/lib.*.d.ts` off disk.
- From the standalone binary (`sovrium start app.yaml`): the binary does
  not ship `node_modules/`. The `lib.*.d.ts` corpus needed by the TS
  compiler MUST be embedded into the binary at build time (alongside the
  other embedded assets)
  and read through the `CompilerHost`'s `readFile` hook from the embedded
  payload — never via `fs.readFileSync` against the host's working
  directory.

A user whose `app.yaml` is accepted by `sovrium start` from source MUST be
accepted by the compiled binary too. The validator's behavior is identical
across deployment surfaces; only the source of `lib.*.d.ts` differs.

#### Every Sandbox Global Must Be Declared to the Validator

The startup validator and the runtime sandbox describe the same world and
MUST agree on its contents. The sandbox's global list is authoritative: if
`src/application/use-cases/automations/action-handlers/code.ts` hands a
value to user code, the validator MUST be able to type-check a body that
uses it. Any name the sandbox grants but the validator cannot resolve is a
capability that is advertised at runtime and unreachable in practice —
the operator's config is rejected at boot for using something the product
gave them.

Most of the sandbox's globals (`JSON`, `Math`, `Date`, `Promise`, `Map`,
`Set`, `Symbol`, `URL`, `URLSearchParams`, `setTimeout`, `clearTimeout`, …)
are declared by TypeScript's default `lib.*.d.ts` corpus, so they satisfy
this rule for free — that is why the lib-reachability work above covers
them. **`Buffer` does not.** It is a Node global declared in `@types/node`,
which the validator deliberately does not load (resolving an external
`@types` package at startup would cost module resolution and declaration
emit on every boot). It therefore needs an explicit ambient declaration in
`CODE_CONTEXT_PRELUDE` alongside the `CodeContext` interface — the same
mechanism that already makes `CodeContext` itself resolvable without an
external module.

This is a distinct failure mode from the lib-reachability ACs. `LIB-001`
and `LIB-002` are about **where** declarations are read from (disk vs the
embedded payload); the identifiers were always declared somewhere. `Buffer`
is declared **nowhere** the validator can see, so no amount of lib
embedding reaches it.

### Secret Redaction

Values resolved from `context.env.*` are treated as secrets. Before a step row
is persisted, the runtime substitutes `***` for every occurrence of those
values in:

- The step's resolved `props` — a prop written as `$env.API_KEY` is expanded for
  dispatch, then stored masked
- The `message` / `stack` of any `Error` thrown from `execute(...)`, and the
  run-level `error` derived from it

Redaction walks the whole value tree (`mapStringsDeep`), so a secret nested
inside an object is masked too. Literal connection secrets
(`oauth2.clientSecret`, `apiKey.key`, `basic.password`, `bearer.token`) are
scrubbed by the same pass.

**Every non-empty env value is redacted, regardless of length.** There is no
minimum-length heuristic: an env var whose value is `'1'` or `'true'` has every
occurrence of that substring masked in the persisted record. Prefer distinctive
values for env vars that are not secrets.

#### Logs and output

The redaction contract, as recorded in [DEC-067](../../../decisions.md):

- **What a step logs.** `context.log.info` / `warn` / `error` entries are redacted per message,
  persisted with the step, and served as `steps[].logs` by `GET /api/automations/runs/:id`.
- **What a step returns.** An env value in a step's `output` is masked in the persisted step row
  (`APP-AUTOMATION-ACTION-CODE-ENV-002`). The trigger response keeps the raw value (ENV-001).

### Restricted Globals

Code actions run with restricted globals — the JavaScript standard library, `Buffer`, WebCrypto and `Intl` — and no filesystem or raw network access. That is a boundary on what the code is handed, not isolation from the host: the code is the operator's own, as trusted as the configuration it sits in (see [code-isolation.md](code-isolation.md) for how a step is kept from stalling the app and how its `timeout` stops it). There is no third-party package
support: a code action cannot `import`, `require`, or otherwise reach an npm
dependency. Everything it needs arrives through the declared `inputData` or
the `actions` API.

| Rule                          | Rationale                                                                                          |
| ----------------------------- | -------------------------------------------------------------------------------------------------- |
| No third-party npm packages   | A config stays reproducible and air-gapped with no install step, lockfile, or supply-chain surface |
| No filesystem access          | Code cannot read/write files on the host                                                           |
| No raw network access         | Network calls must go through `actions.http.request()`                                             |
| No implicit trigger/step data | Every value flows in through the declared `inputData`, keeping the action a pure function          |

The JavaScript standard library (`JSON`, `Math`, `Date`, `Array`, `Object`,
`String`, `Promise`, `Map`, `Set`, …) is available, which covers the
transformation work code actions exist for. Anything beyond it belongs in a
dedicated action type rather than in a user-supplied dependency.

### Return Value

The function's return value becomes the step output, accessible in subsequent steps via template variables:

```yaml
automations:
  - name: transform-and-notify
    trigger:
      type: record
      table: orders
      events: [create]
    actions:
      - name: transform
        type: code
        operator: runTypescript
        props:
          code: |
            async function execute(context) {
              return { greeting: 'Hello, ' + context.inputData.name }
            }
          inputData:
            name: '{{trigger.data.name}}'

      - name: notify
        type: email
        operator: send
        props:
          to: '{{trigger.data.email}}'
          subject: '{{steps.transform.greeting}}'
          body: 'Your order has been processed.'
```

### TypeScript Config DX

The `String(function ...)` pattern requires the `CodeContext` type to be reachable so that developers get full autocompletion. It is declared by the `sovrium.d.ts` that `sovrium types` generates -- a type-only import, erased before the binary ever loads the config:

```typescript
import type { AppConfig, CodeContext } from 'sovrium'

// The CodeContext type describes:
// {
//   inputData: Record<string, unknown>
//   actions: { record: { create, read, update, delete }, email: { send }, http: { request }, ... }
//   env: Record<string, string>
//   log: { info, warn, error }
//   run: { attempt: number }
// }

export default {
  automations: [
    {
      actions: [
        {
          type: 'code',
          operator: 'runTypescript',
          props: {
            code: String(async function execute(context: CodeContext) {
              // Full autocompletion for context.actions.record.read(), etc.
              const result = await context.actions.record.read({
                table: 'users',
                filter: {
                  conditions: [{ field: 'email', operator: 'equals', value: 'alice@test.example' }],
                },
              })
              return { user: result }
            }),
          },
        },
      ],
    },
  ],
} satisfies AppConfig
```

**Implementation note**: `CodeContext` is emitted into the generated `sovrium.d.ts` by `sovrium types`, alongside `AppConfig`. Both are **types only** -- the generated declaration exports no values, so a value import from `'sovrium'` fails at type-check rather than compiling cleanly and then failing at boot.

### Acceptance Criteria

| Spec ID                                         | Criterion                                                                                                                                                                                                                                                                                                   | Status |
| ----------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-AUTOMATION-ACTION-CODE-RUN-001              | Code action parses and executes a named `execute` function from the code string                                                                                                                                                                                                                             | ✅     |
| APP-AUTOMATION-ACTION-CODE-RUN-002              | Context object provides `{inputData, actions, env, log, run}`                                                                                                                                                                                                                                               | ✅     |
| APP-AUTOMATION-ACTION-CODE-RUN-003              | `actions` context provides programmatic access to all action types (record, email, http, etc.)                                                                                                                                                                                                              | ✅     |
| APP-AUTOMATION-ACTION-CODE-RUN-004              | `inputData` passes template-resolved key-value pairs into the execution context                                                                                                                                                                                                                             | ✅     |
| APP-AUTOMATION-ACTION-CODE-RUN-007              | Code action enforces configurable timeout (rejects if execution exceeds limit, default 30s)                                                                                                                                                                                                                 | ✅     |
| APP-AUTOMATION-ACTION-CODE-RUN-008              | Function return value is stored as step output accessible via `{{steps.<name>.<property>}}`                                                                                                                                                                                                                 | ✅     |
| APP-AUTOMATION-ACTION-CODE-RUN-009              | Code executes in a sandboxed environment with no filesystem or raw network access                                                                                                                                                                                                                           | ✅     |
| APP-AUTOMATION-ACTION-CODE-RUN-010              | `String(function execute(context: CodeContext) { ... })` serializes correctly in TypeScript configs                                                                                                                                                                                                         | ✅     |
| APP-AUTOMATION-ACTION-CODE-RUN-011              | YAML multiline code strings with function declarations parse and execute correctly                                                                                                                                                                                                                          | ✅     |
| APP-AUTOMATION-ACTION-CODE-RUN-012              | `log.info()`, `log.warn()`, `log.error()` produce structured log entries with step context                                                                                                                                                                                                                  | ✅     |
| APP-AUTOMATION-ACTION-CODE-RUN-013              | An `inputData` value that is one whole reference, such as `{{dueTasks.records}}` or `{{dueTasks.record}}`, arrives as the list or record it names; a helper such as `{{number …}}` is still re-typed, and text around a reference stays text                                                                | ✅     |
| APP-AUTOMATION-ACTION-CODE-RUN-016              | An `inputData` value that is one whole reference to a trigger's many-to-one relationship field, such as `{{trigger.data.record.contact}}`, arrives as the related record's id (the value a trigger `condition` compares), while `{{trigger.data.record.contact.first_name}}` still reads the related column | ✅     |
| APP-AUTOMATION-ACTION-CODE-RUN-017              | An `inputData` value that is one whole reference to a trigger's single user field, such as `{{trigger.data.record.owner}}`, arrives as the user's id, while `{{trigger.data.record.owner.email}}` still reads the address                                                                                   | ✅     |
| APP-AUTOMATION-ACTION-CODE-TS-001               | `runTypescript` validates body at server startup -- type errors short-circuit `startServer` with `TSValidationError`                                                                                                                                                                                        | ✅     |
| APP-AUTOMATION-ACTION-CODE-TS-002               | `runTypescript` accepts valid TS that uses `context: CodeContext` typing                                                                                                                                                                                                                                    | ✅     |
| APP-AUTOMATION-ACTION-CODE-TS-003               | `runTypescript` accepts an `execute()` body with an unannotated first parameter                                                                                                                                                                                                                             | ✅     |
| APP-AUTOMATION-ACTION-CODE-TS-004               | `runTypescript` flags missing-property access against `CodeContext` (e.g. `context.log.debug`) at server startup                                                                                                                                                                                            | ✅     |
| APP-AUTOMATION-ACTION-CODE-TS-005               | `runTypescript` flags missing-property access on an unannotated `execute()`, proving the synthesized annotation preserves type-checking strength                                                                                                                                                            | ✅     |
| APP-AUTOMATION-ACTION-CODE-TS-006               | `runTypescript` rejects an `execute()` parameter annotated as anything but `CodeContext`                                                                                                                                                                                                                    | ✅     |
| APP-AUTOMATION-ACTION-CODE-ACTIONS-001          | `context.actions.ref('<name>', vars)` invokes a reusable template declared at `app.actions[]` with caller-supplied `$vars` substituted into `inputData`                                                                                                                                                     | ✅     |
| APP-AUTOMATION-ACTION-CODE-ACTIONS-002          | `context.actions.ref(...)` returns the invoked template's output to the caller, who can re-shape it into its own step output                                                                                                                                                                                | ✅     |
| APP-AUTOMATION-ACTION-CODE-ACTIONS-003          | The same template is invokable via both `automations[].$ref` and `context.actions.ref(...)`; both paths converge to identical output for identical input                                                                                                                                                    | ✅     |
| APP-AUTOMATION-ACTION-CODE-ACTIONS-004          | `context.actions.<type>.<operator>(props)` invokes a native action (e.g. `context.actions.http.request`) without requiring an `app.actions[]` template declaration                                                                                                                                          | ✅     |
| APP-AUTOMATION-ACTION-CODE-ACTIONS-005          | A template named `ref` at `app.actions[]` is rejected at server startup as a reserved name (collides with the runtime proxy's reserved `context.actions.ref(...)` method)                                                                                                                                   | ✅     |
| APP-AUTOMATION-ACTION-CODE-ACTIONS-006          | A value a code action passes to `context.actions.<type>.<operator>(props)` is written as given, never rendered as a template                                                                                                                                                                                | ✅     |
| APP-AUTOMATION-ACTION-CODE-ACTIONS-007          | A variable a code action passes to `context.actions.ref('<name>', vars)` is written as given, never rendered as a template                                                                                                                                                                                  | ✅     |
| APP-AUTOMATION-ACTION-CODE-ACTIONS-008          | A variable passed to `context.actions.ref('<name>', vars)` inside a quoted helper argument stays text the helper receives, never template syntax                                                                                                                                                            | ✅     |
| APP-AUTOMATION-ACTION-CODE-ACTIONS-009          | A record a code action writes with `context.actions.record.create(...)` starts the record automations of its table, as the same write by a record step does                                                                                                                                                 | ✅     |
| APP-AUTOMATION-ACTION-CODE-ACTIONS-010          | A record written with `context.actions.record.create(...)` by a code action that itself runs inside a branch path starts the record automations of its table                                                                                                                                                | ✅     |
| APP-AUTOMATION-ACTION-CODE-ACTIONS-011          | `context.actions.record.update({ table, filter, data })` with an `id equals` filter changes that row and resolves to `{ updated, ids }`: how many rows it changed and their ids                                                                                                                             | ✅     |
| APP-AUTOMATION-ACTION-CODE-ACTIONS-012          | `context.actions.record.update({ table, id, data })` changes the row with that id, and only that row, and resolves to `{ updated: 1, ids: [id] }`                                                                                                                                                           | ✅     |
| APP-AUTOMATION-ACTION-CODE-ACTIONS-013          | An `http` call from code is refused like the same step in the configuration: a `timeout` outside 1000-120000 ms or given as text, or `http.request` without a `method`, fails the step with an error naming the setting, sends nothing and is not retried                                                   | ✅     |
| APP-AUTOMATION-ACTION-CODE-ACTIONS-014          | `context.actions.connection.call(...)` with a `paginate` of zero, above 1000 or fractional fails the step with an error naming `paginate`, rather than being cut to 1000 pages, and sends nothing                                                                                                           | ✅     |
| APP-AUTOMATION-ACTION-CODE-ACTIONS-015          | `context.actions.webhook.send(...)` with a `method` other than GET, POST, PUT, PATCH or DELETE fails the step with an error naming `method`, and sends nothing                                                                                                                                              | ✅     |
| APP-AUTOMATION-ACTION-CODE-ACTIONS-016          | `context.actions.http.post(...)` with a number as a header value and a list as the body sends them: the header as its text, the list as JSON                                                                                                                                                                | ✅     |
| APP-AUTOMATION-ACTION-CODE-ACTIONS-017          | A code step that builds a calendar invite with `context.actions.calendar.exportIcs(...)` mails it with `context.actions.email.send(...)`, naming the file it just built by its key                                                                                                                          | ✅     |
| APP-AUTOMATION-ACTION-CODE-ACTIONS-018          | A text passed to a named code action with `context.actions.ref` arrives as the text it is, whatever it contains, and a number or a yes/no as itself; a word where the code expects no quotes is refused before the code runs, naming the action and the variable                                            | ✅     |
| APP-AUTOMATION-ACTION-CODE-ACTIONS-REGRESSION-4 | An outbound action a code step calls is held to its settings, and a call within them reaches the partner                                                                                                                                                                                                    | ✅     |
| APP-AUTOMATION-ACTION-CODE-ACTIONS-REGRESSION-3 | A lead a code step writes is scored by the record automation, at the top level and inside a path                                                                                                                                                                                                            | ✅     |
| APP-AUTOMATION-ACTION-CODE-ENV-001              | `context.env` exposes config-declared env vars to user code                                                                                                                                                                                                                                                 | ✅     |
| APP-AUTOMATION-ACTION-CODE-ENV-002              | Env values RETURNED by user code are masked (`***`) in the `output` of persisted run history                                                                                                                                                                                                                | ✅     |
| APP-AUTOMATION-ACTION-CODE-ENV-003              | Error stack/message containing env values are redacted in persisted run history                                                                                                                                                                                                                             | ✅     |
| APP-AUTOMATION-ACTION-CODE-LIB-001              | `runTypescript` accepts an `execute()` body whose return type or locals reference `Record<K, V>`: the standard-library generic resolves at boot from source                                                                                                                                                 | ✅     |
| APP-AUTOMATION-ACTION-CODE-LIB-002              | `runTypescript` accepts a body that references `Partial<T>`, `Pick<T, K>`, `Omit<T, K>`: `lib.es5.d.ts` utility types are all reachable                                                                                                                                                                     | ✅     |
| APP-AUTOMATION-ACTION-CODE-LIB-003              | `runTypescript` accepts a body that calls `Buffer`, since every global the runtime sandbox grants is declared to the startup validator                                                                                                                                                                      | ✅     |
| APP-AUTOMATION-ACTION-CODE-LIB-004              | `runTypescript` accepts a body calling WebCrypto: `crypto.randomUUID()` returns a real UUID and `getRandomValues` fills the buffer with non-zero bytes                                                                                                                                                      | ✅     |
| APP-AUTOMATION-ACTION-CODE-LIB-005              | `runTypescript` accepts an `execute()` body that calls `Intl`. Locale and timezone formatting is reachable inside the sandbox, proven by fr-FR day-first dates and an Asia/Tokyo hour shift                                                                                                                 | ✅     |
| APP-AUTOMATION-ACTION-CODE-LOG-001              | `context.log.info`, `warn` and `error` calls reach the run history: the run's step in `GET /api/automations/runs/:id` lists each entry with its level and message, in call order                                                                                                                            | ✅     |
| APP-AUTOMATION-ACTION-CODE-LOG-002              | An env value passed to `context.log` is masked as `***` in the persisted log, like a returned or thrown one                                                                                                                                                                                                 | ✅     |
| APP-AUTOMATION-ACTION-CODE-LOG-003              | A logged message never keeps any 8-character piece of an env value, wherever a length cap cuts it: a secret cut in half by a cap is masked like a whole one                                                                                                                                                 | ✅     |
| APP-AUTOMATION-ACTION-CODE-LOG-REGRESSION       | What a code action logs is readable, and redacted, in its run history                                                                                                                                                                                                                                       | [ ]    |
| APP-AUTOMATION-ACTION-CODE-LOG-REGRESSION-2     | A secret at the length cap of a log entry is masked in its run history                                                                                                                                                                                                                                      | ✅     |
| APP-AUTOMATION-ACTION-CODE-RUN-REGRESSION-3     | A digest code step reads the tasks a record list returned as a list                                                                                                                                                                                                                                         | ✅     |
| APP-AUTOMATION-ACTION-CODE-ACTIONS-REGRESSION   | What a code action passes to an action is written as given                                                                                                                                                                                                                                                  | [ ]    |

> **Values in a named or nested program**: `APP-AUTOMATION-DEFINITION-055` to `-057` extend `ACTIONS-018` to a `$ref`, a
> loop, a branch and a named loop. Their rows are in
> [automation-definitions.md](../automation-definitions.md), the story of named actions (DEC-2114).

> **What LOG-003 holds.** A log entry is cut twice: at 2 000 characters when user code calls
> `context.log`, then at 500 when the step is persisted. The first cut comes before masking, so on
> its own it would leave a piece of a secret that straddles it — but persistence masks before its
> own 500-character cut, and that cut drops everything the first one left. The criterion holds the
> order in place.

> **Broader `lib.*.d.ts` and binary-mode coverage**: `Promise<T>` return types, `Map<K, V>` and `Set<T>`, and the compiled binary are covered by `US-INFRASTRUCTURE-BINARY-PACKAGING-TIER-005` in `docs/user-stories/as-developer/infrastructure/binary-packaging-tier.md` (specs `CLI-PACKAGING-TS-VALIDATOR-LIB-001..003`).

### Implementation References

- **Schema**: `src/domain/models/app/automations/actions/code/run-typescript.ts`
- **Index**: `src/domain/models/app/automations/actions/code/index.ts`
- **TypeScript validator**: `src/infrastructure/automations/typescript-validator/`
- **Secret redactor**: `src/application/use-cases/automations/redact-secrets.ts`, applied at the persistence boundary in `src/application/use-cases/automations/run/step-executor.ts`
- **Runtime executor**: `src/application/use-cases/automations/action-handlers/code.ts`
- **Sandbox global list ↔ validator prelude**: the sandbox object built in `src/application/use-cases/automations/action-handlers/code.ts` and `CODE_CONTEXT_PRELUDE` in `src/infrastructure/automations/typescript-validator/layer.ts` are two halves of one contract — a global added to the former without a declaration reachable by the latter turns every config that uses it into a boot failure (`LIB-003`)
- **Standard-library reachability**: `specs/automations/actions/code.spec.ts` (LIB-001..002, source-mode `Record`/`Partial`/`Pick`/`Omit`; LIB-003 covers the `Buffer` ambient declaration) + `specs/infrastructure/binary-packaging-tier/typescript-validator-lib-types.spec.ts` (broader source-mode lib + binary-mode contract; owned by `US-INFRASTRUCTURE-BINARY-PACKAGING-TIER-005`)
