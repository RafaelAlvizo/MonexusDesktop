using System;
using System.Collections.Generic;
using System.Collections.ObjectModel;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Threading.Tasks;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Markup;
using System.Windows.Media;
using System.Windows.Media.Animation;
using System.Windows.Shapes;
using System.Windows.Threading;
using Forms = System.Windows.Forms;
using Path = System.IO.Path;

internal sealed class PerformanceBuddy : IDisposable {
    [StructLayout(LayoutKind.Sequential)]
    struct MemoryStatus {
        internal uint length, load;
        internal ulong totalPhysical, availablePhysical, totalPage, availablePage, totalVirtual, availableVirtual, extended;
    }
    [DllImport("kernel32.dll")] static extern bool GlobalMemoryStatusEx(ref MemoryStatus status);
    [DllImport("kernel32.dll")] static extern bool GetSystemTimes(out long idle,out long kernel,out long user);
    readonly DispatcherTimer checks = new DispatcherTimer(), live = new DispatcherTimer();
    readonly BuddyProcesses processes = new BuddyProcesses();
    readonly ObservableCollection<BuddyApp> rows = new ObservableCollection<BuddyApp>();
    readonly List<Tuple<int,int>> history = new List<Tuple<int,int>>();
    readonly Forms.NotifyIcon tray = new Forms.NotifyIcon();
    readonly Window review;
    readonly BuddyFace buddy;
    readonly ListBox apps;
    bool floating, sampling, listing, listAgain, stopping;
    int previousRisk, ticks;
    DateTime lastAlert=DateTime.MinValue, snoozeUntil=DateTime.MinValue;
    T Part<T>(string name) where T:FrameworkElement {return (T)review.FindName(name);}

