from pathlib import Path
from uuid import UUID,uuid5
from xml.sax.saxutils import escape
import json,sys
root=Path('stage')
version=sys.argv[1]
upgrade='3471B32D-232B-4624-8606-616A78FA9634'
def ident(s):return uuid5(UUID(upgrade),s)
product=str(ident('release:'+version)).upper()
source=[]
files={}
def write(s):source.append(s)
def emit(p):
    rel=p.relative_to(root).as_posix()
    d='INSTALLDIR' if p==root else 'd'+ident(rel).hex
    write('<Directory Id="%s" Name="%s">'%(d,'SuiXingCodexDesktop' if p==root else escape(p.name)))
    uid=ident(rel)
    write('<Component Id="c%s" Guid="%s" Win64="yes">'%(uid.hex,str(uid).upper()))
    write('<RegistryValue Id="r%s" Root="HKCU" Key="Software\\SuiXingCodexDesktop\\Components" Name="%s" Type="integer" Value="1" KeyPath="yes"/>'%(uid.hex,uid.hex))
    write('<RemoveFolder Id="del%s" On="uninstall"/>'%uid.hex)
    for f in sorted(p.glob('*')):
        if not f.is_file():continue
        sep=f.relative_to(root).as_posix()
        k='LauncherFile' if sep=='SuiXing.exe' else 'f'+ident('file:'+sep).hex
        files[k]=sep
        write('<File Id="%s" Source="%s" Name="%s" />'%(k,escape(str(f)),escape(f.name)))
    if p==root:
        write('<RemoveFolder Id="DropEmptyPrograms" Directory="AppsDir" On="uninstall" />')
        for loc in ['DesktopFolder','ProgramMenuFolder']:
            write('<Shortcut Id="Open%s" Name="打开随行Codex" Target="[#LauncherFile]" Directory="%s" Description="打开自己的手机配对和工作区管理页" Icon="AppIcon" WorkingDirectory="INSTALLDIR" />'%(loc,loc))
    write('</Component>')
    for sub in sorted(p.glob('*')):
        if sub.is_dir():emit(sub)
    write('</Directory>')
write('''<?xml version="1.0" encoding="utf-8"?>
<Wix xmlns="http://schemas.microsoft.com/wix/2006/wi">
<Product Id="'''+product+'''" UpgradeCode="'''+upgrade+'''" Name="随行Codex" Language="2052" Codepage="936" Version="'''+version+'''" Manufacturer="SuiXing-Codex contributors">
<Package InstallerVersion="500" InstallScope="perUser" InstallPrivileges="limited" Compressed="yes" SummaryCodepage="936" Platform="x64" Description="随行Codex Windows x64" Comments="Install for the current Windows user"/>
<MajorUpgrade Schedule="afterInstallInitialize" DowngradeErrorMessage="已安装更新版本。如需回退，请先停止服务并卸载当前版本。"/>
<MediaTemplate EmbedCab="yes" CompressionLevel="high" MaximumUncompressedMediaSize="400"/>
<Icon Id="AppIcon" SourceFile="build\\app.ico"/>
<Binary Id="SetupIcon" SourceFile="build\\app.ico"/>
<Property Id="ARPPRODUCTICON" Value="AppIcon"/>
<Property Id="ARPNOMODIFY" Value="1"/>
<Property Id="DefaultUIFont" Value="Normal"/>
<Property Id="SXRUN" Secure="yes" />
<Condition Message="请在 Windows 10 或 11 的 64 位系统上安装。">Installed OR (VersionNT64 AND VersionNT &gt;= 603)</Condition>
<Directory Id="TARGETDIR" Name="SourceDir">
<Directory Id="DesktopFolder" />
<Directory Id="ProgramMenuFolder" />
<Directory Id="LocalAppDataFolder"><Directory Id="AppsDir" Name="Programs">''')
emit(root)
write('''</Directory></Directory></Directory>
<Feature Id="Complete" Title="随行Codex" Level="1">''')
for p in [root]+sorted(item for item in root.rglob('*') if item.is_dir()):
    write('<ComponentRef Id="c%s" />'%ident(p.relative_to(root).as_posix()).hex)
