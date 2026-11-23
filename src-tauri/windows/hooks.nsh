; Installer hooks: put the `spinneret` command-line wrapper on the user's PATH
; at install time and take it off again at uninstall.
;
; PATH is edited by a PowerShell script rather than NSIS string functions,
; which can truncate a long PATH.

!macro NSIS_HOOK_POSTINSTALL
  DetailPrint "Adding the spinneret command to PATH"
  nsExec::ExecToLog `powershell.exe -NoProfile -NonInteractive -ExecutionPolicy Bypass -File "$INSTDIR\bin\update-path.ps1" -Action add -Dir "$INSTDIR\bin"`
  Pop $0
!macroend

!macro NSIS_HOOK_PREUNINSTALL
  DetailPrint "Removing the spinneret command from PATH"
  nsExec::ExecToLog `powershell.exe -NoProfile -NonInteractive -ExecutionPolicy Bypass -File "$INSTDIR\bin\update-path.ps1" -Action remove -Dir "$INSTDIR\bin"`
  Pop $0
  ; The browser downloaded on first run lives in the app's data folder. Remove
  ; it on a real uninstall; keep it when the uninstaller runs as part of an
  ; update, or every update would download it again.
  ${If} $UpdateMode <> 1
    RMDir /r "$LOCALAPPDATA\${BUNDLEID}\browsers"
  ${EndIf}
!macroend
