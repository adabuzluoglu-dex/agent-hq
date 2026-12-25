# Tries the Windows installer on a real Windows, the way a person uses it:
# installs, opens the program and goes through its window, closes the window
# (the agents carry on), updates over the running program, starts with
# Windows, uninstalls. Pictures of it all go to the folder of -Pictures.
#
#   pwsh scripts/check-installer.ps1 -Setup dist\AgentHQ-Setup-x64.exe -Pictures shots
#
# It installs and removes Agent HQ for the present user: for the CI, not for
# a PC where somebody uses the installed program (it refuses there).
param([string]$Setup = 'dist\AgentHQ-Setup-x64.exe', [string]$Pictures = 'installer-pictures')
$ErrorActionPreference = 'Stop'
$Setup = (Resolve-Path $Setup).Path
New-Item -ItemType Directory -Force $Pictures | Out-Null
$Pictures = (Resolve-Path $Pictures).Path
$here = Split-Path -Parent $PSScriptRoot
$dir = Join-Path $env:LOCALAPPDATA 'Programs\Agent HQ'
$exe = Join-Path $dir 'Agent HQ.exe'
$homeDir = Join-Path $env:LOCALAPPDATA 'Agent HQ'
$startMenu = Join-Path $env:APPDATA 'Microsoft\Windows\Start Menu\Programs'
$links = @((Join-Path $startMenu 'Agent HQ.lnk'), (Join-Path ([Environment]::GetFolderPath('Desktop')) 'Agent HQ.lnk'))
$startup = Join-Path $startMenu 'Startup\Agent HQ.lnk'
$key = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\Agent HQ'
$api = 'http://127.0.0.1:3000'
if (Test-Path $homeDir) { throw "There is an Agent HQ with data here ($homeDir): this check is not for this PC" }

Add-Type -AssemblyName System.Windows.Forms, System.Drawing
function Picture($name) {
  try {
    $b = [Windows.Forms.SystemInformation]::VirtualScreen
    $bmp = New-Object Drawing.Bitmap $b.Width, $b.Height
    [Drawing.Graphics]::FromImage($bmp).CopyFromScreen($b.Location, [Drawing.Point]::Empty, $b.Size)
    $bmp.Save((Join-Path $Pictures "$name.png"))
  } catch { Write-Host "::warning::No picture of $name ($_)" }
}
function Must($yes, $what) { if ($yes) { Write-Host "ok: $what" } else { Picture 'failed'; Get-Content (Join-Path $homeDir 'window\window.log') -ErrorAction SilentlyContinue | Out-Host; Get-Content (Join-Path $homeDir 'data\agent-hq.log') -Tail 30 -ErrorAction SilentlyContinue | Out-Host; throw "FAILED: $what" } }
function Answers { try { (Invoke-RestMethod "$api/healthz" -TimeoutSec 3).ok -eq $true } catch { $false } }
function Until($seconds, [scriptblock]$what) { foreach ($i in 1..($seconds * 2)) { if (& $what) { return $true }; Start-Sleep -Milliseconds 500 }; return $false }
function Windows { @(Get-Process 'Agent HQ' -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowHandle -ne 0 }) }
function Install { $p = Start-Process $Setup -ArgumentList '/S' -PassThru -Wait; Must ($p.ExitCode -eq 0) "the installer finishes ($($p.ExitCode))" }

# nothing here reaches a real service, and no old data is looked for
$env:HQ_CLAUDE_URL = $env:HQ_GEMINI_URL = 'http://127.0.0.1:59999'
$env:AGENT_HQ_OLD = $Pictures

# ---- the wizard, as one sees it
$w = Start-Process $Setup -PassThru
Start-Sleep -Seconds 8
Picture '1-installer'
Stop-Process -Id $w.Id -Force
Start-Sleep -Seconds 1
Must (-not (Test-Path $exe)) 'looking at the first page installs nothing'

