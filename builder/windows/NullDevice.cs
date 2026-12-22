// One fixed device, one explicit ACE. No input from a checkout or user profile.
using System;
using System.ComponentModel;
using System.Runtime.InteropServices;
using System.Security.AccessControl;
using System.Security.Principal;
using Microsoft.Win32;
using Microsoft.Win32.SafeHandles;

static class BuilderNullDevice {
    const string Device = @"\\?\GLOBALROOT\Device\Null";
    const string State = @"SOFTWARE\StandardsBuilderNullGrant";
    const int ReadWrite = 0x12019f; // FILE_GENERIC_READ | FILE_GENERIC_WRITE
    const int Dacl = 4;
    static readonly SecurityIdentifier Apps = new SecurityIdentifier("S-1-15-2-1");

    [DllImport("kernel32.dll", CharSet=CharSet.Unicode, SetLastError=true)]
    static extern SafeFileHandle CreateFile(string path, uint access, int share, IntPtr attr,
        int disposition, int flags, IntPtr template);
    [DllImport("advapi32.dll", SetLastError=true)]
    static extern bool GetKernelObjectSecurity(SafeFileHandle handle, int info, byte[] data,
        int length, out int required);
    [DllImport("advapi32.dll", SetLastError=true)]
    static extern bool SetKernelObjectSecurity(SafeFileHandle handle, int info, byte[] data);

    static RawSecurityDescriptor Read(SafeFileHandle handle) {
        var data = new byte[65536];
        int size;
        if (!GetKernelObjectSecurity(handle, Dacl, data, data.Length, out size))
            throw new Win32Exception();
        var descriptor = new RawSecurityDescriptor(data, 0);
        if (descriptor.DiscretionaryAcl == null || descriptor.DiscretionaryAcl.Count == 0)
            throw new Exception("Unexpected empty NUL permissions");
        return descriptor;
    }
    static string Snapshot(RawSecurityDescriptor descriptor) {
        var acl = descriptor.DiscretionaryAcl;
        var bytes = new byte[acl.BinaryLength];
        acl.GetBinaryForm(bytes, 0);
        return Convert.ToBase64String(bytes);
    }
    static bool Granted(RawSecurityDescriptor descriptor) {
        foreach (GenericAce item in descriptor.DiscretionaryAcl) {
            var ace = item as CommonAce;
            if (ace != null && Apps.Equals(ace.SecurityIdentifier) &&
                ace.AceType == AceType.AccessAllowed && (ace.AceFlags & AceFlags.InheritOnly) == 0 &&
                (ace.AccessMask & ReadWrite) == ReadWrite) return true;
        }
        return false;
    }
    static void Add(RawSecurityDescriptor descriptor) {
        if (Granted(descriptor)) return;
        var acl = descriptor.DiscretionaryAcl;
        foreach (GenericAce ace in acl)
            if (ace.AceType != AceType.AccessAllowed || ace.AceFlags != AceFlags.None)
                throw new Exception("Unexpected NUL ACL. Review it manually.");
        acl.InsertAce(acl.Count, new CommonAce(AceFlags.None, AceQualifier.AccessAllowed,
            ReadWrite, Apps, false, null));
    }
    static void Undo(RawSecurityDescriptor descriptor, string before, string after) {
        if (Snapshot(descriptor) == before) return;
        if (Snapshot(descriptor) != after)
            throw new Exception("NUL permissions changed independently. No changes made.");
        var acl = descriptor.DiscretionaryAcl;
        acl.RemoveAce(acl.Count - 1);
        if (Snapshot(descriptor) != before) throw new Exception("Rollback verification failed");
    }
    static void Write(SafeFileHandle handle, RawSecurityDescriptor descriptor, string expected) {
        if (Snapshot(Read(handle)) != expected) throw new Exception("NUL permissions changed during setup");
        var data = new byte[descriptor.BinaryLength];
        descriptor.GetBinaryForm(data, 0);
        if (!SetKernelObjectSecurity(handle, Dacl, data)) throw new Win32Exception();
        if (Snapshot(Read(handle)) != Snapshot(descriptor)) throw new Exception("NUL verification failed");
    }
    static void Test() {
        var d = new RawSecurityDescriptor("D:(A;;GA;;;SY)(A;;GR;;;WD)");
        string before = Snapshot(d);
        Add(d);
        string after = Snapshot(d);
        Add(d);
        if (!Granted(d) || Snapshot(d) != after || d.DiscretionaryAcl.Count != 3)
            throw new Exception("Repeated grant failed");
        var drift = new RawSecurityDescriptor("D:(A;;GA;;;BA)");
        bool refused = false;
        try { Undo(drift, before, after); } catch (Exception) { refused = true; }
        if (!refused) throw new Exception("Drift check failed");
        Undo(d, before, after);
        if (Snapshot(d) != before) throw new Exception("Undo test failed");
        Console.WriteLine("Synthetic grant, idempotency, drift and rollback passed");
    }
    static int Main(string[] args) {
        try {
            if (args.Length != 1) throw new Exception("Expected status, apply, remove or test");
            string op = args[0];
            if (op == "test") { Test(); return 0; }
            if (op != "status" && op != "apply" && op != "remove") throw new Exception("Unknown operation");
            using (var handle = CreateFile(Device, op == "status" ? 0x20000u : 0x60000u,
                7, IntPtr.Zero, 3, 0, IntPtr.Zero)) {
                if (handle.IsInvalid) throw new Win32Exception();
                var d = Read(handle);
                if (op == "status") {
                    Console.WriteLine(Granted(d) ? "available" : "missing");
                    return 0;
                }
                // A volatile machine key disappears with the kernel session. A later
                // OS-provided grant must never be mistaken for one we installed.
                if (op == "apply") {
                    if (Granted(d)) return 0;
                    string before = Snapshot(d);
                    Add(d);
                    using (var key = Registry.LocalMachine.CreateSubKey(State,
                        RegistryKeyPermissionCheck.ReadWriteSubTree, RegistryOptions.Volatile)) {
                        if (key.GetValue("before") != null &&
                            (string)key.GetValue("before") != before)
                            throw new Exception("Unexpected NUL ACL drift");
                        key.SetValue("before", before);
                        key.SetValue("after", Snapshot(d));
                    }
                    Write(handle, d, before);
                } else {
                    using (var key = Registry.LocalMachine.OpenSubKey(State)) {
                        if (key == null) return 0;
                        string current = Snapshot(d);
                        Undo(d, (string)key.GetValue("before"), (string)key.GetValue("after"));
                        if (current != Snapshot(d)) Write(handle, d, current);
                    }
                    Registry.LocalMachine.DeleteSubKey(State);
                }
            }
            return 0;
        } catch (Exception e) {
            Console.Error.WriteLine(e.Message);
            return 1;
        }
    }
}
