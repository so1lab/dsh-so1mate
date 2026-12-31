using System;
using System.IO;
using System.Net;
using System.Net.Http;
using System.Net.Http.Headers;
using System.Text;
using System.Threading;
using System.Threading.Tasks;

// The public installer has no user-supplied feed URL. The test build can serve
// the same signed catalog and ZIPs from the loopback interface.
internal sealed class WindowsFeed : IDisposable {
    const string Official="https://github.com/so1lab/dsh-so1mate/releases/download/";
    string source=Official;
    readonly HttpClient client;
    internal WindowsFeed(){
        ServicePointManager.SecurityProtocol |= SecurityProtocolType.Tls12;
        client=new HttpClient(new HttpClientHandler{UseCookies=false}){Timeout=TimeSpan.FromSeconds(65)};
        client.DefaultRequestHeaders.UserAgent.ParseAdd("So1Mate-Setup/1.1");
        client.DefaultRequestHeaders.CacheControl=new CacheControlHeaderValue{NoCache=true};
    }
#if RELEASE_QA
    internal WindowsFeed(string test):this(){
        if(test=="official")return;
        var uri=new Uri(test);
        UpdateStore.Need(uri.Host=="127.0.0.1"&&uri.Scheme=="http"&&uri.AbsolutePath=="/"&&uri.IsLoopback,
                         "Only a local QA server is allowed");
        source=uri.AbsoluteUri;
    }
#endif
    public void Dispose(){client.Dispose();}
    internal static void Consumed(UpdateStore store,Package pkg,string path){
        if(path!=Path.Combine(store.Apps,"downloads",pkg.sha256+".part"))return;
        try{UpdateStore.Plain(path);File.Delete(path);}
        catch(IOException){}catch(UnauthorizedAccessException){}
    }
    string Link(Package pkg){
        if(!pkg.legacy)return source+"players-"+pkg.version+"/"+pkg.file;
        if(pkg.channel=="lite")return source+"v0.5.0/"+pkg.file;
        return (source==Official?"https://github.com/so1lab/So1Mate/releases/download/":source)+"v1.0.2/"+pkg.file;
    }
    internal async Task<string> Catalog(CancellationToken token){
        using(var buffer=new MemoryStream()){
            await Transfer(source+"windows-stable/So1Mate-Windows.json",buffer,1048576,false,null,token);
            return new UTF8Encoding(false,true).GetString(buffer.ToArray());
        }
    }
    async Task Transfer(string url,Stream dst,long maximum,bool exact,Action<long,long> onBytes,CancellationToken token){
        long offset=dst.Length;
        using(var req=new HttpRequestMessage(HttpMethod.Get,url)){
            if(offset>0)req.Headers.Range=new RangeHeaderValue(offset,null);
            using(var resp=await client.SendAsync(req,HttpCompletionOption.ResponseHeadersRead,token)){
                var final=resp.RequestMessage.RequestUri;
                UpdateStore.Need(final.Scheme=="https"||(source!=Official&&final.IsLoopback),"下载地址不受支持。");
                resp.EnsureSuccessStatusCode();
                if(resp.StatusCode==HttpStatusCode.PartialContent){
                    var range=resp.Content.Headers.ContentRange;
                    UpdateStore.Need(exact&&range!=null&&range.Unit=="bytes"&&range.From==offset&&range.Length==maximum&&range.To==maximum-1,
                                     "续传范围错误，未切换程序。");
                }else{
                    UpdateStore.Need(resp.StatusCode==HttpStatusCode.OK,"下载响应异常。");
                    // Server ignored Range. Restart in our own temporary file only.
                    if(offset>0){dst.SetLength(0);offset=0;}
                }
                if(resp.Content.Headers.ContentLength.HasValue){
                    long size=resp.Content.Headers.ContentLength.Value;
                    UpdateStore.Need(exact?size==maximum-offset:size<=maximum,"下载大小与发行清单不一致。");
                }
                dst.Position=offset;
                using(var input=await resp.Content.ReadAsStreamAsync())
                using(var cts=CancellationTokenSource.CreateLinkedTokenSource(token))
                using(cts.Token.Register(()=>resp.Dispose())){
                    var buffer=new byte[262144];
                    long previous=0;
                    try{
                        for(;;){
                            cts.CancelAfter(45000);
                            var n=await input.ReadAsync(buffer,0,buffer.Length,cts.Token);
                            if(n==0)break;
                            offset+=n;
                            UpdateStore.Need(offset<=maximum,"下载内容过大。");
                            await dst.WriteAsync(buffer,0,n,token);
                            if(onBytes!=null&&(offset-previous>=1048576||offset==maximum)){onBytes(offset,maximum);previous=offset;}
                        }
                    }catch(Exception){
                        token.ThrowIfCancellationRequested();
                        if(cts.IsCancellationRequested)throw new IOException("接收文件超时。");
                        throw;
                    }
                }
                if(exact&&offset!=maximum)throw new EndOfStreamException("下载中断，重试可续传。");
            }
        }
    }
    internal async Task<string> Download(UpdateStore store,Package pkg,Action<long,long> onBytes,CancellationToken token){
        string dir=Path.Combine(store.Apps,"downloads");
        UpdateStore.Plain(dir);Directory.CreateDirectory(dir);
        string path=Path.Combine(dir,pkg.sha256+".part");
        UpdateStore.Plain(path);
        using(var file=new FileStream(path,FileMode.OpenOrCreate,FileAccess.ReadWrite,FileShare.None,262144,true)){
            if(file.Length>pkg.size)file.SetLength(0);
            for(int retry=0;;retry++){
                token.ThrowIfCancellationRequested();
                try{
                    if(file.Length<pkg.size)await Transfer(Link(pkg),file,pkg.size,true,onBytes,token);
                    await file.FlushAsync(token);
                    token.ThrowIfCancellationRequested();
                    file.Position=0;
                    if(await Task.Run(()=>UpdateStore.Hash(file))==pkg.sha256)return path;
                    file.SetLength(0);
                    throw new InvalidDataException("运行包校验失败，请重新下载。当前版本未更改。");
                }catch(Exception ex){
                    token.ThrowIfCancellationRequested();
                    if(retry>=2||ex is InvalidDataException||!(ex is HttpRequestException||ex is IOException||ex is TaskCanceledException))throw;
                }
                await Task.Delay(500*(retry+1),token);
            }
        }
    }
}
