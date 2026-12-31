# Action Types: Sovrium Engine Actions

> **Feature Area**: Automations - Engine Operators
> **Schema**: `src/domain/models/app/automations/actions/sovrium/index.ts`

---

## US-AUTOMATIONS-ACTIONS-SOVRIUM: Validate a Config From Inside a Config

**As a** developer,
**I want to** decode a candidate app config against AppSchema from inside a running app,
**so that** an automation that receives or generates a config can tell whether it would boot before acting on it — without shelling out to the CLI and without a second, looser validator that could disagree with the real one.

`sovrium/*` is the namespace for operators that address the engine itself, as opposed to the families that transform a run's data (`data/*`) or reach the outside world (`http/*`, `email/*`). Its operators are `validateConfig` and `validateBundle`.

### Configuration

```yaml
automations:
  - name: review-submitted-config
    trigger:
      type: webhook
      method: POST
    actions:
      - name: checkConfig
        type: sovrium
        operator: validateConfig
        props:
          config: '{{trigger.data.config}}'
          format: auto
      - name: recordOutcome
        type: record
        operator: create
        props:
          table: submissions
          data:
            is_valid: '{{steps.checkConfig.valid}}'
            errors: '{{steps.checkConfig.errors}}'
```

`config` accepts the config **object** (what a `code` action holds) or a serialized **string**. `format` reads the string arm only: `json` (default), `yaml`, or `auto` (try JSON, then YAML).

### Design Notes

**The candidate is read verbatim.** Every other action resolves its props through the run loop, which rewrites `{{...}}` anywhere inside a string and resolves `$env.X` against the host app. For a whole candidate config authored by someone else — a webhook payload, a language model — that is wrong twice over: a `{{...}}` the config legitimately contains would be rewritten before decoding (so the engine validates something the caller never submitted), and an `$env.X` inside it would resolve against the **host's** environment. This action therefore reads the raw, pre-substitution props and dereferences exactly one thing: a prop whose entire value is a single `{{path}}`, which is the ordinary way to point at a webhook payload.

**An invalid config is a success.** The action always returns `status: 'success'` with `{ valid: false, errors }`. A failure status would make `await context.actions.sovrium.validateConfig(...)` reject inside a `code` action on the _expected_ case of a generate-and-check loop, would fire any configured `retry` on a deterministic verdict, and at top level would mark the run failed and skip every later step. `status: 'failure'` is reserved for a genuine fault — a missing `config` prop.

**No `url`, `path`, or `file` prop.** Each would turn a webhook-reachable action into an SSRF probe or an arbitrary-file read. A caller that needs a config from elsewhere fetches it with an `http` or `file` step, which carry their own outbound guards, and passes the value in.

**A candidate must be a tree, not a shared graph.** A config parsed from JSON or YAML is a tree. YAML aliases are shared references, so a candidate whose parsed graph holds a node reachable by more than one path is refused before it is decoded, whatever its size (`-007`). `$ref` is the documented way to split a config into files, and it is unaffected. The check sits at the one place every config is decoded (`decodeAppConfigObject`), so `sovrium validate` applies it to a local file too, and it answers an ordinary `{ valid: false, errors }` verdict: an unacceptable config is data, not a fault.

### Checking a stored bundle — `validateBundle`

A deploy intake receives an archive written by `sovrium bundle`, stores it, and must know it is sound **before** any machine applies it. `validateBundle` checks the archive stored at `objectKey` in this app's own storage:

```yaml
automations:
  - name: deploy
    trigger:
      type: webhook
      method: POST
      auth:
        type: session
    actions:
      - name: checkBundle
        type: sovrium
        operator: validateBundle
        props:
          objectKey: '{{trigger.data.body.objectKey}}'
      - name: recordDeployment
        type: record
        operator: create
        props:
          table: deployments
          data:
            app: '{{steps.checkBundle.name}}'
            is_valid: '{{steps.checkBundle.valid}}'
            report: '{{steps.checkBundle.errors}}'
```

In order, it:

1. reads the archive at `objectKey`;
2. reads its `manifest.json` against the bundle manifest rule (format, version, engine, app, configHash, entries);
3. checks every entry the manifest lists against its size and sha256, and that the archive holds nothing the manifest does not list;
4. decodes `project/app.json` exactly as `validateConfig` decodes a candidate.

It answers `{ valid, name, manifest, errors }`: `name` is the app name the manifest carries, `manifest` is `{ app: { name, slug }, configHash, engineVersion, createdAt }`, and `errors` lists every check that failed — `project/app.json does not match its sha256` for an altered entry, the validator's report for a refused config. `name` and `manifest` are `null` when no manifest could be read.

**A bad bundle is a verdict; a missing one is a fault.** Everything about the archive's CONTENT — not an archive at all, no readable manifest, an altered entry, a config AppSchema refuses — answers `valid: false` with the reason, so an intake can record a failed deployment and show the developer why. Only a key with nothing stored under it fails the step, because that is the caller's mistake, not the uploader's.

**Integrity first, then the config.** The config is decoded only when every entry matches the manifest: a report about a config that is not the one the manifest describes would be a report about the wrong thing.

