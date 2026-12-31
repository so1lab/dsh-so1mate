# 守一桌伴 · So1Mate for DeepSeek Harness

在 Windows x64 桌面上和 3D 角色聊天，使用你在 DeepSeek Harness 中选好的模型。角色有独立会话，不读取你的工作聊天。插件 0.6.1 适配 DSH 桌面版 0.4.0-rc.2，插件与桌宠分别更新。

## 下载 Windows 版

- [DSH 插件 0.6.1](https://github.com/so1lab/dsh-so1mate/releases/download/v0.6.1/dsh-so1mate-0.6.1.tgz) · [DSH 版播放器 ZIP](https://github.com/so1lab/dsh-so1mate/releases/download/players-1.1.1/So1Mate-Desktop-1.1.1-win-x64.zip)
- [独立版安装器](https://github.com/so1lab/dsh-so1mate/releases/download/windows-stable/So1MateSetup.exe) · [独立版播放器 ZIP](https://github.com/so1lab/dsh-so1mate/releases/download/players-1.1.1/So1Mate-Standalone-1.1.1-win-x64.zip)
- [DSH 插件索引](https://raw.githubusercontent.com/so1lab/dsh-so1mate/main/index.json)

联网安装只需上面的插件或安装器。离线安装另存[签名清单](https://github.com/so1lab/dsh-so1mate/releases/download/players-1.1.1/So1Mate-Windows.json)和对应播放器 ZIP 到同一文件夹，保留原文件名，在向导中选择本地清单。

播放器 1.1.1。独立版安装器可在开始菜单添加「守一桌伴 · 独立版」和「守一桌伴 · 版本管理」。DSH 用户请选择插件入口。两个版本可以共用本地语音包，各自保留档案。运行包分开授权，详见各包许可证与署名。更新器核验发行清单和 ZIP 摘要。Windows 安装器没有 Authenticode 签名，请核对发布来源和校验值。

已有 0.5.0 插件的用户请先退出桌宠，升级 **DSH 插件本身** 至 0.6.1。原 Git 索引用户可在发现页检查更新。若同名插件无法更新，保留原程序、档案和旧包，仅移除旧插件后再添加新版。重启 DSH，未出现引导可输入 `/so1mate setup`。`/so1mate update` 用于升级桌宠播放器，需先装上新插件。若提示已是当前版本，点「打开当前版本」继续。切换后在「AI 与连接」确认权限。

## 第一次安装

1. 在 DSH 桌面版的「插件 → 添加插件」中粘贴 dsh-so1mate-0.6.1.tgz 的完整本地路径或发行链接，安装并启用。按提示重启 DSH。请保留 TGZ 文件。旧办公插件与本插件同名，需先备份并移除旧插件。
2. 首次启用时，插件会打开一次「守一桌伴 · DSH 轻量版」向导。联网安装请选择「在线安装」，核对版本、下载量和位置再确认。离线安装请先解压外层合集，保持签名清单 So1Mate-Windows.json 与播放器 ZIP 在同一目录，保留内部 ZIP。向导未找到清单时，选择本地安装并指定清单。关闭向导后不会反复弹出，需要时输入 **/so1mate setup**。
3. 桌宠打开后，在「管理 → AI 与连接」确认启动、连接和对话权限。可选择仅对话、联网查询，或额外允许维护当前会话清单。已授权时下次启动 DSH 会自动打开对应的桌宠。手动退出后不会反复启动。
4. 和角色打个招呼。需要朗读时，在「管理 → 能力与扩展 → 语音交互 → 语音输出」里试听电脑已有的中文系统声音。

### 已经在使用 0.5.0

先退出轻量版桌宠，再更新 DSH 插件。旧插件已弹过的欢迎窗口不会挡住新版向导。若没有看到向导，请在 DSH 输入 **/so1mate update**。原版自动安装的档案留在原处。若只保留了档案，向导可能会要求选择原版官方 ZIP 以便回退。手动解压版请从原版导出档案，再用新版档案管理导入，避免直接复制 Vault。

## 更新与回退

先退出轻量版桌宠，在 DSH 输入 **/so1mate update**，选择在线检查或本地安装，并确认目标版本。插件协议兼容时无需重装插件。打开当前版本可沿用该安装实例仍有效的授权。切换版本或更换插件后请重新确认权限。取消向导不会代为授权。若文件或版本与授权不符，插件不会自动打开旧版。

输入 **/so1mate rollback** 打开版本管理。回退到上一版时会恢复升级前的档案。选择「恢复新版」可重新打开回退前的档案。两个版本期间产生的新内容会分别保留，不会自动合并。

| DSH 命令 | 操作 |
| --- | --- |
| /so1mate setup | 打开安装向导 |
| /so1mate update | 手动更新轻量版桌宠 |
| /so1mate rollback | 回退上一版或恢复新版 |
| /so1mate status | 查看连接与授权状态 |
| /so1mate start | 启动已授权的桌宠 |
| /so1mate revoke | 撤销启动、连接和对话授权 |

## 两个版本共用语音

小星等本地声线按需安装。新安装的 Qwen 资源默认保存在 %LOCALAPPDATA%\So1Lab\So1Mate\Voice\Qwen，可供独立版与 DSH 版使用。旧自动安装目录中的有效资源会优先尝试复用。若已有其他位置的资源，在语音输出页选择已有语音根目录并确认，重启两版后分别试听。不要直接移动或删除旧文件。硬件和下载量见[语音使用说明](VOICE.md)。

## 隐私与卸载

插件复用 DSH 的默认模型与权限检查，无需另填密钥。对话会向模型发送本轮内容和必要的角色设定、情绪、动作和表情候选，可能消耗模型额度。联网查询会向相应服务发送搜索词、网页地址等信息。请勿输入敏感资料。无法回复时请先检查授权、默认模型与服务额度，网页查询另需 DSH 搜索和读取服务可用。

卸载前请撤销授权并退出桌宠，再从 DSH 插件管理器移除插件。插件卸载会保留另行安装的程序与角色档案。手动处理旧版本前请备份档案。

插件代码采用 [Apache-2.0](LICENSE)，请保留 [NOTICE](NOTICE)。桌宠、官方 Core、角色与第三方组件分别遵循运行包内的许可和署名。请勿单独分发角色素材。
