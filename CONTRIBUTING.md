# 参与随行Codex

## 如何复测移动端

在 GitHub Actions 中手动运行 [Android emulator](https://github.com/cuipengdba/SuiXing-Codex/actions/workflows/android.yml)。工作流从官方 SDK 加载 Android 15 镜像，生成一次性测试容器，在系统 WebView 中运行仓库内的手机页面。手机通过模拟器的回环转发访问合成数据，验证刷新恢复、模型选择、打开队列、通知默认关闭、发送响应丢失后的回执查询和下载校验。

在 GitHub Actions 中手动运行 [iPhone Simulator](https://github.com/cuipengdba/SuiXing-Codex/actions/workflows/ios.yml)，选择 `17.5`、`18.5` 或 `both`。工作流在 macOS 上用 Xcode 创建 iPhone 14 Pro 模拟器，在系统 Safari 打开手机页面。下载对应系统版本的测试附件，核对 `events.txt` 中的运行记录和 `safari.png` 中的最终界面。仅在看到 `IOS_TEST_PASS` 且任务成功时记为通过。

[Android](test/android) 和 [iPhone](test/ios) 测试使用本地模拟服务，不打包到正式应用。两者均不连接用户账户、真实 Codex 服务或外网隧道。请单独记录浏览器和主屏幕模式的结果，按 [兼容性清单](docs/COMPATIBILITY.md) 在真机复测语音、蓝牙和实际网络切换。

## Windows 本机测试

在 Windows x64 上使用 Node.js 22.14 或 24。开发和单测可以完全不连接真实账户、不启用临时隧道。

```powershell
npm.cmd ci --ignore-scripts
npm.cmd test
```

## 从哪一层开始

- `scripts/start.mjs` 发现本机客户端、启动后台进程并签发一次性电脑入口。启动器只打开本机管理页。
- `http-v2.mjs`、`pairing.mjs` 和 `network.mjs` 隔离管理与手机入口。不要建立任意 RPC 或命令转发接口。
- `bridge.mjs` 通过 stdio 与官方 app-server 通信。`catalog.mjs` 搜索当前账户的可访问线程并整理可见问答。`jobs-v2.mjs` 和 `task.mjs` 校验所见版本，管理审批、追加、取消和恢复。
- `workspaces.mjs` 负责授权、路径验证和文件流。任何新文件入口都应复用这里的检查。
- `admin-v2/` 是电脑管理页，`public-v2/` 是手机聊天页。语音接口封装于 `public-v2/voice.js`。目录中的 v2 是已有实现的模块名，与开源版本号独立。

## 提交前

1. 为新增行为和失败路径分别添加测试。语音修改要覆盖权限拒绝、晚到回调、切换会话和意外后台。续聊修改需覆盖同一 ID、状态冲突和连接中断。
2. 需要真实账户时，仅在独立的测试对话中使用合成内容。先让电脑记住随机词，再从另一客户端打开同一 ID，提问时不重复随机词。重新读取最初的对话，检查两轮均在同一目录、同一线程内。
3. 用手机测试时分别记录系统、浏览器或主屏幕模式、权限结果和失败提示。不要用模拟 API 测试代替真机报告。
4. 保持提交范围小，说明预期行为、测试方法和未验证部分。检查暂存文件，不得包含运行目录、个人信息、日志、原始对话、真实网址二维码、登录凭据或打包后的可执行文件。