# ---- installing
Install
Must (Test-Path $exe) 'the program is there'
Must (@($links | Where-Object { Test-Path $_ }).Count -eq 2) 'with its icons on the desktop and in the Start menu'
$info = (Get-Item $exe).VersionInfo
Must ($info.ProductName -eq 'Agent HQ' -and $info.FileDescription -eq 'Agent HQ') 'the .exe carries its name'
Must ((Get-ItemProperty $key).DisplayName -eq 'Agent HQ') 'Windows lists it among the installed apps'
[Drawing.Icon]::ExtractAssociatedIcon($exe).ToBitmap().Save((Join-Path $Pictures 'icon.png'))

# ---- the program
Start-Process $exe -ArgumentList '--remote-debugging-port=9444'
Start-Sleep -Milliseconds 2500
Picture '2-start'
Must (Until 90 { Answers }) 'Agent HQ answers'
Must (Until 60 { (Windows).Count -gt 0 }) 'its window opens'
Start-Sleep -Seconds 6
Picture '3-first'
node (Join-Path $here 'scripts\check-window.js') 9444
Must ($LASTEXITCODE -eq 0) 'every screen of the window works'
Start-Sleep -Seconds 2
Picture '4-window'
Must (Test-Path (Join-Path $homeDir 'data\config.json')) 'the data is outside the program'
Must (-not (Test-Path (Join-Path $dir 'app\data'))) 'and none of it inside'

# ---- the agent command finds the installed one
$said = & (Join-Path $dir 'agent.cmd') status 2>&1 | Out-String
Must ($LASTEXITCODE -eq 0 -and $said -match 'Agent HQ') "the agent command works ($($said.Trim().Split("`n")[0]))"

# ---- the window closed: the agents carry on; the icon opens it again
(Windows)[0].CloseMainWindow() | Out-Null
Must (Until 10 { (Windows).Count -eq 0 }) 'the window closes'
Start-Sleep -Seconds 4
Must (Answers) 'and the agents carry on'
Picture '5-closed'
Start-Process $exe
Must (Until 15 { (Windows).Count -gt 0 }) 'opening it again shows the window'

# ---- start with Windows, the same switch as in the interface
$c = Invoke-RestMethod -Method Post "$api/api/connections/autostart" -ContentType 'application/json' -Body '{"enabled":true}'
Must ($c.autostart.supported -and $c.autostart.enabled -and (Test-Path $startup)) 'it can start with Windows'

# ---- an update over the running program
$tasks = @((Invoke-RestMethod "$api/api/state").tasks).Count
Must ($tasks -gt 0) "there is a task to keep ($tasks)"
Install
Must (-not (Answers) -and -not (Get-Process 'Agent HQ' -ErrorAction SilentlyContinue)) 'the update closed the open program first'
Start-Process $startup
Must (Until 90 { Answers }) 'started with Windows, it runs'
Start-Sleep -Seconds 5
Must ((Windows).Count -eq 0) 'without a window'
Must (@((Invoke-RestMethod "$api/api/state").tasks).Count -eq $tasks) 'the tasks are still there after the update'

# ---- the program is killed: nothing stays behind
Stop-Process -Name 'Agent HQ' -Force
Must (Until 30 { -not (Answers) }) 'when the program is killed, Agent HQ stops too'
Start-Process $exe
Must (Until 90 { Answers }) 'and it opens again'

# ---- uninstalling, with the program open
Start-Process (Join-Path $dir 'Uninstall Agent HQ.exe') -ArgumentList '/S' -Wait
Must (Until 60 { -not (Test-Path $dir) }) 'the uninstaller removes the program'
Must (-not (Answers)) 'and stops it'
Must (@($links + $startup | Where-Object { Test-Path $_ }).Count -eq 0 -and -not (Test-Path $key)) 'its icons and its entry in Windows are gone'
Must (Test-Path (Join-Path $homeDir 'data\config.json')) "the person's data stays"
Copy-Item (Join-Path $homeDir 'window\window.log') $Pictures
Remove-Item -Recurse -Force $homeDir
Write-Host 'OK: the installer and the program on Windows'
