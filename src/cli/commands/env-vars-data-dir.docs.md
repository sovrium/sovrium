# Environment Variables: Data Directory

> Where running an app writes what it produces: the SQLite database, the encryption key, the lock, uploads, the compiled stylesheet and the config history, plus the stylesheet compile cache.

Use when the person asks: "keep the database on my backup disk", "where are my uploads stored?", "keep more versions of my config", "the server rebuilds the CSS on every start".

## Operation

No operation ships for this yet: edit the config below. The config is the environment of `sovrium start`, read at start.

## Config

```bash
SOVRIUM_DATA_DIR=/var/lib/contact-book
SOVRIUM_CONFIG_HISTORY_LIMIT=50
```

## Variables

- `SOVRIUM_DATA_DIR` (`./.sovrium`): base directory for runtime artefacts, resolved to an absolute path.
- `SOVRIUM_LOCK_DIR` (the data dir): directory holding the server lock file.
- `SOVRIUM_CSS_FILE` (`<data dir>/output.css`): the pre-compiled stylesheet `sovrium build` writes and a production `sovrium start` serves instead of compiling. Unset, it moves with `SOVRIUM_DATA_DIR`; set, it wins.
- `SOVRIUM_CONFIG_HISTORY_LIMIT` (`20`): how many config versions `<data dir>/history/` keeps, a whole number from `0` (record nothing) to `500`, the oldest dropped first. See **Config History and Reset**.
- `SOVRIUM_TAILWIND_CACHE_DIR` (`$XDG_CACHE_HOME/sovrium/tailwind`): cached stylesheets. Without `XDG_CACHE_HOME` it is `~/.cache/sovrium/tailwind`, or `%LOCALAPPDATA%\sovrium\cache\tailwind` on Windows.
- `SOVRIUM_TAILWIND_CACHE` (on): `off` compiles the stylesheet on every start and never reads or writes the cache.

```text
.sovrium/
  database.db    # SQLite default; DATABASE_URL overrides
  encryption-key # per-install root secret; SOVRIUM_ENCRYPTION_KEY overrides
  lock           # server PID and config hash; SOVRIUM_LOCK_DIR overrides
  storage/       # local file uploads; STORAGE_LOCAL_DIRECTORY overrides
  output.css     # pre-compiled stylesheet from `sovrium build`; SOVRIUM_CSS_FILE overrides
  history/       # every config a server applied; SOVRIUM_CONFIG_HISTORY_LIMIT sets how many
```

## Constraints

- Each artefact's own override wins over `SOVRIUM_DATA_DIR`.
- A relative value resolves against the project directory, so two projects opened from one shell never share a database.
- A `SOVRIUM_CSS_FILE` whose first line records another engine version or design is ignored with one warning and the stylesheet compiled afresh.
- Any other `SOVRIUM_CONFIG_HISTORY_LIMIT` value prints one warning and keeps `20`; it never stops a start.
- Without a pre-compiled stylesheet, the server compiles one at startup and caches it. A damaged entry is recompiled; an unwritable directory just disables the cache.
- Each engine build's cache entries are deleted after 30 days unused. Deleting the cache directory is always safe.

## Prove it live

After one start, `ls /var/lib/contact-book` lists `database.db`, `encryption-key` and `lock`. An unchanged restart reports `CSS compiled (N KB) from cache`.
