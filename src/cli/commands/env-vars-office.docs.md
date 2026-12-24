# Environment Variables: Office Conversion

> `document/convert` turns Word, Excel or PowerPoint files into PDF, through Gotenberg's LibreOffice image on a server or an installed LibreOffice on the desktop.

Use when the person asks: "turn the signed Word contract into a PDF", "convert the Excel quote to PDF", "the convert step says office_unavailable".

## Operation

No operation ships for this yet: edit the config below. The config is the environment: `.env` beside the app or the host's environment, read at start.

## Config

```bash
OFFICE_PROVIDER=gotenberg
OFFICE_URL=http://gotenberg:3000   # image gotenberg/gotenberg:8-libreoffice
```

## Variables

- `OFFICE_PROVIDER` (unset: conversion is off): `gotenberg` or `soffice`.
- `OFFICE_URL` (unset): Gotenberg base URL (`gotenberg/gotenberg:8-libreoffice`), used when `OFFICE_PROVIDER=gotenberg`.
- `OFFICE_SOFFICE_PATH` (auto-detected): a LibreOffice `soffice` executable, used when `OFFICE_PROVIDER=soffice`.
- `OFFICE_TIMEOUT_MS` (`120000`): longest one conversion may take; past it the step fails with `render_timeout`.
- `OFFICE_CONCURRENCY` (`2`): conversions in progress at once; the others wait their turn.

## Constraints

- With no converter, the step fails with `office_unavailable`.
- With `soffice` and no path set, Sovrium looks on the `PATH`, then in `/Applications/LibreOffice.app`, `/usr/bin`, `/usr/local/bin` and `/opt/homebrew/bin`. With none found, a conversion fails with `office_unavailable` naming `OFFICE_SOFFICE_PATH`.
- Files reach the converter under a fixed name, with links that could fetch something removed; web and mail links stay.
- RTF files are refused.
- Run Gotenberg on a network with no outbound route for files anyone can supply. `soffice` runs on the host with its network, so keep it for files you trust.
- `OFFICE_URL` also serves as `RENDERER_URL` when that is unset (**Env Vars: Documents**).

## Prove it live

Run an automation whose `document/convert` step takes a `.docx`: the run history shows the step succeeded and a PDF is stored.
