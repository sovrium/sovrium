/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Canonical `.env.example` content.
 *
 * Single source of truth for the env-var reference, used both by
 * `sovrium init` (scaffolds this into new projects) and the repo-root
 * `.env.example`. Keep them in sync by sourcing both from this constant.
 *
 * Principles (see docs/architecture/patterns/ecoconception.md):
 *   - EVERY variable is optional — Sovrium runs zero-config. Per ADR 023 the
 *     defaults are performance- and experience-first; operators opt *in* to
 *     frugality. Win-win choices (AVIF, page cache) are native, not toggles.
 *   - Only IMPLEMENTED variables appear here. Every ECO_* row below has a real
 *     enforcement point in the binary — a lever that only echoed itself back
 *     through the admin overview is not a lever and does not belong here.
 *   - Storage is spelled `STORAGE_S3_*`, with no bare `S3_*` aliases;
 *     `specs/cli/init-command.spec.ts` pins that they never appear.
 */
export const ENV_EXAMPLE_CONTENT = `# Sovrium environment variables
# Copy to .env and uncomment what you need. Every variable is OPTIONAL:
# \`sovrium start app.yaml\` runs zero-config with embedded SQLite, local file
# storage, AI disabled, and eco-friendly defaults.

# ── Core ──────────────────────────────────────────────────────────────
# PORT=3000
# SOVRIUM_BIND_HOST=localhost           # interface: localhost or an IP literal (0.0.0.0 in a container); HOSTNAME is not read
# The public https address of the app: links in emails, sign-in callbacks and
# the sitemap start with it. Leave it unset on your own machine; in production
# set your real origin. A localhost BASE_URL on a server turns off the
# cross-site request (CSRF) check and drops the Secure cookie flag.
# BASE_URL=https://your-domain.example
# DATABASE_URL=postgresql://user:password@localhost:5432/dbname   # omit → SQLite
# DATABASE_POOL_MAX=10                   # PostgreSQL connections one instance holds at most, replicas included
# DATABASE_SQLITE_READERS=              # SQLite reads run at once beside the server; unset: cores less one, 2 to 4; 1 to 64
# DATABASE_READ_REPLICA_URLS=postgresql://reader:password@replica-1:5432/dbname   # comma-separated, 8 at most; PostgreSQL only
# DATABASE_REPLICA_MAX_LAG_SECONDS=5     # a replica further behind is left out until it catches up
# DATABASE_READ_YOUR_WRITES_SECONDS=10   # how long a caller who wrote reads the primary
# DATABASE_POOL_IDLE_TIMEOUT_SECONDS=20  # a pooled connection idle that long is closed
# DATABASE_STATEMENT_TIMEOUT_MS=         # cancel a request's statement past this; unset: its request deadline
# DATABASE_TABLE_ACCESS_METHOD=          # PostgreSQL table access method new tables are created in; existing tables keep theirs
# SOVRIUM_SQL_SOURCE_STATEMENT_TIMEOUT_MS=10000   # most a statement on an outside database a table reads may run; 1000 to 60000
# TRUSTED_PROXY_HOPS=1                  # reverse proxies in front of the app; unset when bound straight to a port
# TRUSTED_CLIENT_IP_HEADER=X-Real-IP    # the one header your proxy writes the client address into, if it does not append to X-Forwarded-For
# SOVRIUM_TIMEZONE=UTC                   # IANA zone for schedules and displayed dates; TZ is ignored
# SOVRIUM_CONFIG_HISTORY_LIMIT=20        # config versions kept in <data dir>/history; 0 to 500, 0 records nothing
# SOVRIUM_DEV_CLOCK=                    # development only: ISO 8601 instant every "today" answers at
# SOVRIUM_DEV_RETRY_DELAY=              # development only: max makes every retry wait its whole bound
# API_IP_RATE_LIMIT=1200                 # API requests per client address per window; raise when many users share one address
# RATE_LIMIT_WINDOW_SECONDS=60           # seconds in every per-address rate-limit window; a whole number above zero
# RATE_LIMIT_WRITES=120                 # record writes one caller may make per window; a batch is one write
# RATE_LIMIT_READS=600                  # record reads one signed-in person may make per window
# SOVRIUM_UPDATE_CHECK=auto   # off turns off the daily release check (Sovrium Cloud sets off)

# ── Running under a supervisor ─────────────────────────────────────────
# A supervising process — the Sovrium desktop app, a systemd unit, a CI step —
# knows which folder holds the app but does not choose the working directory the
# binary is launched from. These four let it say so without a \`cd\`. A relative
# SOVRIUM_DATA_DIR resolves against the project directory, so one value means a
# different folder under each project.
# SOVRIUM_PROJECT_DIR=/srv/contact-book   # config discovery root, and the $ref jail
# SOVRIUM_CONFIG_FILE=app.yaml            # the config file WITHIN that root
# SOVRIUM_SHUTDOWN_ON_STDIN_CLOSE=1       # stop on end-of-file; Windows has no SIGTERM
# SOVRIUM_INSTALL_METHOD=desktop          # binary | homebrew | scoop | docker | desktop
#
# Hosting many apps on one machine, each behind a systemd unit or a socket proxy:
# SOVRIUM_STRICT_PORT=1                   # a busy port refuses to start (implied under systemd)
# SOVRIUM_LISTEN_UNIX=/run/sovrium/app.sock   # serve on a Unix socket (mode 0660) instead of PORT
# SOVRIUM_IDLE_EXIT_SECONDS=900           # exit cleanly once idle this long; at least 30
# SOVRIUM_LOG_FORMAT=json                 # one JSON object per log line, for a log collector
# SOVRIUM_REALTIME_RECHECK_SECONDS=30    # how often open live connections are judged again; 1 to 300
#
# Framing and private previews (read once at start; unset = off):
# SOVRIUM_FRAME_ANCESTORS=https://editor.example.com   # origins allowed to frame the app; space-separated
# SOVRIUM_FORM_EMBED_ORIGINS=https://shop.example.com   # sites allowed to open a form declaring embed.enabled
# SOVRIUM_PREVIEW_TOKEN=                  # at least 32 characters: everything else answers 404
# SOVRIUM_CONSOLE_ALLOWED_NETWORKS=203.0.113.0/24   # the only networks the console answers; others get 404
#
# Who may answer the forms (read with the config; unset = everyone):
# SOVRIUM_FORMS_AUDIENCE=signed-in       # refuse to serve any form everyone may answer, naming each
# GEOIP_DATABASE=/srv/geoip/GeoLite2-Country.mmdb   # the country database a form's access.countries reads;
#                                         # unset or unreadable = every form with a country rule is closed
#
# The breach list rejectBreachedPasswords checks new passwords against (one is required when it is on):
# SOVRIUM_BREACHED_PASSWORDS_FILE=/srv/pwned/pwned-passwords-sha1-ordered-by-hash.txt   # read here, never sent
# SOVRIUM_BREACHED_PASSWORDS_RANGE_URL=https://api.pwnedpasswords.com/range/   # receives 5 hash characters
#
# A front-end on another origin, calling the API from the visitor's browser:
# SOVRIUM_CORS_ORIGINS=https://app.example.com   # origins allowed; commas or spaces
#
# Services on your own network that automations may reach on a private address:
# SOVRIUM_ALLOW_PRIVATE_OUTBOUND_HOSTS=ledger.internal,10.0.4.12:8443   # exact names or IPs, optional :port
#
# Where automations, webhooks and connections may send requests, and how:
# SOVRIUM_EGRESS_ALLOW_HOSTS=api.stripe.com,*.partner.example   # the only hosts reached; unset = any public host
# SOVRIUM_EGRESS_PROXY=http://egress:password@proxy.internal:3128   # every such request leaves through it
#
# What this machine turns off for the app it runs (read once at start):
# SOVRIUM_FORM_FILE_UPLOADS=off           # forms take no file; an app whose form asks for one refuses to start
# SOVRIUM_AUTOMATION_DISABLED_ACTIONS=code,http.post   # action kinds not run; an app using one refuses to start
# SOVRIUM_API_KEYS=off                    # API keys ignored and their endpoints 404; the keys are kept
#
# Security events to your SIEM (sign-ins, key changes, every audit entry; never a secret):
# SOVRIUM_SECURITY_EVENTS_SYSLOG=tls://siem.example.com:6514   # udp://, tcp:// or tls://host:port
# SOVRIUM_SECURITY_EVENTS_OTLP_ENDPOINT=https://otel.example.com/v1/logs   # OTLP/HTTP logs URL
# SOVRIUM_SECURITY_EVENTS_OTLP_HEADERS=authorization=Bearer <token>   # sent to it, never logged
#
# The search service http/search steps query (SearXNG-compatible; none is built in):
# SOVRIUM_SEARCH_URL=http://searx.internal:8888   # list it in SOVRIUM_ALLOW_PRIVATE_OUTBOUND_HOSTS when private
#
# The SMS gateway notification/sms steps text through (json, or a Twilio-compatible API):
# SMS_GATEWAY_URL=https://sms.example.net/v1/messages
# SMS_GATEWAY_FORMAT=json   # or twilio, which needs SMS_GATEWAY_USER, SMS_GATEWAY_TOKEN and SMS_FROM
# SMS_GATEWAY_TOKEN=
# SMS_GATEWAY_USER=
# SMS_FROM=
# SMS_ALLOWED_COUNTRY_CODES=33,32   # calling codes texted, or *; unset texts nothing
#
# The video service a call button opens a record's room on (a Jitsi Meet server, for instance):
# VIDEO_ROOM_URL=https://meet.example.org   # https, or http on this host; unset draws no call link
#
# The geocoder an address question's suggestions ask (Nominatim-compatible; none is built in):
# GEOCODER_URL=https://geocoder.example.org/search   # https, or http on this host; 30 lookups a minute per address and form, 3 s each
#
# The most rows one answer of a view's feed holds (1 to 200000); more are cut:
# SOVRIUM_FEED_MAX_ROWS=50000
# The largest file a view emailed from a page attaches (65536 to 26214400):
# SOVRIUM_EMAIL_EXPORT_MAX_BYTES=10485760   # default 10 MiB
# The most rows of a view a page's AI summary button sends to the model (1 to 5000):
# SOVRIUM_AI_SUMMARY_MAX_ROWS=500
# The most characters those rows hold together (1000 to 2000000):
# SOVRIUM_AI_SUMMARY_MAX_CHARS=200000
#
# The secret store env variables declared fromStore are read from at run time:
# SECRETS_PROVIDER=vault   # or aws; unset reads them from this file like any other
# VAULT_ADDR=https://vault.example.org
# VAULT_TOKEN=
# VAULT_KV_MOUNT=secret
# VAULT_NAMESPACE=   # Vault Enterprise namespace, sent as X-Vault-Namespace
# AWS_REGION=eu-west-3
# AWS_ACCESS_KEY_ID=
# AWS_SECRET_ACCESS_KEY=
# AWS_SESSION_TOKEN=   # with temporary keys
# SECRETS_AWS_ENDPOINT=   # replaces the regional Secrets Manager address
# SECRETS_CACHE_SECONDS=300   # how long a read is kept in memory; 0 reads every run
# SECRETS_TIMEOUT_MS=5000   # the whole read's deadline, 500 to 30000

# ── Letting your AI client edit the config ────────────────────────────
# Read by \`sovrium mcp\` alone, and only when the project directory was named
# explicitly — by --project or SOVRIUM_PROJECT_DIR above. Off by default; set on
# a deployed server it does nothing, and the boot says so.
# MCP_CONFIG_WRITE=1                      # offer the config write tools

# ── Supervising other Sovrium apps (fleet agent only) ─────────────────
# Read by the instance automation actions, which drive the systemd units of the
# other Sovrium apps on this machine. Every other app leaves them unset. With
# SOVRIUM_HOST_ACTIONS on, an app that can run code/runTypescript refuses to boot.
# SOVRIUM_HOST_ACTIONS=1                  # 1 or true enables instance/*; unset = off
# SOVRIUM_INSTANCES_DIR=/srv/sovrium/instances   # one folder per supervised app
# SOVRIUM_BUNDLE_PUBLIC_KEYS=cloud-2026:<base64>  # <id>:<32-byte Ed25519 key>[,…]
# SOVRIUM_SYSTEMCTL_PATH=/usr/bin/systemctl      # default: systemctl on the PATH
# SOVRIUM_JOURNALCTL_PATH=/usr/bin/journalctl    # default: journalctl on the PATH
# SOVRIUM_ENGINES_DIR=/var/lib/sovrium/engines   # engine store: <version>/sovrium per release
# SOVRIUM_UPDATE_DOWNLOAD_HOST=github.com         # release mirror; reached over HTTPS
# SOVRIUM_INSTANCE_HEALTH_TIMEOUT_MS=10000        # instance/health wait, 100 to 60000 ms

# ── Acting on this computer ───────────────────────────────────────────
# Read by the computer automation actions (notify, keepAwake). On in the
# desktop app, off on a server unless set here.
# SOVRIUM_COMPUTER_ACCESS=on                      # on | off; any other value refuses the boot
# SOVRIUM_COMPUTER_KEEP_AWAKE_MAX_MS=14400000     # most a run holds the machine awake, in ms

# ── Auth (only when app.auth is enabled) ──────────────────────────────
# Generate both with: sovrium secret generate
# AUTH_SECRET=
# SOVRIUM_ENCRYPTION_KEY=
# Bootstrap an admin on first start, or run: sovrium admin create <email>
# AUTH_ADMIN_EMAIL=admin@example.com
# AUTH_ADMIN_PASSWORD=

# ── AI (disabled unless AI_PROVIDER is set) ───────────────────────────
# AI_PROVIDER=ollama          # ollama | openai | anthropic | mistral | google
# AI_API_KEY=                 # cloud providers only (not ollama)
# AI_BASE_URL=http://localhost:11434   # ollama endpoint
# On an app without auth, every caller is anonymous: this caps each client
# address's chat messages and transcriptions (counted separately) per window.
# AI_ANON_RATE_LIMIT=10       # anonymous requests per window, per address
# AI_ANON_RATE_WINDOW=60      # window length, in seconds
# Sites allowed to show an agent declaring embed.enabled as a chat widget
# (comma-separated origins); unset, no site may frame an agent.
# SOVRIUM_AGENT_EMBED_ORIGINS=https://shop.example.com

# ── Speech-to-text (disabled unless STT_PROVIDER is set) ──────────────
# Its own endpoint, never derived from AI_BASE_URL. Sovrium ships no speech
# model: point it at a server you run, or at a hosted provider with a key.
# STT_PROVIDER=openai-compatible   # openai-compatible | whisper-cpp | openai | mistral
# STT_BASE_URL=http://127.0.0.1:8000/v1   # whisper.cpp: http://127.0.0.1:8080
# STT_API_KEY=                     # required for openai and mistral
# STT_MODEL=                       # default model for every tier
# STT_MODEL_FAST=                  # live dictation (chat)
# STT_MODEL_ACCURATE=              # recordings you keep (automations)
# STT_TIMEOUT_MS=600000            # upper bound on one transcription
# STT_MAX_FILE_BYTES=104857600     # largest recording sent

# ── Document rendering (HTML → PDF / image) ───────────────────────────
# Needs a browser Sovrium does not ship. Unset: an installed Chrome or Edge
# is used when found, else rendering is off (renderer_unavailable).
# RENDERER_PROVIDER=webview         # webview | gotenberg | off
# RENDERER_CHROME_PATH=/usr/bin/chromium   # a Chrome to start, or…
# RENDERER_CDP_URL=http://renderer:9222    # …a running Chrome (not both)
# RENDERER_URL=http://gotenberg:3000       # RENDERER_PROVIDER=gotenberg
# RENDERER_TIMEOUT_MS=30000         # longest render
# RENDERER_MAX_PAGES=200            # largest PDF, in pages
# RENDERER_MAX_OUTPUT_BYTES=52428800   # largest output (50 MB)
# RENDERER_CONCURRENCY=2            # renders at once
# RENDERER_NO_SANDBOX=1             # only where Chrome cannot start its sandbox

# ── Browser automation (browser/run steps) ────────────────────────────
# Off on a server unless set; the desktop app turns it on. Uses the same
# Chrome as document rendering, so the two must not disagree.
# BROWSER_PROVIDER=webview          # webview | off
# BROWSER_BACKEND=auto              # auto | chrome | webkit (desktop app on macOS only)
# BROWSER_CHROME_PATH=/usr/bin/chromium    # a Chrome to start, or…
# BROWSER_CDP_URL=http://browser:9222      # …a running Chrome (not both)
# BROWSER_STEP_TIMEOUT_MS=15000     # longest wait of one step
# BROWSER_RUN_TIMEOUT_MS=300000     # longest run, confirmation wait excluded
# BROWSER_CONCURRENCY=1             # browser runs at once (1 with Chrome)
# BROWSER_HOLD_MAX_MS=600000        # longest a run waits for a confirmation
# BROWSER_ARTIFACT_RETENTION_DAYS=30   # how long screenshots are kept
# BROWSER_NO_SANDBOX=1              # only where Chrome cannot start its sandbox

# ── Storage (auto: local files with SQLite, Postgres bytea otherwise) ──
# STORAGE_PROVIDER=s3         # s3 | local   (omit → auto)
# STORAGE_S3_ENDPOINT=https://s3.amazonaws.com
# STORAGE_S3_BUCKET=my-app-files
# STORAGE_S3_REGION=us-east-1
# STORAGE_S3_ACCESS_KEY_ID=
# STORAGE_S3_SECRET_ACCESS_KEY=
# STORAGE_LOCAL_DIRECTORY=./uploads     # when STORAGE_PROVIDER=local

# ── Operator console ──────────────────────────────────────────────────
# Sovrium's built-in admin console is served at /_admin. Whether it is served
# at all is config (admin: true|false); this is the deployment-side kill
# switch, and it wins over whatever the config declares.
# SOVRIUM_ADMIN=on                        # on | off

# ── Operator emails ───────────────────────────────────────────────────
# A failed or timed-out automation emails every admin-tier account that left
# "Automation alerts" on in its profile, plus the addresses listed here — the
# only audience of an app with no auth block. Set BASE_URL for working links.
# SOVRIUM_NOTIFY_AUTOMATIONS=on           # on | off
# SOVRIUM_NOTIFY_TO=                      # comma-separated extra addresses
# SOVRIUM_AUTOMATION_AUTOPAUSE=           # pause after N failures in a row; unset = never
# A weekly summary of the instance goes to every admin-tier account that left
# "Weekly summary" on, plus SOVRIUM_NOTIFY_TO. Runs in SOVRIUM_TIMEZONE.
# SOVRIUM_NOTIFY_DIGEST=weekly            # weekly | off
# SOVRIUM_NOTIFY_DIGEST_CRON="0 8 * * 1"  # five-field cron; default Mondays 08:00

# ── Automations ───────────────────────────────────────────────────────
# How long a run of an automation that sets no timeout may execute, in ms
# (1000 to 3600000). Time spent waiting for a concurrency slot does not count.
# SOVRIUM_AUTOMATION_DEFAULT_TIMEOUT_MS=900000   # default 15 minutes
# How many days an ended run is kept (1 to 36500). Unset keeps 90 days.
# SOVRIUM_AUTOMATION_RUN_RETENTION_DAYS=90
# How many days a run flood protection held waits to be released (1 to 90).
# SOVRIUM_AUTOMATION_HELD_RUN_DAYS=7
# The most step executions one automation run may perform, nested and repeated
# steps included (10 to 10000000). A run that reaches it fails, naming the step
# it stopped at.
# SOVRIUM_AUTOMATION_MAX_RUN_STEPS=100000
# The largest output one step may produce, measured as JSON (default 33554432,
# 32 MiB; 65536 to 268435456). A step past it fails, naming the bound; a loop
# stops at the iteration that passes it.
# SOVRIUM_AUTOMATION_MAX_STEP_OUTPUT_BYTES=33554432
# The most code read-model runs the instance runs at once (1 to 1024; default
# the CPU cores, at least 2). A read that finds every one taken waits at most 2
# seconds, then is answered 503.
# SOVRIUM_CODE_READ_MODEL_CONCURRENCY=4
# The most record writes one run of an automation with onFailure: rollback keeps
# to undo, a bulk step counting each record (1 to 100000).
# SOVRIUM_AUTOMATION_MAX_UNDO_WRITES=1000
# The most bytes of record values such a run keeps to undo (1024 to 1073741824).
# SOVRIUM_AUTOMATION_MAX_UNDO_BYTES=10485760   # default 10 MiB
# The most approval emails one automation sends in any 60 minutes (0 to
# 1000000; 0 sends none). Requests beyond it are created and answered in the
# app, without email.
# SOVRIUM_AUTOMATION_APPROVAL_EMAILS_PER_HOUR=200
# SOVRIUM_AUTOMATION_SMS_PER_HOUR=50
# The most sign-in texts the instance sends in one clock hour (phone sign-in,
# 1 to 100000, or unlimited). Past it, sign-in by phone pauses until the hour turns.
# SOVRIUM_AUTH_SMS_PER_HOUR=200   # default 200
# The largest file one transfer step moves to or from an SFTP or FTPS server
# (1024 to 268435456). A download fails as its bytes pass it; a larger upload
# is refused before connecting.
# SOVRIUM_AUTOMATION_MAX_TRANSFER_BYTES=104857600   # default 100 MiB
# The largest message an email trigger accepts, and the largest attachment it
# stores (each 1024 to 26214400 bytes).
# SOVRIUM_EMAIL_INBOUND_MAX_BYTES=10485760              # default 10 MiB
# SOVRIUM_EMAIL_INBOUND_ATTACHMENT_MAX_BYTES=5242880    # default 5 MiB
# Switches on the app/seed action, an app reseeding or resetting itself from
# its own seed/ folder: reset allows every mode, any other value if-empty and
# upsert only. Unset, an automation holding the step is not scheduled.
# SOVRIUM_SELF_SEED=

# ── Ecoconception (performance-first defaults; opt IN to frugality) ────
# Win-win defaults — smaller AND faster. Change only for a specific reason.
# ECO_PAGE_CACHE=on                       # on | off
# ECO_PAGE_CACHE_MAX_MB=64                # rendered-page cache byte budget
# ECO_DESIGN_LAYER=on                     # off drops the theme token layer
# ECO_AI_PROVIDER_PRECEDENCE=local-first  # local-first | cloud-first | local-only
#
# Frugality levers — trade experience for footprint. Off unless you opt in.
# ECO_MODE=balanced                       # strict | balanced | lenient
# ECO_LOW_DATA_DEFAULT=off                # on serves the low-data variant
# ECO_INDEX_HEADER=on                     # off stops emitting X-Eco-Index
# ECO_FORM_ANALYTICS=on                   # off stops recording form analytics

# ── Observability export (all OFF unless set; any Sentry/OTLP backend) ─
# Point these at any Sentry-compatible error backend and any OTLP/HTTP JSON log
# backend: your own Sovrium monitoring app, GlitchTip, or another. Every
# signal is off unless its gate is set; secrets are never printed to the console.
# SENTRY_DSN=https://<key>@monitor.example.com/<project_id>   # errors + performance
# SENTRY_ENVIRONMENT=production               # event environment (else NODE_ENV)
# SENTRY_TRACES_SAMPLE_RATE=0.1               # (0,1] arms sampled perf; 0/unset → off
# OTEL_EXPORTER_OTLP_ENDPOINT=https://monitor.example.com   # OTLP logs base (+ /v1/logs)
# OTEL_EXPORTER_OTLP_LOGS_ENDPOINT=           # full logs URL, used verbatim (overrides base)
# OTEL_EXPORTER_OTLP_TRACES_ENDPOINT=         # explicit endpoint to arm dormant OTel traces
# OTEL_EXPORTER_OTLP_HEADERS=                 # k=v,k2=v2 — e.g. Authorization=Bearer <dsn-public-key>
# OTEL_SERVICE_NAME=                          # OTLP service.name (else app name)
# Prometheus scrape endpoint: GET /api/metrics, read with Authorization: Bearer <token>.
# At least 32 characters, no spaces. Unset: no endpoint (404).
# SOVRIUM_METRICS_TOKEN=
# Server-Timing header on page answers to signed-in people (browser network panel).
# phases: total, data, readmodel, render; administrators also get one entry per table
# and endpoint. detail: those entries for everyone signed in. off: no header.
# SOVRIUM_SERVER_TIMING=phases

# Full reference (SMTP, OAuth providers, MCP, advanced tuning):
# https://sovrium.com/docs/configuration
`
