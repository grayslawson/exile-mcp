<#
.SYNOPSIS
  1-click Windows GUI/Tray launcher for the ExileMCP PoE 2 Overlay Companion.

.DESCRIPTION
  GGG ToS-safe, passive, read-only desktop launcher:
  - NEVER reads game memory, injects DLLs, modifies game files, or sends input to PoE 2.
  - Checks for Node.js 24+ and offers a 1-click winget install if missing.
  - Starts the local ExileMCP overlay server on 127.0.0.1:<Port> (or tokenized GFN mode).
  - Opens the frameless always-on-top PyWebView HUD when available, or your default browser.
  - Provides a system tray menu with Open HUD, GeForce NOW Mode, Toggle Mini-HUD,
    Copy MCP Config, and Quit.

.PARAMETER Port
  Local HTTP port for the overlay server (default: 4320 or EXILE_MCP_OVERLAY_PORT).

.PARAMETER Mode
  Initial server mode: "local" (default) or "gfn" (GeForce NOW tokenized mode).

.PARAMETER MiniHud
  Start with click-through cursor-anchored Mini-HUD enabled (requires Python + pywebview).

.PARAMETER NoAutoOpen
  Start the tray icon and server without automatically opening the HUD window/browser.

.PARAMETER League
  Optional PoE 2 league name override forwarded to the overlay server.

.PARAMETER ClientLog
  Optional path override for PoE 2 logs\Client.txt.

.PARAMETER BuildPath
  Optional path to a local PoB2 .xml build file for item swap comparisons.
#>
[CmdletBinding()]
param(
  [int]$Port = 0,
  [ValidateSet("local", "gfn")]
  [string]$Mode = "local",
  [switch]$MiniHud,
  [switch]$NoAutoOpen,
  [string]$League = "",
  [string]$ClientLog = "",
  [string]$BuildPath = ""
)

$ErrorActionPreference = "Stop"

# Resolve default port
if ($Port -le 0) {
  if ($env:EXILE_MCP_OVERLAY_PORT -match '^\d+$') {
    $Port = [int]$env:EXILE_MCP_OVERLAY_PORT
  } else {
    $Port = 4320
  }
}
if ($Port -lt 1024 -or $Port -gt 65535) {
  $Port = 4320
}

# Load Windows Forms & Drawing for tray icon, dialogs, and clipboard
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
[System.Windows.Forms.Application]::EnableVisualStyles()

$ScriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$AppName = "ExileMCP Overlay"
$MinNodeMajor = 24
$LogDir = Join-Path $env:LOCALAPPDATA "exile-mcp"
if (-not (Test-Path $LogDir)) {
  try { New-Item -ItemType Directory -Path $LogDir -Force | Out-Null } catch {}
}
$LogFile = Join-Path $LogDir "overlay-launcher.log"

# Mutable launcher state
$script:ServerProcess = $null
$script:HudProcess = $null
$script:CurrentMode = $Mode
$script:AuthToken = ""
$script:MiniHudEnabled = [bool]$MiniHud
$script:NotifyIcon = $null
$script:ShuttingDown = $false
$script:BaseUrl = "http://127.0.0.1:$Port"

function Show-InfoDialog {
  param([string]$Message, [string]$Title = $AppName)
  [void][System.Windows.Forms.MessageBox]::Show(
    $Message,
    $Title,
    [System.Windows.Forms.MessageBoxButtons]::OK,
    [System.Windows.Forms.MessageBoxIcon]::Information
  )
}

function Show-ErrorDialog {
  param([string]$Message, [string]$Title = $AppName)
  [void][System.Windows.Forms.MessageBox]::Show(
    $Message,
    $Title,
    [System.Windows.Forms.MessageBoxButtons]::OK,
    [System.Windows.Forms.MessageBoxIcon]::Error
  )
}

function Show-ConfirmDialog {
  param([string]$Message, [string]$Title = $AppName)
  $result = [System.Windows.Forms.MessageBox]::Show(
    $Message,
    $Title,
    [System.Windows.Forms.MessageBoxButtons]::YesNo,
    [System.Windows.Forms.MessageBoxIcon]::Question
  )
  return ($result -eq [System.Windows.Forms.DialogResult]::Yes)
}

