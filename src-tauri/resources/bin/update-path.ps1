# Adds or removes a folder on the current user's PATH. Run by the installer and
# uninstaller so the `spinneret` command works from any terminal.
#
# The value is read and written through the registry without expanding
# variables, so entries such as %USERPROFILE%\bin and the value's type are left
# exactly as they were.
param(
    [Parameter(Mandatory = $true)][ValidateSet('add', 'remove')][string]$Action,
    [Parameter(Mandatory = $true)][string]$Dir
)

$ErrorActionPreference = 'Stop'
$Dir = $Dir.TrimEnd('\')

$key = [Microsoft.Win32.Registry]::CurrentUser.OpenSubKey('Environment', $true)
if ($null -eq $key) { exit 1 }

try {
    $current = [string]$key.GetValue('Path', '', [Microsoft.Win32.RegistryValueOptions]::DoNotExpandEnvironmentNames)
    $kind = [Microsoft.Win32.RegistryValueKind]::ExpandString
    if ($key.GetValueNames() -contains 'Path') { $kind = $key.GetValueKind('Path') }

    # Empty entries (a trailing ";", or ";;") are kept as they are, so that
    # installing and then uninstalling leaves PATH byte-for-byte unchanged.
    $entries = @($current -split ';')
    $others = @($entries | Where-Object { $_.TrimEnd('\') -ine $Dir })

    if ($Action -eq 'add') {
        if ($others.Count -ne $entries.Count) { exit 0 }   # already present
        if ($current -eq '') { $updated = $Dir }
        elseif ($current.EndsWith(';')) { $updated = $current + $Dir + ';' }
        else { $updated = $current + ';' + $Dir }
    }
    else {
        if ($others.Count -eq $entries.Count) { exit 0 }   # nothing to remove
        $updated = $others -join ';'
    }

    $key.SetValue('Path', $updated, $kind)
}
finally {
    $key.Close()
}

# Tell running programs (Explorer, new terminals) that the environment changed.
# Setting and clearing a throwaway variable makes .NET send the broadcast.
[Environment]::SetEnvironmentVariable('SPINNERET_PATH_REFRESH', '1', 'User')
[Environment]::SetEnvironmentVariable('SPINNERET_PATH_REFRESH', $null, 'User')