**From storage only.** Like `validateConfig`, it takes no `url`, `path` or inline archive: the archive comes from this app's own storage, where an upload with its own size limit and attribution put it. The object is read from the store, not from this app's storage catalog: a bundle another app wrote into a shared bucket is checked like one this app uploaded, its size read from the store and refused over 100 MiB before a byte is downloaded.

### Acceptance Criteria

| Spec ID                                           | Criterion                                                                                                                                                                                                                                                                                         | Status |
| ------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-AUTOMATION-ACTION-SOVRIUM-VALIDATE-CONFIG-001 | Valid config decodes to `{ valid: true }` and chains into a later step                                                                                                                                                                                                                            | ✅     |
| APP-AUTOMATION-ACTION-SOVRIUM-VALIDATE-CONFIG-002 | Invalid config decodes to `{ valid: false }` naming the offending key                                                                                                                                                                                                                             | ✅     |
| APP-AUTOMATION-ACTION-SOVRIUM-VALIDATE-CONFIG-003 | A `{{...}}` literal inside the candidate is validated verbatim, not substituted                                                                                                                                                                                                                   | ✅     |
| APP-AUTOMATION-ACTION-SOVRIUM-VALIDATE-CONFIG-004 | A `$env` reference inside the candidate is not resolved against the host environment                                                                                                                                                                                                              | ✅     |
| APP-AUTOMATION-ACTION-SOVRIUM-VALIDATE-CONFIG-005 | Callable from a code action as `context.actions.sovrium.validateConfig`                                                                                                                                                                                                                           | ✅     |
| APP-AUTOMATION-ACTION-SOVRIUM-VALIDATE-CONFIG-006 | A malformed config string is a `{ valid: false }` verdict, not a failed run                                                                                                                                                                                                                       | ✅     |
| APP-AUTOMATION-ACTION-SOVRIUM-VALIDATE-CONFIG-007 | A YAML alias bomb is refused as a `{ valid: false }` verdict, not decoded                                                                                                                                                                                                                         | ✅     |
| APP-AUTOMATION-ACTION-SOVRIUM-VALIDATE-BUNDLE-001 | A bundle written by `sovrium bundle` and stored in the app validates, exposing its name and manifest                                                                                                                                                                                              | ✅     |
| APP-AUTOMATION-ACTION-SOVRIUM-VALIDATE-BUNDLE-002 | An entry altered after the bundle was written makes it invalid, naming the entry, and the run goes on                                                                                                                                                                                             | ✅     |
| APP-AUTOMATION-ACTION-SOVRIUM-VALIDATE-BUNDLE-003 | A consistent bundle carrying a config AppSchema refuses is invalid with the validation report                                                                                                                                                                                                     | ✅     |
| APP-AUTOMATION-ACTION-SOVRIUM-VALIDATE-BUNDLE-004 | A stored object that is not a bundle archive is invalid with an error saying so                                                                                                                                                                                                                   | ✅     |
| APP-AUTOMATION-ACTION-SOVRIUM-VALIDATE-BUNDLE-005 | An object key with nothing stored under it fails the step, naming the key                                                                                                                                                                                                                         | ✅     |
| APP-AUTOMATION-ACTION-SOVRIUM-VALIDATE-BUNDLE-006 | An archive that unpacks past 256 MiB is invalid, naming the cap, and is never unpacked whole                                                                                                                                                                                                      | ✅     |
| APP-AUTOMATION-ACTION-SOVRIUM-VALIDATE-BUNDLE-007 | A bundle another app wrote into the shared object store validates by its key, though this app never catalogued it                                                                                                                                                                                 | ✅     |
| APP-AUTOMATION-ACTION-SOVRIUM-VALIDATE-BUNDLE-008 | A stored object weighing more than 100 MiB fails the step by the size the store reports, though this app never catalogued it                                                                                                                                                                      | ✅     |
| APP-AUTOMATION-ACTION-SOVRIUM-VALIDATE-BUNDLE-009 | A run someone started by hand checks no file a table field stores, by key, and fails with `Resource not found` exactly as for a key nothing holds; a bundle the control plane stored, which this app never catalogued, is still checked, and an admin who started it reads the step's own answers | ✅     |
| APP-AUTOMATION-ACTION-SOVRIUM-VALIDATE-BUNDLE-010 | An archive holding one config file in place of the whole release, its manifest naming that file, is invalid, naming the missing `project/app.json`                                                                                                                                                | ✅     |
| APP-AUTOMATION-ACTION-SOVRIUM-REGRESSION-2        | A member checks bundles by hand, and reaches only what the control plane stored                                                                                                                                                                                                                   | ✅     |

### Implementation References

- **Schema**: `src/domain/models/app/automations/actions/sovrium/validate-config.ts`, `src/domain/models/app/automations/actions/sovrium/validate-bundle.ts`
- **Handler**: `src/application/use-cases/automations/action-handlers/sovrium.ts`
- **Decoder**: `src/application/use-cases/config/decode-app-config.ts` (shared with `sovrium validate`)
- **Bundle checks**: `bundleManifestSchema` (`src/application/use-cases/server/bundle-manifest.ts`), `verifyBundle` (`src/application/use-cases/server/bundle-verification.ts`)
- **Decision**: DEC-351
- **E2E Spec**: `specs/automations/actions/sovrium.spec.ts`
