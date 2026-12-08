Unicode true
!include "MUI2.nsh"
!include "LogicLib.nsh"
!include "x64.nsh"
!include "WinVer.nsh"
!ifndef ARCH
  !define ARCH "x64"
!endif
!ifndef PAYLOAD
  !error "PAYLOAD is required"
!endif
!ifndef PAYLOAD_GLOB
  !define PAYLOAD_GLOB "${PAYLOAD}/*"
!endif
!ifndef OUTPUT
  !error "OUTPUT is required"
!endif
!ifndef APPICON
  !error "APPICON is required"
!endif
!ifndef VERSION_LABEL
  !define VERSION_LABEL "2.0 RC2"
!endif
!ifndef VERSION_NUM
  !define VERSION_NUM "2.0.0.2"
!endif
Name "课序原生 ${VERSION_LABEL}"
OutFile "${OUTPUT}"
InstallDir "$LOCALAPPDATA\Programs\KexuGPUI"
InstallDirRegKey HKCU "Software\KexuGPUI" "InstallPath"
RequestExecutionLevel user
SetCompressor /SOLID lzma
SetCompressorDictSize 32
ManifestDPIAware true
Icon "${APPICON}"
UninstallIcon "${APPICON}"
VIProductVersion "${VERSION_NUM}"
VIAddVersionKey /LANG=2052 "ProductName" "课序原生"
VIAddVersionKey /LANG=2052 "FileDescription" "课序原生离线安装程序"
VIAddVersionKey /LANG=2052 "FileVersion" "${VERSION_NUM}"
VIAddVersionKey /LANG=2052 "ProductVersion" "${VERSION_LABEL}"
VIAddVersionKey /LANG=2052 "LegalCopyright" "课序项目组"
!define MUI_ABORTWARNING
!define MUI_ICON "${APPICON}"
!define MUI_UNICON "${APPICON}"
!define MUI_WELCOMEPAGE_TEXT "安装课序原生版及全部离线依赖。无需额外安装 Python、Rust 或 Node.js。$\r$\n$\r$\n首次使用时不会附带学校数据。"
!insertmacro MUI_PAGE_WELCOME
!insertmacro MUI_PAGE_DIRECTORY
!insertmacro MUI_PAGE_INSTFILES
!define MUI_FINISHPAGE_RUN "$INSTDIR\kexu-native.exe"
!define MUI_FINISHPAGE_RUN_TEXT "启动课序原生"
!insertmacro MUI_PAGE_FINISH
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_LANGUAGE "SimpChinese"
Function .onInit
!if "${ARCH}" == "arm64"
  ${IfNot} ${IsNativeARM64}
    MessageBox MB_ICONSTOP "此安装包适用于 Windows 11 ARM64，请下载适合此电脑的版本。"
    Abort
  ${EndIf}
  SetRegView 64
  ReadRegStr $0 HKLM "SOFTWARE\Microsoft\Windows NT\CurrentVersion" "CurrentBuildNumber"
  IntCmpU $0 22000 arm_supported arm_unsupported arm_supported
  arm_unsupported:
    MessageBox MB_ICONSTOP "ARM64 版需要 Windows 11，以运行随包的 x64 排课引擎。"
    Abort
  arm_supported:
!else
  ${IfNot} ${RunningX64}
    MessageBox MB_ICONSTOP "本安装程序需要 64 位 Windows。"
    Abort
  ${EndIf}
!endif
  ${IfNot} ${AtLeastWin10}
    MessageBox MB_ICONSTOP "本安装程序需要 Windows 10 或更新版本。"
    Abort
  ${EndIf}
  SetRegView 64
  SetShellVarContext current
FunctionEnd
Section "课序原生"
  SetOutPath "$INSTDIR"
  File /r "${PAYLOAD_GLOB}"
  File /oname=kexu.ico "${APPICON}"
  WriteUninstaller "$INSTDIR\卸载课序原生.exe"
  CreateDirectory "$SMPROGRAMS\课序原生"
  CreateShortcut "$SMPROGRAMS\课序原生\课序原生.lnk" "$INSTDIR\kexu-native.exe" "" "$INSTDIR\kexu.ico"
  CreateShortcut "$SMPROGRAMS\课序原生\卸载课序原生.lnk" "$INSTDIR\卸载课序原生.exe"
  CreateShortcut "$DESKTOP\课序原生.lnk" "$INSTDIR\kexu-native.exe" "" "$INSTDIR\kexu.ico"
  WriteRegStr HKCU "Software\KexuGPUI" "InstallPath" "$INSTDIR"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\KexuGPUI" "DisplayName" "课序原生 ${VERSION_LABEL}"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\KexuGPUI" "DisplayVersion" "${VERSION_LABEL}"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\KexuGPUI" "Publisher" "课序项目组"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\KexuGPUI" "InstallLocation" "$INSTDIR"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\KexuGPUI" "DisplayIcon" "$INSTDIR\kexu.ico"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\KexuGPUI" "UninstallString" '$\"$INSTDIR\卸载课序原生.exe$\"'
  WriteRegDWORD HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\KexuGPUI" "NoModify" 1
  WriteRegDWORD HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\KexuGPUI" "NoRepair" 1
SectionEnd
Function un.onInit
  SetRegView 64
  SetShellVarContext current
FunctionEnd
Section "Uninstall"
  ; Never remove resources while the main application still has its image open.
  StrCpy $0 0
  un_wait_application:
    IfFileExists "$INSTDIR\kexu-native.exe" 0 un_wait_service
    System::Call 'kernel32::CreateFileW(w "$INSTDIR\kexu-native.exe", i 0x40000000, i 3, p 0, i 3, i 0x80, p 0) p.r1'
    StrCmp $1 -1 un_application_busy
    System::Call 'kernel32::CloseHandle(p r1)'
    Goto un_wait_service
  un_application_busy:
    IntOp $0 $0 + 1
    IntCmp $0 20 un_application_blocked
    Sleep 500
    Goto un_wait_application
  un_application_blocked:
    MessageBox MB_ICONSTOP "请先关闭课序，再重新卸载。学校资料将继续保留。" /SD IDOK
    SetErrorLevel 1
    Quit
  un_wait_service:
    StrCpy $0 0
  un_remove_service:
    RMDir /r "$INSTDIR\service"
    System::Call 'kernel32::GetFileAttributesW(w "$INSTDIR\service") i.r1'
    StrCmp $1 -1 un_remove_program
    IntOp $0 $0 + 1
    IntCmp $0 20 un_service_blocked
    Sleep 500
    Goto un_remove_service
  un_service_blocked:
    MessageBox MB_ICONSTOP "后台服务仍在结束，卸载尚未完成。请稍后重新卸载；学校资料已保留。" /SD IDOK
    SetErrorLevel 1
    Quit
  un_remove_program:
  Delete "$DESKTOP\课序原生.lnk"
  Delete "$SMPROGRAMS\课序原生\课序原生.lnk"
  Delete "$SMPROGRAMS\课序原生\卸载课序原生.lnk"
  RMDir "$SMPROGRAMS\课序原生"
  Delete "$INSTDIR\kexu-native.exe"
  Delete "$INSTDIR\kexu.ico"
  Delete "$INSTDIR\使用说明.txt"
  Delete "$INSTDIR\验收状态.txt"
  Delete "$INSTDIR\卸载课序原生.exe"
  RMDir "$INSTDIR"
  DeleteRegKey HKCU "Software\KexuGPUI"
  DeleteRegKey HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\KexuGPUI"
  ; School databases and templates live outside the installation directory and are retained.
SectionEnd
