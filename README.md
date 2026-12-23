# 随行Codex（SuiXing-Codex）

**语言 / Language**　[简体中文](README.md) | [English](README.en.md)

[![Version v4.14.0](https://img.shields.io/badge/Version-v4.14.0-blue)](https://github.com/cuipengdba/SuiXing-Codex/releases/tag/v4.14.0)
[![Windows x64](https://img.shields.io/badge/Windows-x64-0078D4)](https://github.com/cuipengdba/SuiXing-Codex/releases/download/v4.14.0/SuiXing-Codex-4.14.0-win-x64.msi)
[![Node.js](https://img.shields.io/badge/Node.js-24%20%E5%86%85%E7%BD%AE-43853D?logo=node.js)](package.json)
[![License Apache-2.0](https://img.shields.io/badge/License-Apache--2.0-blue)](LICENSE)
[![Windows tests](https://github.com/cuipengdba/SuiXing-Codex/actions/workflows/test.yml/badge.svg)](https://github.com/cuipengdba/SuiXing-Codex/actions/workflows/test.yml)

**随行Codex 让你在手机上接着电脑里的 Codex 对话工作。** 在手机选择电脑上的项目和对话，核对最近进度，继续追问、选择模型、补充照片或文件。回到电脑，在原会话里查看进展。

手机用浏览器，电脑用你已经登录的 Codex。中文听写先写入可编辑的草稿，回答可以分段朗读。Windows 安装包自带 Node.js、网页依赖和 Cloudflare 隧道工具，**不重复安装 Codex**。

[**下载 Windows 一键安装包**](https://github.com/cuipengdba/SuiXing-Codex/releases/download/v4.14.0/SuiXing-Codex-4.14.0-win-x64.msi) · [版本与校验值](https://github.com/cuipengdba/SuiXing-Codex/releases/tag/v4.14.0) · [快速上手](docs/QUICKSTART.md) · [路线图](ROADMAP.md)

**v4.14.0 · 在手机回答电脑原会话的问题**

电脑正在做报告，需要你选格式、填标题，手机会显示「去回答」。核对后提交，答案回到当前轮次。电脑可以保持打开，无需创建分支。

| 收到电脑提问 | 选择、填写并提交 |
| :---: | :---: |
| ![手机显示待答题目和剩余时间](docs/assets/phone-question-414.png) | ![单选、多选与文字回答](docs/assets/phone-reply-414.png) |

上图为 WebKit 手机尺寸的演示会话。在电脑控制台的「手机答题」安装提问钩子，并在 Codex 中信任。需要多选或纯填空时可安装本机 `ask_phone` 工具。只给自己的手机授权直发和逐项审批。已弹出的旧题仍须在电脑回答。[设置与支持范围](docs/QUICKSTART.md#在手机回答电脑原会话的问题)

[功能对照与测试记录](docs/COMPATIBILITY.md) · [升级与回退](docs/QUICKSTART.md) · [V4.13.0 回退包](https://github.com/cuipengdba/SuiXing-Codex/releases/tag/v4.13.0)

[项目授权与配对](docs/QUICKSTART.md) · [语音与隐私](SECURITY.md) · [版本记录](CHANGELOG.md)

![随行Codex 产品示意图。电脑与手机接续同一条对话，手机可语音输入和听取回答。](docs/assets/overview-zh.svg)

## 用手机核对电脑操作

| 原会话进度 | 逐项审批 |
| :---: | :---: |
| ![查看本轮用时、最近说明和操作](docs/assets/handoff-progress.png) | ![核对工作目录和命令，再决定允许一次或拒绝](docs/assets/handoff-approval.png) |

上图为手机尺寸 WebKit 的模拟会话。第一次使用请到电脑控制台的「电脑原会话审批」安装钩子，再到 Codex 审核。只给自己的设备开启审批，在手机保持原会话打开。[设置与测试范围](docs/QUICKSTART.md#在手机审批电脑原会话)

## 离开电脑后继续工作

| 断线后核对新消息 | 等本轮结束再追问 | 查看回答中的文件 | 检查这台手机 |
| :---: | :---: | :---: | :---: |
| ![断线后核对新消息](docs/assets/handoff-recovery.png) | ![等本轮结束再追问](docs/assets/handoff-watch.png) | ![查看回答中的文件](docs/assets/handoff-cards.png) | ![检查这台手机](docs/assets/handoff-check.png) |

手机尺寸 WebKit 截图，使用模拟项目和对话。提醒需在页面中查看，断线后先核对原会话再发送。

## 从手机找到任务、比较方案、指出改动

| 指挥台 | 并行试方案 | 截图标注 |
| :---: | :---: | :---: |
| ![查找项目、原会话和待办](docs/assets/phone-v4-station.png) | ![分开核对两项任务和模型](docs/assets/phone-v4-parallel.png) | ![在截图上编号和画框](docs/assets/phone-v4-marks.png) |

- 输入 `/go` 定位最近对话、项目和操作，或在宽屏侧栏切换。点「待办收件箱」处理问题、审批和新结果。
- 输入 `/search` 跨文件找代码，选中行加入草稿。也能从「＋」标注截图，一次提交多条审阅意见。
- 用两个已获授权、互不嵌套的项目副本试不同方案。分别选择模型和推理强度，确认后独立提交，两项任务分别消耗额度。打开 `/compare` 对照回答和变更。
- 在电脑左上角和手机工作台核对运行版本。[查看电脑控制台示例](docs/assets/desktop-v4-admin.png)

### 在原会话里接着问

1. **配对授权**　电脑为项目开启「桌面对话」。核对手机和电脑上的数字后，选择「可直发电脑原会话」或「仅普通发送」。已配对的设备可在「已授权设备 → 项目权限」调整，修改前请另存草稿。
2. **确认发送**　点发送箭头，或直接点「发送到电脑原会话」。只有已授权的手机能确认直发。若取消，等电脑释放会话后还可点「重试普通发送」。
3. **核对回执**　「已交桌面」表示正在排队，请勿重复发送。「桌面已收到」表示已在原会话中找到这条消息。等本轮回答结束后即可继续追问。

| 取消后保留草稿 | 已交桌面，等待接收 | 两轮追问留在同一条会话 |
| :---: | :---: | :---: |
| ![草稿仍在，可以选择直发或重试普通发送](docs/assets/phone-v424-offer.png) | ![已交桌面，等待接收](docs/assets/phone-v424-queued.png) | ![手机显示桌面已收到，保留两轮上下文](docs/assets/phone-v424-again.png) |

上图来自手机尺寸的 WebKit，使用模拟对话。直发支持文字和 PNG、JPEG、WebP 图片（最多 8 张，共 8 MiB），沿用桌面的模型、权限和审批设置。桌面权限可能更大，请只给自己的可信设备开启。提交后无法从手机撤回。电脑休眠、原会话卸载或等待审批时，处理可能延迟。[使用条件与排查](docs/QUICKSTART.md)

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
| **电脑答完仍占用原会话** | 已获授权的手机可点发送箭头确认直发，或点「发送到电脑原会话」。沿用桌面模型、权限和审批设置。 |
| **电脑答完且已释放写入权** | 手机点「继续电脑上的对话」，从已授权项目中选标题，沿用原线程 ID、上下文和工作目录继续。 |
| **任务由随行Codex发起** | 手机和电脑管理页能看进度、补充指令、处理本次审批、单独停止任务。 |
| **桌面版仍在执行** | 可以查看已保存的消息。当前步骤和审批仍在桌面处理。等本轮结束后刷新手机，再继续。 |
| **两边的记录发生变化** | 检查最新轮次，发现冲突保留草稿，请你核对后重发。请避免两端同时向一条对话发送。 |

## 选择使用方式

| 方式 | 适合谁 | 从哪里开始 |
| --- | --- | --- |
| **Windows 一键安装** | 电脑上已经在用 Codex 的用户 | [下载 MSI](https://github.com/cuipengdba/SuiXing-Codex/releases/download/v4.14.0/SuiXing-Codex-4.14.0-win-x64.msi) |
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

1. 在 Windows 10/11 x64 电脑上确认 **已使用自己的 ChatGPT 账户登录 Codex**。当前不支持仅用 API Key 登录。双击 [MSI](https://github.com/cuipengdba/SuiXing-Codex/releases/download/v4.14.0/SuiXing-Codex-4.14.0-win-x64.msi)，点「安装并打开」。当前 MSI 未签名，安装前请核对 [SHA-256](https://github.com/cuipengdba/SuiXing-Codex/releases/download/v4.14.0/SHA256SUMS.txt)。
2. 点击「从 Codex 批量添加」，勾选需要的目录。也可手动添加文件夹，按需开启「桌面对话」。
3. 点「开启临时访问并配对」，确认中转说明并保持页面打开。15 分钟内验证通过后自动生成配对码，5 分钟内有效。扫码核对两端的 4 位数字，在电脑上选择项目和发送方式，再点「保存授权」。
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
