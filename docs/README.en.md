# SuiXing-Codex

An independent mobile companion for your local Windows Codex client. Resume a completed conversation in its original thread, dictate a Chinese prompt, hear a reply, choose an available model and review tool approvals. Your PC runs the tasks.

Use Windows x64, Node.js 22.14+ and your own authenticated Codex desktop installation. Run `npm ci --ignore-scripts`, then `npm start`. The UI is in Chinese. By default the console is local only. Select the project directories you want to share on the PC. For an optional temporary HTTPS endpoint, run `npm run setup-tunnel`, then explicitly enable mobile access on the local admin page. Scan the pairing QR, compare the four digits and confirm on your PC.

Traffic to a temporary URL passes through Cloudflare. Browser speech recognition may involve an external provider. Only pair trusted devices. Let a desktop turn finish before resuming it from the phone. Separate processes do not share an atomic write lock.

[Chinese guide](../README.md) · [Security](../SECURITY.md) · [Roadmap](../ROADMAP.md) · [Apache-2.0](../LICENSE)