function Show-Balloon {
  param(
    [string]$Title,
    [string]$Text,
    [System.Windows.Forms.ToolTipIcon]$Icon = [System.Windows.Forms.ToolTipIcon]::Info,
    [int]$TimeoutMs = 4000
  )
  if ($null -ne $script:NotifyIcon) {
    try {
      $script:NotifyIcon.ShowBalloonTip($TimeoutMs, $Title, $Text, $Icon)
    } catch {}
  }
}

function Refresh-ProcessPath {
  try {
    $machinePath = [System.Environment]::GetEnvironmentVariable("Path", "Machine")
    $userPath = [System.Environment]::GetEnvironmentVariable("Path", "User")
    $combined = @($machinePath, $userPath) | Where-Object { -not [string]::IsNullOrWhiteSpace($_) }
    $env:Path = ($combined -join ";")
  } catch {}
}

function Get-NodeInfo {
  $cmd = Get-Command node -ErrorAction SilentlyContinue
  if ($null -eq $cmd) {
    Refresh-ProcessPath
    $cmd = Get-Command node -ErrorAction SilentlyContinue
  }
  if ($null -eq $cmd) {
    # Check standard Windows install location directly in case PATH is stale
    $defaultNode = Join-Path $env:ProgramFiles "nodejs\node.exe"
    if (Test-Path $defaultNode) {
      $nodePath = $defaultNode
    } else {
      return $null
    }
  } else {
    $nodePath = $cmd.Source
  }
  try {
    $versionOut = & $nodePath -p "process.versions.node" 2>$null
    if (-not $versionOut) { return $null }
    $versionStr = ($versionOut | Select-Object -First 1).ToString().Trim()
    $major = 0
    if ($versionStr -match '^(\d+)\.') {
      $major = [int]$Matches[1]
    }
    return [PSCustomObject]@{
      Path    = $nodePath
      Version = $versionStr
      Major   = $major
    }
  } catch {
    return $null
  }
}

function Ensure-Node24 {
  $node = Get-NodeInfo
  if ($null -ne $node -and $node.Major -ge $MinNodeMajor) {
    return $node
  }

  $currentText = if ($null -eq $node) {
    "Node.js was not found on your PC."
  } else {
    "Found Node.js v$($node.Version), but ExileMCP requires Node.js $MinNodeMajor or newer."
  }

  $winget = Get-Command winget -ErrorAction SilentlyContinue
  if ($null -ne $winget) {
    $prompt = "$currentText`r`n`r`nInstall Node.js LTS automatically using winget now?`r`n(Click No to exit, or open nodejs.org manually.)"
    if (Show-ConfirmDialog -Message $prompt -Title "Node.js $MinNodeMajor+ Required") {
      try {
        $proc = Start-Process -FilePath $winget.Source `
          -ArgumentList "install --id OpenJS.NodeJS.LTS --exact --accept-source-agreements --accept-package-agreements" `
          -Wait -PassThru
        Refresh-ProcessPath
        $nodeAfter = Get-NodeInfo
        if ($null -ne $nodeAfter -and $nodeAfter.Major -ge $MinNodeMajor) {
          return $nodeAfter
        }
        $afterMsg = if ($proc.ExitCode -ne 0) {
          "winget exited with code $($proc.ExitCode)."
        } else {
          "Node.js $MinNodeMajor+ was not detected yet. If winget just installed it, restart ExileMCP.cmd."
        }
        Show-ErrorDialog -Message "$afterMsg`r`n`r`nYou can also install Node.js $MinNodeMajor+ directly from https://nodejs.org/" -Title "Node.js Setup"
        return $null
      } catch {
        Show-ErrorDialog -Message "Failed to launch winget: $($_.Exception.Message)`r`n`r`nPlease install Node.js $MinNodeMajor+ from https://nodejs.org/" -Title "Node.js Setup"
        return $null
      }
    }
    return $null
  } else {
    $prompt = "$currentText`r`n`r`nwinget is not available on this system. Open https://nodejs.org/ in your browser to download Node.js $MinNodeMajor+?"
    if (Show-ConfirmDialog -Message $prompt -Title "Node.js $MinNodeMajor+ Required") {
      try { Start-Process "https://nodejs.org/" | Out-Null } catch {}
    }
    return $null
  }
}

