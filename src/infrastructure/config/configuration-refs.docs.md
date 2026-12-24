# Multi-File Configs with `$ref`

> One file stops being readable somewhere around the third table. `$ref` splits a YAML or JSON config across as many files as you like, with no change to the resulting object.

`$ref` splits a YAML or JSON config across files. An object whose only key is `$ref`, pointing at a path, is replaced by that file's contents.

```yaml
name: crm-workspace
version: 2.0.0

auth:
  $ref: ./config/auth.yaml

design:
  $ref: ./config/design.yaml

tables:
  - $ref: ./config/tables/companies.yaml
  - $ref: ./config/tables/contacts.yaml

pages:
  - $ref: ./config/pages/sign-in.yaml

agents:
  - $ref: ./config/agents/records-assistant.yaml
```

Each partial holds exactly the object it stands in for:

```yaml
id: 1
name: Companies
fields:
  - { id: 1, name: name, type: single-line-text, required: true }
  - { id: 2, name: website, type: url }
```

## The rules

- A path resolves relative to the file that holds it.
- A YAML file may include a JSON partial and the reverse; each is read by its own extension.
- A reference replaces a whole object value or a whole array element.
- Every reference is resolved before validation, so rules across files (an automation naming a table elsewhere) are still checked.
- A path contains a `/`, a `\` or a `.`. A bare name (`plan-card`) places the component template of that name instead.
- In a TypeScript config, use ordinary imports; `$ref` means nothing there.

:::details When a reference is refused

- A file that includes itself, directly or through a chain: `Circular $ref detected`.
- A bare name that matches no component template. The error shows the file form to write instead (`./plan-card.yaml`).
- A path outside `SOVRIUM_PROJECT_DIR`, when it is set. It is refused before the file is opened:

```text
$ref resolves outside the project directory: ../../secrets.yaml
The project directory is /srv/my-app, and the whole config graph must stay inside it.
```

A path counts where it really lands: a link inside the project that leads outside it is outside. To read files kept outside the project, list their folder under `sharedFolders`. Leave `SOVRIUM_PROJECT_DIR` unset when you run the binary yourself.

:::

## Folders shared by several apps

A `$ref` may point into a folder outside the app once the app lists it under `sharedFolders`. **Shared Folders** has the rules.

## Errors name their file

`sovrium validate`, `start` and `build` list each problem under the file it is in, by its path from the root config's folder:

```text
Error: Validation failed.

2 problems

app.yaml
  Missing key
    at ["tables"][0]["fields"][0]["name"]

config/pages/sign-in.yaml
  Unknown property 'elemnt' on component type 'text'
    at pages[0].components[0]
    Did you mean 'element'?
    Accepted here: type, children, props, content, interactions, responsive, visibility, i18n, session, element, required
```

The `at` path is a position in the assembled config, so the heading tells you which file to open. A field-type error names its file at the start of the line: `companies.yaml: Unknown field type "web-site" in field "website"`.

## Editor help inside a partial

`sovrium schema --output schemas/app.json` also writes one schema per top-level key under `schemas/app/`. Point a partial holding a whole array at it:

```yaml
# yaml-language-server: $schema=../../schemas/app/tables.json
- id: 1
  name: Companies
  fields:
    - { id: 1, name: name, type: single-line-text, required: true }
```

That fits `tables: { $ref: ./config/tables.yaml }`. No per-key schema describes a partial holding one table; leave it unmapped.

## The `config/` convention

Keep one purpose per file. A collection (tables, pages, automations, components) gets one file per entity once it has more than one member, under `config/<collection>/` (`config/tables/contacts.yaml`, `config/pages/home.yaml`, `config/automations/welcome.yaml`, `config/components/hero.yaml`); a collection with one member stays inline. A singleton (`auth`, `design`) gets one file at `config/<singleton>.yaml`. Scalars stay in the root file, which then reads as a table of contents. Nothing enforces it.

```text
app.yaml               # name, version, and the $ref map
config/
  auth.yaml            # singleton
  design.yaml          # singleton
  tables/
    companies.yaml     # one entity per file
    contacts.yaml
  pages/
    home.yaml
    sign-in.yaml
  automations/
    welcome.yaml
  components/
    hero.yaml
```

## Imports write into the right file

`sovrium design-system import --write` writes each changed value into the partial that holds it, and a new value into the file holding its parent. The include itself is kept, and every other line is untouched.

:::details When an import write is refused

- A partial outside the root config's folder is read but never written; the import is refused.
- The whole result is validated first. One refusal anywhere writes nothing anywhere.
- With `--page`, only the files the dry run lists are written.

:::
