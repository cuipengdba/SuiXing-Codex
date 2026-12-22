# SuiXing-Codex（随行Codex）

**Language**　[简体中文](README.md) | [English](README.en.md)

[![Version v4.1.1](https://img.shields.io/badge/Version-v4.1.1-blue)](https://github.com/cuipengdba/SuiXing-Codex/releases/tag/v4.1.1)
[![Windows x64](https://img.shields.io/badge/Windows-x64-0078D4)](https://github.com/cuipengdba/SuiXing-Codex/releases/download/v4.1.1/SuiXing-Codex-4.1.1-win-x64.msi)
[![Apache-2.0](https://img.shields.io/badge/License-Apache--2.0-blue)](LICENSE)
[![Windows tests](https://github.com/cuipengdba/SuiXing-Codex/actions/workflows/test.yml/badge.svg)](https://github.com/cuipengdba/SuiXing-Codex/actions/workflows/test.yml)

**Continue a conversation from your PC on your phone.** Pick a completed desktop conversation, dictate a follow-up in Chinese, review the draft, and listen to the answer. Tasks run on the PC under your own Codex account. The user interface is in Chinese.

[**Download the Windows x64 MSI**](https://github.com/cuipengdba/SuiXing-Codex/releases/download/v4.1.1/SuiXing-Codex-4.1.1-win-x64.msi) · [Release notes](https://github.com/cuipengdba/SuiXing-Codex/releases/tag/v4.1.1) · [Run from source](docs/SOURCE-EN.md) · [Roadmap](ROADMAP.md)

**v4.2.0 · Reuse your phone shortcut**

With your own HTTPS proxy or named Cloudflare tunnel, pair once in your usual browser or home screen app. The same approved device can reconnect after a service restart or in-place upgrade. Choose 30 days of inactivity or a fixed seven-day limit. The Windows installer also supports opt-in launch at sign-in. Temporary links still change. [Setup guide in Chinese](docs/QUICKSTART.md)

**v4.1.1 · Release highlights**

Send a follow-up directly to the original desktop conversation while the PC keeps it open. [Mobile guide (Chinese)](docs/MOBILE.md)

[Capability matrix and validation (Chinese)](docs/COMPATIBILITY.md) · [Rollback package](https://github.com/cuipengdba/SuiXing-Codex/releases/tag/v4.1.0)

V4.1 passed two consecutive follow-ups on the same thread in an isolated test using local Codex and synthetic responses. Physical phone testing remains outstanding.

![Illustration of the desktop and mobile experience](docs/assets/overview-en.svg)

## Search, compare and give feedback

| Command center | Parallel runs | Annotated screenshots |
| :---: | :---: | :---: |
| ![Find a project](docs/assets/phone-v4-station.png) | ![Review both jobs before sending](docs/assets/phone-v4-parallel.png) | ![Add numbered markers](docs/assets/phone-v4-marks.png) |

Use `/go` to find chats, projects and actions. Search source with `/search`, quote a line range or collect review comments. To try two approaches, prepare separate project directories. Each task can incur its own usage. Use `/compare` to inspect both results. Check the version in the [PC dashboard](docs/assets/desktop-v4-admin.png) or in the phone workspace.

### Continue while the desktop keeps the original conversation open

On your PC, enable desktop history for the project and separately grant **允许发送到电脑原会话** to your own trusted, writable phone. With the conversation still open on the desktop, tap **发送到电脑原会话** above the phone composer. Check the confirmation before submitting. The desktop can then consume the follow-up on the same thread. After a reply, use the same button again.

The [queued state](docs/assets/phone-v41-queued.png) is distinct from [confirmed receipt in history](docs/assets/phone-v41-again.png). Wait for the PC to consume the message before sending another. The desktop session supplies the model, permissions and approvals, which may grant more access than a regular mobile task. Text only. The phone cannot recall submitted messages. An unloaded session may wait until the desktop loads it again. [Mobile guide (Chinese)](docs/MOBILE.md)

## Pick up a project on your phone

| Project workspace | Slash commands | Expanded editor |
| :---: | :---: | :---: |
| ![Recent chats and tasks](docs/assets/phone-v3-projects.png) | ![Command search](docs/assets/phone-v3-commands.png) | ![Edit a checklist](docs/assets/phone-v3-editor.png) |

Use `/projects` to find a desktop conversation, `@` to attach a file and `/tabs` to switch chats. Follow reported plan steps, answer task questions and add line-specific feedback to a draft. Forked conversations share the same project files.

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
| The desktop has released the writer | Open the original thread and continue in its working directory. |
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