    [STAThread] static void Main() {
        var app=new Application { ShutdownMode=ShutdownMode.OnExplicitShutdown };
        Forms.Application.EnableVisualStyles();
        using(var buddy=new PerformanceBuddy()) app.Run();
    }
    PerformanceBuddy() {
        using(var file=Assembly.GetExecutingAssembly().GetManifestResourceStream("review-layout"))
            review=(Window)XamlReader.Load(file);
        buddy=new BuddyFace(OpenReview,HideBuddy,()=>Signal("details"));
        review.Icon=buddy.Portrait; Part<Image>("Portrait").Source=buddy.Portrait;
        apps=Part<ListBox>("Apps"); apps.ItemsSource=rows;
        apps.SelectionChanged+=delegate { Selection(); };
        Part<Button>("Refresh").Click+=delegate { ListApps(); Sample(); };
        Part<Button>("CloseApp").Click+=delegate { CloseApp(); };
        Part<Button>("PauseApp").Click+=delegate { PauseApp(); };
        Part<Button>("TaskManager").Click+=delegate { OpenTool("Taskmgr.exe"); };
        review.Closing+=(s,e)=>{ if(!stopping){e.Cancel=true;review.Hide();} };
        review.IsVisibleChanged+=delegate { if(review.IsVisible) live.Start();else live.Stop(); };
        buddy.Closing+=(s,e)=>{if(!stopping){e.Cancel=true;HideBuddy();}};
        tray.Icon=System.Drawing.Icon.ExtractAssociatedIcon(Forms.Application.ExecutablePath);
        tray.Text="Monexus Performance Buddy";tray.Visible=true;
        tray.BalloonTipClicked+=delegate { OpenReview(); };tray.DoubleClick+=delegate { OpenReview(); };
        var menu=new Forms.ContextMenuStrip();
        menu.Items.Add("Review apps",null,delegate { OpenReview(); });
        menu.Items.Add("Open plugin details in Monexus",null,delegate { Signal("details"); });
        menu.Items.Add("Ignore warnings for 1 hour",null,delegate { snoozeUntil=DateTime.UtcNow.AddHours(1); });
        tray.ContextMenuStrip=menu;
        live.Interval=TimeSpan.FromSeconds(2);
        live.Tick+=delegate {Sample(); if(++ticks%3==0) ListApps();};
        checks.Tick+=delegate {if(!review.IsVisible) Sample();};
        var dispatcher=review.Dispatcher;
        Task.Run(()=> {
            try {
                string line;
                while((line=Console.ReadLine())!=null) {
                    string message=line;
                    dispatcher.BeginInvoke(new Action(()=>Command(message)));
                }
            } catch(IOException) {}
            finally {dispatcher.BeginInvoke(new Action(()=>{stopping=true;Application.Current.Shutdown();}));}
        });
    }
    static void Signal(string action){Console.WriteLine(action);Console.Out.Flush();}
    void HideBuddy(){floating=false;buddy.Hide();Signal("hidden");}
    void Command(string line) {
        if(stopping)return;
        if(line=="review"){OpenReview();return;}
        var config=line.Split(' ');int minutes;
        if(config.Length!=2 || !Int32.TryParse(config[0],out minutes) || minutes<1 || minutes>60) return;
        floating=config[1]=="buddy";
        checks.Interval=TimeSpan.FromMinutes(minutes);
        if(floating) buddy.Show();else buddy.Hide();
        if(!checks.IsEnabled){checks.Start();Sample();}
    }
    void OpenReview(){
        if(stopping)return;
        if(!review.IsVisible){
            history.Clear();ticks=0;review.Show();
            if(SystemParameters.ClientAreaAnimation) review.BeginAnimation(UIElement.OpacityProperty,new DoubleAnimation(.60,1,TimeSpan.FromMilliseconds(160)));
        }
        if(review.WindowState==WindowState.Minimized)review.WindowState=WindowState.Normal;
        review.Activate();ListApps();Sample();
    }
    async void Sample() {
        if(sampling || stopping)return;
        sampling=true;
        try {
            long idle,kernel,user,idle2,kernel2,user2;
            if(!GetSystemTimes(out idle,out kernel,out user))return;
            await Task.Delay(550);
            if(stopping || !GetSystemTimes(out idle2,out kernel2,out user2))return;
            var memory=new MemoryStatus{length=(uint)Marshal.SizeOf(typeof(MemoryStatus))};
            long total=kernel2-kernel+user2-user;
            if(total<=0 || !GlobalMemoryStatusEx(ref memory))return;
            int cpu=Math.Max(0,Math.Min(100,(int)Math.Round(100.0*(1.0-(idle2-idle)/(double)total))));
            int mem=(int)memory.load, risk=mem>=90 ? 2 : cpu>=90 ? 1 : 0;
            string value="Memory "+mem+"% · CPU "+cpu+"%";
            string status=risk==2 ? "Memory is running low." : risk==1 ? "CPU usage is high." : "Resources look good.";
            buddy.Reading(risk,value);
            if(review.IsVisible) {
                Part<TextBlock>("Status").Text=status;
                Part<TextBlock>("MemoryValue").Text=mem+"%";Part<TextBlock>("CpuValue").Text=cpu+"%";
                history.Add(Tuple.Create(mem,cpu));if(history.Count>30)history.RemoveAt(0);
                Plot("MemoryLine",p=>p.Item1);Plot("CpuLine",p=>p.Item2);
            }
            if(risk>previousRisk && DateTime.UtcNow>=snoozeUntil && DateTime.UtcNow-lastAlert>=TimeSpan.FromMinutes(30)){
                if(!floating)tray.ShowBalloonTip(8000,"Performance Buddy",status+" "+value,Forms.ToolTipIcon.Warning);
                lastAlert=DateTime.UtcNow;previousRisk=risk;
            }
            if(mem<82 && cpu<80)previousRisk=0;
        }finally{sampling=false;}
    }
    void Plot(string name,Func<Tuple<int,int>,int> pick){
        var line=Part<Polyline>(name);var points=new PointCollection();
        for(int i=0;i<history.Count;i++){
            double x=2+(30-history.Count+i)*236.0/29, y=34-pick(history[i])*.32;
            if(history.Count==1)points.Add(new Point(x-3,y));
            points.Add(new Point(x,y));
        }
        line.Points=points;
    }
    async void ListApps(){
        if(listing){listAgain=true;return;}
        listing=true;
        try{
            do{
                listAgain=false;
                var next=await Task.Run(()=>processes.Snapshot());
                if(stopping || !review.IsVisible)return;
                processes.MarkPaused(next);
                var selected=apps.SelectedItem as BuddyApp;
                for(int i=0;i<next.Count;i++){
                    var old=rows.FirstOrDefault(r=>r.Key.Equals(next[i].Key));
                    if(old==null) rows.Insert(i,next[i]);
                    else{
                        int from=rows.IndexOf(old);if(from!=i)rows.Move(from,i);
                        if(old.Title!=next[i].Title || old.Memory!=next[i].Memory || old.Paused!=next[i].Paused || Math.Abs(old.Bar-next[i].Bar)>.5)rows[i]=next[i];
                    }
                }
                while(rows.Count>next.Count)rows.RemoveAt(rows.Count-1);
                if(selected!=null)apps.SelectedItem=rows.FirstOrDefault(r=>r.Key.Equals(selected.Key));
                Selection();
            }while(listAgain);
        }catch(Exception e){Report(e.Message);}finally{listing=false;}
    }
    void Selection(){
        var row=apps.SelectedItem as BuddyApp;
        Part<Button>("CloseApp").IsEnabled=row!=null;
        var pause=Part<Button>("PauseApp");pause.Content=row!=null && row.Paused ? "Resume" : "Suspend";
        pause.IsEnabled=BuddyProcesses.CanSuspend(row);
    }
    void Report(string message){Part<TextBlock>("RowStatus").Text=message;}
    void PauseApp(){
        var row=apps.SelectedItem as BuddyApp;if(row==null)return;
        try{processes.Toggle(row);Report(row.Paused ? "App resumed." : "App suspended. Choose Resume to continue.");}
        catch(EntryPointNotFoundException){
            if(MessageBox.Show(review,"On this Windows version, suspend or resume an app on the CPU tab in Resource Monitor. Open it now?",
                "Suspend app",MessageBoxButton.YesNo)==MessageBoxResult.Yes)OpenTool("resmon.exe");
        }catch(Exception e){Report(e.Message);}
        ListApps();
    }
    void CloseApp(){
        var row=apps.SelectedItem as BuddyApp;if(row==null)return;
        if(MessageBox.Show(review,"Ask this app to close?\n\n"+row.Title,"Close app",MessageBoxButton.OKCancel)!=MessageBoxResult.OK)return;
        try{Report(processes.Close(row) ? "Close requested. Check the app for unsaved work." : "This window could not be closed.");}
        catch(Exception e){Report(e.Message);}
        ListApps();
    }
    void OpenTool(string file){try{using(Process.Start(Path.Combine(Environment.SystemDirectory,file))){} }catch(Exception e){Report(e.Message);}}
    public void Dispose(){
        stopping=true;checks.Stop();live.Stop();processes.Dispose();
        tray.Visible=false;tray.ContextMenuStrip.Dispose();tray.Icon.Dispose();tray.Dispose();
    }
}
