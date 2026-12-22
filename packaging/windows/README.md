# 随行Codex Windows 安装器

[下载已构建的 Windows x64 MSI](https://github.com/cuipengdba/SuiXing-Codex/releases/latest)。日常使用只需要在电脑上用 ChatGPT 账户登录 Codex。安装、回退和故障排查见下方「升级与回退」。

## 从源码生成发行包

构建环境使用 Windows 10/11 x64、Git、Python 3.8 或更高、Node.js 与 npm，以及系统自带的 Windows PowerShell、.NET Framework 4.x C# 编译器和 curl。建议使用仍在维护的 Python 版本。无需安装 WiX 或额外的 Python 模块。以下命令在项目根目录的 PowerShell 中执行。

```powershell
npm.cmd ci --ignore-scripts
npm.cmd test
python.exe packaging/windows/test_build.py
python.exe packaging/windows/build.py --ref HEAD --out dist
```

默认按 **已提交的源码** 生成包。未提交的修改不会进入 Git 归档。构建器也接受多个本地标签，逐一读取各自的版本号和模板。标签需包含 V0.2 起的安装器模板。使用受信任的源码 ZIP 时，先解压到没有个人文件、配置或 .git 目录的独立文件夹。

```powershell
python.exe packaging/windows/build.py --ref v0.2.0 v0.3.0 --out dist-history
python.exe packaging/windows/build.py --source .\clean-export --out dist-export
```

每个版本在输出目录创建独立的 `v主版本.次版本.修订号` 文件夹。已存在的目录会保留，重复验证请换一个输出位置。

| 产物 | 用途 |
| --- | --- |
| `SuiXing-Codex-版本-win-x64.msi` | 当前 Windows 用户的一键安装包 |
| `dependencies.json` | 对应提交、产品编号、第三方工具校验值和 npm 依赖清单 |
| `SHA256SUMS.txt` | MSI 与依赖清单的 SHA-256 |
| `安装与使用说明.txt` | 可随包转发的中文说明 |
| `SuiXing-Codex-版本-win-x64.zip` | 以上四个文件的归档 |

### 下载、校验与代码签名

编译器默认使用 `%LOCALAPPDATA%\SuiXingBuild` 缓存区。通过 `--cache` 可选另一个独立目录。首次构建会从下列官方来源下载文件，校验固定的 SHA-256 并检查两个运行程序的 Windows 发布者签名。npm 另用自己的缓存，根据项目的锁文件安装依赖，禁止安装脚本。缓存完整后可用 `--offline` 禁用构建器下载和 npm 联网。系统仍可能进行证书状态检查。

| 工具 | 用途 |
| --- | --- |
| [WiX 3.14.1](https://github.com/wixtoolset/wix3/releases/tag/wix3141rtm) | 仅在构建时编译和解包 MSI |
| [Node.js 24.24.0](https://nodejs.org/dist/v24.24.0/) | 随应用安装的私有运行时 |
| [cloudflared 2026.12.2](https://github.com/cloudflare/cloudflared/releases/tag/2026.12.2) | 可选的临时手机入口 |

版本号由 package.json 提供。更新版本时须同步 package-lock.json 的两处版本号。构建器自动填写启动器版本、安装界面和说明。产品编号按版本生成，升级系列编号保持不变。构建时间、MSI 包编号与签名等字段可能使相同版本的重建文件具有不同的哈希值。校验时请使用同一次发布提供的 SHA-256。

默认不对社区发行包签名。维护者可使用 `--sign-thumbprint` 指定 Windows 当前用户证书库中的代码签名证书，对启动器与 MSI 进行签名并校验签名状态。当前签名流程未配置可信时间戳。不要把证书、私钥、密码或个人签名配置添加到仓库。签名前核实证书公开信息适合对外发布，并同步修改发行页的签名状态。

### 发行前审查

1. 复核 Git 提交，确认运行文件中没有个人路径、聊天、密钥、二维码或自用隧道地址。构建器只收集根目录运行模块、四个网页资源目录中允许的文件、项目许可文件和经校验的依赖。内置敏感标记检查无法识别全部私人内容。
2. 构建器按锁文件生成依赖清单，在预备目录验证二维码依赖能运行。WiX 链接后会反解 MSI，将安装文件逐个与预备目录中的 SHA-256 比对，复核产品编号、架构、升级事务顺序、快捷方式和启动动作。该步骤不会执行安装。
3. 在隔离的 Windows 测试环境执行下方验证矩阵，记录实际结果。使用测试账户和合成资料。不要发布本机日志和测试配置。
4. 只上传本次发行目录中已复核的文件，发布后重新下载核对 SHA-256。可运行 `Get-FileHash -LiteralPath .\文件名.msi -Algorithm SHA256`。没有代码签名时，独立核对来源尤其重要。

### 隔离验证版本迁移

只测试经独立核验的可信 MSI。将各版本的 MSI 与同次发行的 `SHA256SUMS.txt` 放在各自的版本目录中，按从旧到新的顺序传给测试脚本。

```powershell
python.exe packaging/windows/test_install.py `
  dist/v0.2.0/SuiXing-Codex-0.2.0-win-x64.msi `
  dist/v0.3.0/SuiXing-Codex-0.3.0-win-x64.msi
```

脚本使用 Windows Installer 管理解包，未注册实际应用。它在独立临时目录中创建测试资料和模拟 Codex 接口，用包内 Node.js 启动本地服务，再用 `SuiXing.exe --check` 验证启动器复用同一实例。测试涵盖工作区隔离、合成对话、文件收发、跨版本索引读取和退回首个版本只读检查。每段结束后检查进程、一次性票据与持久资料校验值，最后清理临时目录。可用 `--scratch` 指定独立的临时目录。此测试仅验证解包后的应用，仍需在干净的 Windows 环境验证实际升级、卸载、系统事务回滚和真实 Codex 登录。

### 在 GitHub 托管 Windows 环境验证安装器

维护者可以在主仓库的 [Windows installer lifecycle](https://github.com/cuipengdba/SuiXing-Codex/actions/workflows/installer.yml) 选择 main 手动运行。默认会核对公开发行的 V0.2.0 和 V0.7.0 的固定 SHA-256。测试更高版本时输入不含 v 的版本号和发行 MSI 的完整 SHA-256。V2.x 从 V1.0.0 验证升级与手动回退，V3.x 从 V2.0.0 验证，V4.0 起使用预先固定校验值的 V3.0.0 作为基线。流程仅在没有随行Codex 或个人资料的 GitHub 托管 Windows 临时环境执行。它检查全新安装、就地升级、卸载、手动回退、快捷方式和合成资料保留情况。该流程不模拟安装事务中的故障。

## 升级与回退

升级前，等正在执行的任务结束后在电脑管理页「停止服务」。关闭浏览器不会停止服务。将 `%LOCALAPPDATA%\SuixingCodexCommunity-v01` 中需要保留的项目授权、设置、对话索引和回执文件备份到个人安全位置。不要迁移 `host.json`、一次性票据、登录凭据或其他设备的授权。

双击新 MSI 进行升级。安装目录与个人数据目录分离。启动后检查原项目、对话和任务资料，再按需开启手机访问，重新配对。WiX 通过 [MajorUpgrade](https://docs.firegiant.com/wix3/xsd/wix/majorupgrade/) 在 [Windows Installer 事务内](https://learn.microsoft.com/en-us/windows/win32/msi/removeexistingproducts-action) 移除旧程序。若安装过程中断，先核对系统应用列表和桌面快捷方式，再决定是否重试安装。

需要手动回退时，先停止服务并单独保留升级后的数据副本，随后从 Windows「设置 → 应用」卸载当前版本。下载并校验上一版 MSI。若旧版无法读取新格式，请在停机时恢复升级前的设置和索引，再安装旧版。只恢复相同 Windows 用户和 Codex 账户的数据。回退程序不会撤销已经完成的文件改动。若发送结果不明，先核对原对话，避免重复执行。

| 验证场景 | 应检查的结果 |
| --- | --- |
| 干净系统首次安装 | 没有预置账户、历史或设备。未登录 Codex 时给出提示。未开启外网访问。 |
| 版本升级 | 系统仅列出一个新版应用。两个快捷方式能打开管理页。资料、目录授权与对话索引保留。 |
| 故障回滚 | 在隔离的测试机中模拟安装中断，实际核对旧程序可启动且数据完整。 |
| 手动回退 | 卸载后可重装前版，恢复备份后不复用旧票据或设备授权。 |
| 卸载 | 程序文件与快捷方式清理完毕，个人项目与资料不变。 |

若启动失败，请确认安装在当前 Windows 用户下、默认浏览器可用、个人目录可写，并检查 Codex 登录状态和应用完整性。安装失败时可在 Windows 事件查看器的应用程序日志查找 MsiInstaller 事件。向维护者反馈错误代码、平台版本和操作步骤即可，原始日志可能包含个人路径。

[返回项目首页](../../README.md) · [安全与隐私](../../SECURITY.md)
