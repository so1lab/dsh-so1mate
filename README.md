# 守一桌伴 · So1Mate for DeepSeek Harness

把正在用的 DSH 模型接到 Windows 桌面上的 3D 角色。聊一件今天的小事，看看她的表情和动作，或者让她帮你查一查周末的天气。桌宠使用自己的角色会话，不会带入你的工作聊天。

**Windows x64 · DeepSeek Harness 桌面版 · 已验证 0.4.0-rc.2**

## 在 DSH 中找到并安装守一

**从「发现」安装**　启用实验性插件「自定义插件索引」。按提示重启后，在「插件 → 发现 → 添加索引源」中粘贴这一行。搜索「守一桌伴」或「So1Mate」，选择 0.5.0 安装并启用。[DSH 自定义插件索引说明](https://github.com/deepseek-ai/deepseek-harness/blob/master/docs/user/guide/plugin-market.zh.md)

```text
https://raw.githubusercontent.com/so1lab/dsh-so1mate/main/index.json
```

**没有「发现」时**　在「插件 → 添加插件」粘贴下面一行，直接安装同一个版本。两种方式都需要能连接 GitHub 的 Git。

```text
git+https://github.com/so1lab/dsh-so1mate.git#4e8bb952878443987f0e25e449b8f1216f4ab3b2
```

**不使用 Git 或遇到超时**　用浏览器[下载插件 .tgz](https://github.com/so1lab/dsh-so1mate/releases/download/v0.5.0/dsh-so1mate-0.5.0.tgz)，在「插件 → 添加插件」填这个文件的完整本地路径并安装。请保留原文件。有些网络下，直接把 GitHub 附件网址粘到 DSH 会超时。

旧办公版也叫 `dsh-so1mate`，已装旧版时请先保留原包、移除旧插件，再安装新版。两版的授权各自独立。如果 DSH 提示重启，请完全退出再打开。

## 第一次见面

1. 在首次出现的「安装守一桌伴」窗口点 **下载并打开桌宠**。约 256 MiB，预留 1.5 GB。安装程序从本项目的 GitHub Release 下载并核对 SHA-256，打开桌宠和管理页。关掉过窗口或没有看到时，在 DSH 输入 `/so1mate setup`。如果已有轻量版正在运行，请直接进行下一步。
2. 在桌宠的「管理 → AI 与连接」核对本机 DSH，选择对话能力，点 **允许连接并对话**。右键桌宠可再次打开管理。只选「允许此 DSH 连接」仅授权启动与连接。默认允许网页搜索和读取，可以选「仅对话」。
3. 在桌宠聊天框说「给我的薄荷取两个名字」，再问「你更喜欢第二个吗？」。需要 DSH 中已可用的默认模型。模型和搜索服务可能计费，安装和试听不调用模型。

[直接下载插件 .tgz](https://github.com/so1lab/dsh-so1mate/releases/download/v0.5.0/dsh-so1mate-0.5.0.tgz) · [桌宠 ZIP](https://github.com/so1lab/dsh-so1mate/releases/download/v0.5.0/So1Mate-Desktop-0.5.0-win-x64.zip) · [发行说明与校验值](https://github.com/so1lab/dsh-so1mate/releases/tag/v0.5.0)

如果下载慢，可把两个文件提前下载到本机。DSH 添加插件时填 `.tgz` 的完整路径，安装窗口中点「选择本地 ZIP」并选择原始压缩包。请保留本地安装来源。公司策略限制执行时请联系设备管理员。

## 让她开口

在「管理 → 能力与扩展 → 语音交互 → 语音输出」先选 **Windows 系统声音 · 本机中文**，点「试听声音」。需要 Windows 已装兼容的中文语音。想让回复也朗读，请打开「回复时开口」。

小星等 Qwen 音色在同一页按需安装。首次需下载约 8 GB，建议预留 18 GB，需要合适的 NVIDIA 显卡与驱动。详见[语音设置](VOICE.md)。桌宠基础功能无需下载这些模型。

## 连接、隐私和卸载

| 在 DSH 中输入 | 作用 |
| --- | --- |
| `/so1mate setup` | 调出首次安装或打开窗口。已经授权时直接打开桌宠 |
| `/so1mate status` | 查看本机连接与对话授权范围 |
| `/so1mate start` | 打开已授权的桌宠 |
| `/so1mate revoke` | 撤销启动、连接和对话授权 |

- 连接后复用 DSH 的默认模型，不需要再填密钥或启动第二套 DSH。角色专属会话向模型发送本次对话和必要的角色设定、情绪、动作和表情候选。联网模式会向对应服务发送查询词和网页地址。会话清单需另外选择。DSH 的审批继续生效。不要输入敏感资料。
- 已授权时随 DSH 启动。手动退出桌宠后，同一次运行不会反复拉起。断开、撤权或关闭 DSH 后会放弃当前模型会话。桌宠的本地档案与模型会话分开保存。
- 卸载前先撤权并退出桌宠，再在 DSH 插件管理器移除整个组合包。卸载会保留程序和角色档案。自动安装的位置为 `%LOCALAPPDATA%\So1Lab\DshCompanion\apps\0.5.0`，同级的 `DshCompanionData\Vault` 是本地档案。已有手动安装版请保留原目录和同级档案。更新插件后按提示重新确认授权。
- 需要查错时先查看连接状态。已连接却没有回复，请检查 DSH 默认模型、服务和额度。网页查询还需要 DSH 的搜索和读取服务。发现程序缺失或校验失败时，退出桌宠，备份原版本目录和档案，移走受损版本目录，撤权后重新运行安装向导。

## 许可

本仓库的插件与安装向导代码采用 [Apache-2.0](LICENSE)，保留 [NOTICE](NOTICE)。轻量版桌宠中的宿主、官方 Core 二进制、角色和第三方组件分别遵循 ZIP 内的许可与署名。请勿单独分发角色素材。历史办公插件保留在 [v0.3.0](https://github.com/so1lab/dsh-so1mate/releases/tag/v0.3.0)。

For Windows x64, download the .tgz and install its local file in DSH Desktop, approve the companion download in the setup window and allow chat under AI & Connection. Run `/so1mate setup` to reopen the wizard. Local speech is optional.

