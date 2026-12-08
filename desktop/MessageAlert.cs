using System;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Globalization;
using System.Windows.Forms;

internal sealed class MessageAlert : Form {
    internal readonly string Signal;
    readonly TextBox input = new TextBox();
    readonly Button send = new ReplyButton();
    readonly Label preview = new Label();
    readonly Timer frames = new Timer { Interval = 16 };
    readonly Stopwatch life = new Stopwatch(), idle = new Stopwatch();
    readonly bool animate = SystemInformation.IsMenuAnimationEnabled;
    readonly Font titleFont, badgeFont, brandFont;
    readonly string initials, requestId = "msg_" + Guid.NewGuid().ToString("N");
    readonly Color ink = Color.FromArgb(26, 48, 46), green = Color.FromArgb(30, 99, 79);
    Point anchor;
    bool pending, editing;
    protected override bool ShowWithoutActivation { get { return true; } }
    protected override CreateParams CreateParams {
        get {
            var style = base.CreateParams;
            // Form.TopMost promotes the new handle with an activating SetWindowPos.
            const int WS_EX_TOPMOST = 0x00000008;
            const int WS_EX_NOACTIVATE = 0x08000000;
            style.ExStyle |= WS_EX_TOPMOST | WS_EX_NOACTIVATE;
            return style;
        }
    }