write('''</Feature>
<UI>
  <TextStyle Id="WixUI_Font_Normal" FaceName="Tahoma" Size="8"/>
  <TextStyle Id="WixUI_Font_Bigger" FaceName="Tahoma" Size="12"/>
  <TextStyle Id="WixUI_Font_Title" FaceName="Tahoma" Size="9" Bold="yes"/>
  <DialogRef Id="ErrorDlg"/>
  <DialogRef Id="FilesInUse"/>
  <DialogRef Id="MsiRMFilesInUse"/>
  <DialogRef Id="UserExit"/>
  <DialogRef Id="FatalError"/>
  <Publish Dialog="ExitDialog" Control="Finish" Event="EndDialog" Value="Return" Order="999">1</Publish>
  <TextStyle Id="Normal" FaceName="Microsoft YaHei UI" Size="9" />
  <TextStyle Id="Heading" FaceName="Microsoft YaHei UI" Size="14" Bold="yes" Red="12" Green="79" Blue="76"/>
  <TextStyle Id="Sub" FaceName="Microsoft YaHei UI" Size="9" Bold="yes" Red="15" Green="76" Blue="71"/>
  <Dialog Id="SxIntro" Width="390" Height="238" Title="安装随行Codex">
    <Control Id="Brand" Type="Icon" X="20" Y="15" Width="34" Height="34" IconSize="32" FixedSize="yes" Text="SetupIcon"/>
    <Control Id="Title" Type="Text" X="59" Y="13" Width="310" Height="24" Transparent="yes" NoPrefix="yes" Text="{\\Heading}随行Codex"/>
    <Control Id="Version" Type="Text" X="60" Y="39" Width="290" Height="14" Text="[ProductVersion]    /    Windows x64    /    当前用户"/>
    <Control Id="Line1" Type="Line" X="20" Y="61" Width="350" Height="1"/>
    <Control Id="Heading1" Type="Text" X="21" Y="74" Width="350" Height="17" Text="{\\Sub}在手机上继续这台电脑的 Codex 对话"/>
    <Control Id="Content" Type="Text" X="21" Y="94" Width="348" Height="40" Text="使用电脑上已有的 Codex 和你的登录状态。升级前请先在管理页停止服务。安装后将自动打开管理页。"/>
    <Control Id="Heading2" Type="Text" X="21" Y="137" Width="350" Height="16" Text="{\\Sub}免装 Node.js 和隧道工具，首次启动仅在本机运行"/>
    <Control Id="Privacy" Type="Text" X="21" Y="157" Width="348" Height="36" Text="由你选择共享的项目和手机访问方式。可在管理页开启登录后启动，升级保留你的选择。"/>
    <Control Id="Line2" Type="Line" X="0" Y="194" Width="390" Height="1"/>
    <Control Id="Install" Type="PushButton" X="190" Y="204" Width="107" Height="22" Default="yes" Text="安装并打开">
        <Publish Property="SXRUN" Value="1" Order="1">1</Publish>
        <Publish Event="EndDialog" Value="Return" Order="2">1</Publish>
    </Control>
    <Control Id="Cancel" Type="PushButton" X="304" Y="204" Width="66" Height="22" Cancel="yes" Text="取消"><Publish Event="EndDialog" Value="Exit">1</Publish></Control>
  </Dialog>
  <Dialog Id="SxProgress" Width="390" Height="132" Title="正在安装随行Codex" Modeless="yes" NoMinimize="yes">
    <Control Id="Title" Type="Text" TabSkip="no" X="20" Y="20" Width="348" Height="28" Text="{\\Heading}正在安装随行Codex"/>
    <Control Id="Wait" Type="Text" X="20" Y="56" Width="348" Height="24" Text="请稍候，安装完成后将打开本机管理页。"/>
    <Control Id="Bar" Type="ProgressBar" X="20" Y="91" Width="348" Height="12" ProgressBlocks="yes"><Subscribe Event="SetProgress" Attribute="Progress"/></Control>
  </Dialog>
  <InstallUISequence>
    <Show Dialog="SxIntro" Sequence="1280">NOT Installed AND UILevel = 5 AND NOT REMOVE AND NOT ACTION="ADMIN"</Show>
    <Show Dialog="SxProgress" Sequence="1290">SXRUN = 1 AND NOT Installed</Show>
  </InstallUISequence>
</UI>
<UIRef Id="WixUI_Common"/>
<CustomAction Id="LaunchPanel" FileKey="LauncherFile" ExeCommand="" Execute="immediate" Impersonate="yes" Return="asyncNoWait" />
<CustomAction Id="RemoveUserStartup" FileKey="LauncherFile" ExeCommand="--startup-off" Execute="deferred" Impersonate="yes" Return="ignore" />
<InstallExecuteSequence>
    <Custom Action="LaunchPanel" After="InstallFinalize">SXRUN = 1 AND NOT Installed AND NOT REMOVE AND UILevel = 5</Custom>
    <Custom Action="RemoveUserStartup" Before="RemoveFiles">Installed AND REMOVE="ALL" AND NOT UPGRADINGPRODUCTCODE</Custom>
</InstallExecuteSequence>
</Product></Wix>''')
Path('build/product.wxs').write_text('\n'.join(source),encoding='utf8')
Path('build/manifest.json').write_text(json.dumps(files,ensure_ascii=False),encoding='utf8')
print('File count',len(files))
