// Shared by the signed-catalogue setup wizard and the isolated upgrade verifier.
// Uses the existing Vault generation protocol. Never opens a profile for writing.
using System;
using System.Collections.Generic;
using System.IO;
using System.IO.Compression;
using System.Linq;
using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;
using System.Web.Script.Serialization;

internal sealed class Package {
    public string channel, version, file, build, root, tree, sha256;
    public long size, expanded;
    public int entries;
    public bool legacy;
}
internal sealed class Catalog {
    public int protocol;
    public Package[] products;
}
internal sealed class Selection {
    public string version, build, previous, previousBuild, previousHead;
    public string restore, restoreBuild, restoreHead;
}
internal sealed class UpdateStore {
    sealed class Envelope { public string payload, signature; }
    sealed class Head { public string folder, home, token, build; public int schema; }
    sealed class Journal { public string from, to, before, after; }
    static readonly UTF8Encoding Utf = new UTF8Encoding(false,true);
    static readonly StringComparer CI=StringComparer.OrdinalIgnoreCase;
    static readonly Regex VersionFormat=new Regex(@"\A(0|[1-9][0-9]{0,8})\.(0|[1-9][0-9]{0,8})\.(0|[1-9][0-9]{0,8})\z");
    internal readonly string Channel, Apps, Vault;
    readonly string active, head, journal;
    internal string App(Package p) { return Path.Combine(Apps,p.version); }
    string Receipt(string version) { return Path.Combine(Apps,"verified-"+version+".json"); }
    internal static string Json(object value){return new JavaScriptSerializer().Serialize(value);}
    static T Parse<T>(string text) { return new JavaScriptSerializer().Deserialize<T>(text); }
    internal static void Need(bool ok,string why) { if(!ok) throw new InvalidDataException(why); }
    internal static void Plain(string path) {
        for(var p=new FileInfo(path);p!=null;p=p.Directory==null?null:new FileInfo(p.Directory.FullName)) {
            if(Directory.Exists(p.FullName)||File.Exists(p.FullName))
                Need((File.GetAttributes(p.FullName)&FileAttributes.ReparsePoint)==0,"检测到目录链接，已停止操作。");
            if(Path.GetPathRoot(p.FullName)==p.FullName)break;
        }
    }
    internal static string Text(string path) {
        Plain(path);
        Need(new FileInfo(path).Length<=1048576,"清单或索引过大。");
        return Utf.GetString(File.ReadAllBytes(path));
    }
    static string Optional(string path) {return File.Exists(path)?Text(path):null;}
    static void Put(string path,string body) {
        Plain(path);
        string temp=path+"."+Guid.NewGuid().ToString("N")+".tmp";
        byte[] bytes=Utf.GetBytes(body);
        using(var s=new FileStream(temp,FileMode.CreateNew,FileAccess.Write,FileShare.None)){
            s.Write(bytes,0,bytes.Length);s.Flush(true);
        }
        if(File.Exists(path))File.Replace(temp,path,null);else File.Move(temp,path);
    }
    internal UpdateStore(string channel,string apps,string vault) {
        Need(channel=="standalone"||channel=="lite","未识别的版本类型。");
        Channel=channel; Apps=Path.GetFullPath(apps);Vault=Path.GetFullPath(vault);
        Plain(Apps);Plain(Vault);
        active=Path.Combine(Apps,"active.json");head=Path.Combine(Vault,"active.json");
        journal=Path.Combine(Apps,"pending-switch.json");
    }
    internal Package ReadPackage(string signed,string version,bool historical) {
        var document=Parse<Envelope>(signed);
        byte[] bytes=Convert.FromBase64String(document.payload);
        using(var key=RSA.Create()){
            using(var resource=typeof(UpdateStore).Assembly.GetManifestResourceStream("So1Mate.Windows.PublicKey"))
            using(var sr=new StreamReader(resource)) key.FromXmlString(sr.ReadToEnd());
            Need(key.VerifyData(bytes,Convert.FromBase64String(document.signature),HashAlgorithmName.SHA256,RSASignaturePadding.Pkcs1),
                "发行清单签名无效，未安装。");
        }
        var catalog=Parse<Catalog>(Utf.GetString(bytes));
        Need(catalog.protocol==1,"请先更新安装工具。");
        var item=catalog.products.Single(p=>p.channel==Channel && (version!=null?p.version==version:p.legacy==historical));
        Need(VersionFormat.IsMatch(item.version)&&Regex.IsMatch(item.file,@"\A[A-Za-z0-9._-]+\.zip\z")&&
             (item.root=="Windows/"||(item.legacy&&Channel=="standalone"&&item.root=="So1Mate/"))&&
             Regex.IsMatch(item.sha256,@"\A[a-f0-9]{64}\z")&&Regex.IsMatch(item.build,@"\A[a-f0-9]{64}\z")&&
             item.entries>0&&item.entries<100000&&item.size>0&&item.size<4294967296L&&item.expanded>0&&item.expanded<8589934592L,
             "不支持的安装清单。");
        return item;
    }
    static string Hex(byte[] b) {return BitConverter.ToString(b).Replace("-","").ToLowerInvariant();}
    internal static string Hash(Stream s) { using(var sha=SHA256.Create())return Hex(sha.ComputeHash(s)); }
    static string HashFile(string file) { using(var s=File.OpenRead(file))return Hash(s); }
    static string Extended(string path) {return path.StartsWith(@"\\?\",StringComparison.Ordinal)?path:@"\\?\"+path;}

    // Canonical file list, not only the launch executable. Never follow junctions.
    static void Index(string folder,string prefix,SortedDictionary<string,string> files){
        foreach(string f in Directory.EnumerateFileSystemEntries(folder)){
            var a=File.GetAttributes(f);
            string rel=prefix+Path.GetFileName(f);
            Need((a&FileAttributes.ReparsePoint)==0,"安装目录存在链接。");
            if(rel=="Voice/Qwen"&&(a&FileAttributes.Directory)!=0) continue; // optional user-installed models
            if((a&FileAttributes.Directory)!=0)Index(f,rel+"/",files);else files.Add(rel,HashFile(f));
        }
    }
    internal void VerifyInstall(Package p,string path) {
        Plain(path);
        var files=new SortedDictionary<string,string>(StringComparer.Ordinal);
        Index(Extended(path),"",files);
        var data=new StringBuilder();
        foreach(var row in files)data.Append(row.Value).Append("  ").Append(row.Key).Append('\n');
        using(var sha=SHA256.Create())
            Need(files.Count==p.entries && Hex(sha.ComputeHash(Utf.GetBytes(data.ToString())))==p.tree &&
                 files[Channel=="lite"?"So1Mate.link":"So1Mate.exe"]==p.build,"桌宠程序校验未通过，请保留档案，使用完整安装包修复。");
    }
    void RemoveStaging(string temp) {
        // Only our own uncommitted extraction. Never touch an existing version,
        // a profile, the user's input ZIP, or a mounted speech directory.
        try{
            if(!CI.Equals(Path.GetDirectoryName(Path.GetFullPath(temp)),Apps)||
               !Regex.IsMatch(Path.GetFileName(temp),@"\Astaging-[a-f0-9]{32}\z")||!Directory.Exists(temp))return;
            Plain(temp);
            DiscardFiles(Extended(temp));
        }catch(IOException){}catch(UnauthorizedAccessException){}
    }
    static void DiscardFiles(string dir) {
        foreach(string entry in Directory.EnumerateFileSystemEntries(dir)){
            var attributes=File.GetAttributes(entry);
            if((attributes&FileAttributes.ReparsePoint)!=0)throw new IOException();
            if((attributes&FileAttributes.Directory)!=0)DiscardFiles(entry);
            else File.Delete(entry);
        }
        Directory.Delete(dir);
    }
    internal void Install(string signed,Package p,string archive,Action progress) {
        var target=App(p);
        if(!Directory.Exists(target)){
            Plain(archive);
            // ZipArchive seeks between small files. Limit read-ahead on each seek.
            using(var input=new FileStream(archive,FileMode.Open,FileAccess.Read,FileShare.Read,16384)){
                Need(input.Length==p.size&&Hash(input)==p.sha256,"安装包大小或校验值不匹配。");
                input.Position=0;
                string temp=Path.Combine(Apps,"staging-"+Guid.NewGuid().ToString("N"));
                Need(!Directory.Exists(temp),"请重试安装。");
                Directory.CreateDirectory(temp);
                bool installed=false;
                try{
                using(var zip=new ZipArchive(input,ZipArchiveMode.Read)){
                    var names=new HashSet<string>(CI);
                    long total=0;
                    Need(zip.Entries.Count==p.entries,"压缩包条目数不完整。");
                    foreach(var e in zip.Entries){
                        progress();
                        Need(e.FullName.StartsWith(p.root,StringComparison.Ordinal),"压缩包根目录不匹配。");
                        string rel=e.FullName.Substring(p.root.Length);
                        Need(names.Add(rel)&&rel.IndexOfAny(new[]{':','\\'})<0&&!rel.Split('/').Any(s=>s.Length==0||s=="."||s==".."||s.EndsWith(".")||s.EndsWith(" ")),
                            "压缩包包含不支持的文件名。");
                        var dest=Path.GetFullPath(Path.Combine(temp,rel));
                        Need(dest.StartsWith(temp+"\\",StringComparison.OrdinalIgnoreCase)&&(total+=e.Length)<=p.expanded,"压缩包越界。");
                        Directory.CreateDirectory(Extended(Path.GetDirectoryName(dest)));
                        using(var src=e.Open())using(var dst=new FileStream(Extended(dest),FileMode.CreateNew,FileAccess.Write,FileShare.None))src.CopyTo(dst);
                    }
                    Need(total==p.expanded,"压缩包不完整。");
                }
                VerifyInstall(p,temp);
                progress();
                Directory.Move(temp,target);
                installed=true;
                }finally{if(!installed)RemoveStaging(temp);}
            }
        } else VerifyInstall(p,target);
        Put(Receipt(p.version),signed);
    }
    static Selection Decode(string raw) {
        if(raw==null)return null;
        var s=Parse<Selection>(raw);
        Need(s!=null&&VersionFormat.IsMatch(s.version)&&(s.previous==null||VersionFormat.IsMatch(s.previous))&&
             (s.restore==null||VersionFormat.IsMatch(s.restore)),"程序索引无效。");
        return s;
    }
    internal Selection Current() {return Decode(Optional(active));}
    internal Package Trusted(string version,string build) {
        Need(VersionFormat.IsMatch(version),"版本号无效。");
        var p=ReadPackage(Text(Receipt(version)),version,false);
        Need(p.build==build,"安装记录不匹配。");
        VerifyInstall(p,App(p));
        return p;
    }

    internal bool Compatible(string text,Package target) {
        if(text==null)return true;
        var h=Parse<Head>(text.TrimStart('\uFEFF'));
        Version v;
        Need(Version.TryParse((h.build??"").Split('-')[0],out v),"无法识别现有档案版本。");
        string version=target.legacy&&target.channel=="lite"?"0.8.26":target.version;
        return v<=new Version(version);
    }
    internal bool CanAdopt(Package old) {return Compatible(Optional(head),old);}
    void ValidateProfile(string text) {
        if(text==null)return;
        var h=Parse<Head>(text.TrimStart('\uFEFF'));
        Need(h!=null&&h.schema==1&&Regex.IsMatch(h.token,@"^\d{8}-\d{6}-[a-f0-9]{10}$")&&
             Path.IsPathRooted(h.folder)&&CI.Equals(Path.GetFullPath(h.folder),h.folder)&&
             (h.home==null||CI.Equals(h.home,Vault)),"档案索引与安装位置不一致。");
        string own=Path.Combine(Vault,"Profiles",h.token);
        Need(CI.Equals(own,h.folder)||(CI.Equals(h.home,Vault)&&h.folder.EndsWith("\\Profiles\\"+h.token,StringComparison.OrdinalIgnoreCase)
             &&Regex.IsMatch(Path.GetFileName(Path.GetDirectoryName(Path.GetDirectoryName(h.folder))),@"\ASo1Mate-\d{8}-\d{6}-[a-f0-9]{10}\z")),
             "档案索引指向了其他位置。请先使用原版确认并备份迁移的档案。");
        var file=Path.Combine(h.folder,"profile-schema.json");
        var mark=Parse<Head>(Text(file).TrimStart('\uFEFF'));
        Need(mark.schema==1&&CI.Equals(h.folder,mark.folder)&&CI.Equals(mark.home,h.home)&&mark.token==h.token&&
             mark.build==h.build&&File.Exists(Path.Combine(h.folder,"CompanionProfile-v3","pet-profile.json")),"档案代不完整或与原安装不符。");
    }
    // The player seals the old generation before its first write into a new one.
    // Keep the exact previous head. Never downgrade the newer generation in place.
    void SaveHistory(string body) {
        string dir=Path.Combine(Apps,"history");
        Plain(dir);Directory.CreateDirectory(dir);
        Put(Path.Combine(dir,DateTime.UtcNow.ToString("yyyyMMddHHmmss")+"-"+Guid.NewGuid().ToString("N")+".json"),body);
    }
    void WriteHead(string text) {
        if(text!=null)Put(head,text);
        else if(File.Exists(head))File.Move(head,Path.Combine(Vault,"retained-"+Guid.NewGuid().ToString("N")+".json"));
    }
    void RecoverLocked() {
        if(!File.Exists(journal))return;
        var j=Parse<Journal>(Text(journal));
        string state=Optional(active),current=Optional(head);
        Need((state==j.from||state==j.to)&&(current==j.before||current==j.after),
             "检测到中断后档案又有变化，已保留所有版本，请核对后再操作。");
        // The program selector is committed last. Incomplete transactions revert.
        var wanted=state==j.to?j.after:j.before;
        if(current!=wanted){ValidateProfile(wanted);WriteHead(wanted);}
        File.Delete(journal);
    }
    void Commit(Selection s,string before,string after) {
        var change=new Journal{from=Optional(active),to=Json(s),before=before,after=after};
        if(before!=after)SaveHistory(Json(change));
        Put(journal,Json(change));
        try{
            if(before!=after)WriteHead(after);
            Put(active,change.to);
            File.Delete(journal);
        }catch{RecoverLocked();throw;}
    }
    static FileStream Lock(string path) {
        Plain(path);
        try{return new FileStream(path,FileMode.OpenOrCreate,FileAccess.ReadWrite,FileShare.None);}
        catch(IOException){throw new IOException("请先退出对应版本的桌宠和其他安装向导，然后重试。");}
    }
    internal void Exclusive(Action action,bool launch=false) {
        Directory.CreateDirectory(Apps);
        using(var gate=Lock(Path.Combine(Apps,"update.lock"))){
            bool vault=Directory.Exists(Vault);
            using(var session=vault?Lock(Path.Combine(Vault,"session.lock")):null)
            using(var ops=vault?Lock(Path.Combine(Vault,"operation.lock")):null) {
                RecoverLocked();
                Need(launch||(!File.Exists(Path.Combine(Vault,"pending.json"))&&!File.Exists(Path.Combine(Vault,"opening.json"))),
                     "档案有待完成的变更，请先打开当前版本完成切换并正常退出。");
                action();
            }
        }
    }
    internal void Select(Package target,bool rollback) {
        Selection prior=Current();
        string before=Optional(head);
        ValidateProfile(before);
        var next=new Selection{version=target.version,build=target.build};
        if(rollback) {
            Need(prior!=null&&prior.previous==target.version&&prior.previousBuild==target.build,"没有对应的上一版本。");
            ValidateProfile(prior.previousHead);
            Need(Compatible(prior.previousHead,target),"上一版本无法读取对应档案，已取消回退。");
            next.restore=prior.version;next.restoreBuild=prior.build;next.restoreHead=before;
            Commit(next,before,prior.previousHead);
        }else{
            Need(Compatible(before,target),"目标程序比档案版本旧，已取消切换。");
            if(prior!=null){
                if(prior.version==next.version){
                    Need(prior.build==next.build,"同一版本对应多个构建，请检查发行包。");
                    return;
                }
                Need(new Version(next.version)>new Version(prior.version),"较低版本须通过回退操作使用。");
                next.previous=prior.version;next.previousBuild=prior.build;next.previousHead=before;
            }
            Commit(next,before,before);
        }
    }
    internal Package Restore(Action progress){
        var old=Current();
        Need(old!=null&&old.restore!=null,"没有可恢复的新版。");
        var target=Trusted(old.restore,old.restoreBuild);
        Need(new Version(target.version)>new Version(old.version),"版本顺序错误。");
        string before=Optional(head);
        ValidateProfile(before);ValidateProfile(old.restoreHead);
        Need(Compatible(old.restoreHead,target),"待恢复档案与程序不匹配。");
        progress();
        Commit(new Selection{version=target.version,build=target.build,previous=old.version,
               previousBuild=old.build,previousHead=before},before,old.restoreHead);
        return target;
    }
    internal Package Rollback(Action progress){
        var old=Current();
        Need(old!=null&&old.previous!=null,"尚无可回退的上一版本。");
        var target=Trusted(old.previous,old.previousBuild);
        progress();
        Select(target,true);
        return target;
    }
    internal Package Apply(string signed,string archive,bool legacy,Action progress){
        Package target=ReadPackage(signed,null,legacy);
        var current=Current();
        if(current!=null) {
            Need(new Version(target.version)>=new Version(current.version),"已安装更新版本。");
            if(current.version!=target.version) Trusted(current.version,current.build);
            else Need(target.build==current.build,"同一版本下禁止替换构建。");
        }
        Install(signed,target,archive,progress);
        progress();
        Select(target,false);
        return target;
    }
}
