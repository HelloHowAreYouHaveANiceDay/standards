// Compile with the Windows .NET Framework 4.8 x64 compiler. No service or elevation.
using System;
using System.ComponentModel;
using System.Text;
using System.IO;
using System.Runtime.InteropServices;
using System.Collections.Generic;
using System.Security.Principal;
using System.Security.AccessControl;
using System.Web.Script.Serialization;

class Worker {
    public class Request {
        public int version {get;set;}
        public string kind {get;set;}
        public string program {get;set;}
        public string work {get;set;}
        public int timeout {get;set;}
        public string[] argv {get;set;}
        public Dictionary<string,string> env {get;set;}
    }
    [StructLayout(LayoutKind.Sequential)]
    struct Startup {
        public int size;
        public IntPtr reserved, desktop, title;
        public int x,y,w,h,cx,cy,fill,flags;
        public short show, bytes;
        public IntPtr extra, input, output, error, attributes;
    }
    [StructLayout(LayoutKind.Sequential)]
    struct Child { public IntPtr process, thread; public uint pid, tid; }

    [DllImport("userenv.dll",CharSet=CharSet.Unicode)]
    static extern int CreateAppContainerProfile(string name,string display,string desc,IntPtr capabilities,int count,out IntPtr sid);
    [DllImport("userenv.dll",CharSet=CharSet.Unicode)]
    static extern int DeleteAppContainerProfile(string name);
    [DllImport("userenv.dll",CharSet=CharSet.Unicode)]
    static extern int DeriveAppContainerSidFromAppContainerName(string name, out IntPtr sid);
    [DllImport("kernel32.dll",SetLastError=true)]
    static extern IntPtr CreateJobObjectW(IntPtr sa, IntPtr name);
    [DllImport("kernel32.dll",SetLastError=true)]
    static extern bool SetInformationJobObject(IntPtr job,int kind,IntPtr data,int size);
    [DllImport("kernel32.dll",SetLastError=true)]
    static extern bool QueryInformationJobObject(IntPtr job,int kind,IntPtr data,int size,IntPtr length);
    [DllImport("kernel32.dll",SetLastError=true)]
    static extern bool TerminateJobObject(IntPtr job,uint code);
    [DllImport("kernel32.dll",SetLastError=true)]
    static extern bool InitializeProcThreadAttributeList(IntPtr list,int count,int flags,ref IntPtr size);
    [DllImport("kernel32.dll",SetLastError=true)]
    static extern bool UpdateProcThreadAttribute(IntPtr list,int flags,IntPtr key,IntPtr data,IntPtr size,IntPtr prev,IntPtr length);
    [DllImport("kernel32.dll",SetLastError=true)]
    static extern IntPtr GetStdHandle(int type);
    [DllImport("kernel32.dll",SetLastError=true)]
    static extern bool SetHandleInformation(IntPtr h,int mask,int flags);
    [DllImport("kernel32.dll",SetLastError=true,CharSet=CharSet.Unicode)]
    static extern bool CreateProcessW(string exe,StringBuilder cmd,IntPtr ps,IntPtr ts,bool inherit,int flags,
        IntPtr env,string cwd,ref Startup si,out Child pi);
    [DllImport("kernel32.dll",SetLastError=true)]
    static extern uint WaitForSingleObject(IntPtr process,uint ms);
    [DllImport("kernel32.dll",SetLastError=true)]
    static extern bool GetExitCodeProcess(IntPtr process,out uint code);