function Resolve-AppLayout {
  $candidates = @(
    (Join-Path $ScriptDir ".."),       # Portable bundle: <root>\apps\launcher\ -> <root>
    (Join-Path $ScriptDir "..\..")     # Repo checkout:   <repo>\apps\launcher\ -> <repo>
  )
  foreach ($cand in $candidates) {
    try {
      $full = (Resolve-Path $cand -ErrorAction Stop).Path
      $cliJs = Join-Path $full "dist\mcp\cli.js"
      if (Test-Path $cliJs) {
        $overlayPy = Join-Path $full "apps\overlay\launch-overlay.py"
        return [PSCustomObject]@{
          Root      = $full
          CliPath   = $cliJs
          OverlayPy = if (Test-Path $overlayPy) { $overlayPy } else { "" }
          IsLocal   = $true
        }
      }
    } catch {}
  }
  return [PSCustomObject]@{
    Root      = $ScriptDir
    CliPath   = ""
    OverlayPy = ""
    IsLocal   = $false
  }
}

function Find-PythonWithPyWebView {
  $candidates = @("python", "py")
  foreach ($name in $candidates) {
    $cmd = Get-Command $name -ErrorAction SilentlyContinue
    if ($null -eq $cmd) { continue }
    try {
      $probeArgs = if ($name -eq "py") { @("-3", "-c", "import webview") } else { @("-c", "import webview") }
      $p = Start-Process -FilePath $cmd.Source -ArgumentList $probeArgs -WindowStyle Hidden -Wait -PassThru
      if ($p.ExitCode -eq 0) {
        return [PSCustomObject]@{
          Path     = $cmd.Source
          Prefix   = if ($name -eq "py") { @("-3") } else { @() }
        }
      }
    } catch {}
  }
  return $null
}

function New-RandomHexToken {
  param([int]$ByteLength = 32)
  $bytes = New-Object byte[] $ByteLength
  $rng = [System.Security.Cryptography.RandomNumberGenerator]::Create()
  try {
    $rng.GetBytes($bytes)
  } finally {
    $rng.Dispose()
  }
  return ([System.BitConverter]::ToString($bytes)).Replace("-", "").ToLowerInvariant()
}

function Build-OverlayAccessUrl {
  if ($script:CurrentMode -eq "gfn" -and -not [string]::IsNullOrEmpty($script:AuthToken)) {
    return "$($script:BaseUrl)/?token=$($script:AuthToken)"
  }
  return $script:BaseUrl
}

function Quote-Arg {
  param([string]$Value)
  if ($Value -match '[\s"]') {
    return '"' + ($Value -replace '"', '\"') + '"'
  }
  return $Value
}

function Wait-OverlayReady {
  param([int]$TimeoutSeconds = 12)
  $deadline = (Get-Date).AddSeconds($TimeoutSeconds)
  $statusUrl = "$($script:BaseUrl)/api/status"
  $headers = @{}
  if ($script:CurrentMode -eq "gfn" -and -not [string]::IsNullOrEmpty($script:AuthToken)) {
    $headers["Authorization"] = "Bearer $($script:AuthToken)"
  }
  while ((Get-Date) -lt $deadline) {
    if ($null -ne $script:ServerProcess -and $script:ServerProcess.HasExited) {
      return $false
    }
    try {
      $resp = Invoke-WebRequest -Uri $statusUrl -Headers $headers -UseBasicParsing -TimeoutSec 2 -ErrorAction Stop
      if ($resp.StatusCode -eq 200) {
        return $true
      }
    } catch {}
    Start-Sleep -Milliseconds 250
  }
  return $false
}

function Stop-HudProcess {
  if ($null -ne $script:HudProcess) {
    try {
      if (-not $script:HudProcess.HasExited) {
        $script:HudProcess.Kill()
        $null = $script:HudProcess.WaitForExit(2000)
      }
    } catch {}
    try { $script:HudProcess.Dispose() } catch {}
    $script:HudProcess = $null
  }
}

