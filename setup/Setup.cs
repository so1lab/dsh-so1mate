using System;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
using System.Windows.Forms;

internal sealed class InstallWindow : Form {
    const string CatalogName="So1Mate-Windows.json";
    readonly Button online=new Button(), local=new Button(), back=new Button(), start=new Button(), stop=new Button();
    readonly Label detail=new Label(), current=new Label();
    readonly ProgressBar progress=new ProgressBar();
    readonly UpdateStore store;
    readonly bool plugin;
    readonly string title;
    CancellationTokenSource cancel;
    int result=2;

    static void Place(Control host,Control c,string label,int x,int y,int w,int h){
        c.Text=label;c.SetBounds(x,y,w,h);host.Controls.Add(c);
    }
    InstallWindow(string channel,string action,bool managed) {
        plugin=managed;
        bool lite=channel=="lite";
        title=lite?"守一桌伴 · DSH 轻量版":"守一桌伴 · 独立版";
        var root=Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData);
        string apps=Path.Combine(root,"So1Lab",lite?"DshCompanion":"So1Mate","apps");
        string vault=lite?Path.Combine(apps,"DshCompanionData","Vault"):Path.Combine(root,"So1Mate","UserData","release");
        store=new UpdateStore(channel,apps,vault);
        Text=title+" · 版本管理";
        StartPosition=FormStartPosition.CenterScreen;FormBorderStyle=FormBorderStyle.FixedDialog;
        Font=new Font("Microsoft YaHei UI",10);AutoScaleMode=AutoScaleMode.Dpi;
        MaximizeBox=false; ClientSize=new Size(560,336);BackColor=Color.FromArgb(251,249,244);
        var heading=new Label{Font=new Font(Font.FontFamily,16,FontStyle.Bold)};
        Place(this,heading,title,24,20,510,38);
        Place(this,current,"",26,66,510,27);
        bool nearby=File.Exists(Path.Combine(AppDomain.CurrentDomain.BaseDirectory,CatalogName));
        Place(this,detail,action=="rollback"?"请先退出桌宠。回退或恢复会同时切换程序和对应的档案，两个时期的改动不会自动合并。":
              nearby?"已找到本地清单。点「使用本地包」即可安装。升级或回退前请先退出桌宠。":
              "点左侧按钮检查官方版本，确认后才下载。可选择本地清单离线安装。升级前请退出桌宠。",26,100,505,68);
        Place(this,progress,"",28,173,504,7);
        Place(this,online,"在线检查",27,200,152,40);
        Place(this,local,nearby?"使用本地包":"选择本地清单",190,200,164,40);
        Place(this,back,"回退上一版",365,200,167,40);
        Place(this,start,"打开当前版本",27,266,171,39);
        Place(this,stop,"关闭",407,266,125,39);
        online.Click+=async(_,__)=>await Execute("web");
        local.Click+=async(_,__)=>await Execute("file");
        back.Click+=async(_,__)=>await Execute("back");
        start.Click+=async(_,__)=>await Execute("start");
        stop.Click+=(_,__)=>{if(cancel!=null)cancel.Cancel();else Close();};
        FormClosing+=(_,e)=>{if(cancel!=null){cancel.Cancel();e.Cancel=true;}};
        Reload();
        AcceptButton=action=="rollback"&&back.Enabled?back:nearby?local:online;
        if(action=="launch")Shown+=async(_,__)=>{if(start.Enabled)await Execute("start");};
    }
    void Reload(){
        var sel=store.Current();
        current.Text=sel==null?"尚未由此向导管理版本":"当前版本  "+sel.version+
            (sel.restore!=null?"     可恢复新版  "+sel.restore:sel.previous==null?"":"     上一版  "+sel.previous);
        online.Text=sel==null?"在线安装":"检查更新";
        start.Enabled=sel!=null;
        back.Enabled=sel!=null&&(sel.previous!=null||sel.restore!=null);
        back.Text=sel!=null&&sel.restore!=null?"恢复新版":"回退上一版";
    }
    string Choose(string title,string pattern,string dir) {
        using(var dialog=new OpenFileDialog{Title=title,Filter=pattern,InitialDirectory=dir,CheckFileExists=true}){
            if(dialog.ShowDialog(this)!=DialogResult.OK)throw new OperationCanceledException();
            return dialog.FileName;
        }
    }
    void Confirm(string text) {
        if(MessageBox.Show(this,text,title,MessageBoxButtons.OKCancel,MessageBoxIcon.Information,
                           MessageBoxDefaultButton.Button2)!=DialogResult.OK)throw new OperationCanceledException();
    }
    async Task<Package> Prepare(bool web,CancellationToken token) {
        using(var feed=new WindowsFeed()){
            string signed,dir=AppDomain.CurrentDomain.BaseDirectory;
            if(web){
                detail.Text="正在检查签名发行清单…";
                signed=await feed.Catalog(token);
            }else{
                var path=Path.Combine(dir,CatalogName);
                if(!File.Exists(path))path=Choose("选择 "+CatalogName,"守一桌伴发行清单|"+CatalogName,dir);
                signed=UpdateStore.Text(path);dir=Path.GetDirectoryName(path);
            }
            var p=store.ReadPackage(signed,null,false);
            var existing=store.Current();
            if(existing!=null&&new Version(existing.version)>new Version(p.version))
                throw new InvalidOperationException("本机版本更高。如需旧版，请使用回退上一版。");
            if(existing!=null&&existing.version==p.version){
                UpdateStore.Need(existing.build==p.build,"本地程序与发行记录不同，请检查版本来源。");
                detail.Text="当前已是 "+p.version+"。可直接打开当前版本，无需重复下载。";
                return null;
            }
            var old=store.ReadPackage(signed,null,true);
            bool adopt=existing==null&&store.CanAdopt(old)&&(Directory.Exists(store.App(old))||File.Exists(Path.Combine(store.Vault,"active.json")));
            string oldZip=Path.Combine(dir,old.file), archive=Path.Combine(dir,p.file);
            bool download=web&&!Directory.Exists(store.App(p));
            bool needOld=adopt&&!Directory.Exists(store.App(old))&&(web||!File.Exists(oldZip));
            long bytes=(download?p.size:0)+(web&&needOld?old.size:0);
            long space=bytes+(Directory.Exists(store.App(p))?0:p.expanded)+(adopt&&!Directory.Exists(store.App(old))?old.expanded:0);
            var disk=new DriveInfo(Path.GetPathRoot(store.Apps));
            if(disk.AvailableFreeSpace<space)throw new IOException("安装空间不足。请为程序和回退点预留至少 "+(space/1048576+1)+" MiB。");
            token.ThrowIfCancellationRequested();
            string from=existing!=null?existing.version+" → ":adopt?old.version+" → ":"";
            Confirm(title+"  "+from+p.version+"\n"+(bytes>0?"下载约 "+(bytes/1048576+1)+" MiB":"校验本地安装包")+
                (web&&needOld?"，含旧版回退包":"")+"\n"+store.App(p)+"\n\n保留现有档案，语音包由两版共用。"+
                (existing!=null&&existing.restore!=null?"继续将从旧档重新升级并替换快捷恢复入口。如需原有新版档案，请取消并点「恢复新版」。":"")+
                (store.Channel=="lite"?"切换后请重新确认 DSH 连接权限。":"将在开始菜单添加独立版和版本管理入口。"));
            if(needOld&&!web)oldZip=Choose("选择官方旧版 "+old.version+" ZIP 以建立回退点","ZIP 压缩包|*.zip",dir);
            Action<long,long> show=(done,total)=>{
                progress.Style=ProgressBarStyle.Continuous;
                progress.Value=(int)(done*100/total);
                detail.Text="正在下载 "+(done/1048576)+" / "+(total/1048576)+" MiB  ·  "+progress.Value+"%　中断后可续传";
            };
            if(needOld&&web)oldZip=await feed.Download(store,old,show,token);
            if(download)archive=await feed.Download(store,p,show,token);
            progress.Style=ProgressBarStyle.Marquee;
            detail.Text="正在校验程序并准备版本目录，请稍候…";
            await Task.Run(()=>{
                token.ThrowIfCancellationRequested();
                store.Exclusive(()=>{
                    var now=store.Current();
                    UpdateStore.Need(UpdateStore.Json(now)==UpdateStore.Json(existing),"安装状态已变化，请重试。");
                    if(adopt)store.Apply(signed,oldZip,true,token.ThrowIfCancellationRequested);
                    store.Apply(signed,archive,false,token.ThrowIfCancellationRequested);
                });
            });
            if(download)WindowsFeed.Consumed(store,p,archive);
            if(needOld&&web)WindowsFeed.Consumed(store,old,oldZip);
            if(store.Channel=="standalone"){
                try{
                    StartMenu.Install(Application.ExecutablePath,store.Apps,Environment.GetFolderPath(Environment.SpecialFolder.Programs));
                }catch(Exception e){
                    MessageBox.Show(this,"程序已安装。未能创建开始菜单入口，请保留此向导。\n"+e.Message,title);
                }
            }
            return p;
        }
    }
    async Task Execute(string mode){
        if(cancel!=null)return;
        cancel=new CancellationTokenSource();var token=cancel.Token;
        local.Enabled=online.Enabled=back.Enabled=start.Enabled=false;
        progress.Style=ProgressBarStyle.Marquee;stop.Text="取消";
        bool finish=false;
        try{
            Package p=null;
            if(mode=="back"){
                var shown=store.Current();
                bool restore=shown.restore!=null;
                Confirm(restore?"恢复到 "+shown.restore+" 和回退前的档案？\n\n旧版期间的变化仍保留在旧档案中，不会自动合并。":
                    "回退到 "+shown.previous+"？\n\n将恢复升级前的记忆、档案和配置。新版期间的变化保存在独立档案代中，回退后不会自动合并。");
                detail.Text="正在校验程序和对应档案…";
                await Task.Run(()=>store.Exclusive(()=>{
                    UpdateStore.Need(UpdateStore.Json(shown)==UpdateStore.Json(store.Current()),"安装状态已变化。");
                    token.ThrowIfCancellationRequested();
                    p=restore?store.Restore(token.ThrowIfCancellationRequested):store.Rollback(token.ThrowIfCancellationRequested);
                }));
            }else if(mode=="start"){
                detail.Text="正在核对本地程序…";
                await Task.Run(()=>store.Exclusive(()=>{ var sel=store.Current();p=store.Trusted(sel.version,sel.build); },true));
                token.ThrowIfCancellationRequested();
            }else p=await Prepare(mode=="web",token);
            if(p==null)return;
            if(plugin){
                byte[] line=Encoding.UTF8.GetBytes(UpdateStore.Json(new{p.version,p.build})+"\n");
                using(var output=Console.OpenStandardOutput()){output.Write(line,0,line.Length);output.Flush();}
            }else if(mode=="start"||MessageBox.Show(this,"已就绪。现在打开 "+title+" "+p.version+"？",title,MessageBoxButtons.YesNo)==DialogResult.Yes){
                var folder=store.App(p);
                Process.Start(new ProcessStartInfo(Path.Combine(folder,"So1Mate.exe")){UseShellExecute=false,WorkingDirectory=folder});
            }
            result=0;finish=true;
        }catch(OperationCanceledException){detail.Text=token.IsCancellationRequested?"已取消。再次下载可续传。":"已取消选择或检查超时，可重试。";}
         catch(Exception e){detail.Text="操作未完成。可以重试或选择本地清单。";MessageBox.Show(this,e.Message,title,MessageBoxButtons.OK,MessageBoxIcon.Warning);}
        finally{
            cancel.Dispose();cancel=null;
            progress.Style=ProgressBarStyle.Blocks;stop.Text="关闭";local.Enabled=online.Enabled=true;
            if(finish)Close();else Reload();
        }
    }
    [STAThread]static int Main(string[] args){
        AppContext.SetSwitch("Switch.System.IO.UseLegacyPathHandling",false);
        AppContext.SetSwitch("Switch.System.IO.BlockLongPaths",false);
        Application.EnableVisualStyles();Application.SetCompatibleTextRenderingDefault(false);
        string channel="standalone",action="setup";
        bool plugin=args.Length==4;
        if(args.Length==1&&args[0]=="--launch")action="launch";
        else if(args.Length!=0){
            if((args.Length!=2&&!plugin)||args[0]!="--channel"||(args[1]!="lite"&&args[1]!="standalone"))return 1;
            channel=args[1];
            if(plugin){
                action=args[3];
                if(channel!="lite"||args[2]!="--action"||(action!="setup"&&action!="update"&&action!="rollback"))return 1;
            }
        }
        try{using(var app=new InstallWindow(channel,action,plugin)){Application.Run(app);return app.result;}}
        catch(Exception e){MessageBox.Show(e.Message,"守一桌伴 · 版本管理");return 1;}
    }
}
