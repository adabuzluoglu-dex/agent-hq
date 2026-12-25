; The installer of Agent HQ: for the person at the computer, without
; administrator rights, in English or Turkish (Windows' own language).
; Made by scripts/build-installer.js, which gives VERSION, SOURCE, OUT, ART, SIZE and
; S (the slash between folders where it's built: Windows' own takes only its own).
;
; Everything in $INSTDIR is the installer's own. The person's data is in
; %LOCALAPPDATA%\Agent HQ, and neither an update nor the uninstaller touches it.
Unicode true
!ifdef FAST
  SetCompressor zlib
!else
  SetCompressor /SOLID lzma
  SetCompressorDictSize 64
!endif
ManifestDPIAware true
ManifestSupportedOS Win10
!include MUI2.nsh
!include LogicLib.nsh
!include WinVer.nsh
!include x64.nsh

!define NAME "Agent HQ"
!define EXE "Agent HQ.exe"
!define UNEXE "Uninstall Agent HQ.exe"
!define UNKEY "Software\Microsoft\Windows\CurrentVersion\Uninstall\Agent HQ"

Name "${NAME}"
OutFile "${OUT}"
; one fixed place: an update finds it, and no folder of anybody else's is ever emptied
InstallDir "$LOCALAPPDATA\Programs\Agent HQ"
RequestExecutionLevel user
BrandingText "${NAME} ${VERSION}"
ShowInstDetails nevershow
ShowUninstDetails nevershow

VIProductVersion "${VERSION}.0"
VIAddVersionKey /LANG=0 "ProductName" "${NAME}"
VIAddVersionKey /LANG=0 "FileDescription" "${NAME} Setup"
VIAddVersionKey /LANG=0 "CompanyName" "${NAME}"
VIAddVersionKey /LANG=0 "LegalCopyright" "MIT License"
VIAddVersionKey /LANG=0 "FileVersion" "${VERSION}"
VIAddVersionKey /LANG=0 "ProductVersion" "${VERSION}"

!define MUI_ICON "${ART}${S}icon.ico"
!define MUI_UNICON "${ART}${S}icon.ico"
!define MUI_WELCOMEFINISHPAGE_BITMAP "${ART}${S}installer-side.bmp"
!define MUI_UNWELCOMEFINISHPAGE_BITMAP "${ART}${S}installer-side.bmp"
!define MUI_HEADERIMAGE
!define MUI_HEADERIMAGE_RIGHT
!define MUI_HEADERIMAGE_BITMAP "${ART}${S}installer-header.bmp"
!define MUI_HEADERIMAGE_UNBITMAP "${ART}${S}installer-header.bmp"
!define MUI_ABORTWARNING

!define MUI_WELCOMEPAGE_TITLE "$(WelcomeTitle)"
!define MUI_WELCOMEPAGE_TEXT "$(WelcomeText)"
!define MUI_PAGE_CUSTOMFUNCTION_SHOW WelcomeShow
!insertmacro MUI_PAGE_WELCOME
!insertmacro MUI_PAGE_INSTFILES
!define MUI_FINISHPAGE_TITLE "$(DoneTitle)"
!define MUI_FINISHPAGE_TEXT "$(DoneText)"
!define MUI_FINISHPAGE_TEXT_LARGE
!define MUI_FINISHPAGE_RUN "$INSTDIR\${EXE}"
!define MUI_FINISHPAGE_RUN_TEXT "$(DoneRun)"
; (the page's second box, meant for a read-me)
!define MUI_FINISHPAGE_SHOWREADME ""
!define MUI_FINISHPAGE_SHOWREADME_NOTCHECKED
!define MUI_FINISHPAGE_SHOWREADME_TEXT "$(DoneStartup)"
!define MUI_FINISHPAGE_SHOWREADME_FUNCTION StartWithWindows
!insertmacro MUI_PAGE_FINISH

!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!define MUI_FINISHPAGE_TITLE "$(GoneTitle)"
!define MUI_FINISHPAGE_TEXT "$(GoneText)"
!insertmacro MUI_UNPAGE_FINISH

; the first is what other languages get
!insertmacro MUI_LANGUAGE "English"
!insertmacro MUI_LANGUAGE "Turkish"

LangString WelcomeTitle ${LANG_ENGLISH} "Hello! Let's set up Agent HQ"
LangString WelcomeTitle ${LANG_TURKISH} "Merhaba! Agent HQ'yu kuralım"
LangString WelcomeText ${LANG_ENGLISH} "Ten AI agents move into a headquarters on this computer and work on your tasks.$\r$\n$\r$\nNo administrator password is needed, and it takes a minute or two. An icon goes on your desktop and into the Start menu.$\r$\n$\r$\nIf Agent HQ is already installed, it is renewed: your agents, tasks and settings stay as they are."
LangString WelcomeText ${LANG_TURKISH} "On yapay zekâ ajanı bu bilgisayardaki genel merkeze taşınıp senin işlerini yapacak.$\r$\n$\r$\nYönetici şifresi gerekmez, bir iki dakika sürer. Masaüstüne ve Başlat menüsüne simgesi eklenir.$\r$\n$\r$\nAgent HQ zaten kuruluysa yenilenir: ajanların, görevlerin ve ayarların olduğu gibi kalır."
LangString InstallButton ${LANG_ENGLISH} "&Install"
LangString InstallButton ${LANG_TURKISH} "&Kur"
LangString DoneTitle ${LANG_ENGLISH} "Agent HQ is ready"
LangString DoneTitle ${LANG_TURKISH} "Agent HQ hazır"
LangString DoneText ${LANG_ENGLISH} "Your team is waiting.$\r$\n$\r$\nWhen you close the window, the agents carry on. The gold diamond by the clock opens it again, and quits it."
LangString DoneText ${LANG_TURKISH} "Ekibin seni bekliyor.$\r$\n$\r$\nPencereyi kapatınca ajanlar çalışmayı sürdürür. Saatin yanındaki altın elmas pencereyi yeniden açar, programı da oradan kapatırsın."
LangString DoneRun ${LANG_ENGLISH} "Open Agent HQ now"
LangString DoneRun ${LANG_TURKISH} "Agent HQ'yu şimdi aç"
LangString DoneStartup ${LANG_ENGLISH} "Start it with Windows"
LangString DoneStartup ${LANG_TURKISH} "Windows ile birlikte başlat"
LangString GoneTitle ${LANG_ENGLISH} "Agent HQ was removed"
LangString GoneTitle ${LANG_TURKISH} "Agent HQ kaldırıldı"
LangString GoneText ${LANG_ENGLISH} "Your data was not deleted: if you install Agent HQ again, you carry on where you left off. If you no longer need it, delete this folder:$\r$\n$\r$\n$LOCALAPPDATA\Agent HQ"
LangString GoneText ${LANG_TURKISH} "Verilerin silinmedi: yeniden kurarsan kaldığın yerden devam edersin. Artık gerekmiyorsa bu klasörü silebilirsin:$\r$\n$\r$\n$LOCALAPPDATA\Agent HQ"
LangString Closing ${LANG_ENGLISH} "Closing the Agent HQ that is open..."
LangString Closing ${LANG_TURKISH} "Açık olan Agent HQ kapatılıyor..."
LangString StillOpen ${LANG_ENGLISH} "Agent HQ is still open. Close it (right-click its icon by the clock), and any window that uses its agent command, then press Retry."
LangString StillOpen ${LANG_TURKISH} "Agent HQ hâlâ açık. Onu (saatin yanındaki simgesine sağ tıklayarak) ve agent komutunu kullanan pencereleri kapat, sonra Yeniden Dene'ye bas."
LangString TooOld ${LANG_ENGLISH} "Agent HQ needs 64-bit Windows 10 or 11."
LangString TooOld ${LANG_TURKISH} "Agent HQ için 64 bit Windows 10 ya da 11 gerekir."
LangString Tip ${LANG_ENGLISH} "Your AI team"
LangString Tip ${LANG_TURKISH} "Yapay zekâ ekibin"

Function WelcomeShow
  GetDlgItem $0 $HWNDPARENT 1
  SendMessage $0 ${WM_SETTEXT} 0 "STR:$(InstallButton)"
FunctionEnd

Function StartWithWindows
  CreateShortCut "$SMSTARTUP\${NAME}.lnk" "$INSTDIR\${EXE}" "--background" "$INSTDIR\${EXE}" 0
FunctionEnd

Function .onInit
  ${IfNot} ${AtLeastWin10}
  ${OrIfNot} ${RunningX64}
    MessageBox MB_ICONSTOP "$(TooOld)" /SD IDOK
    Abort
  ${EndIf}
FunctionEnd

; The program finishes its work and closes itself (--quit). Its two .exe files
; can be written to once it's gone; the window is ended only if it hangs, and
; Agent HQ stops by itself when the window's program is gone.
!macro CLOSE un
Function ${un}WaitFree ; the file on the stack: "1" on it when it's free within 20 seconds
  Exch $R0
  StrCpy $R1 0
  ${Do}
    ${IfNot} ${FileExists} "$R0"
      StrCpy $R0 1
      ${ExitDo}
    ${EndIf}
    ClearErrors
    FileOpen $R2 "$R0" a
    ${IfNot} ${Errors}
      FileClose $R2
      StrCpy $R0 1
      ${ExitDo}
    ${EndIf}
    IntOp $R1 $R1 + 1
    ${If} $R1 > 40
      StrCpy $R0 0
      ${ExitDo}
    ${EndIf}
    Sleep 500
  ${Loop}
  ClearErrors
  Exch $R0
FunctionEnd
Function ${un}CloseProgram
  ${IfNot} ${FileExists} "$INSTDIR\${EXE}"
    Return
  ${EndIf}
  DetailPrint "$(Closing)"
  ExecWait '"$INSTDIR\${EXE}" --quit'
  Push "$INSTDIR\${EXE}"
  Call ${un}WaitFree
  Pop $0
  ${If} $0 == 0
    nsExec::Exec 'taskkill /F /T /IM "${EXE}"'
    Pop $0
  ${EndIf}
  again:
  Push "$INSTDIR\app\node\node.exe"
  Call ${un}WaitFree
  Pop $0
  ${If} $0 == 0
    MessageBox MB_RETRYCANCEL|MB_ICONEXCLAMATION "$(StillOpen)" /SD IDCANCEL IDRETRY again
    Abort "$(StillOpen)"
  ${EndIf}
FunctionEnd
!macroend
!insertmacro CLOSE ""
!insertmacro CLOSE "un."

Section "Agent HQ"
  ReadRegStr $2 HKCU "${UNKEY}" "DisplayVersion"
  Push $2
  Call CloseProgram
  Pop $2
  RMDir /r "$INSTDIR"
  SetOutPath "$INSTDIR"
  File /r "${SOURCE}${S}*.*"
  WriteUninstaller "$INSTDIR\${UNEXE}"
  CreateShortCut "$SMPROGRAMS\${NAME}.lnk" "$INSTDIR\${EXE}" "" "$INSTDIR\${EXE}" 0 SW_SHOWNORMAL "" "$(Tip)"
  ; (an update doesn't bring back a desktop icon that was removed)
  ${If} $2 == ""
    CreateShortCut "$DESKTOP\${NAME}.lnk" "$INSTDIR\${EXE}" "" "$INSTDIR\${EXE}" 0 SW_SHOWNORMAL "" "$(Tip)"
  ${EndIf}
  WriteRegStr HKCU "${UNKEY}" "DisplayName" "${NAME}"
  WriteRegStr HKCU "${UNKEY}" "DisplayVersion" "${VERSION}"
  WriteRegStr HKCU "${UNKEY}" "DisplayIcon" "$INSTDIR\${EXE},0"
  WriteRegStr HKCU "${UNKEY}" "Publisher" "${NAME}"
  WriteRegStr HKCU "${UNKEY}" "URLInfoAbout" "https://adabuzluoglu-dex.github.io/agent-hq/"
  WriteRegStr HKCU "${UNKEY}" "InstallLocation" "$INSTDIR"
  WriteRegStr HKCU "${UNKEY}" "UninstallString" '"$INSTDIR\${UNEXE}"'
  WriteRegStr HKCU "${UNKEY}" "QuietUninstallString" '"$INSTDIR\${UNEXE}" /S'
  WriteRegDWORD HKCU "${UNKEY}" "EstimatedSize" ${SIZE}
  WriteRegDWORD HKCU "${UNKEY}" "NoModify" 1
  WriteRegDWORD HKCU "${UNKEY}" "NoRepair" 1
SectionEnd

Section "Uninstall"
  Call un.CloseProgram
  ; the `agent` command off the PATH, if it was put there
  nsExec::Exec '"$INSTDIR\app\node\node.exe" "$INSTDIR\app\scripts\agent.js" install --remove'
  Pop $0
  Delete "$SMPROGRAMS\${NAME}.lnk"
  Delete "$DESKTOP\${NAME}.lnk"
  Delete "$SMSTARTUP\${NAME}.lnk"
  DeleteRegKey HKCU "${UNKEY}"
  SetOutPath "$TEMP"
  RMDir /r "$INSTDIR"
SectionEnd
