using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Runtime.InteropServices;
using System.Threading;
using System.Threading.Tasks;
using System.Windows.Forms;
using System.Web.Script.Serialization;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;
using Windows.Data.Xml.Dom;
using Windows.UI.Notifications;

internal class WorkspaceWindow : Form {
    const string Origin = "https://workspace.monexus.local";
    const string AppId = "Monexus.Workspace";
    WebView2 view;
    readonly Dictionary<string,Form> callWindows = new Dictionary<string,Form>();
    readonly HashSet<Form> activeCalls = new HashSet<Form>();
    readonly NotifyIcon tray = new NotifyIcon();
    readonly EventWaitHandle showEvent;
    RegisteredWaitHandle showWait;
    EventWaitHandle quitEvent;
    RegisteredWaitHandle quitWait;
    bool quitting, closingCalls, callsClosed;
    CloseChoice closeChoice;
    readonly bool receiver;
    readonly List<MessageAlert> messages = new List<MessageAlert>();
    Form invitePrompt;
    string inviteRoom = "";
    static readonly System.Text.RegularExpressions.Regex MeetingAddress = new System.Text.RegularExpressions.Regex(
        @"^monexus-workspace:meeting/([A-Za-z0-9_-]{1,128})/([A-Za-z0-9_-]{1,128})$");
    static bool IsReceiver { get { return Path.GetFileNameWithoutExtension(Application.ExecutablePath).Equals("Monexus.Invites", StringComparison.OrdinalIgnoreCase); } }
    static string ReceiverPath { get { return Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "Monexus.Invites.exe"); } }
    void StopBackgroundInvites() {
        InstallPaths.SignalQuit("Monexus.Invites");
        if (String.Equals(Path.GetDirectoryName(AppDomain.CurrentDomain.BaseDirectory.TrimEnd(Path.DirectorySeparatorChar)), InstallPaths.Root, StringComparison.OrdinalIgnoreCase))
            try { InstallPaths.ConfigureInviteStartup(null); } catch (Exception error) { StartupReport().Failure(error); }
    }
    void QuitCompletely() { quitting=true; StopBackgroundInvites(); Close(); }
    void OpenPendingMeeting(CoreWebView2Environment env) {
        using (var key = Microsoft.Win32.Registry.CurrentUser.OpenSubKey(InstallPaths.UninstallKey, true)) {
            if (key == null || notificationAccount == "") return;
            var match = MeetingAddress.Match(Convert.ToString(key.GetValue("PendingMeeting")));
            if (!match.Success) return;
            key.DeleteValue("PendingMeeting", false);
            if (match.Groups[1].Value == notificationAccount)
                OpenWorkspaceWindow(env, Origin + "/index.html?window=meetings&room=" + match.Groups[2].Value, "Meeting");
        }
    }
    CoreWebView2Environment workspaceEnv;
    void ShowChatAlert(CoreWebView2 core, string account, string signal, string title, string body, string conversation) {
        if (account != notificationAccount) return;
        if (messages.Count == 4) messages[0].Close();
        var card=new MessageAlert(signal,title,body,conversation,() => {
            RestoreWorkspace();
            core.PostWebMessageAsJson(new JavaScriptSerializer().Serialize(new {kind="open_notification",account,signal}));
        },(reply,key) => core.PostWebMessageAsJson(new JavaScriptSerializer().Serialize(new {
            kind="reply_notification",account,signal,body=reply,requestId=key})));
        messages.Add(card);
        card.FormClosed+=(s,e)=>{messages.Remove(card); ArrangeMessages();};
        ArrangeMessages(); card.Show();
    }
    const string BannerSettings = @"Software\Monexus\Workspace";
    static string SelectedDisplay() {
        return Convert.ToString(Microsoft.Win32.Registry.GetValue(@"HKEY_CURRENT_USER\" + BannerSettings,"BannerDisplay",""));
    }
    static Screen BannerScreen() {
        string id=SelectedDisplay();
        foreach(var screen in Screen.AllScreens) if(screen.DeviceName==id) return screen;
        return Screen.FromPoint(Cursor.Position);
    }
    void ShowNoticeCard(CoreWebView2 core,string account,string signal,string title,string body,bool reminder) {
        if(messages.Count==4) messages[0].Close();
        var card=new MessageAlert(signal,title,body,"",()=>{
            if(receiver) {
                InstallPaths.StartInstalledExecutable(Path.Combine(AppDomain.CurrentDomain.BaseDirectory,"Monexus.exe"),"");
                return;
            }
            RestoreWorkspace();
            if(reminder) core.PostWebMessageAsJson(new JavaScriptSerializer().Serialize(new {kind="open_meetings",account=notificationAccount}));
            if(signal!="" && account==notificationAccount) core.PostWebMessageAsJson(new JavaScriptSerializer().Serialize(new {kind="open_notification",account,signal}));
        },null);
        messages.Add(card);
        card.FormClosed+=(s,e)=>{messages.Remove(card);ArrangeMessages();};
        ArrangeMessages();card.Show();
    }
    void ArrangeMessages() {
        var area=BannerScreen().WorkingArea;
        int bottom=area.Bottom-12;
        for(int i=messages.Count-1;i>=0;i--) {
            var card=messages[i]; bottom-=card.Height;
            card.DockAt(new Point(area.Right-card.Width-12,bottom)); bottom-=6;
        }
    }
    string notificationAccount = "";
    bool presentationPrivacy;
    static readonly System.Text.RegularExpressions.Regex NoticeAddress = new System.Text.RegularExpressions.Regex(
        @"^monexus-workspace:notice/([A-Za-z0-9_-]{1,128})/([A-Za-z0-9_-]{1,400})$");
    void OpenPendingNotice() {
        if (notificationAccount == "" || view == null || view.CoreWebView2 == null) return;
        using (var key = Microsoft.Win32.Registry.CurrentUser.OpenSubKey(InstallPaths.UninstallKey, true)) {
            if (key == null) return;
            var match = NoticeAddress.Match(Convert.ToString(key.GetValue("PendingNotice")));
            if (!match.Success) return;
            key.DeleteValue("PendingNotice", false);
            if (match.Groups[1].Value == notificationAccount)
                view.CoreWebView2.PostWebMessageAsJson(new JavaScriptSerializer().Serialize(new {
                    kind="open_notification", account=notificationAccount, signal=match.Groups[2].Value }));
        }
    }
    int unread;
    Icon badgeIcon;
    const int OverlaySlot=18;
    [UnmanagedFunctionPointer(CallingConvention.StdCall)] delegate int TaskbarInit(IntPtr self);
    [UnmanagedFunctionPointer(CallingConvention.StdCall,CharSet=CharSet.Unicode)] delegate int SetOverlay(IntPtr self,IntPtr hwnd,IntPtr icon,[MarshalAs(UnmanagedType.LPWStr)]string description);
    [DllImport("user32.dll")] static extern bool DestroyIcon(IntPtr handle);
    static void PlayMessageTone(string tone, double volume) {
        if (volume <= 0) return;
        var path = Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "web", "chat-sounds", tone + ".wav");
        Task.Run(() => {
            try {
                // The bundled tones are 16-bit little-endian PCM with a standard WAV header.
                var wave = File.ReadAllBytes(path);
                if (wave.Length < 44 || BitConverter.ToInt16(wave, 20) != 1 ||
                    BitConverter.ToInt16(wave, 34) != 16 || BitConverter.ToUInt32(wave, 36) != 0x61746164) return;
                var gain = Math.Min(1, volume);
                for (int i = 44; i + 1 < wave.Length; i += 2) {
                    short scaled = (short)Math.Round(BitConverter.ToInt16(wave, i) * gain);
                    wave[i] = (byte)scaled;
                    wave[i + 1] = (byte)(scaled >> 8);
                }
                using (var stream = new MemoryStream(wave))
                using (var player = new System.Media.SoundPlayer(stream)) player.PlaySync();
            } catch (Exception error) { Debug.WriteLine(error.Message); }
        });
    }
    [DllImport("user32.dll",CharSet=CharSet.Unicode)] static extern uint RegisterWindowMessage(string name);
    static readonly uint TaskbarReady=RegisterWindowMessage("TaskbarButtonCreated");
    protected override void WndProc(ref Message message){base.WndProc(ref message);if(message.Msg==TaskbarReady && unread>0)SetBadge(unread);}
    static Icon CreateBadgeIcon(int unread) {
        if(unread<=0)return null;
        using(var bitmap=new Bitmap(32,32))
        using(var g=Graphics.FromImage(bitmap))
        using(var font=new Font("Segoe UI",unread>=100?14:21,FontStyle.Bold,GraphicsUnit.Pixel))
        using(var red=new SolidBrush(Color.FromArgb(231,55,66)))
        using(var shape=new System.Drawing.Drawing2D.GraphicsPath())
        using(var format=new StringFormat { Alignment=StringAlignment.Center, LineAlignment=StringAlignment.Center }) {
            g.SmoothingMode=System.Drawing.Drawing2D.SmoothingMode.AntiAlias;
            shape.AddArc(0,1,11,11,180,90);shape.AddArc(20,1,11,11,270,90);
            shape.AddArc(20,20,11,11,0,90);shape.AddArc(0,20,11,11,90,90);shape.CloseFigure();
            g.FillPath(red,shape);
            g.DrawString(unread>=100?"99+":unread.ToString(),font,Brushes.White,new RectangleF(0,0,32,32),format);
            IntPtr handle=bitmap.GetHicon();
            try { using(var tmp=Icon.FromHandle(handle))return (Icon)tmp.Clone(); }
            finally { DestroyIcon(handle); }
        }
    }
    static bool ApplyTaskbarOverlay(IntPtr hwnd,Icon icon,int count) {
        object taskbar=null;
        IntPtr face=IntPtr.Zero,unknown=IntPtr.Zero;
        try {
            taskbar=Activator.CreateInstance(Type.GetTypeFromCLSID(new Guid("56FDF344-FD6D-11D0-958A-006097C9A090")));
            unknown=Marshal.GetIUnknownForObject(taskbar);
            var iid=new Guid("EA1AFB91-9E28-4B86-90E9-9E9F8A5EEFAF");
            if(Marshal.QueryInterface(unknown,ref iid,out face)!=0)return false;
            var table=Marshal.ReadIntPtr(face);
            var init=(TaskbarInit)Marshal.GetDelegateForFunctionPointer(Marshal.ReadIntPtr(table,3*IntPtr.Size),typeof(TaskbarInit));
            if(init(face)<0)return false;
            var set=(SetOverlay)Marshal.GetDelegateForFunctionPointer(Marshal.ReadIntPtr(table,OverlaySlot*IntPtr.Size),typeof(SetOverlay));
            return set(face,hwnd,icon==null?IntPtr.Zero:icon.Handle,count+" unread notifications")>=0;
        } catch(COMException) { return false; }
        finally {
            if(face!=IntPtr.Zero)Marshal.Release(face);
            if(unknown!=IntPtr.Zero)Marshal.Release(unknown);
            if(taskbar!=null)Marshal.ReleaseComObject(taskbar);
        }
    }
    void SetBadge(int value) {
        unread=Math.Max(0,Math.Min(100,value));
        var prev=badgeIcon;badgeIcon=CreateBadgeIcon(unread);
        tray.Icon=badgeIcon ?? Icon;
        tray.Text=unread>0?"Monexus · "+unread+" unread":"Monexus Workspace";
        ApplyTaskbarOverlay(Handle,badgeIcon,unread);
        if(prev!=null)prev.Dispose();
    }
    [DllImport("shell32.dll", CharSet=CharSet.Unicode)] static extern int SetCurrentProcessExplicitAppUserModelID(string id);
    [DllImport("user32.dll")] static extern bool SetProcessDPIAware();
    [DllImport("shcore.dll")] static extern int GetProcessDpiAwareness(IntPtr process, out int awareness);
    [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
    static bool windowsScaling, switchedScaling, restartForScaling;
    static DesktopReport report;

    static string DpiMode(IntPtr process) {
        try {
            int mode;
            if (GetProcessDpiAwareness(process, out mode) == 0) {
                if (mode == 0) return "Windows-scaled";
                if (mode == 1) return "system-aware";
                if (mode == 2) return "per-monitor-aware";
            }
        } catch (DllNotFoundException) {} catch (EntryPointNotFoundException) {}
        return "unavailable";
    }

    static bool SavedScaling(bool? value) {
        try {
            using (var key = Microsoft.Win32.Registry.CurrentUser.OpenSubKey(InstallPaths.UninstallKey, value.HasValue)) {
                if (key == null) return false;
                if (value.HasValue) key.SetValue("WindowsScaling", value.Value ? 1 : 0);
                return Equals(key.GetValue("WindowsScaling"), 1);
            }
        } catch (System.Security.SecurityException) {} catch (UnauthorizedAccessException) {} catch (IOException) {}
        return false;
    }

    [STAThread] static int Main(string[] args) {
        if (Array.Exists(args, arg => arg.Equals("/check-webview", StringComparison.OrdinalIgnoreCase))) {
            try {
                string version = CoreWebView2Environment.GetAvailableBrowserVersionString(null);
                Console.WriteLine("WebView2 runtime: " + version);
                return String.IsNullOrWhiteSpace(version) ? InstallPaths.RuntimeMissing : 0;
            } catch (WebView2RuntimeNotFoundException) { Console.WriteLine("WebView2 runtime was not found."); return InstallPaths.RuntimeMissing; }
            catch (Exception error) { return error.HResult; }
        }
        bool verify = Array.IndexOf(args, "/verify-startup") >= 0;
        bool alternate = Array.IndexOf(args, "/windows-scaling") >= 0;
        switchedScaling = alternate || Array.IndexOf(args, "/standard-scaling") >= 0;
        windowsScaling = switchedScaling ? alternate : !verify && SavedScaling(null);
        // The fallback uses Windows' default scaling, like a DPI-unaware WinForms host.
        if (!windowsScaling) SetProcessDPIAware();
        SetCurrentProcessExplicitAppUserModelID(AppId);
        report = DesktopReport.FromArguments(args);
        int result = RunWindow(args, verify);
        if (!restartForScaling) return result;
        string next = windowsScaling ? "/standard-scaling" : "/windows-scaling";
        if (verify) next += " /verify-startup";
        if (Array.IndexOf(args, "/separate-profile") >= 0) next += " /separate-profile";
        report.Write("Retrying the same selected profile in a new process with " + (windowsScaling ? "standard scaling." : "Windows scaling."));
        try {
            using (var child = Process.Start(new ProcessStartInfo(Application.ExecutablePath, next + " " + report.LaunchArgument) {
                WorkingDirectory = AppDomain.CurrentDomain.BaseDirectory, UseShellExecute = false
            })) {
                if (verify) {
                    if (child.WaitForExit(55000)) return child.ExitCode;
                    child.Kill();
                    throw new TimeoutException("The compatibility window did not finish the startup check.");
                }
            }
            return 0;
        } catch (Exception error) {
            report.Failure(error);
            if (!verify) ShowStartupError("start the compatibility window", error);
            return error.HResult;
        }
    }

    static int RunWindow(string[] args, bool verify) {
        if (verify) {
            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);
            bool separate = Array.Exists(args, arg => arg == "/separate-profile");
            using (var window = new WorkspaceWindow(null)) {
                window.Shown += async delegate { await window.VerifyStartup(separate); };
                Application.Run(window);
                return window.verificationResult;
            }
        }
        bool isReceiver = IsReceiver;
        if (!isReceiver) {
            // Remove the encrypted app passwords saved by the retired Gmail resource.
            try { Microsoft.Win32.Registry.CurrentUser.DeleteSubKey(@"Software\Monexus\Gmail", false); }
            catch (System.Security.SecurityException) {} catch (UnauthorizedAccessException) {} catch (IOException) {} catch (InvalidOperationException) {}
        }
        if (isReceiver) {
            foreach (string arg in args) if (arg.StartsWith("/after:")) {
                int pid;
                if (Int32.TryParse(arg.Substring(7), out pid)) try {
                    using (var previous = Process.GetProcessById(pid)) previous.WaitForExit(10000);
                } catch (ArgumentException) {}
            }
            EventWaitHandle existing;
            if (EventWaitHandle.TryOpenExisting(@"Local\Monexus.Workspace.Show", out existing)) { existing.Dispose(); return 0; }
        }
        Mutex installer;
        if (Mutex.TryOpenExisting(InstallPaths.InstallerMutex, out installer)) {
            installer.Dispose();
            if (!isReceiver) MessageBox.Show("Monexus setup is running. Open the workspace when setup finishes.", "Monexus Workspace");
            return 1;
        }
        foreach (var argument in args) if (NoticeAddress.IsMatch(argument) || MeetingAddress.IsMatch(argument)) {
            using (var key = Microsoft.Win32.Registry.CurrentUser.OpenSubKey(InstallPaths.UninstallKey, true))
                if (key != null) key.SetValue(MeetingAddress.IsMatch(argument) ? "PendingMeeting" : "PendingNotice", argument);
        }
        bool first;
        using(var signal = new EventWaitHandle(false, EventResetMode.AutoReset, isReceiver ? @"Local\Monexus.Invites.Active" : @"Local\Monexus.Workspace.Show", out first)) {
            if(!first) { if (!isReceiver) signal.Set(); if (report != null) report.Write("Activated the existing Monexus window."); return 0; }
            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);
            if (!isReceiver) InstallPaths.SignalQuit("Monexus.Invites");
            Application.Run(new WorkspaceWindow(signal, isReceiver));
        }
        return 0;
    }
    WorkspaceWindow(EventWaitHandle signal) : this(signal, false) {}
    WorkspaceWindow(EventWaitHandle signal, bool invitationsOnly) {
        receiver = invitationsOnly;
        showEvent=signal;Text="Monexus Workspace " + BuildVersion.Value;MinimumSize=new Size(880,600);
        if (signal == null) { ShowInTaskbar = false; Opacity = 0; return; }
        var screen=Screen.PrimaryScreen.WorkingArea;Width=Math.Min(1440,screen.Width);Height=Math.Min(900,screen.Height);
        StartPosition=FormStartPosition.CenterScreen;Icon=Icon.ExtractAssociatedIcon(Application.ExecutablePath);
        var menu=new ContextMenuStrip();menu.Items.Add("Open Monexus Workspace",null,delegate { OpenWorkspace(); });menu.Items.Add("Quit Monexus Workspace",null,delegate { QuitCompletely(); });
        tray.Text=Text;tray.Icon=Icon;tray.ContextMenuStrip=menu;tray.Visible=!receiver;
        if (receiver) { Opacity=0; ShowInTaskbar=false; }
        tray.MouseClick+=(s,e)=>{if(e.Button==MouseButtons.Left)OpenWorkspace();};
        tray.BalloonTipClicked+=delegate { OpenWorkspace(); };
        bool wasMinimized=false;
        Resize+=delegate {
            bool minimized=WindowState==FormWindowState.Minimized;
            if (!receiver && wasMinimized && !minimized) NotifyWorkspaceOpened();
            wasMinimized=minimized;
            PublishWindowState();

        };
        VisibleChanged+=delegate { PublishWindowState(); };
        Shown+=StartWebView;
        quitEvent = new EventWaitHandle(false, EventResetMode.AutoReset, InstallPaths.QuitEvent(receiver ? "Monexus.Invites" : "Monexus"));
        quitWait = ThreadPool.RegisterWaitForSingleObject(quitEvent, (o,t) => {
            if (IsHandleCreated && !IsDisposed) BeginInvoke(new Action(() => { quitting = true; if (closeChoice != null) closeChoice.DialogResult=DialogResult.Abort; else Close(); }));
        }, null, Timeout.Infinite, true);
        FormClosing += async (s,e) => {
            if (!quitting && !receiver && e.CloseReason == CloseReason.UserClosing) {
                if (closeChoice != null) { e.Cancel = true; return; }
                DialogResult choice;
                using (closeChoice = new CloseChoice()) choice = closeChoice.ShowDialog(this);
                closeChoice = null;
                if (!quitting && choice != DialogResult.No) {
                    e.Cancel = true;
                    if (choice == DialogResult.Yes) Hide();
                    return;
                }
                if (!quitting) StopBackgroundInvites();
            }
            quitting = true;
            if (callsClosed || activeCalls.Count == 0 || e.CloseReason != CloseReason.UserClosing) return;
            e.Cancel = true;
            if (closingCalls) return;
            closingCalls = true;
            var completions = new List<Task>();
            foreach (var child in new List<Form>(activeCalls)) {
                var done = new TaskCompletionSource<bool>();
                child.FormClosed += (o,evt) => done.TrySetResult(true);
                completions.Add(done.Task);
                var content = child.Tag as WebView2;
                if (content != null && content.CoreWebView2 != null) try {
                    content.CoreWebView2.PostWebMessageAsJson("{\"kind\":\"workspace_shutdown\"}");
                } catch (InvalidOperationException) { done.TrySetResult(true); }
            }
            await Task.WhenAny(Task.WhenAll(completions), Task.Delay(25000));
            callsClosed = true;
            if (!IsDisposed) Close();
        };
        FormClosed += (s,e) => {
            quitWait.Unregister(null); quitEvent.Dispose();
            foreach (var card in messages.ToArray()) card.Dispose();
            if (invitePrompt != null) invitePrompt.Dispose();
        };
        FormClosed+=(s,e)=>{if(showWait!=null)showWait.Unregister(null);tray.Visible=false;tray.Dispose();};
    }
    void RestoreWorkspace(){Show();if(WindowState==FormWindowState.Minimized)WindowState=FormWindowState.Normal;Activate();OpenPendingNotice();if(workspaceEnv!=null)OpenPendingMeeting(workspaceEnv);}
    void OpenWorkspace() {
        RestoreWorkspace();
        NotifyWorkspaceOpened();
    }
    void PublishWindowState() {
        if (view != null && view.CoreWebView2 != null) view.CoreWebView2.PostWebMessageAsJson(new JavaScriptSerializer().Serialize(
            new {kind="window_state",visible=Visible,minimized=WindowState==FormWindowState.Minimized,maximized=WindowState==FormWindowState.Maximized}));
    }
    void NotifyWorkspaceOpened() {
        if (view != null && view.CoreWebView2 != null) view.CoreWebView2.PostWebMessageAsJson("{\"kind\":\"workspace_reopened\"}");
    }
    static void ConfigureView(CoreWebView2 core) {
        core.Settings.AreDevToolsEnabled=false;
        core.Settings.AreHostObjectsAllowed=false;
        core.Settings.IsStatusBarEnabled=false;
        core.SetVirtualHostNameToFolderMapping("workspace.monexus.local",Path.Combine(AppDomain.CurrentDomain.BaseDirectory,"web"),CoreWebView2HostResourceAccessKind.DenyCors);
        core.NavigationStarting+=(s,e)=>{if(!Local(e.Uri))e.Cancel=true;};
        core.NewWindowRequested+=(s,e)=>{e.Handled=true;if(e.IsUserInitiated && !Local(e.Uri))OpenWeb(e.Uri);};
    }
    async void OpenWorkspaceWindow(CoreWebView2Environment env,string address,string title) {
        if(!Local(address) || new Uri(address).AbsolutePath!="/index.html")return;
        bool isCall=new Uri(address).Query.StartsWith("?window=meetings&room=",StringComparison.Ordinal);
        Form existing;
        if(isCall && callWindows.TryGetValue(address,out existing) && !existing.IsDisposed) {
            if(existing.WindowState==FormWindowState.Minimized)existing.WindowState=FormWindowState.Normal;
            existing.Activate();return;
        }
        var child=new MeetingCallWindow { Text=title+" · Monexus",Icon=Icon,Size=new Size(960,720),
            MinimumSize=new Size(420,360),StartPosition=FormStartPosition.CenterParent };
        if(isCall)callWindows[address]=child;
        child.FormClosed+=(s,e)=>{activeCalls.Remove(child);if(isCall)callWindows.Remove(address);};
        var content=new WebView2 { Dock=DockStyle.Fill };
        child.Tag=content;
        child.Controls.Add(content);
        bool activeCall=false,allowClose=false;
        PresenterControls controls=null;
        Action dismissControls=()=>{if(controls!=null){controls.Dispose();controls=null;}};
        child.FormClosed+=(s,e)=>dismissControls();
        child.FormClosing+=(s,e)=>{
            if(quitting || !isCall || allowClose || e.CloseReason!=CloseReason.UserClosing)return;
            if(activeCall && content.CoreWebView2!=null) {
                e.Cancel=true;
                content.CoreWebView2.PostWebMessageAsJson("{\"kind\":\"close_call\"}");
            } else {
                e.Cancel=MessageBox.Show(child,"Close this meeting window?","Monexus Workspace",
                    MessageBoxButtons.YesNo,MessageBoxIcon.Question,MessageBoxDefaultButton.Button2)!=DialogResult.Yes;
            }
        };
        child.Show();
        try {
            await content.EnsureCoreWebView2Async(env);
            if(child.IsDisposed)return;
            var core=content.CoreWebView2;
            ConfigureView(core);
            if(isCall) {
                // A minimized WebView can throttle its JavaScript timers.
                var wake=new System.Windows.Forms.Timer { Interval=10000 };
                wake.Tick+=(s,e)=>{
                    if(activeCall && !child.IsDisposed)
                        core.PostWebMessageAsJson("{\"kind\":\"meeting_wake\"}");
                };
                child.FormClosed+=(s,e)=>wake.Dispose();
                wake.Start();
            }
            child.Shortcut=action=>core.PostWebMessageAsJson(new JavaScriptSerializer().Serialize(new {kind="meeting_shortcut",action}));
            Action reportPin=()=>core.PostWebMessageAsJson(child.TopMost ?
                "{\"kind\":\"pin_state\",\"pinned\":true}" : "{\"kind\":\"pin_state\",\"pinned\":false}");
            core.ProcessFailed+=(s,e)=>{if(e.ProcessFailedKind==CoreWebView2ProcessFailedKind.RenderProcessExited){activeCall=false;activeCalls.Remove(child);child.Shortcuts(false);dismissControls();}};
            core.WebMessageReceived+=(s,e)=>{
                if(!Local(e.Source))return;
                try {
                    var message=new JavaScriptSerializer().Deserialize<Dictionary<string,object>>(e.WebMessageAsJson);
                    switch(Convert.ToString(message["command"])) {
                        case "open_link":OpenWeb(Convert.ToString(message["url"]));break;
                        case "open_window":OpenWorkspaceWindow(env,Convert.ToString(message["url"]),Convert.ToString(message["title"]));break;
                        case "toggle_pin":child.TopMost=!child.TopMost;reportPin();break;
                        case "get_pin":reportPin();break;
                        case "call_active":activeCall=isCall && Convert.ToBoolean(message["active"]);if(activeCall)activeCalls.Add(child);else activeCalls.Remove(child);if(!activeCall){child.Shortcuts(false);dismissControls();}break;
                        case "meeting_shortcuts":child.Shortcuts(activeCall && Convert.ToBoolean(message["enabled"]));break;
                        case "share_controls":
                            if(!activeCall || !Convert.ToBoolean(message["sharing"])){dismissControls();break;}
                            if(controls==null) {
                                controls=new PresenterControls(child,action=>{
                                    if(action!="mic" && action!="stop"){
                                        if(child.WindowState==FormWindowState.Minimized)child.WindowState=FormWindowState.Normal;
                                        child.Activate();
                                    }
                                    core.PostWebMessageAsJson(new JavaScriptSerializer().Serialize(new {kind="share_control",action}));
                                });
                                controls.Show();
                            }
                            controls.UpdateAudio(Convert.ToBoolean(message["mic"]),Convert.ToBoolean(message["busy"]),
                                message.ContainsKey("moderator") && Convert.ToBoolean(message["moderator"]),
                                message.ContainsKey("recording") && Convert.ToBoolean(message["recording"]),
                                message.ContainsKey("transcribing") && Convert.ToBoolean(message["transcribing"]));break;
                        case "close_window":allowClose=true;child.Close();break;
                    }
                } catch(Exception) { if(!child.IsDisposed)core.PostWebMessageAsString("Windows could not complete the window action."); }
            };
            core.Navigate(address);
        } catch(Exception ex) {
            if(!child.IsDisposed){MessageBox.Show(child,ex.Message,"Unable to open workspace window");child.Close();}
        }
    }
    static bool ProfileConflict(Exception error) {
        for (; error != null; error = error.InnerException)
            if (error.HResult == unchecked((int)0x8007139F)) return true;
        return false;
    }

    bool controllerConflict;
    string lastProfileStep;

    static DesktopReport StartupReport() {
        if (report == null) report = DesktopReport.Create("Startup");
        return report;
    }

    static void RecordBrowser(DesktopReport log, CoreWebView2Environment env, string profile, bool failed) {
        log.Write("Requested profile: " + profile + "; host scaling: " + DpiMode(IntPtr.Zero) +
            "; requested mode: " + (windowsScaling ? "Windows scaling" : "standard scaling") +
            "; WebView2 SDK: " + typeof(CoreWebView2Environment).Assembly.GetName().Version);
        if (env == null) return;
        try {
            log.Write("WebView2 runtime: " + env.BrowserVersionString + "; effective profile: " + env.UserDataFolder);
            if (!failed) return;
            bool foundBrowser = false;
            foreach (var info in env.GetProcessInfos()) {
                if (info.Kind != CoreWebView2ProcessKind.Browser) continue;
                using (var process = Process.GetProcessById(info.ProcessId))
                    log.Write("Associated browser PID " + info.ProcessId + "; browser scaling: " + DpiMode(process.Handle));
                foundBrowser = true;
            }
            if (!foundBrowser) log.Write("WebView2 did not expose an associated browser process at the time of failure.");
        } catch (Exception error) { log.Write("Additional browser details unavailable: " + error.Message); }
    }

    static void ShowStartupError(string step, Exception error) {
        var log = StartupReport();
        string message = "Monexus could not " + step + ".\n\n" + error.GetBaseException().Message +
            "\nWindows code: 0x" + error.GetBaseException().HResult.ToString("X8");
        if (switchedScaling && ProfileConflict(error))
            message += "\n\nWebView2 is installed. Windows still refused to open the browser after the display compatibility retry. Your existing profile has been kept.";
        if (log.FileName == null) { MessageBox.Show(message, "Monexus Workspace", MessageBoxButtons.OK, MessageBoxIcon.Error); return; }
        if (MessageBox.Show(message + "\n\nReport: " + log.FileName + "\n\nOpen the report now?",
                "Monexus Workspace", MessageBoxButtons.YesNo, MessageBoxIcon.Error) == DialogResult.Yes) {
            try { log.Open(); } catch (Exception openError) { MessageBox.Show(openError.Message + "\n" + log.FileName, "Monexus Workspace"); }
        }
    }

    async Task<CoreWebView2Environment> OpenProfile(string profile) {
        string step = "Create the WebView2 environment";
        WebView2 candidate = null;
        CoreWebView2Environment env = null;
        controllerConflict = false;
        lastProfileStep = null;
        try {
            env = await CoreWebView2Environment.CreateAsync(null, profile, null);
            step = "Attach the browser control to the window";
            candidate = new WebView2 { Dock = DockStyle.Fill };
            Controls.Add(candidate);
            step = "Initialize the WebView2 controller";
            await candidate.EnsureCoreWebView2Async(env);
            view = candidate;
            if (report != null) { RecordBrowser(report, env, profile, false); report.Write("Browser controller opened."); }
            return env;
        } catch (Exception error) {
            lastProfileStep = step;
            controllerConflict = step == "Initialize the WebView2 controller" && ProfileConflict(error);
            var log = StartupReport();
            log.Write(step + " failed for " + profile);
            log.Failure(error);
            RecordBrowser(log, env, profile, true);
            if (candidate != null) candidate.Dispose();
            throw;
        }
    }

    async Task<CoreWebView2Environment> OpenProfileWithRetry(string current) {
        try { return await OpenProfile(current); }
        catch (Exception error) { if (!ProfileConflict(error)) throw; }
        await Task.Delay(1800);
        return await OpenProfile(current);
    }

    async Task<CoreWebView2Environment> OpenWorkspaceProfile() {
        string current = InstallPaths.SelectedProfile();
        string recovery = InstallPaths.Profile + "-Recovery";
        try { return await OpenProfileWithRetry(current); }
        catch (Exception error) {
            if (controllerConflict && !switchedScaling) { restartForScaling = true; throw; }
            if (controllerConflict) report.Write("The WebView2 controller still refused the profile in the alternate scaling mode.");
            if (!ProfileConflict(error) || current != InstallPaths.Profile || InstallPaths.HasFolderOverride()) throw;
            if (MessageBox.Show(this, "WebView2 still cannot open your Monexus profile. Try a separate profile? " +
                "Your existing profile will be kept. You may need to sign in again.", Text,
                MessageBoxButtons.YesNo, MessageBoxIcon.Question, MessageBoxDefaultButton.Button2) != DialogResult.Yes) throw;
        }
        var env = await OpenProfile(recovery);
        File.WriteAllText(recovery + ".active", "");
        return env;
    }

    int verificationResult = 1;
    async Task VerifyStartup(bool separate) {
        string step = "Open the WebView2 profile";
        try {
            Console.WriteLine("WebView2 " + CoreWebView2Environment.GetAvailableBrowserVersionString(null));
            string profile = separate ? InstallPaths.SeparateProfile : InstallPaths.SelectedProfile();
            string overridden = Environment.GetEnvironmentVariable("WEBVIEW2_USER_DATA_FOLDER");
            string folder = InstallPaths.HasFolderOverride() ? overridden : profile;
            if (!String.IsNullOrEmpty(folder) && Path.IsPathRooted(folder)) {
                if (File.Exists(folder)) throw new IOException("The WebView2 profile location points to a file. A writable folder is required.");
                Directory.CreateDirectory(folder);
                using (new FileStream(Path.Combine(folder, ".monexus-check-" + Guid.NewGuid().ToString("N")),
                    FileMode.CreateNew, FileAccess.Write, FileShare.None, 4096, FileOptions.DeleteOnClose)) {}
            }
            var env = await OpenProfileWithRetry(profile);
            Console.WriteLine("Opened WebView2 " + env.BrowserVersionString);
            step = "Render the installed workspace";
            var core = view.CoreWebView2;
            ConfigureView(core);
            const string url = Origin + "/index.html?setup-check=1";
            var ready = new TaskCompletionSource<bool>();
            core.WebMessageReceived += (s,e) => {
                if (e.Source == url && e.WebMessageAsJson == "\"monexus-setup-ready\"") ready.TrySetResult(true);
            };
            core.NavigationCompleted += (s,e) => {
                if (!e.IsSuccess) ready.TrySetException(new IOException("Navigation failed: " + e.WebErrorStatus));
            };
            core.ProcessFailed += (s,e) => ready.TrySetException(new IOException("WebView2 process failed: " + e.ProcessFailedKind));
            core.Navigate(url);
            if (await Task.WhenAny(ready.Task, Task.Delay(25000)) != ready.Task)
                throw new TimeoutException("The bundled workspace did not finish rendering.");
            await ready.Task;
            if (report != null) report.Write("Verified workspace startup for " + Application.ExecutablePath);
            verificationResult = 0;
        } catch (Exception error) {
            restartForScaling = controllerConflict && !switchedScaling;
            if (switchedScaling && controllerConflict) StartupReport().Write("The WebView2 controller still refused the profile in the alternate scaling mode.");
            verificationResult = ProfileConflict(error) ? unchecked((int)0x8007139F) : error.GetBaseException().HResult;
            Console.WriteLine(step + ": " + error.GetBaseException().Message);
        } finally { Close(); }
    }

    async void StartWebView(object sender,EventArgs args) {
        if (!receiver) showWait=ThreadPool.RegisterWaitForSingleObject(showEvent,(o,t)=>{if(!IsDisposed)BeginInvoke(new Action(OpenWorkspace));},null,Timeout.Infinite,false);
        string stage = "open your Monexus profile";
        try {
            if(String.IsNullOrEmpty(Environment.GetEnvironmentVariable("WEBVIEW2_USER_DATA_FOLDER")))InstallPaths.EnsureRoot();
            var env=await OpenWorkspaceProfile();
            workspaceEnv=env;
            if(receiver) Hide();
            if (switchedScaling) SavedScaling(windowsScaling);
            var core=view.CoreWebView2;
            stage = "configure the workspace window";
            ConfigureView(core);
            try { await core.Profile.SetPermissionStateAsync(CoreWebView2PermissionKind.Autoplay,Origin,CoreWebView2PermissionState.Allow); }
            catch (NotImplementedException) { /* Older runtimes use the shared audio button. */ }
            catch (COMException) { /* Device policy can manage playback permissions. */ }
            catch (InvalidOperationException) { /* Playback permission can be unavailable for this profile. */ }
            catch (UnauthorizedAccessException) { /* Managed devices can restrict profile changes. */ }
            var meetingAlarm = new System.Windows.Forms.Timer();
            meetingAlarm.Tick += (s,e) => {meetingAlarm.Stop();core.PostWebMessageAsJson("{\"kind\":\"meeting_clock\"}");};
            FormClosed += (s,e) => meetingAlarm.Dispose();
            PluginLibrary plugins=null;
            var releases = new ReleaseCheck();
            string offeredVersion = "";
            bool pendingDetails = false, shellReady = false;
            Action showDetails = () => {
                if (!shellReady) { pendingDetails = true; return; }
                pendingDetails = false; RestoreWorkspace();
                core.PostWebMessageAsJson("{\"kind\":\"open_plugin_details\"}");
            };
            Action<string> reportPlugin = error => {
                if (!IsDisposed && plugins != null) core.PostWebMessageAsJson(new JavaScriptSerializer().Serialize(plugins.State(error)));
            };
            plugins = new PluginLibrary(this, () => reportPlugin(""));
            plugins.DetailsRequested += showDetails;
            FormClosed += (s,e) => releases.Dispose();
            FormClosed += (s,e) => plugins.Dispose();
            if (!receiver) plugins.Restore();
            core.WebMessageReceived+=async (s,e)=>{
                if(!Local(e.Source))return;
                try {
                    var msg=new JavaScriptSerializer().Deserialize<Dictionary<string,object>>(e.WebMessageAsJson);
                    string command=Convert.ToString(msg["command"]);
                    if(command=="list_displays" || command=="banner_display"){
                        if(command=="banner_display") {
                            var id=Convert.ToString(msg["display"]);
                            if(id=="" || Array.Exists(Screen.AllScreens,screen=>screen.DeviceName==id))
                                using(var key=Microsoft.Win32.Registry.CurrentUser.CreateSubKey(BannerSettings)) key.SetValue("BannerDisplay",id);
                            ArrangeMessages();
                        }
                        var screens=Array.ConvertAll(Screen.AllScreens,screen=>new {id=screen.DeviceName,width=screen.Bounds.Width,height=screen.Bounds.Height,primary=screen.Primary});
                        core.PostWebMessageAsJson(new JavaScriptSerializer().Serialize(new {kind="banner_displays",screens,selected=SelectedDisplay()}));
                    }
                    if(command=="workspace_ready" && !receiver) {
                        shellReady = true;
                        if (pendingDetails) showDetails();
                    }
                    if(command=="check_update" && !receiver) {
                        string newer = await releases.Check();
                        if(!IsDisposed && !quitting) {
                            if(newer!="" && newer!=offeredVersion && !presentationPrivacy && (!Visible || WindowState==FormWindowState.Minimized))
                                tray.ShowBalloonTip(7000,"Monexus update ready","Open Monexus to install version "+newer+".",ToolTipIcon.Info);
                            offeredVersion=newer;
                            core.PostWebMessageAsJson(new JavaScriptSerializer().Serialize(new {kind="available_update",version=newer}));
                        }
                    }
                    if(command=="open_window")OpenWorkspaceWindow(env,Convert.ToString(msg["url"]),Convert.ToString(msg["title"]));
                    if(command=="unread_badge")SetBadge(Convert.ToInt32(msg["count"]));
                    if(command=="invite_receiver" && !receiver && !quitting) {
                        bool receiveWhenClosed = Convert.ToBoolean(msg["enabled"]) && File.Exists(ReceiverPath);
                        if (String.Equals(Path.GetDirectoryName(AppDomain.CurrentDomain.BaseDirectory.TrimEnd(Path.DirectorySeparatorChar)), InstallPaths.Root, StringComparison.OrdinalIgnoreCase))
                            InstallPaths.ConfigureInviteStartup(receiveWhenClosed ? ReceiverPath : null);
                    }
                    if(command=="receiver_done" && receiver) { Close(); return; }
                    if(command=="join_invited" && receiver) {
                        string address = "monexus-workspace:meeting/" + msg["account"] + "/" + msg["room"];
                        if (MeetingAddress.IsMatch(address)) InstallPaths.StartInstalledExecutable(Path.Combine(AppDomain.CurrentDomain.BaseDirectory,"Monexus.exe"), address);
                    }
                    if(command=="dismiss_invite" && Convert.ToString(msg["room"]) == inviteRoom && invitePrompt != null) ((MeetingInvitation)invitePrompt).Dismiss();
                    if(command=="presentation_privacy") {
                        presentationPrivacy=Convert.ToBoolean(msg["active"]);
                        if(presentationPrivacy){
                            foreach(var card in messages.ToArray()) card.Close();
                            if(invitePrompt!=null)((MeetingInvitation)invitePrompt).Dismiss();
                        }
                    }
                    if(command=="meeting_invite" && !presentationPrivacy) {
                        string room=Convert.ToString(msg["room"]);
                        if(invitePrompt!=null) invitePrompt.Dispose();
                        inviteRoom=room;
                        var prompt=new MeetingInvitation(Convert.ToString(msg["caller"]), Convert.ToString(msg["title"]), BannerScreen().WorkingArea, msg.ContainsKey("scheduled") && Convert.ToBoolean(msg["scheduled"]), join=>{
                            if (!IsDisposed) core.PostWebMessageAsJson(new JavaScriptSerializer().Serialize(new {kind="meeting_invite_action",room,join=join==true,dismissed=!join.HasValue}));
                        });
                        invitePrompt=prompt;
                        prompt.FormClosed+=(o,evt)=>{if(invitePrompt==prompt)invitePrompt=null;};
                        prompt.Show();
                    }
                    if(command=="meeting_alarm"){
                        meetingAlarm.Stop();
                        double delay=Convert.ToDouble(msg["delay"]);
                        if(delay>0){meetingAlarm.Interval=(int)Math.Min(Int32.MaxValue,Math.Ceiling(delay));meetingAlarm.Start();}
                    }
                    if(command=="performance_plugin"){
                        try {
                            await plugins.Change(Convert.ToString(msg["action"]),
                                msg.ContainsKey("minutes") ? Convert.ToInt32(msg["minutes"]) : 5,
                                msg.ContainsKey("floating") && Convert.ToBoolean(msg["floating"]));
                            reportPlugin("");
                        } catch(Exception error) { reportPlugin(error.Message); }
                    }
                    if(command=="release_status"){
                        using(var key=Microsoft.Win32.Registry.CurrentUser.OpenSubKey(InstallPaths.UninstallKey))
                            core.PostWebMessageAsJson(new JavaScriptSerializer().Serialize(new {kind="release_status",
                                upgraded=key!=null && Equals(key.GetValue("UpdatedTo"),BuildVersion.Value)}));
                    }
                    if(command=="update"){
                        string setup=Path.Combine(InstallPaths.Root,"MonexusSetup.exe");
                        Version confirmed;
                        string argsUpdate = msg.ContainsKey("version") && Version.TryParse(Convert.ToString(msg["version"]),out confirmed)
                            ? "/update /confirmed:"+confirmed.ToString() : "/update";
                        argsUpdate += " /running:" + BuildVersion.Value;
                        try {
                            if(!File.Exists(setup)) throw new FileNotFoundException("Run the Monexus Workspace installer to enable updates.");
                            using(var updater=Process.Start(new ProcessStartInfo(setup,argsUpdate){UseShellExecute=false,WorkingDirectory=InstallPaths.Root})) {
                                await Task.Run(()=>updater.WaitForExit());
                            }
                        } catch(Exception error) { MessageBox.Show(this,error.Message,"Monexus update"); }
                        finally { if(!IsDisposed) core.PostWebMessageAsJson("{\"kind\":\"update_finished\"}"); }
                    }
                    if(command=="open_link")OpenWeb(Convert.ToString(msg["url"]));
                    if(command=="minimize")WindowState=FormWindowState.Minimized;
                    if(command=="tray")Hide();
                    if(command=="restore")RestoreWorkspace();
                    if(command=="window_state")core.PostWebMessageAsJson(new JavaScriptSerializer().Serialize(new {kind="window_state",visible=Visible,minimized=WindowState==FormWindowState.Minimized,maximized=WindowState==FormWindowState.Maximized}));
                    if(command=="notifications_ready"){
                        var account=Convert.ToString(msg["account"]);
                        if(account!=notificationAccount) foreach(var card in messages.ToArray()) card.Close();
                        notificationAccount=account;OpenPendingNotice();OpenPendingMeeting(env);
                    }
                    if(command=="reply_result" && Convert.ToString(msg["account"])==notificationAccount)
                        foreach(var card in messages.ToArray()) if(card.Signal==Convert.ToString(msg["signal"]))card.Result(Convert.ToString(msg["error"]));
                    if(command=="deliver_notification" && !presentationPrivacy){
                        bool sound=Convert.ToBoolean(msg["sound"]),banner=Convert.ToBoolean(msg["banner"]);
                        string title=Convert.ToString(msg["title"]),body=Convert.ToString(msg["body"]);
                        string signal=msg.ContainsKey("signal") ? Convert.ToString(msg["signal"]) : "";
                        string launch=msg.ContainsKey("account") ? "monexus-workspace:notice/"+msg["account"]+"/"+signal : "";
                        if(!NoticeAddress.IsMatch(launch))launch="monexus-workspace:open";
                        if(sound && msg.ContainsKey("channel") && !String.IsNullOrEmpty(Convert.ToString(msg["channel"]))) {
                            string tone=msg.ContainsKey("messageTone") ? Convert.ToString(msg["messageTone"]) : "dew";
                            if(Array.IndexOf(new[]{"dew","marimba","glass","bloom","tap","orbit"},tone)<0)tone="dew";
                            double volume = msg.ContainsKey("messageVolume") ? Convert.ToDouble(msg["messageVolume"]) : 0.75;
                            PlayMessageTone(tone, volume);
                            sound=false;
                        }
                        if(banner && msg.ContainsKey("channel") && !String.IsNullOrEmpty(Convert.ToString(msg["channel"]))) {
                            ShowChatAlert(core,Convert.ToString(msg["account"]),signal,title,body,Convert.ToString(msg["conversation"]));
                        } else if(banner && (SelectedDisplay()!="" || msg.ContainsKey("reminder"))) {
                            ShowNoticeCard(core,msg.ContainsKey("account") ? Convert.ToString(msg["account"]) : "",signal,title,body,msg.ContainsKey("reminder"));
                            if(sound) System.Media.SystemSounds.Asterisk.Play();
                        } else if(banner && (!Visible || WindowState==FormWindowState.Minimized || GetForegroundWindow()!=Handle)){
                            try { Banner(title,body,sound,launch); core.PostWebMessageAsJson("{\"kind\":\"notification_delivery\",\"method\":\"windows\",\"accepted\":true}"); }
                            catch (Exception error) {
                                core.PostWebMessageAsJson(new JavaScriptSerializer().Serialize(new {kind="notification_delivery",method="windows",accepted=false,hresult=error.HResult}));
                                throw;
                            }
                        }
                        else {
                            if(banner && !(msg.ContainsKey("foregroundHandled") && Convert.ToBoolean(msg["foregroundHandled"])))
                                core.PostWebMessageAsJson(new JavaScriptSerializer().Serialize(new {kind="workspace_banner",title,body,signal}));
                            if(sound)System.Media.SystemSounds.Asterisk.Play();
                            core.PostWebMessageAsJson("{\"kind\":\"notification_delivery\",\"method\":\"in-app\",\"accepted\":true}");
                        }
                    }
                    if(command=="quit")QuitCompletely();
                } catch(Exception){core.PostWebMessageAsString("Windows could not complete the desktop action.");}
            };
            stage = "load the workspace page";
            if (report != null) {
                report.Write("Opening the workspace page in process " + Process.GetCurrentProcess().Id + ".");
                EventHandler<CoreWebView2NavigationCompletedEventArgs> loaded = null;
                loaded = (s,e) => {
                    core.NavigationCompleted -= loaded;
                    report.Write(e.IsSuccess ? "Workspace page loaded." : "Workspace navigation failed: " + e.WebErrorStatus);
                };
                core.NavigationCompleted += loaded;
            }
            core.Navigate(Origin+"/index.html" + (receiver ? "?receiver=meetings" : ""));
        } catch (WebView2RuntimeNotFoundException missingRuntime) {
            StartupReport().Failure(missingRuntime);
            string setup = Path.Combine(InstallPaths.Root, "MonexusSetup.exe");
            if (receiver) { Close(); return; }
            if (File.Exists(setup)) {
                if (MessageBox.Show(this, "Microsoft Edge WebView2 is missing. Run Monexus setup to install it now?", Text,
                        MessageBoxButtons.YesNo, MessageBoxIcon.Question) == DialogResult.Yes) {
                    try { InstallPaths.StartInstalledExecutable(setup, "/wait:" + Process.GetCurrentProcess().Id); }
                    catch (Exception error) { MessageBox.Show(this, "Open the latest Monexus installer to repair WebView2.\n\n" + error.Message, Text); }
                }
            } else MessageBox.Show(this, "Run the latest Monexus installer to install Microsoft Edge WebView2.", Text);
            quitting = true; Close();
        } catch (Exception error) {
            if (!restartForScaling) {
                if (lastProfileStep == null) StartupReport().Failure(error);
                if (!receiver) ShowStartupError(lastProfileStep == "Initialize the WebView2 controller" ?
                    "start the browser inside the workspace window" : stage, error);
            }
            quitting = true; Close();
        }
    }
    static bool Local(string address){Uri u;return Uri.TryCreate(address,UriKind.Absolute,out u)&&u.GetLeftPart(UriPartial.Authority)==Origin;}
    static void OpenWeb(string address){Uri u;if(Uri.TryCreate(address,UriKind.Absolute,out u)&&(u.Scheme=="https"||u.Scheme=="http")&&String.IsNullOrEmpty(u.UserInfo))Process.Start(new ProcessStartInfo(u.AbsoluteUri){UseShellExecute=true});}
    static void Banner(string title,string body,bool sound,string launch="monexus-workspace:open"){
        var xml=new XmlDocument();
        xml.LoadXml("<toast activationType=\"protocol\" launch=\""+launch+"\"><visual><binding template=\"ToastGeneric\"><text/><text/></binding></visual>"+(sound?"":"<audio silent=\"true\"/>")+"</toast>");
        var nodes=xml.GetElementsByTagName("text");nodes[0].InnerText=title;nodes[1].InnerText=body;
        ToastNotificationManager.CreateToastNotifier(AppId).Show(new ToastNotification(xml));
    }
}
