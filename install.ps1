# Sovrium Install Script for Windows
#
# Usage (PowerShell 5.1 or later):
#   irm https://github.com/sovrium/sovrium/releases/latest/download/install.ps1 | iex
#
# With options, run the script as a script block:
#   & ([scriptblock]::Create((irm https://github.com/sovrium/sovrium/releases/latest/download/install.ps1))) -Version 0.48.0
#
# Options:
#   -Version X.Y.Z          Install a specific version (default: latest)
#   -NoModifyPath           Don't add Sovrium to your user PATH
#   -AllowUnsigned          Install on the checksum alone when the release
#                           signature CANNOT be checked (a version older than
#                           signing, or a verifier that fails its self-test).
#                           A signature that is checked and fails still stops
#                           the install. Prints a warning.
#   -InsecureSkipChecksum   Install WITHOUT verifying the published sha256 nor
#                           the release signature (not recommended; prints a
#                           warning)
#   -FromDirectory <dir>    Install from a folder that already holds the
#                           release archive, its .sha256 and its .sig instead
#                           of downloading them (offline installs). Every check
#                           still runs.
#
# This is install.sh for Windows, with the same trust model. Every download is
# HTTPS-only (TLS 1.2+; .NET refuses a redirect from HTTPS to HTTP), and the
# archive is installed only when its published sha256 can be fetched AND
# matches. Its detached Ed25519 signature (`<archive>.sig`) is then checked
# against the release keys below: a missing or invalid signature stops the
# install too. Windows PowerShell 5.1 has no Ed25519 primitive, so the verifier
# is written out below (RFC 8032, section 5.1.7, on System.Numerics.BigInteger),
# and it must pass RFC 8032's test vector before it is trusted, as install.sh's
# Perl verifier must.
#
# Nothing needs administrator rights: sovrium.exe goes in a per-user folder and
# the folder is added to the USER PATH.
#
# Environment variables:
#   SOVRIUM_INSTALL_DIR   The folder that holds sovrium.exe
#                         (default: %LOCALAPPDATA%\Programs\sovrium)
#
# This file stays pure ASCII: `irm` decodes a release asset served as
# application/octet-stream with a single-byte code page under Windows
# PowerShell 5.1, so any other byte would arrive mangled.

param(
  [string]$Version = '',
  [switch]$NoModifyPath,
  [switch]$AllowUnsigned,
  [switch]$InsecureSkipChecksum,
  [string]$FromDirectory = ''
)

# --- Configuration -----------------------------------------------------------

$SovriumRepo = 'sovrium/sovrium'

# The public halves of the Ed25519 keys that sign release archives, as the
# base64 body of a PEM `PUBLIC KEY` (SPKI DER). A rotation adds the next key
# beside the current one. These MUST be the keys of EMBEDDED_RELEASE_SIGNING_KEYS
# in src/domain/kernel/identity/release-signature.ts, which `sovrium update`
# trusts; a unit test there holds the lists equal, as it does for install.sh.
$SovriumReleaseSigningKeys = @(
  'MCowBQYDK2VwAyEAuzZiNLZgfcvphKt/migBwIh4zENL2YNZE0FWTeJaLFY='
)

# The first release whose archives carry a `.sig`.
$SovriumFirstSignedVersion = '0.33.0'

# RFC 8032, section 7.1, test 2: the signature of the one-byte message `r`,
# which must verify, and must NOT verify over `s`.
$SovriumProbeKey = 'MCowBQYDK2VwAyEAPUAXw+hDiVqStwqnTRt+vJyYLM8uxJaMwM1V8Sr0Zgw='
$SovriumProbeSignature = 'kqAJqfDUyrhyDoILX2QlQKKye1QWUD+Ps3YiI+vbadoIWsHkPhWZbkWPNhPQ8R2MOHsurrQwKu6wDSkWErsMAA=='

