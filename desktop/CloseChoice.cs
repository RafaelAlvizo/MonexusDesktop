using System.Drawing;
using System.Windows.Forms;

internal sealed class CloseChoice : Form {
    internal CloseChoice() {
        Text = "Close Monexus Workspace";
        StartPosition = FormStartPosition.CenterParent;
        FormBorderStyle = FormBorderStyle.FixedDialog;
        ShowInTaskbar = false;
        MaximizeBox = MinimizeBox = false;
        AutoScaleMode = AutoScaleMode.Dpi;
        ClientSize = new Size(438,158);
        Font = new Font("Segoe UI", 9);
        var heading = new Label {Text="Close Monexus Workspace?", Bounds=new Rectangle(20,16,398,28), Font=new Font(Font.FontFamily,13,FontStyle.Bold)};
        var detail = new Label {Text="Keep Monexus in the tray for messages and calls, or close all workspace windows and stop notifications.", Bounds=new Rectangle(20,53,394,45)};
        Controls.Add(heading); Controls.Add(detail);
        AddChoice("Run in background",16,143,DialogResult.Yes);
        AddChoice("Close completely",163,141,DialogResult.No);
        CancelButton = AddChoice("Cancel",309,110,DialogResult.Cancel);
        AcceptButton = (Button)CancelButton;
    }
    Button AddChoice(string caption, int x, int width, DialogResult result) {
        var button = new Button {Text=caption, Bounds=new Rectangle(x,110,width,34), DialogResult=result};
        Controls.Add(button);
        return button;
    }
}
