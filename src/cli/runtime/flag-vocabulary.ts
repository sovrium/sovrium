/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The CLI's flag vocabulary: which flags take a value and which stand alone.
 * What a command line holds outside it is `unknown-flag.ts`'s question; how a
 * flag is READ is `flag-schema.ts`.
 */

export const FLAG_VALUE_OPTIONS = [
  '--output',
  '--template',
  // Listed here as well as in KNOWN_VALUE_FLAGS: omitting a value-flag leaves
  // its value in the positional stream, so `sovrium init --from-url <url> ./dir`
  // would treat the URL as the target directory.
  '--from-url',
  // `sovrium init --from-bundle <source> --expect-sha256 <hex>`. Both lists, same
  // reason: absent here, the source would be read as the target directory.
  '--from-bundle',
  '--expect-sha256',
  '--publicDir',
  '--name',
  '--password',
  // `sovrium seed` — every one of these MUST be listed here as well as in
  // KNOWN_VALUE_FLAGS. Omitting a value-flag leaves its value in the positional
  // stream, so `sovrium seed --mode upsert app.yaml` would treat the string
  // `upsert` as the config path and report "file not found: upsert".
  '--dir',
  '--mode',
  '--table',
  '--today',
  // `sovrium design-system --format md|json`. Listed here as well as in
  // KNOWN_VALUE_FLAGS: omitting a value-flag leaves its value in the positional
  // stream, so `sovrium design-system --format json app.yaml` would treat the
  // string `json` as the config path.
  '--format',
  // `sovrium docs --lang en --section tables`. Same rule: absent here, `en`
  // would be read as the article address and `docs --lang en` would refuse a
  // section nobody registered.
  '--lang',
  '--section',
  '--language', // `sovrium init --language fr`: absent, `fr` would be read as the directory.
  // `sovrium docs --export <dir>`. Both lists: absent, the directory is read as the address.
  '--export',
  // `sovrium mcp --project <dir>`. Both lists again, and this one bites in a
  // way the others do not: `--project /tmp/app` leaves `/tmp/app` in the
  // positional stream, where `isConfigFile` matches it on the `/` and rewrites
  // the whole invocation into an implicit `start`. `--apps <file>` likewise.
  '--project',
  '--apps',
  // `sovrium library`. Both lists, same reason: absent here, `--into
  // apps/site/app.yaml` would leave a path in the positional stream, and
  // `--set headline=…` a value read as the entry id.
  '--kind',
  '--category',
  '--set',
  '--as',
  '--into',
  '--tag',
  '--limit',
  // `sovrium skills --target agents`, `sovrium check --about <name>`: both lists.
  '--target',
  '--about',
  // `sovrium changelog --since 0.26.0`. Both lists: absent here, `0.26.0` would
  // be read as the version argument and the request refused as two views.
  '--since',
  // `sovrium restore <file> --data-dir <dir>`. Both lists: absent here, the
  // directory would be read as the backup file.
  '--data-dir',
  // `sovrium render <asset> --data <file> --out <file> --locale <code> --config <file>`.
  '--data',
  '--out',
  '--locale',
  '--config',
  // `sovrium login` / `sovrium deploy`. Both lists, and `--host` bites hardest:
  // absent here, `login --host https://…` leaves a URL in the positional
  // stream, where `isConfigFile` matches it on the `/` and boots a server.
  '--host',
  '--api-key',
  '--app',
  // `sovrium deploy --from-preview <id>`: absent, the id would be read as the config path.
  '--from-preview',
  // `sovrium deploy --env <file>`, `sovrium env push --plain <NAME>`,
  // `sovrium seed --confirm <slug>`. Both lists: absent here, the file or the
  // name would be read as the config path.
  '--env',
  '--plain',
  '--confirm',
  // `sovrium seed --request <file> --report <file>`. Both lists: absent here,
  // the file would be read as the config path.
  '--request',
  '--report',
  // `sovrium design-system import <path> --from figma`. Both lists: absent here,
  // `figma` would be read as the source path.
  '--from',
  // `sovrium report --feature <kind> | --request-id <id>`. Both lists: absent
  // here, the kind or the id would be read as the config path.
  '--feature',
  '--request-id',
  // `sovrium import`. Both lists: absent here, `--only tables` would read
  // `tables` as the snapshot path, and `--prefix crm_` would read `crm_`.
  '--only',
  '--prefix',
  '--token-env',
  // `sovrium design-system --format bundle --pages --page dashboard`. Both lists:
  // absent here, `dashboard` would be read as the config path.
  '--page',
  // `sovrium design-system --pages --records 2 --now <instant> --state <page>:<k>=<v>`.
  '--records',
  '--now',
  '--state',
  // `sovrium client --audience <role|all>`. Both lists: absent here, the role
  // would be read as the config path.
  '--audience',
  // `sovrium automations test --step <name> --from-run <id> --input <file>`.
  // Both lists: absent here, the value would be read as the config path.
  '--step',
  '--from-run',
  '--input',
  // `sovrium automations held --run <id>`.
  '--run',
  // `sovrium organizations create --owner <email>`, `sovrium seed|automations test --organization <id>`.
  '--owner',
  '--organization',
  // `sovrium translations check --to fr --to de`. Both lists: absent here, `fr`
  // would be read as the config path.
  '--to',
  // `sovrium preview --branch <name>`, `sovrium init --ci-workflow <forge>`. Both
  // lists: absent here, the name or the forge would be read as the config path.
  '--branch',
  '--ci-workflow',
  // `sovrium reload --message <text>`: without it here the note is read as the
  // positional config path.
  '--message',
  '--memory-limit',
  // `sovrium refresh --view <id>`: absent here, the id is read as the config path.
  '--view',
  '--latest', // `sovrium update --check --latest <version>`: absent, a version is a config path.
] as const

