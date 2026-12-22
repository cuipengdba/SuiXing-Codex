# 快速开始

## 1. 在电脑上启动

### Windows 一键安装

先用自己的 ChatGPT 账户登录这台电脑上的 Codex。当前不支持仅用 API Key 登录。下载 [Windows x64 安装包](https://github.com/cuipengdba/SuiXing-Codex/releases/download/v0.6.0/SuiXing-Codex-0.6.0-win-x64.msi)，双击后点「安装并打开」。程序自带私有的 Node.js、网页依赖和 cloudflared，无需 npm、Git 或额外安装隧道工具。不会安装另一份 Codex、修改系统 PATH 或覆盖原有配置。首次打开仅限本机。安装包尚未签名，请核对发行页的 SHA-256 和来源。若公司策略限制，请联系管理员。

### 从源码启动（开发者）

首版目标环境为 Windows 10/11 x64、Node.js 22.14+（推荐 24 LTS）和已登录自己账户的 Codex 桌面版。需要客户端支持 [Codex App Server](https://developers.openai.com/codex/app-server/) 的历史、恢复会话和任务接口。

下载[项目源码 ZIP](https://github.com/cuipengdba/SuiXing-Codex/archive/refs/heads/main.zip)，先解压到独立目录，再双击 **启动随行Codex.cmd**。首次启动会使用 npm 安装锁定的依赖。也可以在 PowerShell 执行以下命令。

```powershell
git clone https://github.com/cuipengdba/SuiXing-Codex.git
cd SuiXing-Codex
npm.cmd ci --ignore-scripts
npm.cmd start
```

电脑管理页会在默认浏览器中打开。重复启动会复用已有进程。若找不到客户端，可在运行前将环境变量 `SUIXING_CODEX_BIN` 设为可信的官方 `codex.exe` 绝对路径。不要把自己的账户文件放进仓库。

## 2. 选项目，决定是否开启手机访问

首次启动只在本机运行。点「打开对话」即可在电脑试用。新安装只开放个人目录中的「随行Codex／手机任务」。点「从 Codex 批量添加」可挑选有本机历史的目录。也可通过「添加文件夹」手动添加并单独开启「桌面对话」。

**安装版直接点「开启手机访问」。** 从源码运行时，先在项目根目录运行下列可选命令。它从官方发行页下载固定版本的 cloudflared，验证 SHA-256 和 Windows 签名。脚本只准备程序，不建立公网连接。

```powershell
npm.cmd run setup-tunnel
```

确认单位与网络允许后，在电脑管理页点「开启手机访问」。[Cloudflare Quick Tunnels](https://developers.cloudflare.com/cloudflare-one/networks/connectors/cloudflare-tunnel/do-more-with-tunnels/trycloudflare/) 适合临时试用。登录页可从公网访问，配对、文件和消息经第三方中转。Wi-Fi 和移动数据均需联网。电脑需保持开机且不休眠。若组织策略禁止脚本或隧道，请保留本机模式。

## 3. 扫码后核对数字

- **直接使用浏览器**　电脑点「生成配对码」，手机扫描一次性二维码。确认本人发起且两端的 4 位数字相同，再在电脑上允许。
- **添加到 iPhone 主屏幕**　先扫描管理页底部的普通网址二维码，Safari 中选择「分享 → 添加到主屏幕」。从新图标打开，输入电脑新生成的 12 位配对码，再核对 4 位数字。
- **停止或撤销**　关闭标签页不会停服务。可以在电脑管理页撤销某台设备、关闭手机访问或停止服务。服务或隧道重启后入口会变，需更新图标并重新配对。

## 4. 接着电脑上的对话继续

手机点「继续电脑上的对话」，从已授权的项目中选择一条对话。等电脑正在执行的这一轮结束，刷新后再发送。请避免两端同时向同一条对话发送消息。

点输入框下方的「自动」或模型名称，选择当前账户可用的模型和推理强度。从下一次发送开始生效。保留「自动」即可沿用电脑端设置。

## 5. 任务由谁控制

任务详情显示当前控制权。电脑桌面版开始的任务会显示最近保存的进度。桌面仍忙或无法确认是否结束时可以先写草稿，等任务结束再核对最新消息、亲自发送。随行Codex 发起的任务由原设备或本机电脑处理追加、停止与审批。

根据 [Codex App Server 的状态通知说明](https://developers.openai.com/codex/app-server/)，应用只能收到所连服务已加载线程的相关运行事件。本工具会在能收到时使用状态通知，其他时候以保存的对话记录为准。桌面与本工具各自启动的服务没有共享控制锁。

## 6. 遇到断网或休眠

请保留原来的浏览器标签页。恢复连接后先看同步时间、回执和最后进展，再决定是否发送。草稿按对话保存，刷新原标签页可恢复。重新配对、关闭标签页和更换入口后请先检查电脑上的对话。系统不会在后台自动重发状态不明的指令。

## 7. 审阅操作

在任务里按文件查看 Codex 提供的修改，长内容分段加载。授权前检查工作目录、命令与变更范围。没有有效控制权或变更预览不完整时，请回到电脑核对。审批只处理当前请求，过期或其他任务的按钮无法代为批准。拒绝后请查看任务反馈，已经写入的文件不会自动回滚。

## 8. 文件上传、预览和保存

点「＋」拍照或选择资料，检查文件和目标目录后确认上传。每次最多 8 个文件、每个不超过 50 MiB。原件写入工作目录的「手机上传」子目录，使用随机前缀避免覆盖。移除草稿附件不会删除原件。连接中断后请检查目录，确认没有成功副本再重试。

点文件右侧箭头查看摘要，支持图片、文本片段、常见 Office 文档的部分文字和 PDF 元数据。超过 12 MiB 只显示文件摘要。准备下载时浏览器会核对文件长度与 SHA-256，成功后再点「保存到本机」。请用系统阅读器打开完整文档。HEIC 转换依赖手机解码能力，无法转换时会保留原图。下载前请确保手机有足够内存。

## 语音与隐私

首次点麦克风会先征求同意。随后可轻点听写，或按住说话、松手写入草稿、上滑取消。请检查文字后再点发送。侧栏「语音设置」可选系统声音及语速，也能为当前标签页开启自动朗读。默认关闭，打开后只朗读在本页发送后收到的新回答。系统或浏览器报告中断时会暂停，返回后点继续。耳机和来电事件的支持取决于手机系统。

浏览器的 [SpeechRecognition](https://developer.mozilla.org/en-US/docs/Web/API/SpeechRecognition) 支持程度不同，部分实现会将语音交给在线服务。应用不把麦克风音频上传到随行Codex 后端。无法启用麦克风时，可以使用 iPhone 键盘听写。朗读使用 [SpeechSynthesis](https://developer.mozilla.org/en-US/docs/Web/API/SpeechSynthesis)，优先选择本地中文声音。切换会话或进入后台时停止语音。

只连接自己的设备。所有已配对设备都能访问已授权的工作区及相应的历史，普通文件也可能含敏感内容。请查看[数据存放位置、权限边界和撤销说明](../SECURITY.md)。

## 参与项目

- [路线图与各版本验收条件](../ROADMAP.md) · [GitHub 里程碑](https://github.com/cuipengdba/SuiXing-Codex/milestones?state=all)
- [开发、测试与贡献](../CONTRIBUTING.md) · [版本记录](../CHANGELOG.md)
- [Apache License 2.0](../LICENSE) · [第三方与项目声明](../NOTICE)
