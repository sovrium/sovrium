# Assets — Sample Data

> **Feature Area**: Assets
> **Schema**: `src/domain/models/app/assets/asset.ts` (`sampleData`)
> **Decisions**: DEC-358 rule 5 (sample data), DEC-327 (`assets`)
> **Sibling**: [assets.md](assets.md) — declaring private files beside the config

## US-ASSETS-SAMPLE-DATA: Asset sample data

**As a** developer,
**I want to** give each template asset the sample values it is meant to be read with,
**so that** I, a reviewer or an operator can preview an invoice or a reminder email exactly as it renders — from the CLI or the console — without running the automation that feeds it.

### Overview

A template asset (`html`, `svg`, `partial`, `text`, `docx`, `xlsx`, `pptx`) may declare `sampleData`, shaped like the `data` of the action that reads it:

- **the path of a declared `data` asset** (`samples/invoice.json`, `.yaml`, `.yml`) — the file is versioned and reviewed beside the template; or
- **an object** written in the config, for a few values.

Sample data is read by `sovrium render` (when `--data` is not given) and by the console's template preview. **An automation run never reads it**: a run renders with the `data` its step resolves, and with nothing when it has none, so a sample can never leak into a real invoice.

| When                                                                      | `validate` refuses it with                                                                            |
| ------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| `sampleData` names a path no `data` asset declares                        | `asset "templates/invoice.html": sampleData "samples/invoce.json" is not a declared data asset`       |
| The sample file is not valid JSON or YAML                                 | `asset "samples/invoice.json" is not valid JSON` (or YAML), with the parser's line                    |
| `sampleData` sits on an image, a font, a PDF, a stylesheet or a data file | `sampleData previews a template; only an html, svg, partial, text, docx, xlsx or pptx asset takes it` |

### Configuration

```yaml
assets:
  - path: templates/invoice.html
    sampleData: samples/invoice.json
  - path: samples/invoice.json
  - path: templates/reminder-email.html
    sampleData:
      invoice: { number: INV-2026-042, total: 1234.5, dueDate: '2026-11-15' }
      customer: { name: Atelier Dupont }
```

### Acceptance Criteria

| Spec ID                           | Criterion                                                                                                            | Status |
| --------------------------------- | -------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-ASSETS-SAMPLE-DATA-001        | A template asset whose sampleData names a declared JSON or YAML data asset, or is an object, is accepted by validate | ✅     |
| APP-ASSETS-SAMPLE-DATA-002        | sampleData naming a path no data asset declares is refused by validate, naming the asset and the path                | ✅     |
| APP-ASSETS-SAMPLE-DATA-003        | A sample data file that is not valid JSON or YAML is refused by validate, naming the file                            | ✅     |
| APP-ASSETS-SAMPLE-DATA-004        | sampleData on an asset that is not a template is refused by validate                                                 | ✅     |
| APP-ASSETS-SAMPLE-DATA-005        | An automation rendering the asset never reads its sample data                                                        | ✅     |
| APP-ASSETS-SAMPLE-DATA-REGRESSION | A developer ships an invoice template with its sample file, and a real run renders only the run's values             | ✅     |

### Implementation References

- **Schema**: `src/domain/models/app/assets/asset.ts` (`sampleData`, `TEMPLATE_ASSET_KINDS`)
- **App-level checks** (declared data asset, parse): beside the existing asset checks that need the filesystem
- **Readers**: `sovrium render` ([render-command.md](../cli/render-command.md)), the console preview (`as-business-admin/admin/console/dashboard/templates-preview.md`)
