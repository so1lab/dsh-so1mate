# Windows 安装向导

使用 Windows x64、.NET Framework 4.8 和 PowerShell 7.4 或更新版本，在本目录运行下列命令。输出目录必须不存在。

~~~powershell
pwsh -NoProfile -File .\Build-Setup.ps1 -Out "$PWD\out"
~~~

官方插件绑定已发布向导的二进制摘要。自行构建的文件不能替换官方插件里的向导。发行清单使用 Windows.pub.xml 中的公钥验签。程序按版本保存，档案由播放器负责。签名私钥、私有 Core、角色模型、用户配置与语音权重均不在此目录。