/** Commands that use two-level noun-verb dispatch (verb in 2nd positional slot). */
export const NOUN_VERB_COMMANDS = [
  'admin',
  'secret',
  'signature',
  'automations',
  'organizations',
  'storage',
  'translations',
] as const

/**
 * The set of flags the CLI recognizes. Anything else passed with a `--` or
 * `-X` prefix is rejected with an error that names the offending flag, so a
 * typo (`--definitely-not-a-flag-xyzzy`) does not silently fall through to
 * the implicit `start` command and emit a misleading "No configuration
 * provided" message.
 */
export const KNOWN_BOOLEAN_FLAGS: ReadonlySet<string> = new Set([
  '--help',
  '-h',
  '--version',
  '-v',
  '--watch',
  '-w',
  '--force',
  '--no-publicDir',
  // `sovrium init --typescript`, `sovrium init --git`. Absent from this set,
  // `findUnknownFlag` rejects each outright, as if the operator had erred.
  '--typescript',
  '--git',
  // `sovrium init --from-url|--from-bundle <source> --inspect`: judge it and write nothing.
  '--inspect',
  // `sovrium init --from-bundle <source> --with-demo-data`: the admin and seed/, once.
  '--with-demo-data',
  // `sovrium seed --dry-run`, `sovrium migrate --dry-run`
  '--dry-run',
  // `sovrium migrate --check`.
  '--check',
  // `sovrium migrate --allow-destructive`.
  '--allow-destructive',
  // `sovrium migrate --encrypt-fields | --decrypt-fields`: the stored values of
  // the write-only fields declaring `encrypted`, rewritten to envelopes or back.
  '--encrypt-fields',
  '--decrypt-fields',
  // `sovrium docs --full`, `sovrium docs --list-sections`.
  '--full',
  '--list-sections',
  // `sovrium validate --json`.
  '--json',
  // `sovrium advise --database --strict`: read the database read-only; exit 1 on a high finding.
  '--database',
  '--strict',
  // `sovrium library add --no-wire`.
  '--no-wire',
  // `sovrium library add <provider> --all [--yes]`.
  '--all',
  '--yes',
  // `sovrium library add <id> --update`: replace the installed fragment in place.
  '--update',
  // `sovrium seed --remote`: seed the app the project's link file names, on the
  // signed-in cloud. A plain `sovrium seed` stays local, link or not.
  '--remote',
  // `sovrium seed --baseline`: record what a reset puts back on each kept account.
  '--baseline',
  // `sovrium seed --remove`: take the sample records out.
  '--remove',
  // `sovrium changelog --list`.
  '--list',
  '--insecure-skip-checksum', // `sovrium update`: opt out of the fail-closed checksum
  '--email', // `sovrium render`: as `email/send` delivers it
  // `sovrium login --open | --status | --logout`, `sovrium deploy --no-wait`.
  '--open',
  // `sovrium login --device`: the code flow instead of the one-click return.
  '--device',
  '--status',
  '--logout',
  '--no-wait',
  // `sovrium dev --no-open`: boot without opening the browser.
  '--no-open',
  // `sovrium dev --external-database`: the DATABASE_URL database is meant for dev.
  '--external-database',
  // `sovrium admin create --password-stdin`: the password off the command line.
  '--password-stdin',
  // `sovrium init --allow-code`: create a remote template that contains code.
  '--allow-code',
  // `sovrium init --template <name> --no-demo`: the template without its declared demo.
  '--no-demo',
  // `sovrium preview --allow-production-env`: an --env file with credentials.
  '--allow-production-env',
  // `sovrium deploy --seed`: seed the app, if-empty, once it is live.
  '--seed',
  // `sovrium deploy --ci`, `sovrium preview --ci`: no prompt, JSON lines on stdout.
  '--ci',
  // `sovrium preview --branch <name> --delete`: remove that branch's preview.
  '--delete',
  // `sovrium env push --overwrite | --redeploy`.
  '--overwrite',
  '--redeploy',
  // `sovrium design-system import --write`: write the design instead of printing it.
  '--write',
  // `sovrium report --security | --last-error`.
  '--security',
  '--last-error',
  // `sovrium import --apply` (write, then seed) and `import fetch --skip-attachments`.
  '--apply',
  '--skip-attachments',
  // `sovrium design-system --format bundle --pages`: add the app's pages to the bundle.
  '--pages',
  // `sovrium design-system --pages --prototype[=app]`: clickable Claude Design boards.
  '--prototype',
  // `sovrium design-system import --pages --tokens`: the canvas's Theme colours too.
  '--tokens',
  // `sovrium design-system import --pages --new-pages`: a board of an undeclared page is a new page.
  '--new-pages',
  // `sovrium design-system import --pages --sidecar`: a TypeScript config's pages to sidecars.
  '--sidecar',
  // `sovrium translations check --strict`: exit 1 when anything is reported.
  '--strict',
  // `sovrium refresh --view <id>`. Absent here, the id is read as the config path.
  '--view',
])

