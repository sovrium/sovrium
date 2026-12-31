/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * `--help` text for `init` and for the `admin` verbs, registered by
 * `command-help.ts`, which stays under its line ceiling that way.
 *
 * `admin` is a noun-verb command: `admin create --help` and
 * `admin reset-password --help` each answer with their own text, keyed by the
 * verb in `ADMIN_VERB_HELP`.
 */

export const INIT_HELP_TEXT = [
  'Usage: sovrium init [dir] [options]',
  '',
  'Scaffold a new Sovrium project (app.yaml, .gitignore, .env.example, public/).',
  'Writes into [dir] when given, otherwise the current directory. In your home directory',
  'it asks for a project name instead; run `sovrium init .` to write there on purpose.',
  '',
  'Arguments:',
  '  dir                           Target directory (default: current directory)',
  '',
  'Options:',
  '  --template <name>             Bundled template, or <owner>/<repo>[#ref] from GitHub',
  '  --allow-code                  With a GitHub template: create it even though it contains',
  '                                code (an app.ts, or an automation code step)',
  '  --no-demo                     With --template: leave out the demo records and files the',
  '                                template declares',
  '  --from <tool>:<source>        Start from your data in a tool `sovrium import fetch` reads',
  '                                (airtable:<baseId>, typeform:<formId>…): its template,',
  '                                or the one named with --template, without the demo,',
  '                                with the data imported',
  '  --token-env <VAR>             With --from: the variable holding the token, if not the',
  "                                tool's default",
  '  --from-url <url>              Fork one published YAML or JSON config over HTTPS',
  '  --from-bundle <source>        Open an archive written by `sovrium bundle` (an https:',
  '                                link, a file: URL or a path) as a new project',
  '  --inspect                     With --from-url or --from-bundle: run every check, print',
  '                                what the project contains as JSON, write nothing',
  '  --expect-sha256 <hex>         With --from-url or --from-bundle: refuse any bytes with',
  '                                another sha256',
  '  --with-demo-data              With --from-bundle: create admin@localhost.sovrium, print',
  '                                its random password once as JSON, and load seed/',
  '  --name <name>                 App name written into the generated config',
  '  --typescript                  Scaffold a typed app.ts (plus sovrium.d.ts + tsconfig.json)',
  '                                instead of app.yaml — see `sovrium types`',
  '  --git                         Initialise a git repository and commit the scaffold',
  '  --ci-workflow <forge>         github, forgejo or gitlab: write a CI workflow that validates',
  '                                every push, previews other branches and deploys the default',
  '                                one; in a project, that file alone',
  '  --force                       Overwrite existing files',
  '  --help, -h                    Show this help message',
  '',
  'Examples:',
  '  sovrium init                                       # Scaffold into the current directory',
  '  sovrium init ./my-app --typescript                 # Scaffold a typed app.ts',
  '  sovrium init ./my-app --template website              # Scaffold from a bundled template',
  '  sovrium init ./my-app --template crm --no-demo                   # Without its demo',
  '  sovrium init ./my-app --template your-org/your-repo  # Scaffold from a GitHub repo',
  '  sovrium init ./my-app --from airtable:appX9kQ2vLmN7  # Your Airtable base, as an app',
  '  sovrium init ./crm --from-url https://example.com/starters/crm.yaml  # Fork one config',
  '  sovrium init --from-url https://example.com/starters/crm.yaml --inspect  # Look first',
  '  sovrium init --from-bundle ./downloads/crm.tar.gz ./crm             # Open a bundle',
  '  sovrium init --ci-workflow github                  # A GitHub workflow for this project',
].join('\n')

export const ADMIN_HELP_TEXT = [
  'Usage: sovrium admin create <email> [config] [options]',
  '',
  "Create an admin user in the configured database ('admin reset-password <email>' resets one).",
  'The password is prompted for unless --password-stdin or --password is supplied.',
  'The account is named after --name, else AUTH_ADMIN_NAME, else "Administrator".',
  '',
  'Arguments:',
  '  email                         Email address of the admin to create',
  '  config                        Path to config file (.json, .yaml, .yml, .ts)',
  '',
  'Options:',
  '  --password-stdin              Read the password from standard input (scripts, CI)',
  '  --password <value>            Admin password, visible in the process list; else prompted',
  '  --name <name>                 Display name of the new admin',
  '  --help, -h                    Show this help message',
  '',
  'Examples:',
  '  sovrium admin create me@example.com app.yaml',
  '  printf \'%s\' "$PW" | sovrium admin create me@example.com --password-stdin',
].join('\n')

const ADMIN_RESET_PASSWORD_HELP_TEXT = [
  'Usage: sovrium admin reset-password <email> [config] [options]',
  '',
  'Give an existing account a new random password when the old one is lost, and sign',
  'every session of that account out. The password is printed ONCE, as one line of',
  'JSON on stdout ({"email","password"}); only its hash is stored. It runs against',
  "the same database as 'admin create' and needs no running server.",
  '',
  'An address with no account exits 1, prints no password and creates nothing:',
  "use 'admin create' for that.",
  '',
  'Arguments:',
  '  email                         Email address of the account to reset',
  '  config                        Path to config file (.json, .yaml, .yml, .ts); its',
  '                                password policy can ask for a longer password',
  '',
  'Options:',
  '  --help, -h                    Show this help message',
  '',
  'Environment variables:',
  '  DATABASE_URL                  Postgres connection (omit → embedded SQLite)',
  '',
  'Examples:',
  '  sovrium admin reset-password admin@localhost.sovrium app.yaml',
].join('\n')

/** Per-verb `admin` help; a verb not listed (or none) answers with `create`'s. */
const ADMIN_VERB_HELP: Readonly<Record<string, string>> = {
  create: ADMIN_HELP_TEXT,
  'reset-password': ADMIN_RESET_PASSWORD_HELP_TEXT,
}

/** The `admin` help for `verb` — `create`'s when the verb has none of its own. */
export const getAdminHelp = (verb: string | undefined): string =>
  (verb === undefined ? undefined : ADMIN_VERB_HELP[verb]) ?? ADMIN_HELP_TEXT
