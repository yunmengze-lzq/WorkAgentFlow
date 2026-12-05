Unicode true
!include "MUI2.nsh"
!include "x64.nsh"

Name "多 Agent 工作台"
OutFile "${OUTPUT}"
InstallDir "$LOCALAPPDATA\Programs\AgentWorkbench"
RequestExecutionLevel user
SetCompressor /SOLID lzma

!define MUI_ABORTWARNING
!insertmacro MUI_PAGE_WELCOME
!insertmacro MUI_PAGE_INSTFILES
!define MUI_FINISHPAGE_RUN "$INSTDIR\start.cmd"
!define MUI_FINISHPAGE_RUN_TEXT "启动多 Agent 工作台"
!insertmacro MUI_PAGE_FINISH
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_LANGUAGE "SimpChinese"

Function .onInit
  ${IfNot} ${RunningX64}
    MessageBox MB_ICONSTOP "此安装包需要 64 位 Windows。"
    Abort
  ${EndIf}
FunctionEnd

!macro CheckStopped
  ClearErrors
  Delete "$INSTDIR\runtime\node.exe"
  IfErrors 0 +3
  MessageBox MB_ICONEXCLAMATION "请先关闭多 Agent 工作台的运行窗口，再安装或卸载。"
  Abort
!macroend

Section "安装"
  !insertmacro CheckStopped
  SetOutPath "$INSTDIR"
  File /r "${PAYLOAD}\*"
  WriteUninstaller "$INSTDIR\Uninstall.exe"
  CreateShortcut "$DESKTOP\多 Agent 工作台.lnk" "$INSTDIR\start.cmd" "" "$INSTDIR\workbench.ico"
  CreateShortcut "$SMPROGRAMS\多 Agent 工作台.lnk" "$INSTDIR\start.cmd" "" "$INSTDIR\workbench.ico"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\AgentWorkbench" "DisplayName" "多 Agent 工作台"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\AgentWorkbench" "DisplayVersion" "${VERSION}"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\AgentWorkbench" "UninstallString" '"$INSTDIR\Uninstall.exe"'
  WriteRegDWORD HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\AgentWorkbench" "NoModify" 1
  WriteRegDWORD HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\AgentWorkbench" "NoRepair" 1
SectionEnd

Section "Uninstall"
  !insertmacro CheckStopped
  Delete "$DESKTOP\多 Agent 工作台.lnk"
  Delete "$SMPROGRAMS\多 Agent 工作台.lnk"
  DeleteRegKey HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\AgentWorkbench"
  RMDir /r "$INSTDIR\browsers"
  RMDir /r "$INSTDIR\dist"
  RMDir /r "$INSTDIR\node_modules"
  RMDir /r "$INSTDIR\runtime"
  RMDir /r "$INSTDIR\server"
  RMDir /r "$INSTDIR\shared"
  Delete "$INSTDIR\desktop.mjs"
  Delete "$INSTDIR\package.json"
  Delete "$INSTDIR\start.cmd"
  Delete "$INSTDIR\workbench.ico"
  Delete "$INSTDIR\Uninstall.exe"
  RMDir "$INSTDIR"
SectionEnd