# --- Ed25519 verification (RFC 8032, section 5.1.7) -------------------------
#
# Extended twisted Edwards coordinates (X, Y, Z, T), the same formulas as
# install.sh's Perl verifier. Every value is reduced into [0, P) after each
# operation, because BigInteger.Remainder keeps the sign of the dividend.

Add-Type -AssemblyName System.Numerics
$SovriumEd = @{}
$SovriumEd.BI = [System.Numerics.BigInteger]
$SovriumEd.Zero = [System.Numerics.BigInteger]::Zero
$SovriumEd.One = [System.Numerics.BigInteger]::One
$SovriumEd.Two = [System.Numerics.BigInteger]2
$SovriumEd.P = [System.Numerics.BigInteger]::Subtract([System.Numerics.BigInteger]::Pow($SovriumEd.Two, 255), [System.Numerics.BigInteger]19)
$SovriumEd.L = [System.Numerics.BigInteger]::Add([System.Numerics.BigInteger]::Pow($SovriumEd.Two, 252), [System.Numerics.BigInteger]::Parse('27742317777372353535851937790883648493'))
$SovriumEd.Mask255 = [System.Numerics.BigInteger]::Subtract([System.Numerics.BigInteger]::Pow($SovriumEd.Two, 255), $SovriumEd.One)

function Get-EdMod([System.Numerics.BigInteger]$Value, [System.Numerics.BigInteger]$Modulus) {
  $r = [System.Numerics.BigInteger]::Remainder($Value, $Modulus)
  if ($r.Sign -lt 0) { $r = [System.Numerics.BigInteger]::Add($r, $Modulus) }
  return $r
}
function Get-EdMul([System.Numerics.BigInteger]$A, [System.Numerics.BigInteger]$B) {
  return Get-EdMod ([System.Numerics.BigInteger]::Multiply($A, $B)) $SovriumEd.P
}
function Get-EdAdd([System.Numerics.BigInteger]$A, [System.Numerics.BigInteger]$B) {
  return Get-EdMod ([System.Numerics.BigInteger]::Add($A, $B)) $SovriumEd.P
}
function Get-EdSub([System.Numerics.BigInteger]$A, [System.Numerics.BigInteger]$B) {
  return Get-EdMod ([System.Numerics.BigInteger]::Subtract($A, $B)) $SovriumEd.P
}
function Get-EdInv([System.Numerics.BigInteger]$A) {
  return [System.Numerics.BigInteger]::ModPow($A, [System.Numerics.BigInteger]::Subtract($SovriumEd.P, $SovriumEd.Two), $SovriumEd.P)
}

# Little-endian bytes to a non-negative integer (a trailing zero byte keeps
# BigInteger's two's-complement reading positive).
function ConvertFrom-EdBytes([byte[]]$Bytes) {
  $padded = New-Object byte[] ($Bytes.Length + 1)
  [System.Array]::Copy($Bytes, $padded, $Bytes.Length)
  return [System.Numerics.BigInteger]::new($padded)
}

$SovriumEd.D = Get-EdMul ([System.Numerics.BigInteger]::Negate([System.Numerics.BigInteger]121665)) (Get-EdInv ([System.Numerics.BigInteger]121666))
$SovriumEd.D2 = Get-EdMul $SovriumEd.D $SovriumEd.Two
$SovriumEd.I = [System.Numerics.BigInteger]::ModPow($SovriumEd.Two, [System.Numerics.BigInteger]::Divide([System.Numerics.BigInteger]::Subtract($SovriumEd.P, $SovriumEd.One), [System.Numerics.BigInteger]4), $SovriumEd.P)

