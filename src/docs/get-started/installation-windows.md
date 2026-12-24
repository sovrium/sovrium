# Install on Windows

> Install Sovrium on Windows with the PowerShell script, Scoop or the release zip, and the script's options for a pinned version, a folder or an offline machine.

Use when the person asks: "install Sovrium on my Windows PC", "I use Scoop", "install it on a machine with no internet", "install a specific version on Windows".

## Operation

Run the install script in PowerShell. Sovrium ships an x64 build for Windows.

```powershell
irm https://github.com/sovrium/sovrium/releases/latest/download/install.ps1 | iex
```

It installs `sovrium.exe` to `%LOCALAPPDATA%\Programs\sovrium` and adds that folder to the user `PATH`, with no administrator rights. Open a new terminal before using `sovrium`.

## Config

With Scoop, set Scoop up first if it is not installed, then add the Sovrium bucket:

```powershell
Set-ExecutionPolicy -ExecutionPolicy RemoteSigned -Scope CurrentUser
Invoke-RestMethod -Uri https://get.scoop.sh | Invoke-Expression
scoop bucket add sovrium https://github.com/sovrium/scoop-bucket
scoop install sovrium
```

Paste and run these lines one at a time: Windows PowerShell 5.1 can fail on a block pasted at once. Then open a new PowerShell window; the one that installed Scoop does not see the `sovrium` command yet.

Without either, download `sovrium-<version>-windows-x64.zip` from the [latest release](https://github.com/sovrium/sovrium/releases/latest) and put the `.exe` on your `PATH`. `sovrium update` keeps it up to date in place.

## Constraints

Pass options by running the script as a script block:

```powershell
& ([scriptblock]::Create((irm https://github.com/sovrium/sovrium/releases/latest/download/install.ps1))) -Version X.Y.Z
```

- `-Version X.Y.Z` installs that version instead of the latest.
- `SOVRIUM_INSTALL_DIR` sets the folder that holds `sovrium.exe`.
- `-NoModifyPath` leaves the user `PATH` alone. Add the folder yourself.
- `-FromDirectory <folder>` installs from a folder that already holds the release zip, its `.sha256` and its `.sig`, for a machine with no internet access. Every check still runs.
- `-AllowUnsigned` and `-InsecureSkipChecksum` work like `--allow-unsigned` and `--insecure-skip-checksum` in **Verify a Sovrium Download**.
- `install.ps1` runs the same checks as the shell script, with no OpenSSL or Perl needed.
- Running the script again while Sovrium runs replaces `sovrium.exe` in place.
- `sovrium update` runs Scoop for you when Scoop installed it.

## Prove it live

In a new PowerShell window, this prints the installed version:

```bash
sovrium --version
```

If PowerShell answers that `sovrium` is not recognised, see **Troubleshooting: Startup & Config**.
