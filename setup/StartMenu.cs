using System;
using System.IO;

// Keep the stable launcher outside apps/<version>, so a rollback cannot leave
// a shortcut pointing at an inactive version. Only create links after consent.
internal static class StartMenu {
    internal static void Install(string binary,string apps,string programs) {
        string home=Path.GetDirectoryName(apps);
        string hash;
        using(var image=File.OpenRead(binary))hash=UpdateStore.Hash(image);
        string folder=Path.Combine(home,"Setup",hash);
        string menu=Path.Combine(programs,"So1Lab");
        UpdateStore.Plain(menu);UpdateStore.Plain(folder);
        Directory.CreateDirectory(folder);Directory.CreateDirectory(menu);
        string target=Path.Combine(folder,"So1MateSetup.exe");
        UpdateStore.Plain(target);
        if(!File.Exists(target))File.Copy(binary,target);
        using(var image=File.OpenRead(target))UpdateStore.Need(hash==UpdateStore.Hash(image),"向导副本不完整。");
        dynamic shell=Activator.CreateInstance(Type.GetTypeFromProgID("WScript.Shell",true));
        foreach(bool launch in new[]{false,true}){
            string path=Path.Combine(menu,launch?"守一桌伴 · 独立版.lnk":"守一桌伴 · 版本管理.lnk");
            UpdateStore.Plain(path);
            dynamic link=shell.CreateShortcut(path);
            if(File.Exists(path)){
                string prior=link.TargetPath;
                if(!prior.StartsWith(Path.Combine(home,"Setup")+"\\",StringComparison.OrdinalIgnoreCase))
                    throw new IOException("已保留同名的其他快捷方式。");
            }
            link.TargetPath=target;
            link.WorkingDirectory=folder;
            link.Arguments=launch?"--launch":"--channel standalone";
            link.Description=launch?"打开当前独立版":"更新、回退或恢复守一桌伴";
            link.Save();
        }
    }
}