    // This single-use observer owns all handles until exit. Only the three
    // standard streams may cross into the child. The job handle never does.
    static void Check(bool ok,string op) {
        if (!ok) throw new Win32Exception(Marshal.GetLastWin32Error(), op);
    }
    static IntPtr Block(int bytes) {
        var p = Marshal.AllocHGlobal(bytes);
        Marshal.Copy(new byte[bytes],0,p,bytes);
        return p;
    }
    static void Attribute(IntPtr list,int key,IntPtr data,int size) {
        Check(UpdateProcThreadAttribute(list,0,(IntPtr)key,data,(IntPtr)size,IntPtr.Zero,IntPtr.Zero),"attribute "+key);
    }
    static void Grant(string path,SecurityIdentifier sid,FileSystemRights rights) {
        var acl=Directory.GetAccessControl(path);
        acl.AddAccessRule(new FileSystemAccessRule(sid,rights,InheritanceFlags.ContainerInherit|InheritanceFlags.ObjectInherit,
            PropagationFlags.None,AccessControlType.Allow));
        Directory.SetAccessControl(path,acl);
    }
    static int Run(Request r) {
        if (IntPtr.Size!=8 || r==null || r.version!=1 ||
            (r.kind!="command" && r.kind!="probe" && r.kind!="cleanup") ||
            (r.kind!="cleanup" && (r.timeout<1 || r.timeout>3600000 || String.IsNullOrEmpty(r.program) || r.program.IndexOfAny(new[]{'\0','\r','\n'})>=0 ||
            r.argv==null || r.env==null)) || !Path.IsPathRooted(r.work) || Path.GetFullPath(r.work)!=r.work ||
            Path.GetFileName(r.work)!="worker") throw new Exception("invalid request");
        var root=Path.GetDirectoryName(r.work);
        var tools=Path.Combine(root,"toolkit");
        var home=Path.Combine(root,"scratch");
        var state=Path.Combine(root,"container.id");
        if (!Path.GetFileName(root).StartsWith("bim-builder-",StringComparison.Ordinal) ||
            !Directory.Exists(tools) || !Directory.Exists(r.work)) throw new Exception("invalid layout");
        if (r.kind=="cleanup") {
            if (File.Exists(state)) {
                var prior="Builder."+Guid.ParseExact(File.ReadAllText(state),"N").ToString("N");
                Marshal.ThrowExceptionForHR(DeleteAppContainerProfile(prior));
                File.Delete(state);
            }
            return 0;
        }
        bool fresh=!File.Exists(state);
        var name="Builder."+ (fresh?Guid.NewGuid():Guid.ParseExact(File.ReadAllText(state),"N")).ToString("N");
        IntPtr sid;
        Marshal.ThrowExceptionForHR(fresh?CreateAppContainerProfile(name,name,name,IntPtr.Zero,0,out sid):DeriveAppContainerSidFromAppContainerName(name,out sid));
        if (fresh) {
            // Never re-ACL a tree after a candidate has been launched.
            File.WriteAllText(state,name.Substring(8));
            Directory.CreateDirectory(home);
            Directory.CreateDirectory(Path.Combine(home,"Packages",name.ToLowerInvariant(),"AC","Temp"));
            var cargo=Directory.CreateDirectory(Path.Combine(home,"cargo"));
            var config=Path.Combine(tools,"cargo-config.toml");
            if(File.Exists(config)) File.WriteAllText(Path.Combine(cargo.FullName,"config.toml"),
                File.ReadAllText(config).Replace("@VENDOR@",Path.Combine(tools,"vendor").Replace('\\','/')));
            var id=new SecurityIdentifier(sid);
            Grant(tools,id,FileSystemRights.ReadAndExecute);
            Grant(r.work,id,FileSystemRights.Modify);
            Grant(home,id,FileSystemRights.Modify);
        }
        var sys=Environment.SystemDirectory;
        var cmd=Path.Combine(sys,"cmd.exe");
        var vars=new SortedDictionary<string,string>(StringComparer.OrdinalIgnoreCase);
        vars["PATH"]=Path.Combine(tools,"bin")+";"+Path.Combine(tools,"rust","bin")+";"+Path.Combine(tools,"gcc","bin")+";"+sys;
        vars["SystemRoot"]=vars["WINDIR"]=Path.GetDirectoryName(sys);
        vars["ComSpec"]=cmd;
        vars["PATHEXT"]=".COM;.EXE;.BAT;.CMD";
        vars["TEMP"]=vars["TMP"]=vars["TMPDIR"]=vars["HOME"]=vars["USERPROFILE"]=vars["APPDATA"]=vars["LOCALAPPDATA"]=home;
        // Node realpath walks inaccessible drive ancestors under an AppContainer.
        vars["NODE_OPTIONS"]="--preserve-symlinks-main --preserve-symlinks";
        vars["CARGO_HOME"]=Path.Combine(home,"cargo");
        vars["CARGO_NET_OFFLINE"]="true";
        vars["GIT_CONFIG_NOSYSTEM"]="1";
        vars["GIT_TERMINAL_PROMPT"]="0";
        vars["NUMBER_OF_PROCESSORS"]=Environment.ProcessorCount.ToString();
        foreach (var pair in r.env) {
            if (!System.Text.RegularExpressions.Regex.IsMatch(pair.Key,@"\ACI_(PORT_BASE_\d+|(LOCAL_)?(ATTEMPT|SUITE))\z") ||
                pair.Value.IndexOf('\0')>=0) throw new Exception("invalid environment");
            vars[pair.Key]=pair.Value;
        }
        var block=new StringBuilder();
        foreach(var pair in vars) block.Append(pair.Key+"="+pair.Value+"\0");
        var env=Marshal.StringToHGlobalUni(block.ToString());
        var line=r.program;
        if(r.kind=="probe") {
            foreach(var arg in r.argv) {
                if (!System.Text.RegularExpressions.Regex.IsMatch(arg,@"\A[a-zA-Z0-9./:_=-]+\z")) throw new Exception("invalid probe");
                line+=" "+arg;
            }
        } else if(r.argv.Length!=0) throw new Exception("invalid command");
        var args=new StringBuilder("\""+cmd+"\" /d /s /c \""+line+"\"");
        var job=CreateJobObjectW(IntPtr.Zero,IntPtr.Zero);
        Check(job!=IntPtr.Zero,"job");
        // JOBOBJECT_EXTENDED_LIMIT_INFORMATION on x64. Kill on observer
        // exit, no breakaway, bounded process count and total committed memory.
        var limits=Block(144);
        Marshal.WriteInt32(limits,16,0x2208);
        Marshal.WriteInt32(limits,40,256);
        Marshal.WriteInt64(limits,120,8L<<30);
        Check(SetInformationJobObject(job,9,limits,144),"job limits");
        var si=new Startup();
        si.size=Marshal.SizeOf(si);
        si.flags=0x100;
        var handles=Block(24);
        for(int n=0;n<3;n++) {
            var h=GetStdHandle(-10-n);
            Check(SetHandleInformation(h,1,1),"stdio");
            Marshal.WriteIntPtr(handles,n*8,h);
        }
        si.input=Marshal.ReadIntPtr(handles,0); si.output=Marshal.ReadIntPtr(handles,8); si.error=Marshal.ReadIntPtr(handles,16);
        var size=IntPtr.Zero;
        InitializeProcThreadAttributeList(IntPtr.Zero,3,0,ref size);
        si.attributes=Block(size.ToInt32());
        Check(InitializeProcThreadAttributeList(si.attributes,3,0,ref size),"attribute list");
        var caps=Block(24);
        Marshal.WriteIntPtr(caps,sid);
        Attribute(si.attributes,0x20009,caps,24); // SECURITY_CAPABILITIES, no capabilities
        var jobs=Block(8);
        Marshal.WriteIntPtr(jobs,job);
        Attribute(si.attributes,0x2000d,jobs,8); // JOB_LIST before any candidate instruction
        Attribute(si.attributes,0x20002,handles,24);
        Child child;
        Check(CreateProcessW(cmd,args,IntPtr.Zero,IntPtr.Zero,true,0x08080400,env,
            r.kind=="probe"?tools:r.work,ref si,out child),"create AppContainer process");
        uint wait=WaitForSingleObject(child.process,(uint)r.timeout);
        uint status;
        Check(GetExitCodeProcess(child.process,out status),"exit code");
        Check(TerminateJobObject(job,125),"terminate job");
        var accounting=Block(48);
        for(int i=0;;i++) {
            Check(QueryInformationJobObject(job,1,accounting,48,IntPtr.Zero),"accounting");
            if(Marshal.ReadInt32(accounting,40)==0) break;
            if(i>=500) throw new Exception("job did not drain");
            System.Threading.Thread.Sleep(10);
        }
        if(wait!=0) throw new Exception("worker deadline or wait failure");
        if (status>=0xc0000000 || status==9009) throw new Exception("worker startup or runtime failure "+status.ToString("X"));
        return status==0?0:1;
    }
    static int Main() {
        try { return Run(new JavaScriptSerializer().Deserialize<Request>(Console.In.ReadToEnd())); }
        catch(Win32Exception e) { Console.Error.WriteLine(e.Message+" "+e.NativeErrorCode); }
        catch(Exception e) { Console.Error.WriteLine(e.Message); }
        return 2;
    }
}
