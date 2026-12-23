# 随行Codex · V4.2

## V4.2.1 至 V4.2.4 · 临时访问与原会话接续

- [V4.2.4](https://github.com/cuipengdba/SuiXing-Codex/releases/tag/v4.2.4) 配对时明确选择发送方式。电脑仍占用原会话时，已授权的手机可点发送箭头确认直发，取消后保留草稿。
- [V4.2.3](https://github.com/cuipengdba/SuiXing-Codex/releases/tag/v4.2.3) 通过临时网址验证本机配对服务，等待网址生效后再自动出码。
- [V4.2.2](https://github.com/cuipengdba/SuiXing-Codex/releases/tag/v4.2.2) 接续时限定当前工作区，发送受阻时保留草稿并说明如何开启直发。
- [V4.2.1](https://github.com/cuipengdba/SuiXing-Codex/releases/tag/v4.2.1) 在电脑配对卡片提供「开启临时访问并配对」。

## V4.2.0 · 从常用图标回到电脑

支持固定手机网址、按设备保存和撤销授权、断网后重新验证、Windows 登录自启。旧的临时域名无法保留。首次使用固定入口时，请按[设置步骤](docs/QUICKSTART.md)重新配对一次。

## V4.1 · 电脑原会话直发

[电脑原会话直发](https://github.com/cuipengdba/SuiXing-Codex/releases/tag/v4.1.1) 解决桌面端答完后仍占用原会话的问题。手机经单独授权后可以给同一条记录投递文字消息。原窗口一直打开，测试中两次追问都留在同一会话。详见[使用说明](docs/QUICKSTART.md)和[验证范围](docs/COMPATIBILITY.md)。

# 随行Codex · V3.0 到 V4.0

这一阶段围绕离开电脑后怎样继续做开发。先把需要人处理的任务提出来，再从源码、差异和截图补齐上下文，最后把并行方案放在同一处比较。

| 版本 | 主要功能 | 验收重点 |
| --- | --- | --- |
| [V3.1 · 待办收件箱](https://github.com/cuipengdba/SuiXing-Codex/releases/tag/v3.1.0) | 修复电脑持有原对话写入权时的错误提示和草稿丢失，支持携带历史进入分支。在一个列表中找到等待审批、需要回答、执行失败和刚结束的任务。 | 只向可回答的设备标记追问。按项目筛选并记录本标签页已读状态。 |
| [V3.2 · 任务时间线](https://github.com/cuipengdba/SuiXing-Codex/releases/tag/v3.2.0) | 在电脑控制台品牌旁和手机工作台显示正在运行的版本号。按发生顺序查看任务步骤、工具状态及等待确认的过程，结束后仍能回看。 | 只保留本次服务中的有限事件摘要，不记录命令正文或原始输出。 |
| [V3.3 · 项目全文搜索](https://github.com/cuipengdba/SuiXing-Codex/releases/tag/v3.3.0) | 在工作目录中跨文件搜索文件名和正文，点命中项打开文件。 | 限制搜索规模，沿用授权与文件检查，显示截断提示。 |
| [V3.4 · 按行阅读和引用代码](https://github.com/cuipengdba/SuiXing-Codex/releases/tag/v3.4.0) | 从搜索结果跳到源文件，按行阅读并把选中片段引用到当前草稿。 | 引用时核对原对话、目录和权限，不改电脑文件。 |
| [V3.5 · 批量代码审阅](https://github.com/cuipengdba/SuiXing-Codex/releases/tag/v3.5.0) | 跨文件积累带行号的意见，逐条复核后一起交给 Codex。 | 按会话隔离，审阅意见只写入草稿，不会批准命令。 |
| [V3.6 · 双目录并行任务](https://github.com/cuipengdba/SuiXing-Codex/releases/tag/v3.6.0) | 把同一问题分别交给两个已授权目录中的 Codex，可分别选择模型。 | 明确核对两次任务和各自的回执，拒绝相同及嵌套目录。 |
| [V3.7 · 双会话结果对比](https://github.com/cuipengdba/SuiXing-Codex/releases/tag/v3.7.0) | 选两条会话对照最新回答和文件改动，回到合适的会话继续。 | 支持单侧失败和切换。跨项目不自动传递内容。 |
| [V3.8 · 截图标注反馈](https://github.com/cuipengdba/SuiXing-Codex/releases/tag/v3.8.0) | 从手机选一张截图，在图上指出要改的位置并附说明。 | 本地预览与撤销，确认后添加副本，保留原图和未发文字。 |
| [V3.9 · 语音专注模式](https://github.com/cuipengdba/SuiXing-Codex/releases/tag/v3.9.0) | 用大按钮听写、检查草稿、发送和朗读最新回答，减少在小屏上来回翻找。 | 听写与发送分开，关闭、切换对话和撤权时停止语音。 |
| [V4.0 · 自适应指挥台](https://github.com/cuipengdba/SuiXing-Codex/releases/tag/v4.0.0) | 在手机快速查找项目、对话和常用操作，宽屏可常驻项目与会话侧栏。 | 同一套授权与草稿，小屏单手访问，宽屏边看任务边切换。 |

这十个版本均已发布。点击版本名可下载对应的安装包和校验文件。V3.0 可以直接升级到 V4.0，重启后请重新配对。

参考 [Paseo](https://github.com/getpaseo/paseo) 的跨设备编排与语音交互、[Orca](https://github.com/saiichi/orca) 的并行工作区、审阅和可视反馈。随行Codex 继续使用电脑上已登录的 Codex。双任务需要事先准备两个不同目录，可以使用已有 Git 工作树。不会自动克隆、合并或推送代码。任务可能分别消耗额度。

[手机操作指南](docs/MOBILE.md) · [发布与回退](https://github.com/cuipengdba/SuiXing-Codex/releases) · [验证记录](docs/COMPATIBILITY.md)

# 随行Codex · V2.0 到 V3.0

这一阶段以手机接续电脑工作为主。先缩短输入和切换成本，再让任务进度、问题和代码审阅可以在小屏上处理，最后把相关会话放回各自的项目。

| 版本 | 主要功能 | 验收重点 |
| --- | --- | --- |
| [V2.1 · 斜杠快捷命令](https://github.com/cuipengdba/SuiXing-Codex/releases/tag/v2.1.0) | 在输入框输入 / 查找模型、文件、任务、对话和偏好设置，用键盘或手指进入相应功能。 | 命令只打开界面，输入命令和取消时不执行任务。 |
| [V2.2 · 长指令编辑与复用](https://github.com/cuipengdba/SuiXing-Codex/releases/tag/v2.2.0) | 放大草稿编辑区，查看字符数、插入代码块和清单。此前的提问可以再次载入编辑。 | 保留原始消息，显式应用后才更新草稿。切换或撤权清空编辑副本。 |
| [V2.3 · 任务计划与上下文](https://github.com/cuipengdba/SuiXing-Codex/releases/tag/v2.3.0) | 显示随行任务的步骤进度、工具活动和可用的上下文用量。 | 只展示服务实际收到的事件，区分未上报和零用量。 |
| [V2.4 · 任务中的追问](https://github.com/cuipengdba/SuiXing-Codex/releases/tag/v2.4.0) | 处理 Codex 在任务中发来的结构化问题，支持选择和补充回答。 | 只允许发起设备或本机回答当前问题。过期、撤权和重复提交会被拒绝。 |
| [V2.5 · 逐行代码审阅](https://github.com/cuipengdba/SuiXing-Codex/releases/tag/v2.5.0) | 查看文件变更行号和增删统计，跳到改动位置，把带位置的意见写入草稿。 | 审阅意见不自动发送，也不代表同意修改。 |
| [V2.6 · 用 @ 引用文件](https://github.com/cuipengdba/SuiXing-Codex/releases/tag/v2.6.0) | 在输入时查找工作目录中的电脑文件，添加到当前任务。 | 确认项目、目录、附件限制和设备权限，不跨目录引用。 |
| [V2.7 · 项目模型偏好](https://github.com/cuipengdba/SuiXing-Codex/releases/tag/v2.7.0) | 为不同项目分别记住新对话使用的模型和推理强度，显示当前生效的选择。 | 保留原对话设置。不可用的模型不自动用于新任务。 |
| [V2.8 · 对话分支](https://github.com/cuipengdba/SuiXing-Codex/releases/tag/v2.8.0) | 在新的 Codex 线程里探索另一种解法，保留原对话和工作目录。 | 任务占用、状态过期或权限不符时拦截。不替用户发送第一条消息。 |
| [V2.9 · 多会话切换](https://github.com/cuipengdba/SuiXing-Codex/releases/tag/v2.9.0) | 在最近打开的会话间切换，固定常用标签，查看未发送草稿和运行状态。 | 按授权范围恢复标签，关闭标签不会删除原对话或终止任务。 |
| [V3.0 · 项目工作台](https://github.com/cuipengdba/SuiXing-Codex/releases/tag/v3.0.0) | 按项目进入最近对话、桌面记录和任务，查看项目偏好并在指定项目新建对话。 | 项目和任务随授权更新，跨项目新建时保护已有草稿。 |

这十个版本均已发布。点版本名下载对应的安装包和校验文件。V2.0 可以直接升级到 V3.0，重启后请重新配对。

任务计划、用量、追问和分支取决于本机 [Codex App Server](https://learn.chatgpt.com/docs/app-server) 支持的接口。不会接管独立桌面进程的在途任务，也不会替用户批准命令、发送草稿或扩大工作目录。对话分支共用工作目录，修改文件时仍需协调。

[手机操作指南](docs/MOBILE.md) · [下载与回退](https://github.com/cuipengdba/SuiXing-Codex/releases) · [兼容性](docs/COMPATIBILITY.md)

---

# 随行Codex · V1.0 到 V2.0

从电脑切换到手机后，能迅速读懂上次对话，找到关键代码，准备下一条指令，跟进多个项目，再把工作带回电脑。优先沿用现有项目、线程和访问控制。

| 版本 | 目标 | 验收重点 |
| --- | --- | --- |
| [V1.1 · 代码阅读与复制](https://github.com/cuipengdba/SuiXing-Codex/releases/tag/v1.1.0) | 识别回答中的代码围栏和语言，逐块复制。保留整条回答的原文复制和朗读。 | 格式化代码可独立复制，HTML 示例按文本呈现。 |
| [V1.2 · 对话内查找](https://github.com/cuipengdba/SuiXing-Codex/releases/tag/v1.2.0) | 在当前已载入的对话里按关键字定位问答，快速跳到之前的提问。 | 可前后跳转。切换对话后不沿用上一条的查找结果。 |
| [V1.3 · 引用追问与常用指令](https://github.com/cuipengdba/SuiXing-Codex/releases/tag/v1.3.0) | 把回答的节选引用到草稿，选择常用指令，也可以把自己的草稿存为当前标签页的模板。 | 引用和模板不覆盖已有草稿，不会自动发送。变更授权后清理模板。 |
| [V1.4 · 长回答分段朗读](https://github.com/cuipengdba/SuiXing-Codex/releases/tag/v1.4.0) | 查看正在朗读的文字，跳到上一段、下一段或指定段落，暂停后可以继续。 | 朗读中切换对话后，旧回调不能启动下一段。 |
| [V1.5 · 电脑文件筛选](https://github.com/cuipengdba/SuiXing-Codex/releases/tag/v1.5.0) | 在当前目录已载入的文件里按名称搜索、按类型筛选、按大小或名称排序。 | 继续加载后沿用筛选，切换目录后重置，不改变已选附件。 |
| [V1.6 · 交接摘要与对话导出](https://github.com/cuipengdba/SuiXing-Codex/releases/tag/v1.6.0) | 用最近的提问、回答和进度生成交接摘要，按需导出已载入的问答。 | 导出前可预览，默认不含路径元数据、审批记录、附件和草稿。 |
| [V1.7 · 跨项目任务总览](https://github.com/cuipengdba/SuiXing-Codex/releases/tag/v1.7.0) | 按项目和状态查看需要确认、执行中、等待交付和失败的任务，点选任务回到原对话或队列。 | 列表随状态刷新，仅展示当前设备已获授权的项目。 |
| [V1.8 · 设备只读权限](https://github.com/cuipengdba/SuiXing-Codex/releases/tag/v1.8.0) | 电脑可为配对设备指定只读访问，保留授权范围内的浏览与下载，限制操作任务和上传。 | 服务端校验权限。切换模式后不能沿用旧页面发出写请求。 |
| [V1.9 · 手机阅读偏好](https://github.com/cuipengdba/SuiXing-Codex/releases/tag/v1.9.0) | 按需选择浅色、深色或跟随系统，调整消息字号和行距，实时预览阅读效果。 | 无需刷新即可切换，重新打开后保留设置，写入浏览器失败时仍可使用。 |
| [V2.0 · 手机工作台](https://github.com/cuipengdba/SuiXing-Codex/releases/tag/v2.0.0) | 点顶部标题打开工作台，查看当前项目、会话状态和草稿，直接进入查找、交接、任务总览和常用工具。 | 工作台根据当前会话和权限提供入口。切换会话、退出和撤权后不残留旧内容。 |

十个版本均已发布。点击版本名查看对应的 Windows x64 安装包和校验文件。可从 V1.0 直接升级到 V2.0，无需依次安装。手机测试使用合成会话和文件，详见[验证记录](docs/COMPATIBILITY.md)。

手机不会接管独立桌面进程的在途审批。发送、排队和授权需要用户明确操作。分享或导出之前，请核对所选内容中的项目、路径和敏感信息。

[新版操作指南](docs/MOBILE.md) · [历次变更](CHANGELOG.md) · [验证记录](docs/COMPATIBILITY.md)

---

# 随行Codex · V0.1 到 V1.0

在电脑上启动一项工作，离开工位后在手机上继续，回到电脑能找到**同一条对话、同一批文件和最新决定**。

## V1.0 发布范围

V0.2 至 V1.0 已按下列顺序实现并提供对应的 Windows 安装包。各节保留最初的验收目标。完整的 iPhone Safari、主屏幕和 Android 真机回归留作发布后跟进，尤其是语音中断、HEIC 及系统后台限制。[已验证项目与待复测清单](docs/COMPATIBILITY.md) · [全部发行包](https://github.com/cuipengdba/SuiXing-Codex/releases)

## 先说清楚「继续」的三种状态

| 场景 | V0.1 结果 | 后续重点 |
| --- | --- | --- |
| 电脑这一轮已经结束 | 手机从本机 Codex 读原线程，在原目录续聊 | V0.2 防重发与草稿恢复 |
| 任务由随行Codex发起，仍在执行 | 手机可追加指令、停止并处理本次审批 | V0.5 更清晰的变更审阅 |
| 任务由桌面应用发起，尚未结束 | 显示已保存记录，检测到占用或无法确认结束时禁发 | V0.4 验证官方接口是否提供安全交接 |

## 版本计划

### V0.1 · 手机接续与中文语音

在手机上打开本机已完成的会话，语音输入到草稿，发送后朗读回答。

首版支持原线程恢复、模型与推理强度、三任务并行、附件和人工审批。语音依赖浏览器和系统。

**验收**　独立连接读回同一线程的新消息。草稿可取消、修改，过期会话拒绝发送。

[查看 V0.1 里程碑](https://github.com/cuipengdba/SuiXing-Codex/milestone/1)

### V0.2 · 切换设备时保住进度

电脑做一半，手机能看懂进度、最后结果和下一步。

给每次发送分配请求 ID，记录回执和最近同步时间。试验 Codex 官方可用的运行状态订阅，在协议不支持时显示最后已保存的步骤。

**验收**　切换网络、刷新页面、电脑休眠恢复后，草稿仍在，已提交的指令不重复执行。

[查看 V0.2 里程碑](https://github.com/cuipengdba/SuiXing-Codex/milestone/2)

### V0.3 · 语音连续使用

单手说、听、打断，再追问上一句。

加入按住说话、可选自动朗读、语音和语速偏好、长回答进度、耳机中断处理。默认关闭自动朗读，优先系统本地语音。

**验收**　iPhone Safari、主屏幕模式和 Android 各跑通一组用例，来电或切后台后能恢复，识别失败不误发。

[查看 V0.3 里程碑](https://github.com/cuipengdba/SuiXing-Codex/milestone/3)

### V0.4 · 桌面任务交接

在手机上看到运行中的任务，明确哪台设备可以继续操作。

先验证共享后端的任务归属、控制权和事件顺序。若不可接管，提供等待完成后接续的草稿，不自动抢占或审批。

**验收**　在官方接口允许时完成电脑发起、手机追加、电脑读回。没有控制权时只能查看，不冒充接管。

[查看 V0.4 里程碑](https://github.com/cuipengdba/SuiXing-Codex/milestone/4)

### V0.5 · 代码审阅与操作审批

用手机逐文件看改动，再决定允许还是拒绝。

展示 diff、命令目录、风险说明和失败原因。长文件按需加载，拒绝和取消都有明确反馈。

**验收**　同一变更能对照前后内容，过期、重复及跨任务的批准均被拒绝。

[查看 V0.5 里程碑](https://github.com/cuipengdba/SuiXing-Codex/milestone/5)

### V0.6 · 文件与多模态

从拍照、选文档到取回成果都能在手机完成。

增加安全预览、缩略图、批量传输进度、上传前确认与文件保留策略。优先支持照片、PDF 和办公文档。

**验收**　多文件上传、HEIC 兼容处理、失败重试和下载校验均在真机测试。撤销授权后立刻停止传输。

[查看 V0.6 里程碑](https://github.com/cuipengdba/SuiXing-Codex/milestone/6)

### V0.7 · 项目与多任务

同时推进多个项目，能找到上次停下的位置。

加入项目筛选、收藏、对话重命名、任务队列和同文件写入冲突提示。一次只让明确选中的任务收到指令。

**验收**　跨项目搜索和置顶不泄露未授权内容。队列可暂停和恢复，同文件冲突可见。

[查看 V0.7 里程碑](https://github.com/cuipengdba/SuiXing-Codex/milestone/7)

### V0.8 · 稳定连接与设备管理

在可信网络和外出场景之间切换，减少重配次数。

引入自有域名或私网连接选项，设计按设备和目录授权、登录审计与可选完成通知。通知默认不含对话正文。

**验收**　固定域名或私有网络方案通过连接恢复测试，丢失设备可独立撤销，离线不会误报在线。

[查看 V0.8 里程碑](https://github.com/cuipengdba/SuiXing-Codex/milestone/8)

### V0.9 · 安装、迁移与发布候选

新用户能安装，老用户能安全升级或退回。

V0.1.1 已提供首个 Windows 安装包。本阶段将构建、校验值和依赖清单自动化，并完善签名、兼容性与安全审查、故障诊断和升级文档。

**验收**　在干净的 Windows 机器完成安装、升级、故障回滚、卸载。迁移对话索引与目录授权，不迁移登录凭据和设备令牌。

[查看 V0.9 里程碑](https://github.com/cuipengdba/SuiXing-Codex/milestone/9)

### V1.0 · 稳定版与能力对照

明确哪些桌面操作已能在手机独立完成，哪些仍要回到电脑。

公开功能对照表、可复现安装步骤、版本兼容策略与安全响应流程。未获官方接口支持的能力标为受限。

**验收**　发布 Windows、Codex、iOS、Android 兼容矩阵。核心流程通过真机回归，阻断性缺陷清零，提供回滚包。

[查看 V1.0 里程碑](https://github.com/cuipengdba/SuiXing-Codex/milestone/10)

## 每个版本都要守住的边界

- 不向未配对或已撤销的设备暴露项目、消息或文件。测试使用合成资料。
- 不自动接受模型提出的权限请求。继续原会话时保留原线程和目录，出现冲突先让用户查看新进展。
- 语音必须由用户发起。为权限被拒、识别不可用及网络中断保留文字路径。
- 自动化、独立客户端、真机的验证结果分别记录。版本顺序代表优先级，后续版本按验收结果推进，无固定发布日期。

[返回项目首页](README.md) · [全部里程碑](https://github.com/cuipengdba/SuiXing-Codex/milestones?state=all)
