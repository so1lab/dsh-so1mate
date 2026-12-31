// Compiled with Player.cs from the audited release. No setup switches or implicit network access.
using System;
using System.IO;
using System.IO.Compression;
using System.Drawing;
using System.Net;
using System.Net.Http;
using System.Security.Cryptography;
using System.Threading;
using System.Threading.Tasks;
using System.Windows.Forms;

internal sealed class Setup : Form {
    internal static readonly string Root = Path.GetFullPath(Path.Combine(
        Environment.GetEnvironmentVariable("LOCALAPPDATA"), "So1Lab", "DshCompanion", "apps"));
    internal static readonly string Target = Path.Combine(Root, Player.Version);
    const string Source = "https://github.com/so1lab/dsh-so1mate/releases/download/v" + Player.Version + "/" + Player.File;
    readonly Label status = new Label { AutoSize=false, ForeColor=Color.FromArgb(69,80,75) };
    readonly ProgressBar bar = new ProgressBar();
    readonly Button install = new Button(), browse = new Button(), later = new Button();
    CancellationTokenSource active;
    int result = 2;
    static void Need(bool ok, string why) { if (!ok) throw new InvalidDataException(why); }
    static void Regular(string path) {
        Need((File.GetAttributes(path) & FileAttributes.ReparsePoint)==0,"安装目录存在链接。请换用普通本地目录。");
    }
    static bool Existing() {
        if (!Directory.Exists(Target)) return false;
        Regular(Target);
        const string fix="安装已损坏。请保留档案，移走 %LOCALAPPDATA%\\So1Lab\\DshCompanion\\apps 下的版本目录后重试。";
        var lite=Path.Combine(Target,"So1Mate.lite");
        var link=Path.Combine(Target,"So1Mate.link");
        Need(File.Exists(lite) && File.Exists(link),fix);
        Regular(lite); Regular(link);
        Need(File.ReadAllText(lite)=="so1mate-dsh-lite-v1",fix);
        using (var sha=SHA256.Create()) {
            using (var data=File.OpenRead(link))
                Need(BitConverter.ToString(sha.ComputeHash(data)).Replace("-","").ToLowerInvariant()==Player.Build,fix);
            string manifest=File.ReadAllText(link);
            foreach (string name in new[]{"So1Mate.exe","So1MateManager.exe","So1MateCore.exe","UnityPlayer.dll",
                                          "So1Mate_Data/Managed/Assembly-CSharp.dll"}) {
                string path=Path.Combine(Target,name);
                Need(File.Exists(path),fix);
                Regular(path);
                using (var data=File.OpenRead(path)) {
                    string digest=BitConverter.ToString(sha.ComputeHash(data)).Replace("-","").ToLowerInvariant();
                    Need(manifest.Contains("\""+name+"\":\""+digest+"\""),fix);
                }
            }
        }
        return true;
    }
    static async Task Fetch(string dest, Action<int,string> report, CancellationToken token) {
        using (var http = new HttpClient { Timeout=TimeSpan.FromSeconds(60) }) {
            http.DefaultRequestHeaders.UserAgent.ParseAdd("So1Mate-Setup/"+Player.Version);
            using (var response = await http.GetAsync(Source,HttpCompletionOption.ResponseHeadersRead,token)) {
                response.EnsureSuccessStatusCode();
                Need(response.RequestMessage.RequestUri.Scheme=="https","需要 HTTPS 下载地址。");
                var length=response.Content.Headers.ContentLength;
                Need(length==null || length.Value==Player.Size,"下载大小不符，请选择官方 ZIP。");
                using (var input = await response.Content.ReadAsStreamAsync())
                using (var output=new FileStream(dest,FileMode.CreateNew,FileAccess.Write,FileShare.None,131072,true))
                using (var stall=CancellationTokenSource.CreateLinkedTokenSource(token))
                using (stall.Token.Register(input.Dispose)) {
                    var block=new byte[131072];
                    long total=0, last=-1;
                    while (true) {
                        stall.CancelAfter(60000);
                        int n=await input.ReadAsync(block,0,block.Length,stall.Token);
                        if (n==0) break;
                        total+=n;
                        Need(total<=Player.Size,"文件超出预期大小。");
                        await output.WriteAsync(block,0,n,token);
                        if (total/524288!=last) {
                            last=total/524288;
                            report((int)(total*75/Player.Size), "正在下载桌宠    "+total/1048576+" / "+(Player.Size+1048575)/1048576+" MiB");
                        }
                    }
                    Need(total==Player.Size,"下载未完成，请重试。");
                }
            }
        }
    }
    internal static async Task Prepare(string local, Action<int,string> report, CancellationToken token) {
        Directory.CreateDirectory(Root);
        Regular(Root);
        if (Existing()) return;
        var drive=new DriveInfo(Path.GetPathRoot(Root));
        Need(drive.AvailableFreeSpace>Player.Expanded+(local==null?Player.Size:0)+67108864L,
             "磁盘可用空间不足。建议预留 1.5 GB。");
        string temp=Path.Combine(Root,"tmp-"+Guid.NewGuid().ToString("N").Substring(0,12));
        string download=temp+".zip";
        try {
            if (local==null) await Fetch(download,report,token);
            token.ThrowIfCancellationRequested();
            report(76,"正在核对官方安装包的 SHA-256…");
            using (var file=new FileStream(local??download,FileMode.Open,FileAccess.Read,FileShare.Read)) {
                Need(file.Length==Player.Size,"文件大小不符。请选择 "+Player.File);
                using (var sha=SHA256.Create()) {
                    var digest=BitConverter.ToString(sha.ComputeHash(file)).Replace("-","").ToLowerInvariant();
                    Need(digest==Player.Hash,"文件校验失败。请重新下载官方原包。");
                }
                token.ThrowIfCancellationRequested();
                file.Position=0;
                using (var archive=new ZipArchive(file,ZipArchiveMode.Read)) {
                    Need(archive.Entries.Count==Player.Entries,"文件清单不符。");
                    Directory.CreateDirectory(temp);
                    Regular(temp);
                    long total=0;
                    int last=-1;
                    foreach (var item in archive.Entries) {
                        token.ThrowIfCancellationRequested();
                        string name=item.FullName;
                        Need(name.StartsWith("Windows/",StringComparison.Ordinal) && !name.Contains(":") &&
                            !name.Contains("\\") && !name.Contains("..") && !name.EndsWith("/"),"发现异常路径。");
                        string path=Path.GetFullPath(Path.Combine(temp,name.Substring(8)));
                        Need(path.StartsWith(temp+Path.DirectorySeparatorChar,StringComparison.OrdinalIgnoreCase),"无效文件位置。");
                        Directory.CreateDirectory(Path.GetDirectoryName(path));
                        using (var input=item.Open())
                        using (var output=new FileStream(path,FileMode.CreateNew,FileAccess.Write,FileShare.None)) {
                            input.CopyTo(output);
                            Need(output.Length==item.Length,"文件内容不完整。");
                            total+=output.Length;
                        }
                        int progress=78+(int)(total*21/Player.Expanded);
                        if (progress!=last) { report(progress,"正在安装 3D 角色、动作与语音组件…"); last=progress; }
                    }
                    Need(total==Player.Expanded,"文件大小不符。");
                }
            }
            token.ThrowIfCancellationRequested();
            Directory.Move(temp,Target);
        } finally {
            try { if (local==null && File.Exists(download)) File.Delete(download); } catch (IOException) {}
            // Only this attempt's private staging path, never the target or its sibling profile.
            if (Directory.Exists(temp) && Path.GetDirectoryName(temp)==Root && Path.GetFileName(temp).StartsWith("tmp-")) {
                Regular(temp);
                Directory.Delete(temp,true);
            }
        }
    }
    void Place(Control c,int x,int y,int w,int h,string text) {
        Controls.Add(c); c.SetBounds(x,y,w,h); c.Text=text;
    }
    Setup() {
        Text="安装守一桌伴"; StartPosition=FormStartPosition.CenterScreen;
        FormBorderStyle=FormBorderStyle.FixedDialog; MaximizeBox=false;
        AutoScaleDimensions=new SizeF(96,96); AutoScaleMode=AutoScaleMode.Dpi;
        ClientSize=new Size(554,334); BackColor=Color.FromArgb(255,251,244);
        Font=new Font("Microsoft YaHei UI",10);
        bool exists=Directory.Exists(Target);
        Place(new Label { Font=new Font(Font.FontFamily,16,FontStyle.Bold),ForeColor=Color.FromArgb(20,84,72) },
              24,20,508,40,exists?"打开守一桌伴":"把守一带到桌面上");
        Place(new Label(),26,70,505,88, (exists?"已找到本机轻量版。":
            "从 GitHub 下载 Windows x64 版（约 "+((Player.Size+1048575)/1048576)+" MiB），安装到本机用户目录。\n请预留 1.5 GB。已有官方压缩包可以直接选择。")+
            "\n启动后，在「AI 与连接」点「允许连接并对话」。");
        Place(status,26,165,506,61,"现在不会调用模型。联网查询可在连接时关闭。\n可直接试听本机中文声音，Qwen 音色需另装。");
        Place(bar,27,232,498,8,"");
        Place(install,26,263,190,44,exists?"打开桌宠与管理页":"下载并打开桌宠");
        install.BackColor=Color.FromArgb(19,104,83); install.ForeColor=Color.White; install.FlatStyle=FlatStyle.Flat;
        Place(browse,230,263,154,44,"选择本地 ZIP"); browse.Visible=!exists;
        Place(later,399,263,126,44,"暂时不用");
        install.Click+=delegate { Begin(null); };
        browse.Click+=delegate {
            using (var dialog=new OpenFileDialog { Filter="桌宠安装包 (*.zip)|*.zip", FileName=Player.File, RestoreDirectory=true })
                if (dialog.ShowDialog(this)==DialogResult.OK) Begin(dialog.FileName);
        };
        later.Click+=delegate { Close(); };
        FormClosing+=delegate(object sender,FormClosingEventArgs e) {
            if (active!=null) { e.Cancel=true; status.Text="正在取消…"; active.Cancel(); }
        };
        CancelButton=later;
    }
    async void Begin(string source) {
        if (active!=null) return;
        install.Enabled=browse.Enabled=false; later.Text="取消"; status.Text="正在准备…";
        var cancel=active=new CancellationTokenSource();
        var progress=new Progress<Tuple<int,string>>(x=>{if (active==cancel) { bar.Value=x.Item1; status.Text=x.Item2; }});
        try {
            await Task.Run(()=>Prepare(source,(n,s)=>((IProgress<Tuple<int,string>>)progress).Report(Tuple.Create(n,s)),cancel.Token));
            if (!cancel.IsCancellationRequested) result=0;
        } catch (Exception ex) {
            if (!cancel.IsCancellationRequested) {
                result=1;
                status.Text=ex is InvalidDataException ? ex.Message :
                    "无法完成安装。请检查磁盘空间和 GitHub 连接，重试或选择官方 ZIP。\n"+ex.GetType().Name;
            }
        } finally {
            active=null;
            bool close=result==0 || cancel.IsCancellationRequested;
            cancel.Dispose();
            if (close) Close();
            else { install.Enabled=browse.Enabled=true; later.Text="关闭"; bar.Value=0; }
        }
    }
    [STAThread] static int Main() {
        bool owner;
        using (var gate=new Mutex(true,@"Local\So1Lab.So1Mate.Setup",out owner)) {
            if (!owner) return 2;
            ServicePointManager.SecurityProtocol=SecurityProtocolType.Tls12;
            Application.EnableVisualStyles();
            using (var window=new Setup()) { Application.Run(window); return window.result; }
        }
    }
}

