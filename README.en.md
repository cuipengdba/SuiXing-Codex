# SuiXing-Codex（随行Codex）

**Language**　[简体中文](README.md) | [English](README.en.md)

[![Version v0.1.1](https://img.shields.io/badge/Version-v0.1.1-blue)](https://github.com/cuipengdba/SuiXing-Codex/releases/tag/v0.1.1)
[![Windows x64](https://img.shields.io/badge/Windows-x64-0078D4)](https://github.com/cuipengdba/SuiXing-Codex/releases/download/v0.1.1/SuiXing-Codex-0.1.1-win-x64.msi)
[![Apache-2.0](https://img.shields.io/badge/License-Apache--2.0-blue)](LICENSE)
[![Windows tests](https://github.com/cuipengdba/SuiXing-Codex/actions/workflows/test.yml/badge.svg)](https://github.com/cuipengdba/SuiXing-Codex/actions/workflows/test.yml)

**Continue a conversation from your PC on your phone.** Pick a completed desktop conversation, dictate a follow-up in Chinese, review the draft, and listen to the answer. Tasks run on the PC under your own Codex account. The user interface is in Chinese.

[**Download the Windows x64 MSI**](https://github.com/cuipengdba/SuiXing-Codex/releases/download/v0.1.1/SuiXing-Codex-0.1.1-win-x64.msi) · [Release notes](https://github.com/cuipengdba/SuiXing-Codex/releases/tag/v0.1.1) · [Run from source](docs/SOURCE-EN.md) · [Roadmap](ROADMAP.md)

**v0.1.1 · One installer, your existing Codex**

The Windows installer bundles a private Node.js runtime, app dependencies and cloudflared. It uses your existing desktop Codex client or compatible CLI. It does not install a second Codex, add executables to the system PATH or ship account information.

![Illustration of the desktop and mobile experience](docs/assets/overview-en.svg)

## What carries over

| Situation | What you can do |
| --- | --- |
| A desktop turn has finished | Open the original thread and continue in its working directory. |
| A job started in SuiXing-Codex is running | Send a follow-up, review approvals or stop that job independently. |
| The desktop app is still executing | Read saved progress. Handle the active turn and its approvals on the desktop, then refresh. |
| Another client has updated the conversation | Review the new messages and your preserved draft before submitting again. Avoid concurrent writes. |

## Quick start

1. Sign in to Codex with your ChatGPT account on a Windows x64 PC. API-key-only sign-in is unsupported. Verify the checksum of the unsigned MSI and install it for your Windows account.
2. Choose the projects and conversations to share on the local dashboard. Enable mobile access only after reviewing the privacy notice.
3. Scan the pairing QR code. Compare the four digits on both screens and approve your own device. For an iPhone home-screen icon, add the plain URL first, then enter the pairing code inside the installed web app.
4. Keep the computer awake and online. Temporary tunnel URLs change after restarts and require pairing again.

The temporary endpoint uses Cloudflare. Browser speech recognition may use an external service. Keep sensitive information out of audio and public reports. The project is independent of OpenAI.

## Resources

[Project documentation](docs/QUICKSTART.md) · [Security](SECURITY.md) · [Contributing](CONTRIBUTING.md) · [Apache-2.0](LICENSE)
