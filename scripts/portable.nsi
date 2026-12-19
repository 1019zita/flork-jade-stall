; FlorkPet 免安装版。只在缺少 WebView2 时解出微软的离线安装程序。
Unicode true
RequestExecutionLevel user
SilentInstall silent
SetCompress off
CRCCheck force
!include LogicLib.nsh
!include x64.nsh

Name "FlorkPet"
OutFile "${OUTPUT}"
Icon "..\src-tauri\icons\icon.ico"
VIProductVersion "${VERSION}.0"
VIAddVersionKey "ProductName" "FlorkPet"
VIAddVersionKey "FileDescription" "FlorkPet 离线免安装版"
VIAddVersionKey "LegalCopyright" "Code MIT · Props art CC BY-NC 4.0"
VIAddVersionKey "FileVersion" "${VERSION}"
VIAddVersionKey "ProductVersion" "${VERSION}"

Section
  ${IfNot} ${RunningX64}
    MessageBox MB_ICONSTOP "请在支持 x64 应用的 Windows 10 或 11 上运行 FlorkPet。"
    Abort
  ${EndIf}
  InitPluginsDir
  SetOutPath "$PLUGINSDIR"
  ; Microsoft Edge Update 的系统安装和用户安装都使用 32 位注册表视图。
  SetRegView 32
  ReadRegStr $0 HKLM "SOFTWARE\Microsoft\EdgeUpdate\Clients\${WEBVIEW2APPGUID}" "pv"
  ${If} $0 == ""
  ${OrIf} $0 == "0.0.0.0"
    ReadRegStr $0 HKCU "SOFTWARE\Microsoft\EdgeUpdate\Clients\${WEBVIEW2APPGUID}" "pv"
  ${EndIf}
  ${If} $0 == ""
  ${OrIf} $0 == "0.0.0.0"
    MessageBox MB_YESNO|MB_ICONQUESTION "FlorkPet 需要 Microsoft Edge WebView2 才能显示桌宠。现在为当前用户安装内置的离线运行时并继续吗？" IDYES install
    Quit
    install:
    File /oname=WebView2Setup.exe "${RUNTIME}"
    ClearErrors
    ExecWait '"$PLUGINSDIR\WebView2Setup.exe" /silent /install' $1
    ${If} ${Errors}
    ${OrIf} $1 != 0
      MessageBox MB_ICONSTOP "无法安装 Microsoft Edge WebView2（$1）。请检查系统设置或联系管理员。"
      Abort
    ${EndIf}
  ${EndIf}

  ; 退出后由 NSIS 清理本次临时目录，不创建桌面快捷方式或 FlorkPet 卸载项。
  File /oname=FlorkPet.exe "${APP}"
  ClearErrors
  ExecWait '"$PLUGINSDIR\FlorkPet.exe"' $1
  ${If} ${Errors}
    MessageBox MB_ICONSTOP "无法启动 FlorkPet，请尝试使用离线安装版。"
    Abort
  ${EndIf}
SectionEnd
