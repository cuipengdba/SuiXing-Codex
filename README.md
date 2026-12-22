<div align="center">

<img src="public/icon-180.png" alt="随行Codex 的纸飞机图标" width="76" />

# 随行Codex

**在电脑上开始，在手机上接着做。**

[安装与配对](#三步上手) · [版本路线图](ROADMAP.md) · [安全与隐私](SECURITY.md) · [English](docs/README.en.md)

</div>

假设电脑上的 Codex 刚列出两种修复方案。你离开工位后，在手机点「继续电脑上的对话」，选择原来的标题，对着麦克风说“按第二种方案继续，先跑测试”。核对文字再发送。等任务完成，点回答旁的「朗读」，回到电脑还能在原来的线程中查看结果。

随行Codex 是为个人电脑设计的独立社区工具，依赖本机已登录的 Codex。手机使用浏览器，任务在电脑上执行，消耗本机账户对应的用量。项目由已有的个人工具整理而来，开源版从 **V0.1** 独立编号。与 OpenAI 无官方隶属关系。

## V0.1 可以做什么

| 你想做的事 | 在手机上怎样操作 |
| --- | --- |
| 延续电脑对话 | 进入「电脑对话」，按标题或目录查找。手机沿用原线程 ID 和工作目录，可向上翻历史。 |
| 语音提问 | 点麦克风开始中文听写。文字追加到当前草稿，核对后自己发送。支持取消。 |
| 听回答 | 逐条点「朗读」，可暂停、继续、停止，支持 0.8 至 2 倍速。尽量跳过代码和网址。 |
| 切换模型 | 点输入框旁的模型名，选择本机账户可用的模型和推理强度，下一轮生效。 |
| 跟进任务 | 不同对话最多 3 个任务并行。随行Codex 发起的任务可在执行中补充指令、审批或单独停止。 |
| 收发资料 | 点「＋」选择照片、拍照或浏览电脑文件。每次最多 8 个附件，每个最多 50 MiB。 |

**接续的边界**　原桌面应用仍在运行的任务和待审批操作需要在桌面端处理。手机读取已保存的进展，检测到占用或结束状态不明确时会暂停发送。等本轮结束再刷新。两个独立进程没有全局写锁，请避免同时向同一条对话发送。切回桌面时可能需要重新打开原对话。

## 三步上手

### 1. 在电脑上启动

首版目标环境为 Windows 10/11 x64、Node.js 22.14+（推荐 24 LTS）和已登录自己账户的 Codex 桌面版。需要客户端支持 [Codex App Server](https://developers.openai.com/codex/app-server/) 的历史、恢复会话和任务接口。

下载[项目源码 ZIP](https://github.com/cuipengdba/SuiXing-Codex/archive/refs/heads/main.zip)，先解压到独立目录，再双击 **启动随行Codex.cmd**。首次启动会使用 npm 安装锁定的依赖。也可以在 PowerShell 执行以下命令。

```powershell
git clone https://github.com/cuipengdba/SuiXing-Codex.git
cd SuiXing-Codex
npm.cmd ci --ignore-scripts
npm.cmd start
```

电脑管理页会在默认浏览器中打开。重复启动会复用已有进程。若找不到客户端，可在运行前将环境变量 `SUIXING_CODEX_BIN` 设为可信的官方 `codex.exe` 绝对路径。不要把自己的账户文件放进仓库。

### 2. 选项目，决定是否开启手机访问

首次启动只在本机运行。点「打开对话」即可在电脑试用。新安装只开放个人目录中的「随行Codex／手机任务」。点「从 Codex 批量添加」可挑选有本机历史的目录。也可通过「添加文件夹」手动添加并单独开启「桌面对话」。

要使用临时 HTTPS 入口，在项目根目录运行下列可选命令。它从官方发行页下载固定版本的 cloudflared，验证 SHA-256 和 Windows 签名。脚本只准备程序，不建立公网连接。

```powershell
npm.cmd run setup-tunnel
```

确认单位与网络允许后，在电脑管理页点「开启手机访问」。[Cloudflare Quick Tunnels](https://developers.cloudflare.com/cloudflare-one/networks/connectors/cloudflare-tunnel/do-more-with-tunnels/trycloudflare/) 适合临时试用。登录页可从公网访问，配对、文件和消息经第三方中转。Wi-Fi 和移动数据均需联网。电脑需保持开机且不休眠。若组织策略禁止脚本或隧道，请保留本机模式。

### 3. 扫码后核对数字

- **直接使用浏览器**　电脑点「生成配对码」，手机扫描一次性二维码。确认本人发起且两端的 4 位数字相同，再在电脑上允许。
- **添加到 iPhone 主屏幕**　先扫描管理页底部的普通网址二维码，Safari 中选择「分享 → 添加到主屏幕」。从新图标打开，输入电脑新生成的 12 位配对码，再核对 4 位数字。
- **停止或撤销**　关闭标签页不会停服务。可以在电脑管理页撤销某台设备、关闭手机访问或停止服务。服务或隧道重启后入口会变，需更新图标并重新配对。

## 语音与隐私

浏览器的 [SpeechRecognition](https://developer.mozilla.org/en-US/docs/Web/API/SpeechRecognition) 支持程度不同，部分实现会将语音交给在线服务。应用不把麦克风音频上传到随行Codex 后端。无法启用麦克风时，可以使用 iPhone 键盘听写。朗读使用 [SpeechSynthesis](https://developer.mozilla.org/en-US/docs/Web/API/SpeechSynthesis)，优先选择本地中文声音。切换会话或进入后台时停止语音。

只连接自己的设备。所有已配对设备都能访问已授权的工作区及相应的历史，普通文件也可能含敏感内容。请查看[数据存放位置、权限边界和撤销说明](SECURITY.md)。

## 参与项目

- [路线图与各版本验收条件](ROADMAP.md) · [GitHub 里程碑](https://github.com/cuipengdba/SuiXing-Codex/milestones)
- [开发、测试与贡献](CONTRIBUTING.md) · [版本记录](CHANGELOG.md)
- [Apache License 2.0](LICENSE) · [第三方与项目声明](NOTICE)