function Stop-ServerProcess {
  if ($null -ne $script:ServerProcess) {
    try {
      if (-not $script:ServerProcess.HasExited) {
        $script:ServerProcess.Kill()
        $null = $script:ServerProcess.WaitForExit(3000)
      }
    } catch {}
    try { $script:ServerProcess.Dispose() } catch {}
    $script:ServerProcess = $null
  }
}

function Start-OverlayBackend {
  param([string]$TargetMode)
  Stop-ServerProcess
  $script:CurrentMode = $TargetMode
  if ($TargetMode -eq "gfn") {
    $script:AuthToken = New-RandomHexToken -ByteLength 32
  } else {
    $script:AuthToken = ""
  }

  $argList = New-Object System.Collections.Generic.List[string]
  if ($script:Layout.IsLocal) {
    $exePath = $script:NodeInfo.Path
    $argList.Add($script:Layout.CliPath)
  } else {
    $npxCmd = Get-Command npx.cmd -ErrorAction SilentlyContinue
    if ($null -eq $npxCmd) { $npxCmd = Get-Command npx -ErrorAction SilentlyContinue }
    if ($null -eq $npxCmd) {
      Show-ErrorDialog -Message "Could not find local dist\mcp\cli.js or npx.`r`nRun 'npm run build' in the repo or use the portable bundle."
      return $false
    }
    $exePath = $npxCmd.Source
    $argList.Add("-y")
    $argList.Add("exile-mcp@latest")
  }

  $argList.Add("overlay")
  $argList.Add("--port")
  $argList.Add($Port.ToString())
  $argList.Add("--host")
  $argList.Add("127.0.0.1")
  $argList.Add("--mode")
  $argList.Add($TargetMode)
  if ($TargetMode -eq "gfn" -and -not [string]::IsNullOrEmpty($script:AuthToken)) {
    $argList.Add("--token")
    $argList.Add($script:AuthToken)
  }
  if (-not [string]::IsNullOrWhiteSpace($League)) {
    $argList.Add("--league")
    $argList.Add($League.Trim())
  }
  if (-not [string]::IsNullOrWhiteSpace($ClientLog)) {
    $argList.Add("--client-log")
    $argList.Add($ClientLog.Trim())
  }
  if (-not [string]::IsNullOrWhiteSpace($BuildPath)) {
    $argList.Add("--build")
    $argList.Add($BuildPath.Trim())
  }

  $joinedArgs = ($argList | ForEach-Object { Quote-Arg $_ }) -join " "

  $startParams = @{
    FilePath         = $exePath
    ArgumentList     = $joinedArgs
    WorkingDirectory = $script:Layout.Root
    WindowStyle      = "Hidden"
    PassThru         = $true
  }
  # Avoid logging the private GFN access URL/token to disk
  if ($TargetMode -eq "local") {
    $startParams["RedirectStandardError"] = $LogFile
  }

  try {
    $script:ServerProcess = Start-Process @startParams
  } catch {
    Show-ErrorDialog -Message "Failed to start ExileMCP overlay server:`r`n$($_.Exception.Message)"
    return $false
  }

  if (-not (Wait-OverlayReady -TimeoutSeconds 14)) {
    $exitInfo = ""
    if ($null -ne $script:ServerProcess -and $script:ServerProcess.HasExited) {
      $exitInfo = " (exit code $($script:ServerProcess.ExitCode))"
    }
    $hint = if ($TargetMode -eq "local" -and (Test-Path $LogFile)) {
      "`r`n`r`nLog: $LogFile"
    } else {
      ""
    }
    Show-ErrorDialog -Message "Overlay server did not respond on $($script:BaseUrl)$exitInfo.`r`nCheck if port $Port is already in use.$hint"
    return $false
  }

  Update-TrayMenuState
  return $true
}

function Open-BrowserHud {
  $url = Build-OverlayAccessUrl
  try {
    Start-Process $url | Out-Null
  } catch {
    Show-ErrorDialog -Message "Could not open browser for $url : $($_.Exception.Message)"
  }
}

