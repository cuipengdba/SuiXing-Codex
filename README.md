# 随行Codex（SuiXing-Codex）

**语言 / Language**　[简体中文](README.md) | [English](README.en.md)

[![Version v0.1.1](https://img.shields.io/badge/Version-v0.1.1-blue)](https://github.com/cuipengdba/SuiXing-Codex/releases/tag/v0.1.1)
[![Windows x64](https://img.shields.io/badge/Windows-x64-0078D4)](https://github.com/cuipengdba/SuiXing-Codex/releases/download/v0.1.1/SuiXing-Codex-0.1.1-win-x64.msi)
[![Node.js](https://img.shields.io/badge/Node.js-24%20%E5%86%85%E7%BD%AE-43853D?logo=node.js)](package.json)
[![License Apache-2.0](https://img.shields.io/badge/License-Apache--2.0-blue)](LICENSE)
[![Windows tests](https://github.com/cuipengdba/SuiXing-Codex/actions/workflows/test.yml/badge.svg)](https://github.com/cuipengdba/SuiXing-Codex/actions/workflows/test.yml)

**随行Codex 让你在手机上接着电脑里的 Codex 对话工作。** 电脑端讨论到一半，等这一轮回答结束，就能从手机打开原来的对话，继续追问、选择模型、补充照片或文件。回到电脑，重新打开同一条对话就能查看进展。

手机用浏览器，电脑用你已经登录的 Codex。中文听写先写入可编辑的草稿，回答可以分段朗读。Windows 安装包自带 Node.js、网页依赖和 Cloudflare 隧道工具，**不重复安装 Codex**。

[**下载 Windows 一键安装包**](https://github.com/cuipengdba/SuiXing-Codex/releases/download/v0.1.1/SuiXing-Codex-0.1.1-win-x64.msi) · [版本与校验值](https://github.com/cuipengdba/SuiXing-Codex/releases/tag/v0.1.1) · [快速上手](docs/QUICKSTART.md) · [路线图](ROADMAP.md)

**v0.1.1 · 一次安装，复用本机 Codex**

以前需要手动准备运行环境和临时隧道工具。现在双击 MSI，点击「安装并打开」，即可在电脑管理页选择要共享的项目。首次运行只在本机开放，由你决定何时启用手机访问。

[项目授权与配对](docs/QUICKSTART.md) · [语音与隐私](SECURITY.md) · [版本记录](CHANGELOG.md)

![随行Codex 产品示意图。电脑与手机接续同一条对话，手机可语音输入和听取回答。](docs/assets/overview-zh.svg)

## 同一条对话，怎样在两端继续

| 场景 | 可以做什么 |
| --- | --- |
| **电脑已经答完这一轮** | 手机点「继续电脑上的对话」，从已授权项目中选标题，沿用原线程 ID、上下文和工作目录继续。 |
| **任务由随行Codex发起** | 手机和电脑管理页能看进度、补充指令、处理本次审批、单独停止任务。 |
| **桌面版仍在执行** | 可以查看已保存的消息。当前步骤和审批仍在桌面处理。等本轮结束后刷新手机，再继续。 |
| **两边的记录发生变化** | 检查最新轮次，发现冲突保留草稿，请你核对后重发。请避免两端同时向一条对话发送。 |

## 选择使用方式

| 方式 | 适合谁 | 从哪里开始 |
| --- | --- | --- |
| **Windows 一键安装** | 电脑上已经在用 Codex 的用户 | [下载 MSI](https://github.com/cuipengdba/SuiXing-Codex/releases/download/v0.1.1/SuiXing-Codex-0.1.1-win-x64.msi) |
| **手机浏览器** | 临时离开电脑，想继续原有工作 | 管理页开启手机访问，生成配对码，扫码核对 |
| **iPhone 主屏幕** | 想像打开 App 一样使用 | 先添加主屏幕图标，再从图标输入 12 位配对码 |
| **源码运行** | 想修改功能或参与开发 | [源码启动说明](docs/QUICKSTART.md) · [贡献指南](CONTRIBUTING.md) |

## 用语音追问，也能听回答

在电脑上选定修复方案后，用手机说“按第二种方案继续，先跑测试”。检查草稿再发送。回答完成后点「朗读」，可以暂停、继续、停止，或在 0.8 到 2 倍之间调速。朗读会尽量跳过代码块和网址。

听写和朗读取决于浏览器、系统语音和权限。应用后端不接收麦克风音频，浏览器或操作系统可能调用在线语音服务。无法开启麦克风时，可以使用手机键盘自带的听写功能。

## 产品能力与验证范围

| 能力 | 当前范围 |
| --- | --- |
| [选择模型](docs/QUICKSTART.md) | 读取当前账户的可用模型和推理强度，按对话选择，下一轮生效。 |
| [并行处理](ROADMAP.md) | 最多 3 个不同对话同时执行，审批、补充和停止分别绑定对应任务。 |
| [文件与照片](SECURITY.md) | 选择电脑资料、拍照上传、下载成果。一次最多 8 个附件，每个不超过 50 MiB。 |
| [设备管理](SECURITY.md) | 一次性二维码与数字核对，电脑端可撤销设备。已授权设备共享项目访问范围。 |
| [测试](https://github.com/cuipengdba/SuiXing-Codex/actions) | Windows 自动化覆盖对话冲突、语音回调、设备配对和文件访问。具体手机的语音效果需在真机上确认。 |

## 快速开始

1. 在 Windows 10/11 x64 电脑上确认 **已使用自己的 ChatGPT 账户登录 Codex**。当前不支持仅用 API Key 登录。双击 [MSI](https://github.com/cuipengdba/SuiXing-Codex/releases/download/v0.1.1/SuiXing-Codex-0.1.1-win-x64.msi)，点「安装并打开」。当前 MSI 未签名，下载后请核对发布页校验值。
2. 点击「从 Codex 批量添加」，勾选需要的目录。也可手动添加文件夹，按需开启「桌面对话」。
3. 阅读中转说明，确认后点「开启手机访问」和「生成配对码」。手机扫码后核对两端的 4 位数字，再在电脑允许连接。
4. 手机上点「继续电脑上的对话」。电脑需要保持开机、联网且不休眠。

临时 HTTPS 入口可从公网打开，Wi-Fi 和移动数据的消息、文件及配对请求都经 Cloudflare 中转。请只连接自己的设备。隧道重启后需重新配对。请遵守所在单位的远程访问政策。

## 按任务查文档

| 想做什么 | 文档 |
| --- | --- |
| 安装、添加主屏幕、切换项目 | [快速开始](docs/QUICKSTART.md) |
| 查资料放在哪里、撤销设备、卸载 | [安全与隐私](SECURITY.md) |
| 查看下一阶段的能力和验收标准 | [V0.1 至 V1.0](ROADMAP.md) · [GitHub 里程碑](https://github.com/cuipengdba/SuiXing-Codex/milestones?state=all) |
| 从源码运行、测试或打包 | [贡献指南](CONTRIBUTING.md) · [Windows 打包](packaging/windows/README.md) |

## 社区与项目

[反馈问题](https://github.com/cuipengdba/SuiXing-Codex/issues) · [提交改进](CONTRIBUTING.md) · [Apache-2.0](LICENSE) · [项目声明](NOTICE)

随行Codex 是独立社区项目，与 OpenAI 无官方隶属关系。模型和用量由用户自己的 Codex 账户提供。
