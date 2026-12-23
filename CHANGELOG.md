# 版本记录

## V4.6.0 · 等本轮结束再追问

- 电脑正在回答时，在原会话打开「结束时提醒我」，先写下下一句。回到页面后核对新增的回答和自己的草稿，再决定是否发送。
- 提醒跟随会话，不会自动提交草稿、另建分支或代替桌面审批。页面关闭或系统挂起时不保证实时通知。

## V4.5.0 · 断线后回到原处

- 从后台切回或网络恢复时，先检查授权和会话，再继续编辑。手机会提示离线内容和电脑端的新消息。
- 在同一有效授权和标签页内恢复阅读位置和草稿。更换临时网址或重新授权后，请重新配对并核对项目。

## V4.4.0 · 追踪原会话回执

- 手机按消息显示原会话的投递进度和核对时间。消息排入电脑队列后，还能核对是否已出现在原会话中、是否开始回答。
- 服务重启后用必要的消息标识重新核对。暂时无法确认时保留「待核对」，请查看原会话，不要重复提交。

## V4.3.0 · 接续前先检查

- 配对后先看哪些项目已开放桌面对话。打开原会话即可查看直发权限、电脑队列支持情况、本轮状态和模型使用方式。
- 检查不会替你发测试消息。若显示「发送时核对」，请等本轮回答结束后发送，写入权仍以电脑端的实际响应为准。

## V4.2.4 · 在手机上接着电脑原会话追问

- 新配对的可操作设备选到已开放桌面对话的项目时，需明确选择「可直发电脑原会话」或「仅普通发送」。已配对设备可从「直发未开启 · 去设置」调整。
- 获准直发后，点发送箭头遇到电脑占用原会话，只有在确认普通发送尚未启动、原会话和草稿仍一致时，才会询问是否直发文字。确认后沿用桌面的模型、权限和审批设置。取消可继续编辑，或重试普通发送。
- 占用时未发送的文字只留在草稿中，原会话不会因此新增失败记录。任务正在执行、权限不符或回执不明时不会自动重发，也不会自动建分支。
- 临时访问更换网址后仍需重新配对。请在电脑核对双方数字后为自己的手机选择发送方式。

## V4.2.3 · 临时网址验证与自动出码

- Cloudflare 分配网址后先显示「待验证」。电脑通过新网址收到本机手机服务的验证响应后才显示「入口已验证」。
- 点「开启临时访问并配对」后保持控制台打开。15 分钟内验证通过会自动生成一次配对码，5 分钟有效期从出码时开始。也可手动生成。
- 电脑验证暂时失败会保留当前网址并重试，已配对手机可以继续使用。关闭访问、切换网址或手动出码后，不会再为原操作自动出码。

## V4.2.2 · 接续电脑会话时限定当前工作区

- 手机普通发送接续原会话时，明确指定当前项目目录，避免继承桌面额外的可写目录。继续核对返回的会话编号、目录、网络和审批限制。
- 对话仍由桌面占用或工作区检查失败时，保留未发草稿，按设备授权显示可用操作。不会自动重发、建分支或扩大权限。
- 配对时增加「允许发送到电脑原会话」说明，仍由本人决定是否开启。[验证范围](docs/COMPATIBILITY.md)

## V4.2.1 · 从配对卡片直接开启临时访问

安装版在仅本机模式下提供「开启临时访问并配对」。确认后，程序等待临时网址就绪并生成一次配对码。取消不会联网。已有配对码或待确认请求时不会覆盖。已暂停的固定网址仍从原入口恢复。

## V4.2.0 · 固定手机网址和登录自启

- 可选择自己的 HTTPS 反向代理或 Cloudflare 命名隧道。固定网址验证通过后，在常用浏览器或主屏幕图标中配对一次。同一台电脑上升级、重启或短暂断网后，保留有效配对和设备权限。
- 可选连续 30 天未使用时过期，或配对后 7 天到期。暂停和断网时也能撤销单台设备。后台轮询不延长授权。
- Windows 安装版可选择登录后自动启动。默认关闭，登录启动不会开启临时入口。[设置步骤](docs/QUICKSTART.md)

## V4.1.1 · 首次打开就能直发