function Open-OverlayHud {
  param([switch]$ForceBrowser)

  if ($ForceBrowser -or $script:CurrentMode -eq "gfn") {
    Open-BrowserHud
    if ($script:CurrentMode -eq "gfn") {
      try { [System.Windows.Forms.Clipboard]::SetText((Build-OverlayAccessUrl)) } catch {}
      Show-Balloon -Title "GeForce NOW Mode Active" `
        -Text "Private tokenized URL copied. Expose port $Port via cloudflared or Tailscale Funnel and open it in Steam Overlay (Shift+Tab)."
    }
    return
  }

  # Use frameless always-on-top PyWebView HUD if available
  if (-not [string]::IsNullOrEmpty($script:Layout.OverlayPy) -and $null -ne $script:PyWebView) {
    Stop-HudProcess
    $pyArgs = New-Object System.Collections.Generic.List[string]
    foreach ($p in $script:PyWebView.Prefix) { $pyArgs.Add($p) }
    $pyArgs.Add($script:Layout.OverlayPy)
    $pyArgs.Add("--url")
    $pyArgs.Add($script:BaseUrl)
    if ($script:MiniHudEnabled) {
      $pyArgs.Add("--mini-hud")
    }
    if (-not [string]::IsNullOrWhiteSpace($League)) {
      $pyArgs.Add("--league")
      $pyArgs.Add($League.Trim())
    }
    if (-not [string]::IsNullOrWhiteSpace($BuildPath)) {
      $pyArgs.Add("--build-path")
      $pyArgs.Add($BuildPath.Trim())
    }
    $env:EXILE_MCP_OVERLAY_TOKEN = $script:AuthToken
    $joinedPyArgs = ($pyArgs | ForEach-Object { Quote-Arg $_ }) -join " "
    try {
      $script:HudProcess = Start-Process -FilePath $script:PyWebView.Path `
        -ArgumentList $joinedPyArgs `
        -WorkingDirectory $script:Layout.Root `
        -WindowStyle Hidden `
        -PassThru
      $modeLabel = if ($script:MiniHudEnabled) { "Mini-HUD (click-through)" } else { "Frameless HUD" }
      Show-Balloon -Title $AppName -Text "$modeLabel opened. Press Ctrl+Shift+O to show/hide. Tip: set PoE 2 to Windowed Fullscreen."
      return
    } catch {
      Show-Balloon -Title $AppName -Text "Could not start frameless HUD; opening browser HUD instead." -Icon Warning
    }
  }

  # Fallback: default browser HUD (zero Python needed)
  Open-BrowserHud
  if ($script:MiniHudEnabled) {
    Show-Balloon -Title "Mini-HUD Note" `
      -Text "Browser HUD opened. For click-through Mini-HUD, install pywebview: pip install pywebview"
  }
}

function Copy-McpConfigToClipboard {
  if ($script:Layout.IsLocal) {
    $cfgObj = @{
      mcpServers = @{
        "exile-mcp" = @{
          command = "node"
          args    = @($script:Layout.CliPath)
          env     = @{
            EXILE_MCP_PROFILE = "core"
          }
        }
      }
    }
  } else {
    $cfgObj = @{
      mcpServers = @{
        "exile-mcp" = @{
          command = "npx"
          args    = @("-y", "exile-mcp@latest")
        }
      }
    }
  }

  $json = $cfgObj | ConvertTo-Json -Depth 6
  try {
    [System.Windows.Forms.Clipboard]::SetText($json)
    Show-Balloon -Title "MCP Config Copied" -Text "Paste into Claude Desktop, Cursor, or Windsurf mcp.json and restart the client."
  } catch {
    Show-InfoDialog -Message "Copy failed. Here is your MCP config:`r`n`r`n$json" -Title "MCP Config"
  }
}

function New-ExileTrayIcon {
  # Draw a clean 32x32 obsidian + antique gold diamond emblem (zero external .ico dependency)
  $bmp = New-Object System.Drawing.Bitmap(32, 32)
  $g = [System.Drawing.Graphics]::FromImage($bmp)
  try {
    $g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::AntiAlias
    $g.Clear([System.Drawing.Color]::Transparent)
    $bgBrush = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::FromArgb(255, 16, 20, 30))
    $goldPen = New-Object System.Drawing.Pen([System.Drawing.Color]::FromArgb(255, 217, 183, 127), 2.5)
    $accentBrush = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::FromArgb(255, 217, 183, 127))
    $g.FillEllipse($bgBrush, 2, 2, 28, 28)
    $g.DrawEllipse($goldPen, 2, 2, 28, 28)
    $diamond = @(
      (New-Object System.Drawing.Point(16, 7)),
      (New-Object System.Drawing.Point(25, 16)),
      (New-Object System.Drawing.Point(16, 25)),
      (New-Object System.Drawing.Point(7, 16))
    )
    $g.DrawPolygon($goldPen, $diamond)
    $g.FillEllipse($accentBrush, 13, 13, 6, 6)
    $bgBrush.Dispose()
    $goldPen.Dispose()
    $accentBrush.Dispose()
  } finally {
    $g.Dispose()
  }
  $hIcon = $bmp.GetHicon()
  $icon = [System.Drawing.Icon]::FromHandle($hIcon)
  return $icon
}