function Add-EdPoint([object[]]$Pt, [object[]]$Qt) {
  $a = Get-EdMul (Get-EdSub $Pt[1] $Pt[0]) (Get-EdSub $Qt[1] $Qt[0])
  $b = Get-EdMul (Get-EdAdd $Pt[1] $Pt[0]) (Get-EdAdd $Qt[1] $Qt[0])
  $c = Get-EdMul (Get-EdMul $Pt[3] $SovriumEd.D2) $Qt[3]
  $d = Get-EdMul (Get-EdMul $Pt[2] $SovriumEd.Two) $Qt[2]
  $e = Get-EdSub $b $a
  $f = Get-EdSub $d $c
  $g = Get-EdAdd $d $c
  $h = Get-EdAdd $b $a
  return , @((Get-EdMul $e $f), (Get-EdMul $g $h), (Get-EdMul $f $g), (Get-EdMul $e $h))
}

function Get-EdScalarMul([System.Numerics.BigInteger]$Scalar, [object[]]$Pt) {
  $q = @($SovriumEd.Zero, $SovriumEd.One, $SovriumEd.One, $SovriumEd.Zero)
  for ($i = 255; $i -ge 0; $i--) {
    $q = Add-EdPoint $q $q
    if (-not ([System.Numerics.BigInteger]::op_RightShift($Scalar, $i)).IsEven) {
      $q = Add-EdPoint $q $Pt
    }
  }
  return , $q
}

function Get-EdRecoverX([System.Numerics.BigInteger]$Y, [int]$Sign) {
  if ($Y.CompareTo($SovriumEd.P) -ge 0) { return $null }
  $y2 = Get-EdMul $Y $Y
  $x2 = Get-EdMul (Get-EdSub $y2 $SovriumEd.One) (Get-EdInv (Get-EdAdd (Get-EdMul $SovriumEd.D $y2) $SovriumEd.One))
  if ($x2.IsZero) {
    if ($Sign -ne 0) { return $null }
    return $SovriumEd.Zero
  }
  $exponent = [System.Numerics.BigInteger]::Divide([System.Numerics.BigInteger]::Add($SovriumEd.P, [System.Numerics.BigInteger]3), [System.Numerics.BigInteger]8)
  $x = [System.Numerics.BigInteger]::ModPow($x2, $exponent, $SovriumEd.P)
  if (-not (Get-EdSub (Get-EdMul $x $x) $x2).IsZero) { $x = Get-EdMul $x $SovriumEd.I }
  if (-not (Get-EdSub (Get-EdMul $x $x) $x2).IsZero) { return $null }
  $odd = 0
  if (-not $x.IsEven) { $odd = 1 }
  if ($odd -ne $Sign) { $x = [System.Numerics.BigInteger]::Subtract($SovriumEd.P, $x) }
  return $x
}

function ConvertFrom-EdPoint([byte[]]$Bytes) {
  $n = ConvertFrom-EdBytes $Bytes
  $sign = 0
  if (-not ([System.Numerics.BigInteger]::op_RightShift($n, 255)).IsZero) { $sign = 1 }
  $y = [System.Numerics.BigInteger]::op_BitwiseAnd($n, $SovriumEd.Mask255)
  $x = Get-EdRecoverX $y $sign
  if ($null -eq $x) { return $null }
  return , @($x, $y, $SovriumEd.One, (Get-EdMul $x $y))
}

$SovriumEd.By = Get-EdMul ([System.Numerics.BigInteger]4) (Get-EdInv ([System.Numerics.BigInteger]5))
$SovriumEd.Bx = Get-EdRecoverX $SovriumEd.By 0
$SovriumEd.B = @($SovriumEd.Bx, $SovriumEd.By, $SovriumEd.One, (Get-EdMul $SovriumEd.Bx $SovriumEd.By))

