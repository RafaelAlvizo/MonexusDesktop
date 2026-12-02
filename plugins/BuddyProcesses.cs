using System;
using System.Collections.Generic;
using System.ComponentModel;
using System.Diagnostics;
using System.Linq;
using System.Runtime.InteropServices;
using Microsoft.Win32.SafeHandles;

internal sealed class BuddyApp {
    public string Title {get;set;}
    public string Name {get;set;}
    public int Id {get;set;}
    public long Started {get;set;}
    public long Memory {get;set;}
    public bool Paused {get;set;}
    public Tuple<int,long> Key {get {return Tuple.Create(Id,Started);}}
    public double Bar {get;set;}
    public string MemoryLabel { get { return Memory.ToString("N0")+" MiB"; } }
    public string Detail { get { return Paused ? Name+" · Suspended" : Name; } }
}

internal sealed class BuddyProcesses : IDisposable {
    [DllImport("kernel32",SetLastError=true)] static extern SafeFileHandle OpenProcess(uint access,bool inherit,int id);
    [DllImport("kernel32",SetLastError=true)] static extern bool IsProcessCritical(SafeFileHandle process,out bool critical);
    [DllImport("kernel32",SetLastError=true)] static extern bool GetProcessTimes(SafeFileHandle process,out long created,out long exit,out long kernel,out long user);
    [DllImport("ntdll")] static extern int NtCreateProcessStateChange(out SafeFileHandle state,uint access,IntPtr attributes,SafeFileHandle process,uint reserved);
    [DllImport("ntdll")] static extern int NtChangeProcessState(SafeFileHandle state,SafeFileHandle process,int operation,IntPtr info,UIntPtr length,uint reserved);
    // Windows balances the freeze when the state handle closes, even if Buddy exits unexpectedly.
    readonly Dictionary<Tuple<int,long>,Tuple<BuddyApp,SafeFileHandle>> paused = new Dictionary<Tuple<int,long>,Tuple<BuddyApp,SafeFileHandle>>();
    readonly int self,session;
    internal BuddyProcesses() { using(var p=Process.GetCurrentProcess()) { self=p.Id;session=p.SessionId; } }

    internal List<BuddyApp> Snapshot() {
        var rows=new List<BuddyApp>();
        foreach(var p in Process.GetProcesses()) using(p) {
            try {
                if(p.Id==self || p.SessionId!=session || p.MainWindowHandle==IntPtr.Zero) continue;
                string title=p.MainWindowTitle;
                if(String.IsNullOrWhiteSpace(title)) continue;
                rows.Add(new BuddyApp {Id=p.Id,Started=p.StartTime.ToFileTimeUtc(),Name=p.ProcessName,Title=title,Memory=p.WorkingSet64/1048576});
            } catch(InvalidOperationException) {} catch(Win32Exception) {}
        }
        long largest=rows.Count==0 ? 1 : Math.Max(1,rows.Max(r=>r.Memory));
        foreach(var row in rows) row.Bar=Math.Max(2,64.0*row.Memory/largest);
        return rows.OrderByDescending(r=>r.Memory).ThenBy(r=>r.Title).ToList();
    }
    internal void MarkPaused(List<BuddyApp> rows) {
        foreach(var entry in paused.ToArray()) {
            if(rows.Any(row => row.Key.Equals(entry.Key))) continue;
            bool alive=false;
            try { using(var p=Process.GetProcessById(entry.Key.Item1)) alive=!p.HasExited && p.StartTime.ToFileTimeUtc()==entry.Key.Item2; }
            catch(ArgumentException) {} catch(InvalidOperationException) {} catch(Win32Exception) {}
            if(alive) rows.Add(entry.Value.Item1);
            else {entry.Value.Item2.Dispose();paused.Remove(entry.Key);}
        }
        foreach(var row in rows) row.Paused=paused.ContainsKey(row.Key);
    }
    internal static bool CanSuspend(BuddyApp row) {
        if(row==null) return false;
        return !new[]{"explorer","Monexus","Monexus.Invites","ApplicationFrameHost","ShellExperienceHost","StartMenuExperienceHost","Taskmgr"}.Contains(row.Name,StringComparer.OrdinalIgnoreCase);
    }
    internal void Toggle(BuddyApp row) {
        SafeFileHandle state;
        Tuple<BuddyApp,SafeFileHandle> held;
        if(paused.TryGetValue(row.Key,out held)) { held.Item2.Dispose();paused.Remove(row.Key);return; }
        if(!CanSuspend(row)) throw new InvalidOperationException("This Windows or workspace app must stay running.");
        using(var target=Process.GetProcessById(row.Id)) {
            if(target.Id==self || target.SessionId!=session || target.MainWindowHandle==IntPtr.Zero || target.StartTime.ToFileTimeUtc()!=row.Started)
                throw new InvalidOperationException("This app window has closed.");
            using(var handle=OpenProcess(0x1000 | 0x0200 | 0x0800,false,row.Id)) {
                if(handle.IsInvalid) throw new Win32Exception(Marshal.GetLastWin32Error());
                long started,exit,kernel,user; bool critical;
                if(!GetProcessTimes(handle,out started,out exit,out kernel,out user) || started!=row.Started ||
                    !IsProcessCritical(handle,out critical) || critical) throw new InvalidOperationException("This app cannot be suspended.");
                if(NtCreateProcessStateChange(out state,1,IntPtr.Zero,handle,0)<0) throw new InvalidOperationException("Windows could not pause this app.");
                try {
                    if(NtChangeProcessState(state,handle,0,IntPtr.Zero,UIntPtr.Zero,0)<0) throw new InvalidOperationException("Windows declined to pause this app.");
                    paused.Add(row.Key,Tuple.Create(row,state));
                } catch {state.Dispose();throw;}
            }
        }
    }
    internal bool Close(BuddyApp row) {
        using(var p=Process.GetProcessById(row.Id)) {
            if(p.SessionId!=session || p.Id==self || p.StartTime.ToFileTimeUtc()!=row.Started) return false;
            if(paused.ContainsKey(row.Key)) Toggle(row);
            return p.CloseMainWindow();
        }
    }
    public void Dispose() {foreach(var held in paused.Values) held.Item2.Dispose();paused.Clear();}
}
