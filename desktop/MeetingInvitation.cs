using System;
using System.Drawing;
using System.Windows.Forms;

internal sealed class MeetingInvitation : Form {
    readonly Action<bool?> answer;
    bool answered;
    internal MeetingInvitation(string caller, string meeting, Rectangle screen, bool scheduled, Action<bool?> answer) {
        this.answer = answer;
        Text = "Monexus Workspace"; TopMost = true; ShowInTaskbar = true;
        Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath);
        BackColor = Color.White; FormBorderStyle = FormBorderStyle.FixedDialog;
        MinimizeBox = MaximizeBox = false; AutoScaleMode = AutoScaleMode.Dpi;
        ClientSize = new Size(362, 226); StartPosition = FormStartPosition.Manual;
        Location = new Point(screen.Left + (screen.Width - Width) / 2, screen.Top + (screen.Height - Height) / 2);
        var initials = Initials(caller);
        var avatar = new Label { Text=initials, Bounds=new Rectangle(155,16,52,48), BackColor=Color.FromArgb(36,101,84),
            ForeColor=Color.White, Font=new Font("Segoe UI",17,FontStyle.Bold), TextAlign=ContentAlignment.MiddleCenter };
        Controls.Add(avatar);
        Line(caller,75,28,15,true); Line(scheduled ? "Scheduled meeting starting now" : "is inviting you to a meeting",105,22,10,false); Line(meeting,128,26,11,true);
        var join = Button("Join", 18, Color.FromArgb(29,101,222), true);
        var decline = Button("Decline", 186, Color.FromArgb(188,51,70), false);
        AcceptButton = join; CancelButton = decline;
        FormClosed += (s,e) => { if (!answered) Reply(null); };
    }
    static string Initials(string name) {
        var words = name.Trim().Split(new[]{' '}, StringSplitOptions.RemoveEmptyEntries);
        return words.Length == 0 ? "M" : (words[0].Substring(0,1) + (words.Length>1 ? words[words.Length-1].Substring(0,1) : "")).ToUpperInvariant();
    }
    void Line(string text, int y, int height, int size, bool bold) {
        Controls.Add(new Label { Text=text, AutoEllipsis=true, Bounds=new Rectangle(16,y,330,height),
            TextAlign=ContentAlignment.MiddleCenter, ForeColor=Color.FromArgb(33,43,57),
            Font=new Font("Segoe UI",size,bold?FontStyle.Bold:FontStyle.Regular) });
    }
    Button Button(string text, int x, Color color, bool yes) {
        var button = new Button { Text=text, Bounds=new Rectangle(x,169,158,37), BackColor=color, ForeColor=Color.White,
            FlatStyle=FlatStyle.Flat, Font=new Font("Segoe UI",10,FontStyle.Bold) };
        button.FlatAppearance.BorderSize=0; button.Click+=(s,e)=>{ Reply(yes); Close(); }; Controls.Add(button); return button;
    }
    void Reply(bool? join) { if (answered) return; answered=true; answer(join); }
    internal void Dismiss() { answered=true; Close(); }
}

internal sealed class MeetingCallWindow : Form {
    [System.Runtime.InteropServices.DllImport("user32.dll")] static extern bool RegisterHotKey(IntPtr hwnd, int id, uint modifiers, uint key);
    [System.Runtime.InteropServices.DllImport("user32.dll")] static extern bool UnregisterHotKey(IntPtr hwnd, int id);
    internal Action<string> Shortcut;
    bool audio, share;
    internal void Shortcuts(bool enabled) {
        if (enabled) {
            if (!audio) audio = RegisterHotKey(Handle, 51, 0x4001, (uint)Keys.A);
            if (!share) share = RegisterHotKey(Handle, 52, 0x4001, (uint)Keys.S);
        } else if (IsHandleCreated) {
            if (audio) UnregisterHotKey(Handle, 51);
            if (share) UnregisterHotKey(Handle, 52);
            audio = share = false;
        }
    }
    protected override void WndProc(ref Message m) {
        if (m.Msg == 0x0312 && Shortcut != null) {
            if (m.WParam.ToInt32() == 51) Shortcut("mic");
            if (m.WParam.ToInt32() == 52) Shortcut("share");
        }
        base.WndProc(ref m);
    }
    protected override void OnFormClosed(FormClosedEventArgs e) { Shortcuts(false); base.OnFormClosed(e); }
}
