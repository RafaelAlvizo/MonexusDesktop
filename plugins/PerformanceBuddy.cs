using System;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Linq;
using System.Runtime.InteropServices;
using System.Threading.Tasks;
using System.Windows.Forms;

// This executable is distributed as a separate release asset. Monexus owns its input stream.
internal sealed class PerformanceBuddy : ApplicationContext {
    [StructLayout(LayoutKind.Sequential)]
    struct MemoryStatus {
        internal uint length, load;
        internal ulong totalPhysical, availablePhysical, totalPage, availablePage, totalVirtual, availableVirtual, extended;
    }
    [DllImport("kernel32.dll", SetLastError=true)] static extern bool GlobalMemoryStatusEx(ref MemoryStatus status);
    [DllImport("kernel32.dll", SetLastError=true)] static extern bool GetSystemTimes(out long idle, out long kernel, out long user);
    readonly Timer timer = new Timer();
    readonly Form buddy = new Form(), review = new Form();
    readonly Label reading = new Label(), summary = new Label();
    readonly ListView apps = new ListView();
    readonly NotifyIcon icon = new NotifyIcon();
    readonly Control dispatcher = new Control();
    readonly Button ignore;
    bool floating, checking, stopping;
    int previousRisk;
    DateTime lastAlert = DateTime.MinValue, snoozeUntil = DateTime.MinValue;

    [STAThread] static void Main() {
        Application.EnableVisualStyles();
        Application.SetCompatibleTextRenderingDefault(false);
        using (var app = new PerformanceBuddy()) Application.Run(app);
    }

    Button ButtonFor(string title, Action action) {
        var button = new Button { Text=title, AutoSize=true, FlatStyle=FlatStyle.System };
        button.Click += delegate { action(); };
        return button;
    }

