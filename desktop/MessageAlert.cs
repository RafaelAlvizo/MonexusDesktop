using System;
using System.Drawing;
using System.Windows.Forms;

internal sealed class MessageAlert : Form {
    internal readonly string Signal;
    readonly TextBox input = new TextBox();
    readonly Button send = new Button();
    readonly Label preview = new Label();
    readonly Timer timeout = new Timer { Interval=14000 };
    readonly string requestId = "msg_" + Guid.NewGuid().ToString("N");
    bool pending;
    protected override bool ShowWithoutActivation { get { return true; } }
    internal MessageAlert(string signal,string title,string body,string conversation,Action open,Action<string,string> reply) {
        Signal=signal; TopMost=true; ShowInTaskbar=false; FormBorderStyle=FormBorderStyle.FixedSingle;
        ControlBox=false; Text=""; StartPosition=FormStartPosition.Manual; ClientSize=new Size(344,121);
        BackColor=Color.White; Font=new Font("Segoe UI",9);
        var mark=new Label { Text="M",Bounds=new Rectangle(12,14,39,39),BackColor=Color.FromArgb(37,102,81),
            ForeColor=Color.White,TextAlign=ContentAlignment.MiddleCenter,Font=new Font(Font.FontFamily,16,FontStyle.Bold) };
        var heading=new Label { Text=title,Bounds=new Rectangle(60,11,250,22),AutoEllipsis=true,Font=new Font(Font,FontStyle.Bold) };
        preview.Bounds=new Rectangle(60,34,266,37); preview.Text=body; preview.AutoEllipsis=true;
        foreach(Control label in new Control[]{mark,heading,preview}) {label.Cursor=Cursors.Hand;label.Click+=(s,e)=>{open();Close();};}
        var dismiss=new Button { Text="×",Bounds=new Rectangle(316,1,25,23),FlatStyle=FlatStyle.Flat,AccessibleName="Dismiss message" };
        dismiss.FlatAppearance.BorderSize=0; dismiss.Click+=(s,e)=>Close();
        input.Bounds=new Rectangle(12,82,269,25); input.MaxLength=8000; input.AccessibleName="Message "+conversation;
        send.Text="Send"; send.Bounds=new Rectangle(285,79,47,29); send.Enabled=false;
        input.TextChanged+=(s,e)=>send.Enabled=!pending && input.Text.Trim().Length>0;
        send.Click+=(s,e)=>{ if(pending || input.Text.Trim().Length==0)return;pending=true;send.Enabled=false;input.ReadOnly=true;reply(input.Text.Trim(),requestId); };
        input.KeyDown+=(s,e)=>{if(e.KeyCode==Keys.Enter){e.SuppressKeyPress=true;send.PerformClick();}};
        Controls.AddRange(new Control[]{mark,heading,preview,dismiss,input,send});
        Shown+=(s,e)=>{ NativeHint(input.Handle,"Message "+conversation);timeout.Start(); };
        timeout.Tick+=(s,e)=>{if(!ContainsFocus && !Bounds.Contains(Cursor.Position) && input.Text.Length==0 && !pending) Close();};
        FormClosed+=(s,e)=>timeout.Dispose();
    }
    [System.Runtime.InteropServices.DllImport("user32.dll",CharSet=System.Runtime.InteropServices.CharSet.Unicode)]
    static extern IntPtr SendMessage(IntPtr hwnd,int message,IntPtr wParam,string value);
    static void NativeHint(IntPtr hwnd,string value) { SendMessage(hwnd,0x1501,new IntPtr(1),value); }
    internal void Result(string error) {
        if(error==""){ Close();return; }
        pending=false;input.ReadOnly=false;send.Enabled=true;preview.Text=error;preview.ForeColor=Color.Firebrick;
    }
}
