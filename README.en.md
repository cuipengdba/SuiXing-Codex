# SuiXing-Codex（随行Codex）

**Language**　[简体中文](README.md) | [English](README.en.md)

[![Version v2.0.0](https://img.shields.io/badge/Version-v2.0.0-blue)](https://github.com/cuipengdba/SuiXing-Codex/releases/tag/v2.0.0)
[![Windows x64](https://img.shields.io/badge/Windows-x64-0078D4)](https://github.com/cuipengdba/SuiXing-Codex/releases/download/v2.0.0/SuiXing-Codex-2.0.0-win-x64.msi)
[![Apache-2.0](https://img.shields.io/badge/License-Apache--2.0-blue)](LICENSE)
[![Windows tests](https://github.com/cuipengdba/SuiXing-Codex/actions/workflows/test.yml/badge.svg)](https://github.com/cuipengdba/SuiXing-Codex/actions/workflows/test.yml)

**Continue a conversation from your PC on your phone.** Pick a completed desktop conversation, dictate a follow-up in Chinese, review the draft, and listen to the answer. Tasks run on the PC under your own Codex account. The user interface is in Chinese.

[**Download the Windows x64 MSI**](https://github.com/cuipengdba/SuiXing-Codex/releases/download/v2.0.0/SuiXing-Codex-2.0.0-win-x64.msi) · [Release notes](https://github.com/cuipengdba/SuiXing-Codex/releases/tag/v2.0.0) · [Run from source](docs/SOURCE-EN.md) · [Roadmap](ROADMAP.md)

**v2.0.0 · Release highlights**

Open the mobile workspace from the chat title to review your project, drafts and tasks and jump to search, handoff, voice and file tools. [Mobile guide (Chinese)](docs/MOBILE.md)

[Capability matrix and validation (Chinese)](docs/COMPATIBILITY.md) · [Rollback package](https://github.com/cuipengdba/SuiXing-Codex/releases/tag/v1.9.0)

V2.0 passed [Safari on iPhone 14 Pro simulators (iOS 17.5 and 18.5)](https://github.com/cuipengdba/SuiXing-Codex/actions/runs/50976802404), [Android 15 emulator WebView](https://github.com/cuipengdba/SuiXing-Codex/actions/runs/50976807708), [Windows tests](https://github.com/cuipengdba/SuiXing-Codex/actions/runs/50977551525) and [installation, upgrade, manual rollback and uninstall](https://github.com/cuipengdba/SuiXing-Codex/actions/runs/50978097109). Mobile tests used synthetic data. Home Screen mode, audio interruptions and network changes still need physical device checks.

![Illustration of the desktop and mobile experience](docs/assets/overview-en.svg)

## Tap the conversation title to open the workspace

| Workspace and drafts | Handoff preview | Dark mode |
| :---: | :---: | :---: |
| ![Workspace](docs/assets/phone-v2-hub.png) | ![Handoff](docs/assets/phone-v2-export.png) | ![Dark mode](docs/assets/phone-v2-dark.png) |

Return to an unsent draft, search a conversation, read code or review tasks across authorized projects. The PC can restrict a phone to read-only access. A viewer can still copy, export and download authorized content.

## What carries over

| Continue a chat | Check the task queue | Verify a file |
| :---: | :---: | :---: |
| ![Conversation](docs/assets/phone-chat.png) | ![Queue](docs/assets/phone-queue.png) | ![File preview](docs/assets/phone-preview.png) |

Mobile-sized WebKit screenshots use synthetic data.

| Situation | What you can do |
| --- | --- |
| A desktop turn has finished | Open the original thread and continue in its working directory. |
| A job started in SuiXing-Codex is running | Send a follow-up, review approvals or stop that job independently. |
| The desktop app is still executing | Read saved progress. Handle the active turn and its approvals on the desktop, then refresh. |
| Another client has updated the conversation | Review the new messages and your preserved draft before submitting again. Avoid concurrent writes. |

## Quick start

1. Sign in to Codex with your ChatGPT account on a Windows x64 PC. API-key-only sign-in is unsupported. Verify the checksum of the unsigned MSI and install it for your Windows account.
2. Choose the projects and conversations to share on the local dashboard. Enable mobile access only after reviewing the privacy notice.
3. Scan the pairing QR code. Compare the four digits on both screens, choose the allowed projects and approve your own device. For an iPhone home-screen icon, add the plain URL first, then enter the pairing code inside the installed web app.
4. Keep the computer awake and online. Temporary tunnel URLs change after restarts and require pairing again.

The temporary endpoint uses Cloudflare. Browser speech recognition may use an external service. Keep sensitive information out of audio and public reports. The project is independent of OpenAI.

## Resources

[Project documentation](docs/QUICKSTART.md) · [Security](SECURITY.md) · [Contributing](CONTRIBUTING.md) · [Apache-2.0](LICENSE)
