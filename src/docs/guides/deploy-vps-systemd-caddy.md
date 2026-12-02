# Deploy Sovrium on a VPS with systemd and Caddy

> Run the Sovrium binary as a systemd service behind Caddy for automatic HTTPS, with no Docker.

Run the Sovrium binary on a Linux VPS as a systemd service, behind Caddy for automatic HTTPS.

## 1. Install the binary

Create a service user and its directory, then install the binary to a fixed path:

```bash
sudo useradd --system --home /srv/app --shell /usr/sbin/nologin sovrium
sudo install -d -o sovrium -g sovrium /srv/app
sudo env SOVRIUM_INSTALL_DIR=/opt/sovrium sh -c \
  'curl -fsSL https://sovrium.com/install | sh -s -- --no-modify-path'
```

The binary lands at `/opt/sovrium/bin/sovrium`. Put your config at `/srv/app/app.yaml`.

:::details When a step fails

- **The service fails with `200/CHDIR`**: `useradd --system` creates no home directory. Run the `install -d` line.
- **sudo refuses `sudo VAR=value …`**: use the `sudo env` form shown.
- **The binary lands in `~/.sovrium`**: the install script's default. Set `SOVRIUM_INSTALL_DIR`.

:::

## 2. Write the environment file

Unit files are world-readable, so the environment goes in a mode-`600` file:

```bash
sudo install -m 600 -o root -g root /dev/null /etc/sovrium.env
sudo sh -c 'cat > /etc/sovrium.env' <<'EOF'
PORT=3000
NODE_ENV=production
BASE_URL=https://app.example.com
SOVRIUM_DATA_DIR=/srv/app/.sovrium
TRUSTED_PROXY_HOPS=1
EOF
```

There is no secret here. On first start, Sovrium writes its encryption key to `/srv/app/.sovrium/encryption-key`, beside the database. **Back up the key file with the database**: without it, stored credentials cannot be decrypted.

:::details Choices in this file

- **`BASE_URL`** is the `https://` address Caddy serves. A `localhost` value turns off the CSRF origin check and `Secure` cookies.
- **`TRUSTED_PROXY_HOPS=1`** trusts Caddy's forwarded address, so rate limits count per visitor. Raise it to `2` for a CDN in front of Caddy, no higher.
- **To manage the key yourself**, add `SOVRIUM_ENCRYPTION_KEY` here before the first start. No key file is written.
- **The quoted `<<'EOF'`** stops your shell from expanding the content before `sudo` runs.

:::

## 3. Define the unit

```ini
# /etc/systemd/system/sovrium.service
[Unit]
Description=Sovrium
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
User=sovrium
Group=sovrium
WorkingDirectory=/srv/app
EnvironmentFile=/etc/sovrium.env
ExecStart=/opt/sovrium/bin/sovrium start app.yaml
Restart=on-failure
RestartSec=5

# Hardening
NoNewPrivileges=true
PrivateTmp=true
ProtectHome=true
ProtectSystem=strict
ReadWritePaths=/srv/app
ProtectKernelTunables=true
ProtectKernelModules=true
ProtectControlGroups=true
RestrictSUIDSGID=true
LockPersonality=true
CapabilityBoundingSet=

[Install]
WantedBy=multi-user.target
```

`ProtectSystem=strict` leaves only `ReadWritePaths` writable, so `SOVRIUM_DATA_DIR` must sit under `/srv/app`. On a host with several apps, add `MemoryMax=`.

## 4. Put Caddy in front

Install Caddy from its own apt repository. Point `app.example.com` at the server's IP, then replace the default site:

```text
# /etc/caddy/Caddyfile
app.example.com {
  reverse_proxy localhost:3000
}
```

Caddy fetches the certificate on the first request. It fails without working DNS.

## 5. Start and verify

```bash
sudo systemctl enable --now sovrium && sudo systemctl reload caddy
sudo grep -c . /etc/sovrium.env    # expect 5: every variable landed
curl -fsS https://app.example.com/ >/dev/null && echo "up"
```

After a restart, the banner reads `Encryption key: from /srv/app/.sovrium/encryption-key`, not `generated at`.

## Next

- **CLI Overview**: `start`, `reload`, and the flags the unit can use.
- **Security Hardening**: firewall, non-root user and secret handling.
- **Environment Variables**: everything the `[Service]` block can set.
