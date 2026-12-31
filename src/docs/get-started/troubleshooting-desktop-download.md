# Troubleshooting: the App's Download Warnings

> Check a downloaded Sovrium App installer's signature, then get past the macOS, Windows or Linux warning it raises.

Use when the person asks: "my Mac says the developer cannot be verified", "Windows protected your PC", "the AppImage does not start", "is this download really from Sovrium?".

The installers are not yet signed by Apple's or Microsoft's publisher programmes, so both systems warn. Check the file's signature before getting past the warning.

## Operation

No operation ships for this yet. Download the installer's `.sig` from the [release page](https://github.com/sovrium/sovrium/releases) into the same folder, then run, with the file's name:

```bash
printf '%s\n' '-----BEGIN PUBLIC KEY-----' 'MCowBQYDK2VwAyEAuzZiNLZgfcvphKt/migBwIh4zENL2YNZE0FWTeJaLFY=' '-----END PUBLIC KEY-----' > sovrium-release.pem
openssl base64 -d -A -in Sovrium-mac-arm64.dmg.sig -out Sovrium-mac-arm64.dmg.sig.bin
openssl pkeyutl -verify -pubin -inkey sovrium-release.pem -rawin -in Sovrium-mac-arm64.dmg -sigfile Sovrium-mac-arm64.dmg.sig.bin
```

## Config

On Linux, a downloaded AppImage is usually not executable yet. If it still does not start, FUSE 2 is missing: install `libfuse2` (`libfuse2t64` on recent Debian and Ubuntu), or run it without mounting:

```bash
chmod +x Sovrium-linux-x64.AppImage
./Sovrium-linux-x64.AppImage --appimage-extract
./squashfs-root/AppRun
```

On Debian or Ubuntu, the `.deb` avoids both problems.

## Constraints

- **If the signature does not verify, or the file has no `.sig`, do not open it.** Delete it, download it again, and report it to security@sovrium.com.
- The check needs OpenSSL 3. The `openssl` built into macOS is LibreSSL, which cannot verify Ed25519: run `brew install openssl@3` and use `/opt/homebrew/opt/openssl@3/bin/openssl`. On Windows, OpenSSL 3 comes with Git for Windows.
- macOS, "cannot be opened because the developer cannot be verified": once the signature has verified, open the `.dmg` and drag Sovrium to Applications; in Applications, **right-click** Sovrium, choose **Open**, and confirm. After that it opens normally. If you were already refused, **Open Anyway** in System Settings → Privacy & Security does the same.
- Windows, "Windows protected your PC": once the signature has verified, click **More info**, then **Run anyway**. The installer is per-user, so it asks for no administrator password.
- Linux shows no warning, so verify the `.sig` before running the file.

## Prove it live

A genuine file prints `Signature Verified Successfully`. With the GitHub CLI, `gh attestation verify <file> -R sovrium/sovrium` is a second check that the project's release workflow built it.
