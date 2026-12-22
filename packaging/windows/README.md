# 构建 Windows x64 安装包

[下载已构建的 MSI](https://github.com/cuipengdba/SuiXing-Codex/releases/latest)。使用者只需已有的 Codex。下列工具仅供准备发行包的维护者使用。

## 准备一个干净的构建目录

构建机使用 Windows x64、Python 3、Windows 自带 .NET Framework C# 编译器和 WiX Toolset 3.14.1。目录应独立于 Windows 用户资料和运行数据。不要复制正在使用的控制台目录。

- 在 `stage` 中放入发布标签下的根目录运行模块、`admin`、`admin-v2`、`public`、`public-v2`、LICENSE 和 NOTICE。图标可从仓库自带的 PNG 生成。
- 在独立临时目录用发布标签的 package.json 与 package-lock.json 运行 `npm.cmd ci --omit=dev --ignore-scripts --no-audit --no-fund`。保留 npm 依赖的运行文件与许可证，排除缓存、示例、测试和 .bin。
- 从官方来源准备下表两个文件。分别核对 SHA-256 和 Authenticode 发布者。仅放在 `stage/tools/`，不要把整个工具目录从其他机器复制过来。将第三方声明和许可证放在 `stage/licenses/`。

| 程序 | 版本 | SHA-256 |
| --- | --- | --- |
| [node.exe](https://nodejs.org/dist/v24.24.0/win-x64/node.exe) | 24.24.0 | `48d1892809ac34d21aed7b21b3fbf6d6a4273b34a6637215e02f2d8fcefcb38e` |
| [cloudflared.exe](https://github.com/cloudflare/cloudflared/releases/tag/2026.12.2) | 2026.12.2 | `6957105acaf646bd45a85f651057bde93738a7124dc41d6324f8abfe530a7264` |

## 编译

将本目录的 Launcher.cs、guide.txt、makewxs.py 放到构建目录的 `build` 子目录，另准备本项目的应用图标 `build/app.ico`。修改产品版本时使用新的 ProductCode，保留 UpgradeCode。打包程序会遍历整个 stage，提交前务必复核所有条目。

```powershell
Get-Content -Raw -Encoding utf8 build/guide.txt | Set-Content -Encoding Unicode stage/使用说明.txt
& "$env:WINDIR\Microsoft.NET\Framework64\v4.0.30319\csc.exe" /target:winexe /platform:x64 /optimize+ /debug- /codepage:65001 /reference:System.Web.Extensions.dll /reference:System.Windows.Forms.dll /win32icon:build/app.ico /out:stage/SuiXing.exe build/Launcher.cs
python.exe build/makewxs.py
candle.exe -out build/product.wixobj build/product.wxs
light.exe -spdb -cultures:zh-cn -ext WixUIExtension -sice:ICE91 -out build/SuiXing-Codex-0.1.1-win-x64.msi build/product.wixobj
```

ICE91 提醒文件仅安装到当前用户目录，这符合此包的安装范围。使用 Windows Installer 管理解包后逐项对比 stage 文件的 SHA-256。核查 MSI 元数据、快捷方式、许可证和登录状态。有效载荷中的可执行文件应仅有 SuiXing.exe、node.exe 与 cloudflared.exe。禁止携带 Codex 客户端、账户文件、目录授权、个人聊天、票据、二维码、域名和日志。首次启动应处于本机模式。
