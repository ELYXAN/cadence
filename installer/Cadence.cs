// Startprogramm der installierten Version: startet den Cadence-Server unsichtbar, öffnet den Browser und sitzt als
// Symbol neben der Uhr. Gebaut mit dem C#-Compiler, der in Windows steckt (installer/build.py) – daher nur C# 5.
using System;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Net;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Windows.Forms;

static class Cadence
{
    static readonly string App = AppDomain.CurrentDomain.BaseDirectory;
    static readonly string Home = Environment.GetEnvironmentVariable("CADENCE_HOME")  // nur zum Testen
        ?? Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Cadence");
    static readonly string Log = Path.Combine(Home, "cadence.log");
    static readonly string Port = Environment.GetEnvironmentVariable("CADENCE_PORT") ?? "8000";
    static readonly string Url = "http://localhost:" + Port;
    static readonly object LogLock = new object();
    static Process server;
    static NotifyIcon tray;
    static bool quitting;
    static SynchronizationContext ui;

    [STAThread]
    static void Main()
    {
        bool first;
        using (new Mutex(true, "Cadence-" + Port, out first))
        {
            Application.EnableVisualStyles();
            if (!first) { if (WaitReady(60)) Open(Url); return; }
            if (Answers())
            {
                Error("Auf " + Url + " läuft schon ein Programm (vielleicht ein anderes Cadence). Bitte zuerst beenden und dann erneut starten.");
                return;
            }
            Directory.CreateDirectory(Home);
            SeedReferences();
            tray = new NotifyIcon { Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath), Text = "Cadence startet …", Visible = true };
            var menu = new ContextMenuStrip();
            ui = SynchronizationContext.Current ?? new WindowsFormsSynchronizationContext();
            menu.Items.Add("Cadence öffnen", null, delegate { Open(Url); });
            menu.Items.Add("Claude einrichten …", null, delegate { SetupClaude(); });
            menu.Items.Add("Datenordner öffnen", null, delegate { Open(Home); });
            menu.Items.Add("Protokoll öffnen", null, delegate { Open(Log); });
            menu.Items.Add(new ToolStripSeparator());
            menu.Items.Add("Beenden", null, delegate { Quit(); });
            tray.ContextMenuStrip = menu;
            tray.DoubleClick += delegate { Open(Url); };
            try { Start(); }
            catch (Exception e) { tray.Visible = false; Error("Cadence konnte nicht starten: " + e.Message); return; }
            new Thread(AfterStart) { IsBackground = true }.Start();
            Application.Run();
            tray.Visible = false;
        }
    }

    static void Start()
    {
        if (File.Exists(Log) && new FileInfo(Log).Length > 5000000) File.Delete(Log);
        Write("=== Start " + DateTime.Now);
        var p = new ProcessStartInfo(Path.Combine(App, @"python\python.exe"), "-m cadence web --port " + Port)
        {
            UseShellExecute = false, CreateNoWindow = true, WorkingDirectory = Path.Combine(App, "app"),
            RedirectStandardOutput = true, RedirectStandardError = true,
            StandardOutputEncoding = Encoding.UTF8, StandardErrorEncoding = Encoding.UTF8,
        };
        Preset(p, "CF_DATA_DIR", Path.Combine(Home, "data"));
        Preset(p, "CF_CONTENT_DIR", Path.Combine(Home, "content"));
        p.EnvironmentVariables["CF_FFMPEG"] = Path.Combine(App, @"ffmpeg\ffmpeg.exe");
        p.EnvironmentVariables["CF_FFPROBE"] = Path.Combine(App, @"ffmpeg\ffprobe.exe");
        p.EnvironmentVariables["PATH"] = Path.Combine(App, "ffmpeg") + ";" + p.EnvironmentVariables["PATH"];
        server = new Process { StartInfo = p, EnableRaisingEvents = true };
        server.OutputDataReceived += delegate(object s, DataReceivedEventArgs e) { Write(e.Data); };
        server.ErrorDataReceived += delegate(object s, DataReceivedEventArgs e) { Write(e.Data); };
        server.Exited += delegate { ui.Post(delegate { Crashed(); }, null); };
        server.Start();
        KillWithMe(server);
        server.BeginOutputReadLine();
        server.BeginErrorReadLine();
    }

    static void Preset(ProcessStartInfo p, string key, string value)
    {
        if (string.IsNullOrEmpty(Environment.GetEnvironmentVariable(key))) p.EnvironmentVariables[key] = value;
    }

    static void AfterStart()
    {
        if (!WaitReady(120)) return;
        ui.Post(delegate
        {
            tray.Text = "Cadence läuft";
            if (Environment.GetEnvironmentVariable("CADENCE_QUIET") == "1") return;
            Open(Url);
            tray.ShowBalloonTip(5000, "Cadence läuft", "Cadence sitzt hier neben der Uhr. Für geplante Posts muss es laufen.", ToolTipIcon.None);
            if (FindClaude() == null)
            {
                var a = MessageBox.Show("Cadence sucht die besten Stellen mit Claude Code. Das ist auf diesem PC noch nicht installiert.\n\n" +
                    "Jetzt von claude.ai installieren und anmelden? Du brauchst dafür ein Claude-Abo.\n\n" +
                    "Später geht es über das Cadence-Symbol neben der Uhr → „Claude einrichten“.",
                    "Cadence", MessageBoxButtons.YesNo, MessageBoxIcon.Question);
                if (a == DialogResult.Yes) SetupClaude();
            }
        }, null);
    }

    // dieselben Orte wie config.claude_bin()
    static string FindClaude()
    {
        string npm = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData), @"npm\node_modules\@anthropic-ai\claude-code\bin\claude.exe");
        string own = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.UserProfile), @".local\bin\claude.exe");
        if (File.Exists(npm)) return npm;
        if (File.Exists(own)) return own;
        foreach (string dir in (Environment.GetEnvironmentVariable("PATH") ?? "").Split(';'))
            try { string f = Path.Combine(dir.Trim('"', ' '), "claude.exe"); if (dir.Trim() != "" && File.Exists(f)) return f; } catch (ArgumentException) { }
        return null;
    }

    static void SetupClaude()
    {
        string install = FindClaude() == null ? "Write-Host 'Claude Code wird installiert ...'; irm https://claude.ai/install.ps1 | iex; " : "";
        string find = "$c = \"$env:USERPROFILE\\.local\\bin\\claude.exe\"; ";
        if (install == "") find = "$c = '" + FindClaude().Replace("'", "''") + "'; ";
        string cmd = install + find + "Write-Host 'Jetzt im Browser mit deinem Claude-Konto anmelden ...'; & $c auth login; & $c auth status; " +
            "Write-Host ''; Write-Host 'Fertig, wenn oben loggedIn true steht. Dieses Fenster kannst du schliessen.'";
        Process.Start(new ProcessStartInfo("powershell.exe", "-NoProfile -NoExit -ExecutionPolicy Bypass -EncodedCommand " +
            Convert.ToBase64String(Encoding.Unicode.GetBytes(cmd))) { UseShellExecute = true });
    }

    // Mitgelieferte Referenzen nur beim allerersten Start kopieren; danach gehören sie dem Nutzer
    static void SeedReferences()
    {
        string to = Path.Combine(Home, @"content\references"), from = Path.Combine(App, @"app\content\references");
        if (Directory.Exists(to) || !Directory.Exists(from)) return;
        foreach (string f in Directory.GetFiles(from, "*", SearchOption.AllDirectories))
        {
            string t = Path.Combine(to, f.Substring(from.Length + 1));
            Directory.CreateDirectory(Path.GetDirectoryName(t));
            File.Copy(f, t);
        }
    }

    static void Quit()
    {
        if (MessageBox.Show("Cadence beenden? Laufende Arbeiten brechen ab, und geplante Posts für TikTok, Instagram und Facebook gehen erst wieder raus, wenn Cadence läuft.",
            "Cadence", MessageBoxButtons.OKCancel, MessageBoxIcon.Question) != DialogResult.OK) return;
        quitting = true;
        try { server.Kill(); } catch (InvalidOperationException) { }
        Application.Exit();
    }

    static void Crashed()
    {
        if (quitting) return;
        tray.Visible = false;
        Error("Cadence wurde unerwartet beendet. Was passiert ist, steht in:\n" + Log);
        Application.Exit();
    }

    static bool Answers()
    {
        try
        {
            var r = (HttpWebRequest)WebRequest.Create("http://127.0.0.1:" + Port + "/api/config");
            r.Timeout = 1500; r.Proxy = null;
            using (r.GetResponse()) return true;
        }
        catch (WebException e) { return e.Response != null; }
    }

    static bool WaitReady(int seconds)
    {
        for (var t = Stopwatch.StartNew(); t.Elapsed.TotalSeconds < seconds; Thread.Sleep(300)) if (Answers()) return true;
        return false;
    }

    static void Open(string what) { try { Process.Start(what); } catch (Exception e) { Error(e.Message); } }
    static void Error(string text) { MessageBox.Show(text, "Cadence", MessageBoxButtons.OK, MessageBoxIcon.Warning); }
    static void Write(string line)
    {
        if (line == null) return;
        lock (LogLock) try { File.AppendAllText(Log, line + Environment.NewLine, Encoding.UTF8); } catch (IOException) { }
    }

    // Windows-„Job“: endet dieses Programm (auch hart), enden Server, ffmpeg usw. mit
    static IntPtr job;
    static void KillWithMe(Process p)
    {
        job = CreateJobObject(IntPtr.Zero, null);
        var info = new ExtendedLimits();
        info.Basic.LimitFlags = 0x2000;  // KILL_ON_JOB_CLOSE
        SetInformationJobObject(job, 9, ref info, (uint)Marshal.SizeOf(info));
        AssignProcessToJobObject(job, p.Handle);
    }

    [StructLayout(LayoutKind.Sequential)]
    struct BasicLimits { public long A, B; public uint LimitFlags; public UIntPtr C, D; public uint E; public UIntPtr F; public uint G, H; }
    [StructLayout(LayoutKind.Sequential)]
    struct ExtendedLimits { public BasicLimits Basic; public ulong I1, I2, I3, I4, I5, I6; public UIntPtr M1, M2, M3, M4; }
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode)] static extern IntPtr CreateJobObject(IntPtr a, string name);
    [DllImport("kernel32.dll")] static extern bool SetInformationJobObject(IntPtr job, int type, ref ExtendedLimits info, uint size);
    [DllImport("kernel32.dll")] static extern bool AssignProcessToJobObject(IntPtr job, IntPtr process);
}
