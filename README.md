# dsh-so1mate · 守一桌伴 × DeepSeek Harness

在 DSH 里让大肥鱼来问你选哪一版，也可以直接在桌面聊天里把一段文字交给 DSH，收到稿子后再改。

[下载插件](https://github.com/so1lab/dsh-so1mate/releases/latest/download/dsh-so1mate.zip) · [下载 Windows 桌伴](https://github.com/so1lab/So1Mate/releases/latest) · [安装与配对教程](https://github.com/so1lab/dsh-so1mate/blob/main/GUIDE.zh.md)

| 想做什么 | 在哪里说 | 试着这样说 |
| --- | --- | --- |
| 桌面二选一 | DSH | 用守一桌伴问我，周末去书店还是公园，等我选完再安排。 |
| 任务结束后提醒 | DSH | 把刚才的结论用守一桌伴发一条简报。 |
| 委派文字任务 | 守一桌伴 | 交给 DSH，写两句话邀请大家周六上午十点来读书会。 |
| 接着改旧稿 | 守一桌伴 | 把读书会邀请改到周日，语气轻松点，时间不变。 |

## 第一次连接

使用同一台 Windows x64 电脑和同一登录用户。建议搭配守一桌伴 **0.8.26 或更高版本**、桌伴内置的 DeepSeek Harness 连接包 **1.1.0** 和此插件 **0.3.0**。只用桌伴可以跳过整个插件。

1. 解压插件，在 DSH 的插件管理中添加包含 `package.json` 的本地目录，启用并按提示重启。
2. 右键桌伴，进入「管理 → 能力与扩展 → 扩展管理 → 浏览扩展」，安装 DeepSeek Harness。启用并打开「自动回应」，点「配对 DSH」。
3. 在 DSH 新建一个空白会话，说「请把这个会话连接到守一桌伴」，确认关联。看到「已连接」后，用表格第一行试一次。

从桌伴主动委派还需在「AI 与连接」配置并开启 DeepSeek 对话。默认发送前会展示内容，请先核对。插件只负责本机通信和安装引导，桌伴、DSH 和模型服务需要分别准备。

## 数据与权限

同一时间只关联一个会话。选择会回到发起提问的 DSH 会话，委派文字、选定稿件与修改意见可进入该会话使用的模型服务。桌面气泡适合显示可公开的短内容。请勿把密码、配对文件或私人资料发给插件。

- 选择“跳过”、超时或中断都不会替你选。文件、命令等操作仍由 DSH 自己审批。
- 结束提醒仅表示一轮结束。程序是否实际修改成功，请看 DSH 的执行记录。
- 在原会话说「断开与守一桌伴的连接」即可换会话。需要让旧凭据失效时，在桌伴扩展管理里点「撤销配对」。

## 开发者

本插件为独立 ESM 组合包，使用 DSH 自带 Node 运行时。无需安装第三方运行库。开发测试使用 Node 22 或以上，在包的源码目录执行 `node --test`。插件清单通过 `dsh.bundle` 加载 `cordis.patch.yml`。工具为 `so1mate_setup`、`so1mate_link` 和关联会话限定的 `so1mate_ask`、`so1mate_report`。仅在用户明确要求时才应调用回信工具，每轮最多提交一次 64 字的公开摘要。插件没有读取整轮对话来判定意图，发送前是否符合用户要求由 DSH 的工具决策负责。

默认只在手动关联且获得单次确认后监听一个会话。独立自动化测试可在启动 DSH 前显式指定 `SO1MATE_DSH_SESSION` 和 `SO1MATE_DSH_PAIRING`，限定特定会话 ID 和本机配对文件路径。不要把这些值作为模型工具参数。DSH 尚在预览期，插件升级前请验证会话事件、工具和审批服务兼容性。

委派还需桌伴同时声明 `agent-task-v1` 功能、`agent.delegate` 权限，以及 DSH 运行时提供 `Agent.followup` 和 `agent.ctx.tools.guard`。插件约每 1.1 秒向桌伴报告是否空闲。转发使用同一会话的消息 ID、收件箱领取记录和轮次边界匹配，结果通过 `agent.task.result` 回执关联。忙碌时不会向正在回答的轮次插话。超时或连接中断后不自动重新发起同一条指令。待执行工作和实际会话状态请在 DSH 查看。

[宿主协议和权限说明](https://github.com/so1lab/So1Mate/blob/main/UnityProject/PluginSdk/DSH.md) · [反馈问题](https://github.com/so1lab/dsh-so1mate/issues)

## 许可

本仓库的通信插件采用 [Apache-2.0](LICENSE)。插件通过 GitHub 分发，`private: true` 用于防止误发到 npm。守一桌伴宿主、官方核心、模型资源和 DeepSeek Harness 各自适用其原有条款。本仓库不包含这些程序或资源。