function Update-TrayMenuState {
  if ($null -ne $script:HeaderItem) {
    $modeTag = if ($script:CurrentMode -eq "gfn") { "GFN" } else { "Local" }
    $script:HeaderItem.Text = "ExileMCP ($modeTag :$Port)"
  }
  if ($null -ne $script:GfnItem) {
    $script:GfnItem.Checked = ($script:CurrentMode -eq "gfn")
  }
  if ($null -ne $script:MiniHudItem) {
    $script:MiniHudItem.Checked = $script:MiniHudEnabled
  }
  if ($null -ne $script:NotifyIcon) {
    $modeLabel = if ($script:CurrentMode -eq "gfn") { "GFN" } else { "Local" }
    $tip = "ExileMCP Overlay ($modeLabel :$Port)"
    $script:NotifyIcon.Text = if ($tip.Length -gt 63) { $tip.Substring(0, 63) } else { $tip }
  }
}

function Invoke-LauncherShutdown {
  if ($script:ShuttingDown) { return }
  $script:ShuttingDown = $true
  Stop-HudProcess
  Stop-ServerProcess
  if ($null -ne $script:NotifyIcon) {
    $script:NotifyIcon.Visible = $false
    $script:NotifyIcon.Dispose()
    $script:NotifyIcon = $null
  }
  if ($null -ne $script:Mutex) {
    try {
      $script:Mutex.ReleaseMutex()
      $script:Mutex.Dispose()
    } catch {}
    $script:Mutex = $null
  }
  [System.Windows.Forms.Application]::ExitThread()
}

# --- Entry point ---

# Enforce single tray instance per user session
$createdNew = $false
$script:Mutex = New-Object System.Threading.Mutex($true, "Local\ExileMcpDesktopLauncher", [ref]$createdNew)
if (-not $createdNew) {
  # Already running: just open the browser HUD
  try { Start-Process "http://127.0.0.1:$Port" | Out-Null } catch {}
  exit 0
}

$script:NodeInfo = Ensure-Node24
if ($null -eq $script:NodeInfo) {
  try { $script:Mutex.ReleaseMutex(); $script:Mutex.Dispose() } catch {}
  exit 1
}

$script:Layout = Resolve-AppLayout
$script:PyWebView = Find-PythonWithPyWebView

# Build tray icon and context menu
$script:NotifyIcon = New-Object System.Windows.Forms.NotifyIcon
$script:NotifyIcon.Icon = New-ExileTrayIcon
$script:NotifyIcon.Visible = $true

$menu = New-Object System.Windows.Forms.ContextMenuStrip

$script:HeaderItem = New-Object System.Windows.Forms.ToolStripMenuItem("ExileMCP (Starting...)")
$script:HeaderItem.Enabled = $false
[void]$menu.Items.Add($script:HeaderItem)
[void]$menu.Items.Add((New-Object System.Windows.Forms.ToolStripSeparator))

$openHudItem = New-Object System.Windows.Forms.ToolStripMenuItem("Open HUD")
$openHudItem.Add_Click({ Open-OverlayHud })
[void]$menu.Items.Add($openHudItem)