    static GraphicsPath Rounded(Rectangle box, int radius) {
        int d = radius * 2;
        var path = new GraphicsPath();
        path.AddArc(box.Left, box.Top, d, d, 180, 90);
        path.AddArc(box.Right-d, box.Top, d, d, 270, 90);
        path.AddArc(box.Right-d, box.Bottom-d, d, d, 0, 90);
        path.AddArc(box.Left, box.Bottom-d, d, d, 90, 90);
        path.CloseFigure();
        return path;
    }
    sealed class ReplyButton : Button {
        protected override void OnPaint(PaintEventArgs e) {
            e.Graphics.SmoothingMode=SmoothingMode.AntiAlias;
            e.Graphics.Clear(ReplyColor);
            using (var shape=Rounded(ClientRectangle,12))
            using (var fill=new SolidBrush(Enabled ? BackColor : Color.FromArgb(219,231,224)))
                e.Graphics.FillPath(fill,shape);
            TextRenderer.DrawText(e.Graphics,Text,Font,ClientRectangle,Enabled ? Color.White : Color.FromArgb(84,105,96),
                TextFormatFlags.HorizontalCenter|TextFormatFlags.VerticalCenter);
            if (Focused && ShowFocusCues) ControlPaint.DrawFocusRectangle(e.Graphics,Rectangle.Inflate(ClientRectangle,-6,-4));
        }
    }
    internal void DockAt(Point point) {
        anchor = point;
        if (!life.IsRunning) Location = new Point(point.X, point.Y + (animate ? 14 : 0));
    }
    internal MessageAlert(string signal,string title,string body,string conversation,Action open,Action<string,string> reply) {
        Signal=signal; ShowInTaskbar=false; FormBorderStyle=FormBorderStyle.None;
        StartPosition=FormStartPosition.Manual; AutoScaleMode=AutoScaleMode.None;
        ClientSize=new Size(364,reply==null ? 96 : 142); DoubleBuffered=true; BackColor=Color.White;
        AccessibleName="Monexus message notification";
        using(var shape=Rounded(ClientRectangle,18)) Region=new Region(shape);
        Font=SystemFonts.MessageBoxFont;
        titleFont=new Font(Font.FontFamily,11,FontStyle.Bold);
        brandFont=new Font(Font.FontFamily,8,FontStyle.Bold);
        badgeFont=new Font(Font.FontFamily,12,FontStyle.Bold);
        string name=(title ?? "").Split(new[]{" in "},StringSplitOptions.None)[0];
        string[] words=name.Split(new[]{' '},StringSplitOptions.RemoveEmptyEntries);
        initials=words.Length==0 ? "M" : StringInfo.GetNextTextElement(words[0]).ToUpperInvariant();
        if(words.Length>1) initials+=StringInfo.GetNextTextElement(words[words.Length-1]).ToUpperInvariant();

        var brand=new Label { Text=reply==null ? "Monexus Workspace" : "Monexus  ·  Message", Font=brandFont, ForeColor=green, Bounds=new Rectangle(68,13,242,17) };
        var heading=new Label { Text=title, Font=titleFont, ForeColor=ink, Bounds=new Rectangle(67,30,255,22), AutoEllipsis=true, UseMnemonic=false };
        preview.Bounds=new Rectangle(68,56,275,35); preview.Text=body; preview.ForeColor=Color.FromArgb(69,86,84);
        preview.AutoEllipsis=true; preview.UseMnemonic=false;
        foreach(Control label in new Control[]{brand,heading,preview}) { label.Cursor=Cursors.Hand; label.Click+=(s,e)=>{open();Close();}; }
        MouseClick+=(s,e)=>{if(e.Y<92 && e.Button==MouseButtons.Left){open();Close();}};

        var dismiss=new Button { Text="×", Bounds=new Rectangle(324,9,29,27), FlatStyle=FlatStyle.Flat, AccessibleName="Dismiss message", ForeColor=ink };
        dismiss.FlatAppearance.BorderSize=0; dismiss.Click+=(s,e)=>Close();
        input.BorderStyle=BorderStyle.None; input.BackColor=ReplyColor; input.ForeColor=ink;
        input.Bounds=new Rectangle(26,107,244,23); input.MaxLength=8000; input.AccessibleName="Quick reply";
        input.MouseDown+=(s,e)=>{
            if(e.Button!=MouseButtons.Left)return;
            Activate();
            input.Focus();
            editing=true;
        };
        input.KeyDown+=(s,e)=>{editing=true;if(e.KeyCode==Keys.Enter){e.SuppressKeyPress=true;send.PerformClick();}};
        input.Leave+=(s,e)=>editing=false;
        send.Bounds=new Rectangle(284,99,61,30); send.Text="Send"; send.FlatStyle=FlatStyle.Flat;
        send.FlatAppearance.BorderSize=0; send.ForeColor=Color.White; send.BackColor=green;
        using(var shape=Rounded(send.ClientRectangle,12)) send.Region=new Region(shape);
        send.Enabled=false;
        input.TextChanged+=(s,e)=>send.Enabled=!pending && input.Text.Trim().Length>0;
        send.Click+=(s,e)=>{if(pending || input.Text.Trim().Length==0)return;pending=true;send.Enabled=false;input.ReadOnly=true;reply(input.Text.Trim(),requestId);};
        Controls.AddRange(new Control[]{brand,heading,preview,dismiss,input,send});
        input.Visible=send.Visible=reply!=null;
        if(animate) Opacity=0;
        Shown+=(s,e)=>{if(reply!=null) NativeHint(input.Handle,"Reply to "+conversation); life.Start();idle.Start();frames.Start();};
        frames.Tick+=(s,e)=>Frame();
    }
    static readonly Color ReplyColor=Color.FromArgb(243,247,245);
    void Frame() {
        if(editing || pending || input.Text.Length>0) idle.Restart();
        if(idle.ElapsedMilliseconds>=5000){ Close(); return; }
        if(!animate){ if(Location!=anchor) Location=anchor;return; }
        double enter=Math.Min(1,life.Elapsed.TotalMilliseconds/200);
        double exit=Math.Max(0,(idle.Elapsed.TotalMilliseconds-4820)/180);
        double alpha=Math.Min(1-Math.Pow(1-enter,3),1-exit);
        alpha=Math.Max(0,alpha);
        if(Math.Abs(Opacity-alpha)>.001) Opacity=alpha;
        var target=new Point(anchor.X,anchor.Y+(int)Math.Round(14*(1-alpha)));
        if(Location!=target){
            int delta=target.Y-Top;
            Location=new Point(target.X,Math.Abs(delta)<4 ? target.Y : Top+(int)Math.Round(delta*.32));
        }
    }
    protected override void OnPaint(PaintEventArgs e) {
        base.OnPaint(e); var g=e.Graphics; g.SmoothingMode=SmoothingMode.AntiAlias;
        using(var outline=Rounded(new Rectangle(0,0,Width-1,Height-1),18))
        using(var pen=new Pen(Color.FromArgb(184,203,196))) g.DrawPath(pen,outline);
        var badge=new Rectangle(16,19,41,41);
        using(var brush=new LinearGradientBrush(badge,Color.FromArgb(212,239,223),Color.FromArgb(173,219,204),45f)) g.FillEllipse(brush,badge);
        TextRenderer.DrawText(g,initials,badgeFont,badge,green,TextFormatFlags.HorizontalCenter|TextFormatFlags.VerticalCenter|TextFormatFlags.NoPadding);
        using(var field=Rounded(new Rectangle(14,96,336,36),14))
        using(var fill=new SolidBrush(ReplyColor)) g.FillPath(fill,field);
    }
    protected override void Dispose(bool disposing) {
        if(disposing){frames.Dispose(); titleFont.Dispose();badgeFont.Dispose();brandFont.Dispose();}
        base.Dispose(disposing);
    }
    [System.Runtime.InteropServices.DllImport("user32.dll",CharSet=System.Runtime.InteropServices.CharSet.Unicode)]
    static extern IntPtr SendMessage(IntPtr hwnd,int message,IntPtr wParam,string value);
    static void NativeHint(IntPtr hwnd,string value) { SendMessage(hwnd,0x1501,new IntPtr(1),value); }
    internal void Result(string error) {
        if(error==""){ Close();return; }
        pending=false;input.ReadOnly=false;send.Enabled=true;preview.Text=error;preview.ForeColor=Color.Firebrick;
    }
}
