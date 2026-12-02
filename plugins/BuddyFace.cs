using System;
using System.Reflection;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Input;
using System.Windows.Media;
using System.Windows.Media.Imaging;
using System.Windows.Threading;
using Microsoft.Win32;
using Forms = System.Windows.Forms;

internal sealed class BuddyFace : Window {
    const string Key = @"Software\Monexus\PerformanceBuddy";
    readonly BitmapSource[] frames = new BitmapSource[60];
    readonly Image picture = new Image();
    readonly DispatcherTimer motion = new DispatcherTimer();
    readonly Border alert;
    Point pressed, origin;
    bool armed, dragged;
    int frame;
    internal ImageSource Portrait { get { return frames[12]; } }

    internal BuddyFace(Action review, Action hide, Action details) {
        using (var data = Assembly.GetExecutingAssembly().GetManifestResourceStream("robot-frames")) {
            var sheet = BitmapFrame.Create(data, BitmapCreateOptions.None, BitmapCacheOption.OnLoad);
            for (int i = 0; i < frames.Length; i++) {
                var tile = new CroppedBitmap(sheet, new Int32Rect(i%10*96, i/10*96, 96, 96));
                tile.Freeze(); frames[i] = tile;
            }
        }
        Title = "Performance Buddy"; WindowStyle = WindowStyle.None; AllowsTransparency = true;
        Background = Brushes.Transparent; ResizeMode = ResizeMode.NoResize; ShowInTaskbar = false; Topmost = true;
        Width = Height = 56; ShowActivated = false; Icon = Portrait;
        picture.Source = Portrait; picture.Cursor = Cursors.Hand;
        alert = new Border { Width=12, Height=12, CornerRadius=new CornerRadius(6), Background=Brushes.DarkOrange,
            BorderBrush=Brushes.White, BorderThickness=new Thickness(2), HorizontalAlignment=HorizontalAlignment.Right,
            VerticalAlignment=VerticalAlignment.Top, Visibility=Visibility.Collapsed };
        var grid = new Grid { Background=Brushes.Transparent, ToolTip="Performance Buddy · Left-click to review apps" };
        grid.Children.Add(picture); grid.Children.Add(alert); Content=grid;
        var menu = new ContextMenu();
        var hideItem = new MenuItem { Header="Hide buddy" }; hideItem.Click += delegate { hide(); }; menu.Items.Add(hideItem);
        var detailsItem = new MenuItem { Header="Open plugin details in Monexus" }; detailsItem.Click += delegate { details(); }; menu.Items.Add(detailsItem);
        grid.ContextMenu=menu;
        MouseLeftButtonDown += (s,e) => {
            pressed=PointToScreen(e.GetPosition(this));origin=new Point(Left,Top);
            dragged=false;armed=CaptureMouse();e.Handled=true;
        };
        MouseMove += (s,e) => {
            if (!armed || e.LeftButton!=MouseButtonState.Pressed) return;
            var pixels=PointToScreen(e.GetPosition(this))-pressed;
            var delta=PresentationSource.FromVisual(this).CompositionTarget.TransformFromDevice.Transform(pixels);
            if (!dragged && Math.Abs(delta.X)<SystemParameters.MinimumHorizontalDragDistance && Math.Abs(delta.Y)<SystemParameters.MinimumVerticalDragDistance) return;
            dragged=true;Left=origin.X+delta.X;Top=origin.Y+delta.Y;e.Handled=true;
        };
        MouseLeftButtonUp += (s,e) => {
            if (!armed) return;
            armed=false; ReleaseMouseCapture(); e.Handled=true;
            if(dragged) SavePosition(); else review();
        };
        LostMouseCapture += delegate { armed=false; };
        motion.Interval=TimeSpan.FromMilliseconds(1000.0/15);
        motion.Tick += delegate { picture.Source=frames[frame++ % frames.Length]; if (frame==frames.Length) frame=0; };
        IsVisibleChanged += delegate { if (IsVisible && SystemParameters.ClientAreaAnimation) motion.Start(); else motion.Stop(); };
        SourceInitialized += delegate { RestorePosition(); };
    }
    void RestorePosition() {
        var transform=PresentationSource.FromVisual(this).CompositionTarget.TransformFromDevice;
        var area=Forms.Screen.PrimaryScreen.WorkingArea;
        int x=area.Right-(int)Math.Ceiling((Width+18)/transform.M11), y=area.Bottom-(int)Math.Ceiling((Height+18)/transform.M22);
        using (var key=Registry.CurrentUser.OpenSubKey(Key)) if(key!=null) {
            x=Convert.ToInt32(key.GetValue("BuddyX",x)); y=Convert.ToInt32(key.GetValue("BuddyY",y));
        }
        area=Forms.Screen.FromPoint(new System.Drawing.Point(x,y)).WorkingArea;
        Left=Math.Max(area.Left*transform.M11,Math.Min(x*transform.M11,area.Right*transform.M11-Width));
        Top=Math.Max(area.Top*transform.M22,Math.Min(y*transform.M22,area.Bottom*transform.M22-Height));
    }
    void SavePosition() {
        var pt=PointToScreen(new Point(0,0));
        using (var key=Registry.CurrentUser.CreateSubKey(Key)) { key.SetValue("BuddyX",(int)pt.X); key.SetValue("BuddyY",(int)pt.Y); }
    }
    internal void Reading(int risk, string value) {
        alert.Visibility=risk>0 ? Visibility.Visible : Visibility.Collapsed;
        ((Grid)Content).ToolTip=value+" · Left-click to review apps";
    }
}