$openBrowserItem = New-Object System.Windows.Forms.ToolStripMenuItem("Open in Browser")
$openBrowserItem.Add_Click({ Open-OverlayHud -ForceBrowser })
[void]$menu.Items.Add($openBrowserItem)

[void]$menu.Items.Add((New-Object System.Windows.Forms.ToolStripSeparator))

$script:GfnItem = New-Object System.Windows.Forms.ToolStripMenuItem("GeForce NOW Mode")
$script:GfnItem.Add_Click({
  $nextMode = if ($script:CurrentMode -eq "gfn") { "local" } else { "gfn" }
  Stop-HudProcess
  if (Start-OverlayBackend -TargetMode $nextMode) {
    if ($nextMode -eq "gfn") {
      $url = Build-OverlayAccessUrl
      try { [System.Windows.Forms.Clipboard]::SetText($url) } catch {}
      Show-InfoDialog -Title "GeForce NOW Mode Enabled" -Message (
        "ExileMCP is now running in GeForce NOW mode (token-protected).`r`n`r`n" +
        "Your private tokenized URL has been copied to your clipboard (never share it).`r`n`r`n" +
        "Next steps:`r`n" +
        "1. Expose port $Port with an HTTPS tunnel, e.g.:`r`n" +
        "   cloudflared tunnel --url http://127.0.0.1:$Port`r`n" +
        "2. In PoE 2 on GeForce NOW, open Steam Overlay (Shift+Tab).`r`n" +
        "3. Open <tunnel-url>/?token=<your-token> and pin the tab.`r`n" +
        "4. Press Ctrl+C on an item, Shift+Tab, and Ctrl+V to inspect."
      )
    } else {
      Show-Balloon -Title "Local Desktop Mode" -Text "Switched back to local loopback mode on $($script:BaseUrl)."
    }
  }
})
[void]$menu.Items.Add($script:GfnItem)

$script:MiniHudItem = New-Object System.Windows.Forms.ToolStripMenuItem("Toggle Mini-HUD")
$script:MiniHudItem.Add_Click({
  $script:MiniHudEnabled = -not $script:MiniHudEnabled
  Update-TrayMenuState
  if ($script:CurrentMode -eq "gfn") {
    Show-Balloon -Title "Mini-HUD" -Text "Mini-HUD applies to Local Desktop mode (PyWebView). Switch off GeForce NOW Mode to use it."
    return
  }
  if ($null -eq $script:PyWebView) {
    Show-InfoDialog -Title "Mini-HUD Requires pywebview" -Message (
      "Click-through cursor-anchored Mini-HUD uses Python + pywebview.`r`n`r`n" +
      "Install once with:`r`n  pip install pywebview`r`n`r`n" +
      "Until then, you can keep using the browser HUD at $($script:BaseUrl)."
    )
    return
  }
  Open-OverlayHud
})
[void]$menu.Items.Add($script:MiniHudItem)

[void]$menu.Items.Add((New-Object System.Windows.Forms.ToolStripSeparator))

$copyMcpItem = New-Object System.Windows.Forms.ToolStripMenuItem("Copy MCP Config")
$copyMcpItem.Add_Click({ Copy-McpConfigToClipboard })
[void]$menu.Items.Add($copyMcpItem)

$quitItem = New-Object System.Windows.Forms.ToolStripMenuItem("Quit")
$quitItem.Add_Click({ Invoke-LauncherShutdown })
[void]$menu.Items.Add($quitItem)

$script:NotifyIcon.ContextMenuStrip = $menu
$script:NotifyIcon.Add_DoubleClick({ Open-OverlayHud })

# Start overlay backend
if (-not (Start-OverlayBackend -TargetMode $Mode)) {
  Invoke-LauncherShutdown
  exit 1
}

if (-not $NoAutoOpen) {
  Open-OverlayHud
} else {
  Show-Balloon -Title $AppName -Text "Running in system tray on $($script:BaseUrl). Double-click to open HUD."
}

# Run WinForms message loop until user clicks Quit
try {
  [System.Windows.Forms.Application]::Run()
} finally {
  Invoke-LauncherShutdown
}