export const KNOWN_VALUE_FLAGS: ReadonlySet<string> = new Set([
  // `sovrium refresh --view <id>` (see FLAG_VALUE_OPTIONS).
  '--view',
  // `sovrium render` (see FLAG_VALUE_OPTIONS).
  '--data',
  '--out',
  '--locale',
  '--config',
  '--output',
  '--template',
  // `sovrium init --from-url <https://…>`. A published config document forked
  // into the project, as opposed to `--template`'s whole repository.
  '--from-url',
  // `sovrium init --from-bundle <source> [--expect-sha256 <hex>]`: open a bundle as a project.
  '--from-bundle',
  '--expect-sha256',
  '--publicDir',
  '--name',
  '--password',
  // `sovrium reload --message "..."` records a one-line note on the version
  // the reload keeps in the config history.
  '--message',
  // `sovrium seed`. Absent from this set, `findUnknownFlag` rejects the flag
  // outright — a refusal that reads like operator error rather than a gap.
  '--dir',
  '--mode',
  '--table',
  '--today',
  // `sovrium design-system`. Absent from this set, `findUnknownFlag` rejects
  // the flag outright — a refusal naming the flag but not the accepted values.
  '--format',
  // `sovrium docs`. Same reason: the command owns both refusals so it can
  // print the accepted locale and the registered section slugs.
  '--lang',
  '--section',
  '--language', // `sovrium init --language <code>`
  // `sovrium docs --export <dir>`. Absent from this set it is refused before dispatch.
  '--export',
  // `sovrium mcp --project <dir>` and `--apps <file>`. Absent from this set the
  // flag is refused before dispatch, so the verb would be unreachable.
  '--project',
  '--apps',
  // `sovrium library`. Absent from this set each is refused before dispatch,
  // so the verb could never be given a kind, a parameter or a target.
  '--kind',
  '--category',
  '--set',
  '--as',
  '--into',
  // `sovrium library add <provider> --tag <group>`, `library search --limit <n>`.
  '--tag',
  '--limit',
  // `sovrium skills --target <t>`, `sovrium check --about <name>`: else refused.
  '--target',
  '--about',
  // `sovrium changelog --since <version>`. Absent from this set the flag is
  // refused before dispatch as an unknown flag.
  '--since',
  // `sovrium restore --data-dir <dir>`.
  '--data-dir',
  // `sovrium login --host <url> --api-key <key>`, `deploy --app <slug>`, `mcp --app <id>`.
  '--host',
  '--api-key',
  '--app',
  // `sovrium deploy --from-preview <id>`: the preview to deploy as the release.
  '--from-preview',
  // `sovrium deploy --env <file>`, `sovrium env push --plain <NAME>`, `--confirm <slug>`.
  '--env',
  '--plain',
  '--confirm',
  // `sovrium seed --request <file> --report <file>`: how a hosting machine's seed unit runs it.
  '--request',
  '--report',
  // `sovrium design-system import --from <format>`.
  '--from',
  // `sovrium report --feature <kind> --request-id <id>`.
  '--feature',
  '--request-id',
  // `sovrium import --only <parts> --prefix <p>`, `import fetch --token-env <VAR>`.
  '--only',
  '--prefix',
  '--token-env',
  // `sovrium design-system --pages --page <name>`, repeatable.
  '--page',
  // `sovrium design-system --pages --records <n> --now <instant> --state <page>:<k>=<v>`.
  '--records',
  '--now',
  '--state',
  // `sovrium client --audience <role|all>`.
  '--audience',
  // `sovrium automations test --step <name> --from-run <id> --input <file>`.
  '--step',
  '--from-run',
  '--input',
  // `sovrium automations held [--release | --discard] [--run <id>]`.
  '--release',
  '--discard',
  '--run',
  // `sovrium organizations create --owner <email>`, `sovrium seed|automations test --organization <id>`.
  '--owner',
  '--organization',
  // `sovrium translations check|lock --to <lang>`, repeatable.
  '--to',
  // `sovrium preview --branch <name>`, `sovrium init --ci-workflow github|forgejo|gitlab`.
  '--branch',
  '--ci-workflow',
  '--memory-limit',
  '--latest', // `sovrium update --check --latest <version>`
])
