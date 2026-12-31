---
title: Deploy
description: Run the same app on a server you control.
order: 2
category: Guides
---

# Deploy

Copy the binary and your `app.yaml` to the server, then run it behind the reverse proxy you already use.

## Choose a database

SQLite needs nothing more; set `DATABASE_URL` to use PostgreSQL instead.

## Keep it running

Run the binary under your service manager so it restarts with the machine.

## What to copy

- The binary for the server's platform
- Your `app.yaml` and the folders it names

| Variable       | Default        | Purpose                     |
| -------------- | -------------- | --------------------------- |
| `DATABASE_URL` | SQLite on disk | Where the records are kept  |
| `PORT`         | `3000`         | The port the server listens |