# True when $SignatureBase64 is a valid Ed25519 signature of $Message by the
# key whose SPKI DER is base64 $SpkiBase64. Any malformed input is $false.
function Test-SovriumEd25519Signature([string]$SpkiBase64, [string]$SignatureBase64, [byte[]]$Message) {
  try {
    $der = [System.Convert]::FromBase64String($SpkiBase64)
    $sig = [System.Convert]::FromBase64String(($SignatureBase64 -replace '\s', ''))
  } catch {
    return $false
  }
  $prefix = [byte[]](0x30, 0x2a, 0x30, 0x05, 0x06, 0x03, 0x2b, 0x65, 0x70, 0x03, 0x21, 0x00)
  if ($der.Length -ne 44 -or $sig.Length -ne 64) { return $false }
  for ($i = 0; $i -lt 12; $i++) { if ($der[$i] -ne $prefix[$i]) { return $false } }
  $pk = New-Object byte[] 32
  [System.Array]::Copy($der, 12, $pk, 0, 32)
  $rBytes = New-Object byte[] 32
  [System.Array]::Copy($sig, 0, $rBytes, 0, 32)
  $sBytes = New-Object byte[] 32
  [System.Array]::Copy($sig, 32, $sBytes, 0, 32)

  $publicPoint = ConvertFrom-EdPoint $pk
  if ($null -eq $publicPoint) { return $false }
  $rPoint = ConvertFrom-EdPoint $rBytes
  if ($null -eq $rPoint) { return $false }
  $s = ConvertFrom-EdBytes $sBytes
  if ($s.CompareTo($SovriumEd.L) -ge 0) { return $false }

  $sha = [System.Security.Cryptography.SHA512]::Create()
  try {
    [void]$sha.TransformBlock($rBytes, 0, 32, $null, 0)
    [void]$sha.TransformBlock($pk, 0, 32, $null, 0)
    [void]$sha.TransformFinalBlock($Message, 0, $Message.Length)
    $h = Get-EdMod (ConvertFrom-EdBytes $sha.Hash) $SovriumEd.L
  } finally {
    $sha.Dispose()
  }

  $left = Get-EdScalarMul $s $SovriumEd.B
  $right = Add-EdPoint $rPoint (Get-EdScalarMul $h $publicPoint)
  return (Get-EdSub (Get-EdMul $left[0] $right[2]) (Get-EdMul $right[0] $left[2])).IsZero -and
    (Get-EdSub (Get-EdMul $left[1] $right[2]) (Get-EdMul $right[1] $left[2])).IsZero
}

# The verifier is trusted only once it accepts RFC 8032's test 2 vector AND
# rejects the same signature over other bytes.
function Test-SovriumVerifierWorks {
  $good = Test-SovriumEd25519Signature $SovriumProbeKey $SovriumProbeSignature ([byte[]](0x72))
  $bad = Test-SovriumEd25519Signature $SovriumProbeKey $SovriumProbeSignature ([byte[]](0x73))
  return ($good -and -not $bad)
}

# --- Terminal language -------------------------------------------------------
#
# The same block install.sh and the CLI render: narration on the way, then a
# closing banner with the version, any degradation, and the phases.

$SovriumGlyph = @{ Ok = [string][char]0x2713; Warn = [string][char]0x26A0; More = [string][char]0x2026 }

function Write-SovriumStep([string]$Text) { Write-Host "$Text$($SovriumGlyph.More)" }
function Write-SovriumSay([string]$Text) { Write-Host "  $Text" }
function Write-SovriumOk([string]$Text) { Write-Host "  $($SovriumGlyph.Ok) $Text" }
function Write-SovriumWarn([string]$Text) { Write-Host "  $($SovriumGlyph.Warn) $Text" -ForegroundColor Yellow }

# Stops the install. Under `irm | iex` the script runs inside the person's own
# session, so `exit` would close their terminal: a throw unwinds to the handler
# at the bottom of this file instead, which prints the message.
# A stop is a plain exception marked in its Data, rather than a PowerShell
# class, so it reads the same under every PowerShell from 5.1 on.
function Stop-SovriumInstall([string]$Message, [string]$Guidance = '') {
  $stop = New-Object System.Exception $Message
  $stop.Data['SovriumInstallStop'] = $true
  $stop.Data['Guidance'] = $Guidance
  throw $stop
}
function Test-SovriumInstallStop($ErrorRecord) {
  return $null -ne $ErrorRecord.Exception -and $ErrorRecord.Exception.Data['SovriumInstallStop'] -eq $true
}

