# SuiXing-Codex（随行Codex）

**Language**　[简体中文](README.md) | [English](README.en.md)

[![Version v4.14.0](https://img.shields.io/badge/Version-v4.14.0-blue)](https://github.com/cuipengdba/SuiXing-Codex/releases/tag/v4.14.0)
[![Windows x64](https://img.shields.io/badge/Windows-x64-0078D4)](https://github.com/cuipengdba/SuiXing-Codex/releases/download/v4.14.0/SuiXing-Codex-4.14.0-win-x64.msi)
[![Apache-2.0](https://img.shields.io/badge/License-Apache--2.0-blue)](LICENSE)
[![Windows tests](https://github.com/cuipengdba/SuiXing-Codex/actions/workflows/test.yml/badge.svg)](https://github.com/cuipengdba/SuiXing-Codex/actions/workflows/test.yml)

**Continue a conversation from your PC on your phone.** Pick a completed desktop conversation, dictate a follow-up in Chinese, review the draft, and listen to the answer. Tasks run on the PC under your own Codex account. The user interface is in Chinese.

[**Download the Windows x64 MSI**](https://github.com/cuipengdba/SuiXing-Codex/releases/download/v4.14.0/SuiXing-Codex-4.14.0-win-x64.msi) · [Release notes](https://github.com/cuipengdba/SuiXing-Codex/releases/tag/v4.14.0) · [Run from source](docs/SOURCE-EN.md) · [Roadmap](ROADMAP.md)

**v4.14.0 · Answer desktop questions from your phone**

Open the original conversation on an authorized phone. Tap the question card, choose options or type an answer, then confirm. The desktop receives your response in the same turn. These WebKit screenshots use sample data.

| New questions | Review and submit |
| :---: | :---: |
| ![Pending questions on mobile](docs/assets/phone-question-414.png) | ![Single choice, multiple choice and text](docs/assets/phone-reply-414.png) |

In the PC dashboard, install the optional PreToolUse hook under 手机答题 and review it in Codex Settings → Hooks. When you answer, the hook suppresses the duplicate prompt and returns your answers as tool feedback. The optional local `ask_phone` MCP tool supports multi-select. Only devices granted direct delivery and individual approvals can answer. Existing dialogs stay on the desktop. Keep sensitive information out of answers. Codex may retain them in history and diagnostic logs.

[Capability matrix and validation (Chinese)](docs/COMPATIBILITY.md) · [V4.13.0 rollback package](https://github.com/cuipengdba/SuiXing-Codex/releases/tag/v4.13.0)

![Illustration of the desktop and mobile experience](docs/assets/overview-en.svg)

## Review a desktop request on your phone

| Saved progress | One-time approval |
| :---: | :---: |
| ![Recent steps and elapsed time](docs/assets/handoff-progress.png) | ![Review the command and working directory](docs/assets/handoff-approval.png) |

These WebKit screenshots use a synthetic conversation. Grant approval access only to your own trusted phone. Keep the conversation open and review the whole operation. A history hint alone cannot authorize anything. [Setup and limitations in Chinese](docs/QUICKSTART.md#在手机审批电脑原会话)

## Continue away from the PC

| Reconnect and review | Wait for a turn | Open output files | Check this phone |
| :---: | :---: | :---: | :---: |
| ![Reconnect and review](docs/assets/handoff-recovery.png) | ![Wait for a turn](docs/assets/handoff-watch.png) | ![Open output files](docs/assets/handoff-cards.png) | ![Check this phone](docs/assets/handoff-check.png) |

WebKit screenshots use synthetic data. Check reminders in the app and review the conversation after reconnecting.

## Search, compare and give feedback

| Command center | Parallel runs | Annotated screenshots |
| :---: | :---: | :---: |
| ![Find a project](docs/assets/phone-v4-station.png) | ![Review both jobs before sending](docs/assets/phone-v4-parallel.png) | ![Add numbered markers](docs/assets/phone-v4-marks.png) |

Use `/go` to find chats, projects and actions. Search source with `/search`, quote a line range or collect review comments. To try two approaches, prepare separate project directories. Each task can incur its own usage. Use `/compare` to inspect both results. Check the version in the [PC dashboard](docs/assets/desktop-v4-admin.png) or in the phone workspace.

### Continue in the original conversation

1. **Choose access.** Enable desktop history for the project. When pairing a phone with write access, choose **可直发电脑原会话** (allow direct sending) or **仅普通发送** (regular sending only). For an existing device, copy your drafts before changing 已授权设备 → 项目权限.
2. **Confirm the follow-up.** Tap the send arrow or **发送到电脑原会话**. Direct sending requires a device grant and confirmation on the phone. If you cancel, you can tap **重试普通发送** once the desktop releases the conversation.
3. **Check delivery.** Wait for 已交桌面 (queued) to change to 桌面已收到 (found in the original conversation). Avoid sending the same message again. Wait for the reply before asking another question.

| Draft kept after cancellation | Waiting for the desktop | Two follow-ups in the same conversation |
| :---: | :---: | :---: |
| ![Draft and send options](docs/assets/phone-v424-offer.png) | ![Queued for desktop delivery](docs/assets/phone-v424-queued.png) | ![Both replies in the original conversation](docs/assets/phone-v424-again.png) |

These mobile-sized WebKit screenshots use synthetic conversations. Direct sending supports text and up to eight PNG, JPEG or WebP images (8 MiB total) and uses the desktop model, permissions and approvals. Desktop permissions may be broader. Grant access only to a trusted device. You cannot recall a submitted message from the phone. A sleeping PC, an unloaded session or a pending approval may delay the reply. [Setup and troubleshooting in Chinese](docs/QUICKSTART.md)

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
| The desktop still holds the conversation | After a turn ends, an authorized phone can confirm direct sending with the desktop model and permissions. |
| The desktop has released the conversation | Open the original thread and continue in its working directory. |
| A job started in SuiXing-Codex is running | Send a follow-up, review approvals or stop that job independently. |
| The desktop app is still executing | Read saved progress. Handle the active turn and its approvals on the desktop, then refresh. |
| Another client has updated the conversation | Review the new messages and your preserved draft before submitting again. Avoid concurrent writes. |

## Quick start

1. Sign in to Codex with your ChatGPT account on a Windows x64 PC. API-key-only sign-in is unsupported. Verify the [SHA-256 checksum](https://github.com/cuipengdba/SuiXing-Codex/releases/download/v4.14.0/SHA256SUMS.txt) of the unsigned MSI and install it for your Windows account.
2. Choose the projects and conversations to share on the local dashboard. Choose 开启临时访问并配对 and review the privacy notice. Keep the dashboard open. If verification succeeds within 15 minutes, a pairing code appears and stays valid for five minutes.
3. Scan the pairing QR code. Compare the four digits on both screens, select the projects and sending mode, then choose 保存授权. For an iPhone home-screen icon, add the plain URL first, then enter the pairing code inside the installed web app.
4. Keep the computer awake and online. Temporary tunnel URLs change after restarts and require pairing again.

The temporary endpoint uses Cloudflare. Browser speech recognition may use an external service. Keep sensitive information out of audio and public reports. The project is independent of OpenAI.

## Resources

[Project documentation](docs/QUICKSTART.md) · [Security](SECURITY.md) · [Contributing](CONTRIBUTING.md) · [Apache-2.0](LICENSE)
