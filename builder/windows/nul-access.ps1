# Windows PowerShell 5.1 x64. Check is read-only. Install and Remove require UAC.
[CmdletBinding()]
param([ValidateSet('Check','Install','Remove')][string]$Action = 'Check')
$ErrorActionPreference = 'Stop'
if (![Environment]::Is64BitProcess -or $PSVersionTable.PSEdition -ne 'Desktop') {
    throw 'Use 64-bit Windows PowerShell 5.1'
}
$windows = [Environment]::GetFolderPath('Windows')
$compiler = Join-Path $windows 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'
$install = Join-Path ([Environment]::GetFolderPath('ProgramFiles')) 'StandardsBuilderNull'
$image = Join-Path $install 'BuilderNull.exe'
$name = 'Standards-Builder-Null'
$source = Join-Path $PSScriptRoot 'NullDevice.cs'
$admin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole(
    [Security.Principal.WindowsBuiltInRole]::Administrator)

function Build-NullHelper([string]$Target) {
    & $compiler /nologo /noconfig /platform:x64 /optimize+ /reference:System.dll "/out:$Target" $source
    if ($LASTEXITCODE) { throw 'Cannot compile device helper' }
    & $Target test
    if ($LASTEXITCODE) { throw 'Device helper self-test failed' }
}
if ($Action -eq 'Check') {
    if ($admin) { throw 'Run Check without elevation' }
    $scratch = Join-Path ([IO.Path]::GetTempPath()) ("builder-check-" + [guid]::NewGuid() + '.exe')
    try {
        Build-NullHelper $scratch
        & $scratch status
        if ($LASTEXITCODE) { throw 'Device check failed' }
    } finally {
        if ([IO.File]::Exists($scratch)) { [IO.File]::Delete($scratch) }
    }
    return
}
if (!$admin) { throw 'Run Install or Remove from an elevated Windows PowerShell session' }

# Elevated code and the boot task must never resolve commands through user PATH or modules.
$env:PSModulePath = Join-Path $PSHOME 'Modules'
$env:Path = [Environment]::SystemDirectory + ';' + $windows
Import-Module (Join-Path $PSHOME 'Modules\ScheduledTasks\ScheduledTasks.psd1')
$task = Get-ScheduledTask -TaskPath '\' | Where-Object TaskName -eq $name
function Confirm-NullInstall {
    if (!(Test-Path -LiteralPath $image -PathType Leaf)) { throw 'Missing installed helper' }
    foreach ($p in @($install,$image)) {
        if ((Get-Item -LiteralPath $p).Attributes -band [IO.FileAttributes]::ReparsePoint) {
            throw 'Refusing a redirected installation'
        }
        $acl = Get-Acl -LiteralPath $p
        $trusted = @('S-1-5-18','S-1-5-32-544')
        if ($acl.GetOwner([Security.Principal.SecurityIdentifier]).Value -notin $trusted) {
            throw 'Unexpected owner'
        }
        foreach ($rule in $acl.GetAccessRules($true,$true,[Security.Principal.SecurityIdentifier])) {
            if ($rule.AccessControlType -eq 'Allow' -and $rule.IdentityReference.Value -notin $trusted) {
                throw 'Unexpected access to privileged executable'
            }
        }
    }
    if ($task -and ($task.Actions.Count -ne 1 -or $task.Actions[0].Execute -ne $image -or
        $task.Actions[0].Arguments -ne 'apply' -or $task.Actions[0].WorkingDirectory -ne $install)) {
        throw 'Unrelated task with the same name'
    }
}
function Remove-NullFiles {
    [IO.File]::Delete($image)
    [IO.Directory]::Delete($install,$false)
}
if ($Action -eq 'Remove') {
    if (!$task -and !(Test-Path -LiteralPath $install)) { return }
    Confirm-NullInstall
    if ($task) {
        Disable-ScheduledTask -TaskName $name -TaskPath '\' | Out-Null
        if ((Get-ScheduledTask -TaskName $name -TaskPath '\').State -eq 'Running') {
            throw 'Boot task still running. Retry removal when it exits.'
        }
    }
    & $image remove
    if ($LASTEXITCODE) { throw 'Removal stopped. Check current NUL permissions before retrying.' }
    if ($task) { Unregister-ScheduledTask -TaskName $name -TaskPath '\' -Confirm:$false }
    Remove-NullFiles
    return
}
if ($task) {
    Confirm-NullInstall
    if ($task.State -eq 'Disabled') { throw 'Task disabled. Finish removal first.' }
    & $image apply
    if ($LASTEXITCODE) { throw 'Reapplying permissions failed' }
    return
}
if (Test-Path -LiteralPath $install) { throw 'Destination already exists. Inspect before continuing.' }
$security = New-Object Security.AccessControl.DirectorySecurity
$security.SetSecurityDescriptorSddlForm('O:BAD:P(A;OICI;FA;;;SY)(A;OICI;FA;;;BA)')
[IO.Directory]::CreateDirectory($install,$security) | Out-Null
$applied = $false
$env:TEMP = $env:TMP = $install
try {
    Build-NullHelper $image
    $imageAcl = [IO.File]::GetAccessControl($image)
    $imageAcl.SetOwner([Security.Principal.SecurityIdentifier]'S-1-5-32-544')
    [IO.File]::SetAccessControl($image,$imageAcl)
    Confirm-NullInstall
    $current = & $image status
    if ($LASTEXITCODE) { throw 'Device check failed' }
    if ($current -eq 'available') {
        Remove-NullFiles
        Write-Output 'Grant already present. No boot task registered.'
        return
    }
    if ($current -ne 'missing') { throw 'Unexpected device status' }
    $applied = $true
    & $image apply
    if ($LASTEXITCODE) { throw 'Device grant failed' }
    $command = New-ScheduledTaskAction -Execute $image -Argument 'apply' -WorkingDirectory $install
    $boot = New-ScheduledTaskTrigger -AtStartup
    $identity = New-ScheduledTaskPrincipal -UserId 'S-1-5-18' -LogonType ServiceAccount -RunLevel Highest
    $settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -ExecutionTimeLimit ([TimeSpan]::FromMinutes(1))
    Register-ScheduledTask -TaskPath '\' -TaskName $name -Action $command -Principal $identity -Trigger $boot -Settings $settings -Description 'Restore AppContainer read/write access to the Windows NUL device at boot.' | Out-Null
} catch {
    if ($applied) {
        & $image remove
        if ($LASTEXITCODE) { throw 'Setup failed and automatic rollback needs review' }
    }
    Remove-NullFiles
    throw
}