$SovriumChecksumReport = @"
If this keeps happening, do not install by hand: report it to
security@sovrium.com (or https://github.com/$SovriumRepo/issues), quoting the
version above. The checksum and the release signature protect you from a
corrupted or tampered download.
"@

# --- Download helpers ----------------------------------------------------------

function Get-SovriumFile([string]$Url, [string]$Destination) {
  if (-not $Url.StartsWith('https://')) { Stop-SovriumInstall "Refusing a non-HTTPS download: $Url" }
  Invoke-WebRequest -Uri $Url -OutFile $Destination -UseBasicParsing -ErrorAction Stop
}

function Get-SovriumLatestVersion {
  Write-SovriumStep 'Fetching the latest version'
  try {
    $release = Invoke-RestMethod -Uri "https://api.github.com/repos/$SovriumRepo/releases/latest" -UseBasicParsing -ErrorAction Stop
    if ($release.tag_name -match '^v(\d+\.\d+\.\d+.*)$') { return $Matches[1] }
  } catch {
    # Rate-limited or unreachable API: the release page's own redirect names
    # the tag too.
  }
  try {
    $request = [System.Net.HttpWebRequest]::Create("https://github.com/$SovriumRepo/releases/latest")
    $request.AllowAutoRedirect = $false
    $request.Method = 'HEAD'
    $response = $request.GetResponse()
    $location = $response.Headers['Location']
    $response.Close()
    if ($location -match '/tag/v(\d+\.\d+\.\d+[^/]*)$') { return $Matches[1] }
  } catch {
    # Fall through to the refusal below.
  }
  Stop-SovriumInstall 'Could not resolve the latest version from GitHub.' @"
Pass one explicitly with -Version X.Y.Z. Released versions:
  https://github.com/$SovriumRepo/releases
"@
}

# True when version $A sorts before version $B (major.minor.patch).
function Test-SovriumVersionBefore([string]$A, [string]$B) {
  $x = $A -split '[.-]'
  $y = $B -split '[.-]'
  for ($i = 0; $i -lt 3; $i++) {
    if ([int]$x[$i] -lt [int]$y[$i]) { return $true }
    if ([int]$x[$i] -gt [int]$y[$i]) { return $false }
  }
  return $false
}

# --- Install -------------------------------------------------------------------

function Install-Sovrium {
  # Local to this function, so the person's own session keeps its preferences
  # after `irm | iex`. Invoke-WebRequest's progress bar slows a download down by
  # an order of magnitude under Windows PowerShell 5.1.
  $ErrorActionPreference = 'Stop'
  $ProgressPreference = 'SilentlyContinue'
  $warnings = New-Object System.Collections.Generic.List[string]

  if ($InsecureSkipChecksum) {
    Write-Host 'Warning: -InsecureSkipChecksum is set. The download will NOT be verified against its published sha256 nor its release signature.' -ForegroundColor Yellow
    $warnings.Add('Checksum and signature NOT verified - installed with -InsecureSkipChecksum')
  }

  if (-not [System.Environment]::Is64BitOperatingSystem) {
    Stop-SovriumInstall 'Sovrium ships a 64-bit Windows build only.' "See https://github.com/$SovriumRepo/releases"
  }

  $installVersion = $Version
  if ($installVersion -eq '') { $installVersion = Get-SovriumLatestVersion }
  $installVersion = $installVersion.TrimStart('v')

  $archive = "sovrium-$installVersion-windows-x64.zip"
  $checksumFile = "sovrium-$installVersion-windows-x64.sha256"
  $base = "https://github.com/$SovriumRepo/releases/download/v$installVersion"

  $temp = Join-Path ([System.IO.Path]::GetTempPath()) ("sovrium-install-" + [System.Guid]::NewGuid().ToString('N'))
  New-Item -ItemType Directory -Path $temp -Force | Out-Null
  try {
    if ($FromDirectory -ne '') {
      Write-SovriumStep "Reading sovrium v$installVersion from $FromDirectory"
      foreach ($name in @($archive, $checksumFile, "$archive.sig")) {
        $source = Join-Path $FromDirectory $name
        if (Test-Path -LiteralPath $source) { Copy-Item -LiteralPath $source -Destination (Join-Path $temp $name) }
      }
      if (-not (Test-Path -LiteralPath (Join-Path $temp $archive))) {
        Stop-SovriumInstall "$archive is not in $FromDirectory. Nothing was installed."
      }
    } else {
      Write-SovriumStep "Downloading sovrium v$installVersion for windows-x64"
      try {
        Get-SovriumFile "$base/$archive" (Join-Path $temp $archive)
      } catch {
        if (Test-SovriumInstallStop $_) { throw }
        Stop-SovriumInstall "Could not download $archive. Nothing was installed." @"
Version $installVersion may have no Windows build.
  $base/$archive
  https://github.com/$SovriumRepo/releases
"@
      }
    }
    $archivePath = Join-Path $temp $archive

    if (-not $InsecureSkipChecksum) {
      # The checksum: proves the bytes are the ones the release page lists.
      $checksumPath = Join-Path $temp $checksumFile
      if ($FromDirectory -eq '') {
        try { Get-SovriumFile "$base/$checksumFile" $checksumPath } catch { }
      }
      if (-not (Test-Path -LiteralPath $checksumPath) -or (Get-Item -LiteralPath $checksumPath).Length -eq 0) {
        Stop-SovriumInstall "Could not fetch the published checksum for $archive. Nothing was installed." @"
  $base/$checksumFile

Re-run this script. $SovriumChecksumReport

To install without verification anyway (not recommended), re-run with
  -InsecureSkipChecksum
"@
      }
      $expected = ((Get-Content -LiteralPath $checksumPath -TotalCount 1) -split '\s+')[0]
      if ($expected -notmatch '^[0-9a-fA-F]{64}$') {
        Stop-SovriumInstall "The published checksum for $archive is unreadable. Nothing was installed." "  $base/$checksumFile`n`n$SovriumChecksumReport"
      }
      Write-SovriumStep 'Verifying the checksum'
      $actual = (Get-FileHash -LiteralPath $archivePath -Algorithm SHA256).Hash
      if ($actual.ToLowerInvariant() -ne $expected.ToLowerInvariant()) {
        Stop-SovriumInstall 'Checksum does not match the published sha256. Nothing was installed.' "The download may be corrupt or tampered with. Re-run this script.`n$SovriumChecksumReport"
      }

      # The signature: proves who built the bytes. The release page can be
      # edited; the keys above cannot be from there.
      $signatureChecked = $false
      if (Test-SovriumVersionBefore $installVersion $SovriumFirstSignedVersion) {
        if (-not $AllowUnsigned) {
          Stop-SovriumInstall "v$installVersion predates release signatures (v$SovriumFirstSignedVersion), so who built it cannot be checked. Nothing was installed." @"
Install v$SovriumFirstSignedVersion or later, or the latest version (omit -Version).
To install v$installVersion on its checksum alone (not recommended), re-run with
  -AllowUnsigned
"@
        }
        $warnings.Add("Signature not checked: v$installVersion predates release signing (v$SovriumFirstSignedVersion); installed on its checksum with -AllowUnsigned")
      } else {
        $signaturePath = Join-Path $temp "$archive.sig"
        if ($FromDirectory -eq '') {
          try { Get-SovriumFile "$base/$archive.sig" $signaturePath } catch { }
        }
        if (-not (Test-Path -LiteralPath $signaturePath) -or (Get-Item -LiteralPath $signaturePath).Length -eq 0) {
          Stop-SovriumInstall "Signature check failed: could not fetch the published signature for $archive. Nothing was installed." @"
  $base/$archive.sig

Re-run this script. $SovriumChecksumReport

To install without verification anyway (not recommended), re-run with
  -InsecureSkipChecksum
"@
        }
        Write-SovriumStep 'Verifying the release signature'
        if (-not (Test-SovriumVerifierWorks)) {
          if (-not $AllowUnsigned) {
            Stop-SovriumInstall "Cannot check the release signature: this script's Ed25519 verifier failed its self-test here. Nothing was installed." @"
Report it at https://github.com/$SovriumRepo/issues with your Windows and
PowerShell versions ($($PSVersionTable.PSVersion)). To install on the checksum
alone (not recommended), re-run with -AllowUnsigned
"@
          }
          $warnings.Add('Signature not checked: the Ed25519 verifier failed its self-test; installed on its checksum with -AllowUnsigned')
        } else {
          $signature = [System.IO.File]::ReadAllText($signaturePath)
          $message = [System.IO.File]::ReadAllBytes($archivePath)
          foreach ($key in $SovriumReleaseSigningKeys) {
            if (Test-SovriumEd25519Signature $key $signature $message) { $signatureChecked = $true; break }
          }
          if (-not $signatureChecked) {
            Stop-SovriumInstall "Signature check failed: $archive is not signed by a trusted Sovrium release key. Nothing was installed." "The download may be tampered with. Re-run this script.`n$SovriumChecksumReport"
          }
        }
      }
    }

    Write-SovriumStep 'Extracting'
    Add-Type -AssemblyName System.IO.Compression.FileSystem
    $extracted = Join-Path $temp 'extracted'
    [System.IO.Compression.ZipFile]::ExtractToDirectory($archivePath, $extracted)
    $binary = Join-Path $extracted 'sovrium-windows-x64.exe'
    if (-not (Test-Path -LiteralPath $binary)) {
      Stop-SovriumInstall "The archive for v$installVersion contains no sovrium-windows-x64.exe." @"
This is a packaging fault, not a configuration error. Report it at
  https://github.com/$SovriumRepo/issues
"@
    }

    $installDir = $env:SOVRIUM_INSTALL_DIR
    if ([string]::IsNullOrEmpty($installDir)) { $installDir = Join-Path $env:LOCALAPPDATA 'Programs\sovrium' }
    New-Item -ItemType Directory -Path $installDir -Force | Out-Null
    $target = Join-Path $installDir 'sovrium.exe'
    $previous = "$target.old"

    # A running sovrium.exe cannot be overwritten on Windows, but it can be
    # renamed: move the old one aside, put the new one in place, and put the old
    # one back if that fails. `sovrium update` swaps itself the same way and
    # deletes the leftover `.old` on a later run.
    if (Test-Path -LiteralPath $previous) { Remove-Item -LiteralPath $previous -Force -ErrorAction SilentlyContinue }
    $movedAside = $false
    if (Test-Path -LiteralPath $target) {
      try {
        Move-Item -LiteralPath $target -Destination $previous -Force -ErrorAction Stop
        $movedAside = $true
      } catch {
        Stop-SovriumInstall "Could not replace $target. Nothing was installed." 'Close every running sovrium, then re-run this script.'
      }
    }
    try {
      Copy-Item -LiteralPath $binary -Destination $target -Force -ErrorAction Stop
    } catch {
      if ($movedAside) { Move-Item -LiteralPath $previous -Destination $target -Force -ErrorAction SilentlyContinue }
      Stop-SovriumInstall "Could not write $target. Nothing was installed." @"
Check that you can write to it, or choose another folder:
  `$env:SOVRIUM_INSTALL_DIR = "`$HOME\sovrium"; irm https://github.com/$SovriumRepo/releases/latest/download/install.ps1 | iex
"@
    }
    if ($movedAside) { Remove-Item -LiteralPath $previous -Force -ErrorAction SilentlyContinue }
  } finally {
    Remove-Item -LiteralPath $temp -Recurse -Force -ErrorAction SilentlyContinue
  }

  # The USER PATH, read and written as the registry holds it: an expandable
  # string whose %VARIABLES% stay unexpanded. [Environment]::SetEnvironmentVariable
  # would write every entry expanded and turn it into a plain string.
  $pathUpdated = $false
  if (-not $NoModifyPath) {
    $environmentKey = Get-Item -Path 'HKCU:\Environment'
    $userPath = [string]$environmentKey.GetValue('Path', '', [Microsoft.Win32.RegistryValueOptions]::DoNotExpandEnvironmentNames)
    $entries = @($userPath -split ';' | Where-Object { $_ -ne '' })
    $wanted = $installDir.TrimEnd('\')
    $present = $false
    foreach ($entry in $entries) {
      if ([System.Environment]::ExpandEnvironmentVariables($entry).TrimEnd('\') -ieq $wanted) { $present = $true }
    }
    if (-not $present) {
      $newPath = (@($entries) + $wanted) -join ';'
      Set-ItemProperty -Path 'HKCU:\Environment' -Name 'Path' -Value $newPath -Type ExpandString
      # Tell running programs (Explorer, new terminals) that the environment
      # changed: setting any user variable through .NET broadcasts
      # WM_SETTINGCHANGE, and $null removes this throwaway one again.
      [System.Environment]::SetEnvironmentVariable('SOVRIUM_INSTALL_PATH_REFRESH', '1', 'User')
      [System.Environment]::SetEnvironmentVariable('SOVRIUM_INSTALL_PATH_REFRESH', $null, 'User')
      $pathUpdated = $true
    }
    # This session too, so the command works here without a new terminal.
    if (-not (($env:Path -split ';') | Where-Object { $_.TrimEnd('\') -ieq $wanted })) {
      $env:Path = "$env:Path;$wanted"
    }
  }

  Write-Host ''
  Write-SovriumSay "Sovrium v$installVersion"
  if ($warnings.Count -gt 0) {
    Write-Host ''
    foreach ($warning in $warnings) { Write-SovriumWarn $warning }
  }
  Write-Host ''
  Write-SovriumOk "Installed to $target"
  if ($pathUpdated) { Write-SovriumOk "Added $wanted to your user PATH" }
  Write-Host ''
  if ($pathUpdated) {
    Write-SovriumSay "Open a new terminal, then run 'sovrium init --template hello-world'."
  } else {
    Write-SovriumSay "Run 'sovrium init --template hello-world' to create your first app."
  }
  Write-Host ''
}

# --- Main ------------------------------------------------------------------------

# Tests dot-source this file to reach the functions above without installing.
if ($env:SOVRIUM_INSTALL_PS1_LIBRARY -eq '1') { return }

# Windows PowerShell 5.1 may not offer TLS 1.2 by default; GitHub requires it.
[System.Net.ServicePointManager]::SecurityProtocol = [System.Net.ServicePointManager]::SecurityProtocol -bor [System.Net.SecurityProtocolType]::Tls12

try {
  Install-Sovrium
} catch {
  if (-not (Test-SovriumInstallStop $_)) { throw }
  Write-Host "Error: $($_.Exception.Message)" -ForegroundColor Red
  $guidance = [string]$_.Exception.Data['Guidance']
  if ($guidance -ne '') { Write-Host ''; Write-Host $guidance }
  # Run as a file (powershell -File install.ps1), exit non-zero; under
  # `irm | iex` there is no script path, and `exit` would close the terminal.
  if ($MyInvocation.MyCommand.Path) { exit 1 }
}
