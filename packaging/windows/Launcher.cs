using System;
using System.Diagnostics;
using System.IO;
using System.Net;
using System.Text;
using System.Collections.Generic;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Text.RegularExpressions;
using System.Threading;
using System.Web.Script.Serialization;
using System.Windows.Forms;
using Microsoft.Win32;

[assembly:AssemblyTitle("随行Codex")]
[assembly:AssemblyProduct("随行Codex")]
[assembly:AssemblyDescription("打开本机随行Codex 管理页")]
[assembly:AssemblyVersion("0.0.0.0")]
[assembly:AssemblyFileVersion("0.0.0.0")]
internal static class Entry {
    static readonly string Here=AppDomain.CurrentDomain.BaseDirectory;
    static readonly string Node=Path.Combine(Here,"tools","node.exe");
    static readonly string Store=Path.Combine(Environment.GetEnvironmentVariable("LOCALAPPDATA"),"SuixingCodexCommunity-v01");
    static readonly string Host=Path.Combine(Store,"host.json");
    const string RunKey=@"Software\Microsoft\Windows\CurrentVersion\Run";
    const string RunName="SuiXingCodexDesktop";
    const int Disabled=10, Unavailable=11;
    // Only the MSI launcher in its per-user location may manage this one value.
    // Never read a command from the UI, replace a foreign value, or override
    // the Windows startup app preferences.
    static int Startup(string action) {
        var local=Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData);
        if(String.IsNullOrEmpty(local))return Unavailable;
        var exe=Path.Combine(local,"Programs","SuiXingCodexDesktop","SuiXing.exe");
        if(!String.Equals(Assembly.GetExecutingAssembly().Location,exe,StringComparison.OrdinalIgnoreCase)||
            (File.GetAttributes(Path.GetDirectoryName(exe))&FileAttributes.ReparsePoint)!=0||
            (File.GetAttributes(exe)&FileAttributes.ReparsePoint)!=0)return Unavailable;
        string command="\""+exe+"\" --background";
        bool enable=action=="--startup-on",disable=action=="--startup-off";
        if(command.Length>260&&!disable)return Unavailable;
        using(var key=enable?Registry.CurrentUser.CreateSubKey(RunKey):Registry.CurrentUser.OpenSubKey(RunKey,disable)){
            if(key==null)return disable?0:Disabled;
            var existing=key.GetValue(RunName,null,RegistryValueOptions.DoNotExpandEnvironmentNames);
            if(existing!=null&&(key.GetValueKind(RunName)!=RegistryValueKind.String||
                !String.Equals(existing as string,command,StringComparison.Ordinal)))return Unavailable;
            if(disable){
                if(existing!=null)key.DeleteValue(RunName,false);
                return 0;
            }
            if(existing!=null)return 0;
            if(!enable)return Disabled;
            key.SetValue(RunName,command,RegistryValueKind.String);
            return 0;
        }
    }
    static readonly JavaScriptSerializer JS=new JavaScriptSerializer();
    sealed class Instance {
        public int pid {get;set;}
        public int port {get;set;}
        public string instance {get;set;}
    }
    static string Discover() {
        try {
            var pinfo=new ProcessStartInfo(Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.System),"WindowsPowerShell","v1.0","powershell.exe"),
              "-NoLogo -NoProfile -NonInteractive -Command \"$env:PSModulePath=Join-Path $PSHOME Modules; [Console]::OutputEncoding=[Text.Encoding]::UTF8; (Get-AppxPackage -Name OpenAI.Codex | Select-Object -First 1).InstallLocation\""){
                UseShellExecute=false,CreateNoWindow=true,RedirectStandardOutput=true,RedirectStandardError=true,StandardOutputEncoding=Encoding.UTF8
            };
            using(var p=Process.Start(pinfo)) {
                if(!p.WaitForExit(9000))return null;
                var folder=p.StandardOutput.ReadToEnd().Trim().TrimStart('\uFEFF');
                if(!Path.IsPathRooted(folder))return null;
                var file=Path.Combine(folder,"app","resources","codex.exe");
                if(File.Exists(file))return file;
            }
        } catch {}
        return null;
    }
    static Instance ReadHost() {
        try {
            if(!File.Exists(Host))return null;
            var v=JS.Deserialize<Instance>(File.ReadAllText(Host));
            if(v==null||v.port<1024||v.port>65535||!Regex.IsMatch(v.instance,"^[0-9a-f]{32}$"))return null;
            using(var p=Process.GetProcessById(v.pid)) {
                if(p.HasExited||!String.Equals(p.ProcessName,"node",StringComparison.OrdinalIgnoreCase))return null;
                var check=(HttpWebRequest)WebRequest.Create("http://127.0.0.1:"+v.port+"/_local/instance");
                check.AllowAutoRedirect=false;check.Timeout=2000;check.Proxy=null;check.Headers["X-Panel"]="1";
                using(var reply=check.GetResponse())
                using(var reader=new StreamReader(reply.GetResponseStream())){
                    var challenge=JS.Deserialize<Dictionary<string,string>>(reader.ReadToEnd());
                    if(!challenge.ContainsKey("instance")||challenge["instance"]!=v.instance)return null;
                }
            }
            return v;
        } catch {return null;}
    }
    static Instance StartLocal() {
        var start=new ProcessStartInfo(Node,"server.mjs"){
            WorkingDirectory=Here,UseShellExecute=false,CreateNoWindow=true,WindowStyle=ProcessWindowStyle.Hidden
        };
        foreach(var key in new[]{"NODE_OPTIONS","NODE_PATH","NODE_EXTRA_CA_CERTS","NODE_REPL_HISTORY","SUIXING_CODEX_BIN","OPENAI_API_KEY","CODEX_API_KEY","GH_TOKEN","GITHUB_TOKEN"})start.EnvironmentVariables.Remove(key);
        string exe=Discover();
        if(!String.IsNullOrEmpty(exe))start.EnvironmentVariables["SUIXING_CODEX_BIN"]=exe;
        using(var p=Process.Start(start)){
            for(int i=0;i<200;i++){
                Thread.Sleep(150);
                Instance h=ReadHost();
                if(h!=null&&h.pid==p.Id)return h;
                if(p.HasExited)break;
            }
        }
        throw new Exception("无法启动本机服务。请确认安装完整，并检查个人文件夹和本地应用数据目录是否可写。");
    }
    static string Key() {
        var bytes=new byte[32];
        using(var rng=RandomNumberGenerator.Create()){rng.GetBytes(bytes);}
        return BitConverter.ToString(bytes).Replace("-","").ToLowerInvariant();
    }
    static string WriteTicket(Instance h){
        string key=Key();
        string dest=Path.Combine(Store,"open-"+h.instance+".key");
        if(File.Exists(dest))File.Delete(dest);
        using(var file=new FileStream(dest,FileMode.CreateNew,FileAccess.Write,FileShare.None)){
            byte[] data=Encoding.ASCII.GetBytes(key);
            file.Write(data,0,data.Length);
        }
        return key;
    }
    static int Verify(string origin,string key) {
        try {
            var jar=new CookieContainer();
            var req=(HttpWebRequest)WebRequest.Create(origin+"/unlock");
            req.Proxy=null;req.Timeout=4000;req.AllowAutoRedirect=false;req.Method="POST";
            req.ContentType="application/json";req.Headers["Origin"]=origin;req.Headers["X-Panel"]="1";req.CookieContainer=jar;
            byte[] buf=Encoding.UTF8.GetBytes("{\"key\":\""+key+"\"}");
            req.ContentLength=buf.Length;
            using(var st=req.GetRequestStream()){st.Write(buf,0,buf.Length);}
            using(var res=req.GetResponse()){ }
            req=(HttpWebRequest)WebRequest.Create(origin+"/admin/status");
            req.Proxy=null;req.Timeout=4000;req.AllowAutoRedirect=false;req.Headers["X-Panel"]="1";req.CookieContainer=jar;
            using(var res=req.GetResponse())
            using(var reader=new StreamReader(res.GetResponseStream())){
                var data=JS.Deserialize<Dictionary<string,object>>(reader.ReadToEnd());
                if(data.ContainsKey("network") && data.ContainsKey("roots"))return 0;
            }
        } catch {}
        return 3;
    }
    [STAThread]
    static int Main(string[] args){
        bool check=args.Length==1&&args[0]=="--check";
        bool background=args.Length==1&&args[0]=="--background";
        bool startup=args.Length==1&&(args[0]=="--startup-on"||args[0]=="--startup-off"||args[0]=="--startup-status");
        if(args.Length!=0&&!check&&!background&&!startup)return 4;
        try{
            if(startup)return Startup(args[0]);
            using(var m=new Mutex(false,@"Local\SuiXingCodexDesktopLauncher")){
                try { if(!m.WaitOne(30000))return 2; }catch(AbandonedMutexException){}
                try{
                    // A delayed logon invocation may arrive after opt-out.
                    if(background&&Startup("--startup-status")!=0)return Disabled;
                    Directory.CreateDirectory(Store);
                    if((File.GetAttributes(Store)&FileAttributes.ReparsePoint)!=0)throw new Exception("个人数据文件夹必须是普通本地目录。");
                    var h=ReadHost()??StartLocal();
                    if(background)return 0;
                    var origin="http://127.0.0.1:"+h.port;
                    string key=WriteTicket(h);
                    if(check)return Verify(origin,key);
                    Process.Start(new ProcessStartInfo(origin+"/open#"+key){UseShellExecute=true});
                } finally {m.ReleaseMutex();}
            }
            return 0;
        }catch(Exception){
            if(args.Length==0)MessageBox.Show("暂时无法打开随行Codex。请确认已设置默认浏览器、安装文件完整，且个人文件夹和本地应用数据目录可写。若问题持续，请先退出本工具再修复安装。","随行Codex",MessageBoxButtons.OK,MessageBoxIcon.Warning);
            return 1;
        }
    }
}