    PerformanceBuddy() {
        var handle = dispatcher.Handle;
        var font = new Font("Segoe UI", 9.5f);
        buddy.Text = "Performance Buddy";
        buddy.Font = review.Font = font;
        buddy.FormBorderStyle = FormBorderStyle.FixedToolWindow;
        buddy.TopMost = true;
        buddy.ShowInTaskbar = false;
        buddy.ClientSize = new Size(260, 94);
        buddy.StartPosition = FormStartPosition.Manual;
        var screen = Screen.PrimaryScreen.WorkingArea;
        buddy.Location = new Point(screen.Right - buddy.Width - 18, screen.Bottom - buddy.Height - 18);
        buddy.BackColor = Color.FromArgb(231,244,238);
        reading.SetBounds(12, 9, 238, 45);
        reading.Text = "Checking your computer…";
        var actions = new FlowLayoutPanel { Left=8, Top=53, Width=245, Height=37 };
        actions.Controls.Add(ButtonFor("Review apps", OpenReview));
        ignore = ButtonFor("Ignore for 1 hour", Snooze);
        actions.Controls.Add(ignore);
        buddy.Controls.Add(reading);
        buddy.Controls.Add(actions);
        buddy.FormClosing += (s,e) => {
            if (!stopping && e.CloseReason == CloseReason.UserClosing) {
                e.Cancel=true; buddy.Hide(); floating=false; Console.WriteLine("hidden"); Console.Out.Flush();
            }
        };

        review.Text = "Running apps · Monexus Performance Buddy";
        review.StartPosition = FormStartPosition.CenterScreen;
        review.ClientSize = new Size(615,415);
        review.MinimumSize = new Size(550,350);
        summary.Dock = DockStyle.Top;
        summary.Height = 49;
        summary.Padding = new Padding(12,8,8,0);
        apps.Dock = DockStyle.Fill;
        apps.View = View.Details;
        apps.FullRowSelect = true;
        apps.MultiSelect = false;
        apps.HideSelection = false;
        apps.Columns.Add("App window", 420);
        apps.Columns.Add("Memory", 120);
        var controls = new FlowLayoutPanel { Dock=DockStyle.Bottom, Height=76, Padding=new Padding(7), AutoScroll=true };
        controls.Controls.Add(ButtonFor("Refresh apps", ListApps));
        controls.Controls.Add(ButtonFor("Close selected app", CloseSelected));
        controls.Controls.Add(ButtonFor("Task Manager", () => OpenWindowsTool("Taskmgr.exe")));
        controls.Controls.Add(ButtonFor("Suspend / resume…", () => OpenWindowsTool("resmon.exe")));
        controls.Controls.Add(new Label { AutoSize=true, Text="To pause an app, right-click it on the CPU tab in Resource Monitor. Choose Resume Process to continue." });
        review.Controls.Add(apps);
        review.Controls.Add(summary);
        review.Controls.Add(controls);
        review.FormClosing += (s,e) => {
            if (!stopping && e.CloseReason == CloseReason.UserClosing) { e.Cancel=true; review.Hide(); }
        };
        icon.Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath);
        icon.Text = "Monexus Performance Buddy";
        icon.Visible = true;
        icon.BalloonTipClicked += delegate { OpenReview(); };
        icon.DoubleClick += delegate { OpenReview(); };
        var menu = new ContextMenuStrip();
        menu.Items.Add("Review running apps", null, delegate { OpenReview(); });
        menu.Items.Add("Ignore warnings for 1 hour", null, delegate { Snooze(); });
        icon.ContextMenuStrip = menu;
        timer.Tick += delegate { Check(); };
        Task.Run(() => {
            try {
                string line;
                while ((line = Console.ReadLine()) != null) {
                    string message = line;
                    dispatcher.BeginInvoke(new Action(() => Command(message)));
                }
            } catch (IOException) {}
            finally { if (!dispatcher.IsDisposed) dispatcher.BeginInvoke(new Action(ExitThread)); }
        });
    }

    void Command(string line) {
        if (line == "review") { OpenReview(); return; }
        string[] config = line.Split(' ');
        int minutes;
        if (config.Length != 2 || !Int32.TryParse(config[0], out minutes) || minutes < 1 || minutes > 60) return;
        floating = config[1] == "buddy";
        timer.Interval = minutes * 60000;
        if (floating) buddy.Show(); else buddy.Hide();
        if (!timer.Enabled) { timer.Start(); Check(); }
    }

    void Snooze() {
        snoozeUntil = DateTime.UtcNow.AddHours(1);
        reading.Text = "Warnings paused for one hour.";
    }

    async void Check() {
        if (checking || stopping) return;
        checking = true;
        try {
            long idle, kernel, user, idle2, kernel2, user2;
            bool sample = GetSystemTimes(out idle, out kernel, out user);
            await Task.Delay(1000);
            if (stopping) return;
            if (!sample || !GetSystemTimes(out idle2, out kernel2, out user2)) return;
            long total = kernel2 - kernel + user2 - user;
            var memory = new MemoryStatus { length = (uint)Marshal.SizeOf(typeof(MemoryStatus)) };
            if (total <= 0 || !GlobalMemoryStatusEx(ref memory)) { reading.Text="Diagnostic unavailable."; return; }
            int cpu = (int)Math.Round(100.0 * (1.0 - (idle2 - idle) / (double)total));
            string stats = "Memory " + memory.load + "%   ·   CPU " + cpu + "%";
            int risk = memory.load >= 90 ? 2 : cpu >= 90 ? 1 : 0;
            string warning = risk == 2 ? "Memory is running low. Close unused apps." : "CPU usage is high. Review your running apps.";
            bool muted = DateTime.UtcNow < snoozeUntil;
            reading.Text = stats + "\n" + (muted ? "Warnings paused." : risk > 0 ? warning : "Resources look good.");
            summary.Text = stats + "\n" + (risk > 0 ? warning : "Apps with open windows, sorted by memory usage.");
            ignore.Enabled = !muted && risk > 0;
            if (risk > previousRisk && !muted && DateTime.UtcNow - lastAlert >= TimeSpan.FromMinutes(30)) {
                if (!floating) icon.ShowBalloonTip(8000, "Monexus Performance Buddy", warning + " " + stats, ToolTipIcon.Warning);
                lastAlert=DateTime.UtcNow;
                previousRisk=risk;
            }
            if (memory.load < 82 && cpu < 80) previousRisk=0;
        } finally { checking = false; }
    }

    void OpenReview() { ListApps(); review.Show(); review.Activate(); }
    void OpenWindowsTool(string file) {
        try { using (Process.Start(Path.Combine(Environment.SystemDirectory, file))) {} }
        catch (Exception e) { MessageBox.Show(review,e.Message,"Windows tools"); }
    }
    void ListApps() {
        var rows = new System.Collections.Generic.List<ListViewItem>();
        int self, session;
        using (var current = Process.GetCurrentProcess()) { self=current.Id; session=current.SessionId; }
        foreach (var p in Process.GetProcesses()) using (p) {
            try {
                if (p.Id == self || p.SessionId != session || p.MainWindowHandle == IntPtr.Zero || String.IsNullOrWhiteSpace(p.MainWindowTitle)) continue;
                long mib=p.WorkingSet64 / 1048576;
                var row=new ListViewItem(new [] {p.MainWindowTitle, mib+" MiB"});
                row.Tag=Tuple.Create(p.Id, p.StartTime, mib);
                rows.Add(row);
            } catch (InvalidOperationException) {} catch (System.ComponentModel.Win32Exception) {}
        }
        apps.BeginUpdate();
        apps.Items.Clear();
        apps.Items.AddRange(rows.OrderByDescending(r => ((Tuple<int,DateTime,long>)r.Tag).Item3).ToArray());
        apps.EndUpdate();
    }
    void CloseSelected() {
        if (apps.SelectedItems.Count == 0) { summary.Text="Select an app window first."; return; }
        var row=apps.SelectedItems[0];
        if (MessageBox.Show(review, "Ask this app to close?\n\n"+row.Text, "Close app", MessageBoxButtons.OKCancel) != DialogResult.OK) return;
        var selected=(Tuple<int,DateTime,long>)row.Tag;
        try { using (var p=Process.GetProcessById(selected.Item1)) {
            if (p.StartTime == selected.Item2 && p.CloseMainWindow()) summary.Text="Close requested. Check the app for unsaved work.";
            else summary.Text="This window could not be closed.";
        }} catch (Exception e) { summary.Text=e.Message; }
        ListApps();
    }
    protected override void ExitThreadCore() {
        if (stopping) return;
        stopping = true;
        timer.Dispose(); icon.Visible=false; icon.Dispose();
        buddy.Dispose(); review.Dispose(); dispatcher.Dispose();
        base.ExitThreadCore();
    }
}