桌面仍打开原会话时，已授权的手机可以直接点输入框上方的按钮，无需先尝试普通发送。重启后发现原记录有更新的已完成轮次时，清掉索引中的旧失败标记。 [下载安装包](https://github.com/cuipengdba/SuiXing-Codex/releases/tag/v4.1.1)

## V4.1.0 · 电脑原会话直发

- 桌面端仍持有写入权时，手机可以直接投递文字到同一条会话。原窗口保持打开，无需创建分支。
- 电脑上按设备单独授权，手机每次投递前确认。沿用桌面的模型、工具和审批。只读设备不开放。
- 区分进入原生队列、历史确认收到和回执待核对。遇到断网只查询回执，防止重复提交。首次送达后可以继续直发。
- [使用说明](docs/QUICKSTART.md) · [安装包](https://github.com/cuipengdba/SuiXing-Codex/releases/tag/v4.1.0)

## V4.0.0 · 自适应指挥台

在手机快速查找项目、对话和常用操作，宽屏可常驻项目与会话侧栏。 [使用说明](docs/MOBILE.md) · [发行包](https://github.com/cuipengdba/SuiXing-Codex/releases/tag/v4.0.0)

## V3.9.0 · 语音专注模式

用大按钮听写、检查草稿、发送和朗读最新回答，减少在小屏上来回翻找。 [使用说明](docs/MOBILE.md) · [发行包](https://github.com/cuipengdba/SuiXing-Codex/releases/tag/v3.9.0)

## V3.8.0 · 截图标注反馈

从手机选一张截图，在图上指出要改的位置并附说明。 [使用说明](docs/MOBILE.md) · [发行包](https://github.com/cuipengdba/SuiXing-Codex/releases/tag/v3.8.0)

## V3.7.0 · 双会话结果对比

选两条会话对照最新回答和文件改动，回到合适的会话继续。 [使用说明](docs/MOBILE.md) · [发行包](https://github.com/cuipengdba/SuiXing-Codex/releases/tag/v3.7.0)

## V3.6.0 · 双目录并行任务

把同一问题分别交给两个已授权目录中的 Codex，可分别选择模型。 [使用说明](docs/MOBILE.md) · [发行包](https://github.com/cuipengdba/SuiXing-Codex/releases/tag/v3.6.0)

## V3.5.0 · 批量代码审阅

跨文件积累带行号的意见，逐条复核后一起交给 Codex。 [使用说明](docs/MOBILE.md) · [发行包](https://github.com/cuipengdba/SuiXing-Codex/releases/tag/v3.5.0)

## V3.4.0 · 按行阅读和引用代码

从搜索结果跳到源文件，按行阅读并把选中片段引用到当前草稿。 [使用说明](docs/MOBILE.md) · [发行包](https://github.com/cuipengdba/SuiXing-Codex/releases/tag/v3.4.0)

## V3.3.0 · 项目全文搜索

在工作目录中跨文件搜索文件名和正文，点命中项打开文件。 [使用说明](docs/MOBILE.md) · [发行包](https://github.com/cuipengdba/SuiXing-Codex/releases/tag/v3.3.0)

## V3.2.0 · 任务时间线

电脑控制台左上角和手机工作台显示正在运行的版本。

按发生顺序查看任务步骤、工具状态及等待确认的过程，结束后仍能回看。 [使用说明](docs/MOBILE.md) · [发行包](https://github.com/cuipengdba/SuiXing-Codex/releases/tag/v3.2.0)

## V3.1.0 · 待办收件箱

修复手机向已结束的电脑会话发送时，原线程仍被占用却丢失草稿的问题。

在一个列表中找到等待审批、需要回答、执行失败和刚结束的任务。 [使用说明](docs/MOBILE.md) · [发行包](https://github.com/cuipengdba/SuiXing-Codex/releases/tag/v3.1.0)

## V3.0.0 · 项目工作台

按项目进入最近对话、桌面记录和任务，查看项目偏好并在指定项目新建对话。 [使用说明](docs/MOBILE.md) · [发行包](https://github.com/cuipengdba/SuiXing-Codex/releases/tag/v3.0.0)

## V2.9.0 · 多会话切换

在最近打开的会话间切换，固定常用标签，查看未发送草稿和运行状态。 [使用说明](docs/MOBILE.md) · [发行包](https://github.com/cuipengdba/SuiXing-Codex/releases/tag/v2.9.0)

## V2.8.0 · 对话分支

在新的 Codex 线程里探索另一种解法，保留原对话和工作目录。 [使用说明](docs/MOBILE.md) · [发行包](https://github.com/cuipengdba/SuiXing-Codex/releases/tag/v2.8.0)

## V2.7.0 · 项目模型偏好

为不同项目分别记住新对话使用的模型和推理强度，显示当前生效的选择。 [使用说明](docs/MOBILE.md) · [发行包](https://github.com/cuipengdba/SuiXing-Codex/releases/tag/v2.7.0)

## V2.6.0 · 用 @ 引用文件

在输入时查找工作目录中的电脑文件，添加到当前任务。 [使用说明](docs/MOBILE.md) · [发行包](https://github.com/cuipengdba/SuiXing-Codex/releases/tag/v2.6.0)

## V2.5.0 · 逐行代码审阅

查看文件变更行号和增删统计，跳到改动位置，把带位置的意见写入草稿。 [使用说明](docs/MOBILE.md) · [发行包](https://github.com/cuipengdba/SuiXing-Codex/releases/tag/v2.5.0)

## V2.4.0 · 任务中的追问

处理 Codex 在任务中发来的结构化问题，支持选择和补充回答。 [使用说明](docs/MOBILE.md) · [发行包](https://github.com/cuipengdba/SuiXing-Codex/releases/tag/v2.4.0)

## V2.3.0 · 任务计划与上下文

显示随行任务的步骤进度、工具活动和可用的上下文用量。 [使用说明](docs/MOBILE.md) · [发行包](https://github.com/cuipengdba/SuiXing-Codex/releases/tag/v2.3.0)

## V2.2.0 · 长指令编辑与复用

放大草稿编辑区，查看字符数、插入代码块和清单。此前的提问可以再次载入编辑。 [使用说明](docs/MOBILE.md) · [发行包](https://github.com/cuipengdba/SuiXing-Codex/releases/tag/v2.2.0)

## V2.1.0 · 斜杠快捷命令

在输入框输入 / 查找模型、文件、任务、对话和偏好设置，用键盘或手指进入相应功能。 [使用说明](docs/MOBILE.md) · [发行包](https://github.com/cuipengdba/SuiXing-Codex/releases/tag/v2.1.0)

## V2.0.0 · 手机工作台

点顶部标题打开工作台，查看当前项目、会话状态和草稿，直接进入查找、交接、任务总览和常用工具。 [使用说明](docs/MOBILE.md) · [发行包](https://github.com/cuipengdba/SuiXing-Codex/releases/tag/v2.0.0)

## V1.9.0 · 手机阅读偏好

按需选择浅色、深色或跟随系统，调整消息字号和行距，实时预览阅读效果。 [使用说明](docs/MOBILE.md) · [发行包](https://github.com/cuipengdba/SuiXing-Codex/releases/tag/v1.9.0)

## V1.8.0 · 设备只读权限

电脑可为配对设备指定只读访问，保留授权范围内的浏览与下载，限制操作任务和上传。 [使用说明](docs/MOBILE.md) · [发行包](https://github.com/cuipengdba/SuiXing-Codex/releases/tag/v1.8.0)

## V1.7.0 · 跨项目任务总览

按项目和状态查看需要确认、执行中、等待交付和失败的任务，点选任务回到原对话或队列。 [使用说明](docs/MOBILE.md) · [发行包](https://github.com/cuipengdba/SuiXing-Codex/releases/tag/v1.7.0)

## V1.6.0 · 交接摘要与对话导出

用最近的提问、回答和进度生成交接摘要，按需导出已载入的问答。 [使用说明](docs/MOBILE.md) · [发行包](https://github.com/cuipengdba/SuiXing-Codex/releases/tag/v1.6.0)

## V1.5.0 · 电脑文件筛选

在当前目录已载入的文件里按名称搜索、按类型筛选、按大小或名称排序。 [使用说明](docs/MOBILE.md) · [发行包](https://github.com/cuipengdba/SuiXing-Codex/releases/tag/v1.5.0)

## V1.4.0 · 长回答分段朗读

查看正在朗读的文字，跳到上一段、下一段或指定段落，暂停后可以继续。 [使用说明](docs/MOBILE.md) · [发行包](https://github.com/cuipengdba/SuiXing-Codex/releases/tag/v1.4.0)

## V1.3.0 · 引用追问与常用指令

把回答的节选引用到草稿，选择常用指令，也可以把自己的草稿存为当前标签页的模板。 [使用说明](docs/MOBILE.md) · [发行包](https://github.com/cuipengdba/SuiXing-Codex/releases/tag/v1.3.0)

## V1.2.0 · 对话内查找

在当前已载入的对话里按关键字定位问答，快速跳到之前的提问。 [使用说明](docs/MOBILE.md) · [发行包](https://github.com/cuipengdba/SuiXing-Codex/releases/tag/v1.2.0)

## V1.1.0 · 代码阅读与复制

识别回答中的代码围栏和语言，逐块复制。保留整条回答的原文复制和朗读。 [使用说明](docs/MOBILE.md) · [发行包](https://github.com/cuipengdba/SuiXing-Codex/releases/tag/v1.1.0)

## V1.0.0 · 随行Codex 稳定版

本版汇总从 V0.2 到 V0.9 的升级。新增 [功能对照和测试范围](docs/COMPATIBILITY.md)、手机界面截图、Android 系统模拟器测试和 Windows 安装生命周期验证。桌面仍在执行的任务只能查看已保存进度。独立桌面进程不交出当前审批权。

升级前请备份项目设置与对话索引，保存草稿，等任务结束后点「停止服务」。安装后核对项目并重新配对。社区 MSI 未签名。需回退时可使用 [V0.9.0](https://github.com/cuipengdba/SuiXing-Codex/releases/tag/v0.9.0)。

实体 iPhone Safari、主屏幕运行和 Android 真机上的语音、蓝牙、拍摄与移动网络切换仍需复测。安装失败时的自动事务回滚未做故障注入验证。

## V0.9.0 · 安装与升级验证

自动构建 Windows 安装包，检查依赖与完整性，提供升级、诊断和回退指南。

## V0.8.0 · 连接与设备管理

为每台设备选择可访问的项目，在电脑查看连接记录。可使用现有私有 HTTPS 反向代理。

## V0.7.0 · 项目与多任务

按项目查找、收藏和重命名对话，使用可暂停的任务队列，留意并行任务的文件冲突。

## V0.6.0 · 附件预览与传输校验

发送前确认附件和存放位置，查看上传进度，失败可单独重试。查看文件摘要并在保存前校验内容。

## V0.5.0 · 改动审阅与审批

在手机上按文件查看变更，审批前核对命令、工作目录和影响范围。

## V0.4.0 · 桌面任务交接

查看当前任务的控制权。桌面仍在处理时可以准备草稿，等结束后核对最新内容再发送。

## V0.3.0 · 语音连续使用

支持按住说话、朗读进度与语音偏好。可选择自动朗读，默认关闭。

## V0.2.0 · 切换设备时保住进度

切换网络或刷新页面后，在原浏览器标签页恢复草稿。每次发送都能查询回执，遇到断线先核对是否提交，避免重复执行。

## V0.1.1 · Windows 一键安装

- 提供面向当前 Windows 用户的 MSI，内置独立的 Node.js、应用依赖和 cloudflared。
- 优先使用电脑上已经登录的 Codex 桌面版，其次查找本机兼容 CLI。不会安装另一份 Codex 或修改系统 PATH。
- 区分安装版与源码版的管理页引导，统一中英文项目首页和下载入口。

## V0.1.0 · 首次公开版本

- 电脑端勾选本机项目，手机浏览已授权的历史并接续原对话。
- 中文语音输入写入可编辑草稿。回答支持分段朗读、暂停、继续、停止与五档语速。
- 根据当前账户读取模型和推理强度。支持 3 个并行任务、追加指令、审批和单独停止。
- 支持文件上传下载、拍照附件、主屏幕入口、临时 HTTPS 连接和设备撤销。
- 增加对话版本校验、账户一致性检查与断线后的历史重载。

桌面进程正在执行的任务无法直接转交手机审批。真机语音兼容性仍需分别验证。后续计划见[版本路线图](ROADMAP.md)。
