# 随行Codex（SuiXing-Codex）

**语言 / Language**　[简体中文](README.md) | [English](README.en.md)

[![Version v4.2.3](https://img.shields.io/badge/Version-v4.2.3-blue)](https://github.com/cuipengdba/SuiXing-Codex/releases/tag/v4.2.3)
[![Windows x64](https://img.shields.io/badge/Windows-x64-0078D4)](https://github.com/cuipengdba/SuiXing-Codex/releases/download/v4.2.3/SuiXing-Codex-4.2.3-win-x64.msi)
[![Node.js](https://img.shields.io/badge/Node.js-24%20%E5%86%85%E7%BD%AE-43853D?logo=node.js)](package.json)
[![License Apache-2.0](https://img.shields.io/badge/License-Apache--2.0-blue)](LICENSE)
[![Windows tests](https://github.com/cuipengdba/SuiXing-Codex/actions/workflows/test.yml/badge.svg)](https://github.com/cuipengdba/SuiXing-Codex/actions/workflows/test.yml)

**随行Codex 让你在手机上接着电脑里的 Codex 对话工作。** 在手机选择电脑上的项目和对话，核对最近进度，继续追问、选择模型、补充照片或文件。回到电脑，重新打开同一条对话就能查看进展。

手机用浏览器，电脑用你已经登录的 Codex。中文听写先写入可编辑的草稿，回答可以分段朗读。Windows 安装包自带 Node.js、网页依赖和 Cloudflare 隧道工具，**不重复安装 Codex**。

[**下载 Windows 一键安装包**](https://github.com/cuipengdba/SuiXing-Codex/releases/download/v4.2.3/SuiXing-Codex-4.2.3-win-x64.msi) · [版本与校验值](https://github.com/cuipengdba/SuiXing-Codex/releases/tag/v4.2.3) · [快速上手](docs/QUICKSTART.md) · [路线图](ROADMAP.md)

**v4.2.3 · 验证临时网址后再出码**

在电脑点「开启临时访问并配对」。如果显示「待验证」，请保留页面，程序会用同一网址自动重试。15 分钟内验证通过后自动出码，配对码从生成时起 5 分钟有效。[安装与配对](docs/QUICKSTART.md)

**电脑保持对话打开时如何追问**

给项目开启「桌面对话」，在电脑上单独授权自己的可信手机。等电脑本轮结束，在手机输入文字，点输入框上方的「发送到电脑原会话」。直发沿用桌面的模型、权限和审批设置。遇到占用或工作区检查失败时，手机会保留未发草稿。[手机操作指南](docs/MOBILE.md)

[功能对照与测试记录](docs/COMPATIBILITY.md) · [升级与回退](docs/QUICKSTART.md) · [V4.2.2 回退包](https://github.com/cuipengdba/SuiXing-Codex/releases/tag/v4.2.2)

[项目授权与配对](docs/QUICKSTART.md) · [语音与隐私](SECURITY.md) · [版本记录](CHANGELOG.md)

![随行Codex 产品示意图。电脑与手机接续同一条对话，手机可语音输入和听取回答。](docs/assets/overview-zh.svg)

## 从手机找到任务、比较方案、指出改动

| 指挥台 | 并行试方案 | 截图标注 |
| :---: | :---: | :---: |
| ![查找项目、原会话和待办](docs/assets/phone-v4-station.png) | ![分开核对两项任务和模型](docs/assets/phone-v4-parallel.png) | ![在截图上编号和画框](docs/assets/phone-v4-marks.png) |

- 输入 `/go` 定位最近对话、项目和操作，或在宽屏侧栏切换。点「待办收件箱」处理问题、审批和新结果。
- 输入 `/search` 跨文件找代码，选中行加入草稿。也能从「＋」标注截图，一次提交多条审阅意见。
- 用两个已获授权、互不嵌套的项目副本试不同方案。分别选择模型和推理强度，确认后独立提交，两项任务分别消耗额度。打开 `/compare` 对照回答和变更。
- 在电脑左上角和手机工作台核对运行版本。[查看电脑控制台示例](docs/assets/desktop-v4-admin.png)

### 电脑端保持打开，手机在原会话追问

1. 在电脑上为项目开启「桌面对话」。V4.2.3 勾选「允许发送到电脑原会话」。V4.2.4 首次配对可操作设备时，选择「可直发电脑原会话」或「仅普通发送」。已配对设备可在「已授权设备 → 项目权限」调整，修改前请先复制草稿。
2. 输入纯文字，点 **发送到电脑原会话** 并确认。V4.2.4 也可点发送箭头。若确认电脑仍占用原会话且普通发送未发出，已获直发授权的手机会询问是否直发。取消会保留草稿，可等电脑释放会话后点「重试普通发送」。未授权时不会代发。
3. 看到「已交桌面」后，等电脑端接收。显示「桌面已收到」时，已在原记录中核对到该消息。等本轮结束后，可以继续用这个按钮追问。

| 确认原稿 | 等待电脑接收 | 继续在原记录追问 |
| :---: | :---: | :---: |
| ![电脑占用时可直接发送原稿](docs/assets/phone-v41-offer.png) | ![已交桌面，等待接收](docs/assets/phone-v41-queued.png) | ![两次追问留在同一条会话](docs/assets/phone-v41-again.png) |

上图使用手机尺寸 WebKit 和合成对话。原会话投递只支持纯文字，沿用桌面模型、权限和审批。桌面权限可能更大，请只给本人可信设备开启。消息提交后无法从手机撤回。若电脑休眠、会话卸载或等待批准，处理可能延迟。回执未明时请勿重复发送。[使用条件与排查](docs/QUICKSTART.md)

## 在手机上继续一个项目

| 选项目和原对话 | 输入 / 查找命令 | 放大编辑长指令 |
| :---: | :---: | :---: |
| ![按项目查看最近对话和任务](docs/assets/phone-v3-projects.png) | ![查找模型、文件与会话标签](docs/assets/phone-v3-commands.png) | ![检查清单与草稿编辑器](docs/assets/phone-v3-editor.png) |

点「按项目继续」→ 选目录 →「电脑对话」，找到原来的工作。输入 `@` 选择文件，点标题可切换会话标签、创建分支。任务执行时能查看已上报的计划和上下文用量、回答追问。点改动行，把带行号的审阅意见加入草稿。

## 点顶部标题打开工作台

| 手机工作台 | 交接与导出 | 深色模式 |
| :---: | :---: | :---: |
| ![工作台和草稿](docs/assets/phone-v2-hub.png) | ![最近一轮的交接摘要预览](docs/assets/phone-v2-export.png) | ![深色模式下的阅读与输入](docs/assets/phone-v2-dark.png) |

找电脑上的对话、跨项目跟进任务、切回未发送的草稿，都可以从这里进入。对话内支持关键词查找、单独复制代码、引用和分段朗读。电脑可为每台设备选择只读权限，只读设备仍可复制和下载已授权内容。[查看手机操作指南](docs/MOBILE.md)

## 同一条对话，怎样在两端继续

| 继续电脑对话 | 查看任务队列 | 预览并校验文件 |
| :---: | :---: | :---: |
| ![手机查看示例对话中的任务进度](docs/assets/phone-chat.png) | ![排队时提示目录冲突](docs/assets/phone-queue.png) | ![下载前核对文件摘要](docs/assets/phone-preview.png) |

上图使用模拟项目和合成对话，在手机尺寸的 WebKit 浏览器中截取。

| 场景 | 可以做什么 |
| --- | --- |
| **电脑答完仍占用原会话** | 单独授权后，手机点「发送到电脑原会话」。使用桌面模型、权限与审批，可留在原记录继续。 |
| **电脑答完且已释放写入权** | 手机点「继续电脑上的对话」，从已授权项目中选标题，沿用原线程 ID、上下文和工作目录继续。 |
| **任务由随行Codex发起** | 手机和电脑管理页能看进度、补充指令、处理本次审批、单独停止任务。 |
| **桌面版仍在执行** | 可以查看已保存的消息。当前步骤和审批仍在桌面处理。等本轮结束后刷新手机，再继续。 |
| **两边的记录发生变化** | 检查最新轮次，发现冲突保留草稿，请你核对后重发。请避免两端同时向一条对话发送。 |

## 选择使用方式

| 方式 | 适合谁 | 从哪里开始 |
| --- | --- | --- |
| **Windows 一键安装** | 电脑上已经在用 Codex 的用户 | [下载 MSI](https://github.com/cuipengdba/SuiXing-Codex/releases/download/v4.2.3/SuiXing-Codex-4.2.3-win-x64.msi) |
| **手机浏览器** | 临时离开电脑，想继续原有工作 | 点「开启临时访问并配对」，扫码核对 |
| **iPhone 主屏幕** | 想像打开 App 一样使用 | 先添加主屏幕图标，再从图标输入 12 位配对码 |
| **源码运行** | 想修改功能或参与开发 | [源码启动说明](docs/QUICKSTART.md) · [贡献指南](CONTRIBUTING.md) |

## 用语音追问，也能听回答

在电脑上选定修复方案后，按住手机麦克风说“按第二种方案继续，先跑测试”。松手写入草稿，上滑取消。检查草稿再发送。点「朗读」听回答，侧栏「语音设置」可以选择语音和语速，也可为当前标签页开启自动朗读。朗读会尽量跳过代码块和网址。

听写和朗读取决于浏览器、系统语音和权限。应用后端不接收麦克风音频，浏览器或操作系统可能调用在线语音服务。无法开启麦克风时，可以使用手机键盘自带的听写功能。

## 产品能力与验证范围

| 能力 | 当前范围 |
| --- | --- |
| [选择模型](docs/QUICKSTART.md) | 读取当前账户的可用模型和推理强度，按对话选择，下一轮生效。 |
| [断线恢复](docs/QUICKSTART.md) | 当前标签页按对话保存草稿、模型和已上传的附件引用。断线先查原请求回执。 |
| [审阅与审批](docs/COMPATIBILITY.md) | 按文件查看接口提供的改动，对照修改前后内容，核对命令、目录和风险。 |
| [收藏、搜索与排队](docs/QUICKSTART.md) | 项目筛选、标签页内改名和置顶。排队可暂停、恢复，已知附件与目录冲突会提示。 |
| [并行处理](ROADMAP.md) | 最多 3 个不同对话同时执行，审批、补充和停止分别绑定对应任务。 |
| [文件与照片](SECURITY.md) | 选择电脑资料、拍照上传、下载成果。一次最多 8 个附件，每个不超过 50 MiB。 |
| [设备管理](SECURITY.md) | 一次性二维码与数字核对，电脑端可撤销设备。每台设备可单独指定项目。 |
| [测试](https://github.com/cuipengdba/SuiXing-Codex/actions) | Windows 自动化覆盖对话冲突、语音回调、设备配对和文件访问。具体手机的语音效果需在真机上确认。 |

## 快速开始

1. 在 Windows 10/11 x64 电脑上确认 **已使用自己的 ChatGPT 账户登录 Codex**。当前不支持仅用 API Key 登录。双击 [MSI](https://github.com/cuipengdba/SuiXing-Codex/releases/download/v4.2.3/SuiXing-Codex-4.2.3-win-x64.msi)，点「安装并打开」。当前 MSI 未签名，下载后请核对发布页校验值。
2. 点击「从 Codex 批量添加」，勾选需要的目录。也可手动添加文件夹，按需开启「桌面对话」。
3. 点「开启临时访问并配对」，阅读中转说明并确认。手机扫码后核对两端的 4 位数字，再在电脑上选择项目并允许连接。
4. 手机上点「继续电脑上的对话」。电脑需要保持开机、联网且不休眠。

临时 HTTPS 入口可从公网打开，Wi-Fi 和移动数据的消息、文件及配对请求都经 Cloudflare 中转。请只连接自己的设备。隧道重启后需重新配对。请遵守所在单位的远程访问政策。

## 按任务查文档

| 想做什么 | 文档 |
| --- | --- |
| 安装、添加主屏幕、切换项目 | [快速开始](docs/QUICKSTART.md) |
| 查资料放在哪里、撤销设备、卸载 | [安全与隐私](SECURITY.md) |
| 查看功能、兼容性和验收记录 | [功能对照](docs/COMPATIBILITY.md) · [V3.1 至 V4.0](ROADMAP.md) · [GitHub 里程碑](https://github.com/cuipengdba/SuiXing-Codex/milestones?state=all) |
| 从源码运行、测试或打包 | [贡献指南](CONTRIBUTING.md) · [Windows 打包](packaging/windows/README.md) |

## 社区与项目

[反馈问题](https://github.com/cuipengdba/SuiXing-Codex/issues) · [提交改进](CONTRIBUTING.md) · [Apache-2.0](LICENSE) · [项目声明](NOTICE)

随行Codex 是独立社区项目，与 OpenAI 无官方隶属关系。模型和用量由用户自己的 Codex 账户提供。
