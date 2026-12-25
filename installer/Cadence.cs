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
    static bool quitting, dropping;
    const int ExitUpdate = 42;  // Server will ein geladenes Update einspielen lassen (cadence/update.py)
    const int ExitRestart = 43; // Neustart mit einem Schnell-Patch oder ohne (cadence/patch.py, Auswahl in start.py)
    static readonly string Patch = Path.Combine(Home, "patch");
    static readonly bool AfterUpdate = Array.IndexOf(Environment.GetCommandLineArgs(), "--nach-update") > 0;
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
            menu.Items.Add("KI einrichten …", null, delegate { Open(Url + "/#/einstellungen?bereich=ki"); });
            menu.Items.Add("Datenordner öffnen", null, delegate { Open(Home); });
            menu.Items.Add("Protokoll öffnen", null, delegate { Open(Log); });
            menu.Items.Add("Testversion zurücknehmen", null, delegate { DropPatch(); });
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
        var p = new ProcessStartInfo(Path.Combine(App, @"python\python.exe"), "start.py web --port " + Port)
        {
            UseShellExecute = false, CreateNoWindow = true, WorkingDirectory = Path.Combine(App, "app"),
            RedirectStandardOutput = true, RedirectStandardError = true,
            StandardOutputEncoding = Encoding.UTF8, StandardErrorEncoding = Encoding.UTF8,
        };
        Preset(p, "CF_DATA_DIR", Path.Combine(Home, "data"));
        Preset(p, "CF_CONTENT_DIR", Path.Combine(Home, "content"));
        p.EnvironmentVariables["CADENCE_UPDATE_DIR"] = Path.Combine(Home, "update");
        Directory.CreateDirectory(Patch);
        p.EnvironmentVariables["CADENCE_PATCH_DIR"] = Patch;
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
            if (AfterUpdate)  // die offene Seite lädt sich selbst neu, kein zweiter Tab
            {
                tray.ShowBalloonTip(5000, "Cadence ist wieder da", "Das Update ist durch. Doppelklick auf dieses Symbol öffnet Cadence.", ToolTipIcon.None);
                return;
            }
            Open(Url);
            tray.ShowBalloonTip(5000, "Cadence läuft", "Cadence sitzt hier neben der Uhr. Für geplante Posts muss es laufen.", ToolTipIcon.None);
        }, null);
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
        if (server.ExitCode == ExitUpdate)
        {
            try { InstallUpdate(); }
            catch (Exception e) { Error("Das Update konnte nicht starten: " + e.Message); }
            Application.Exit();
            return;
        }
        // Kam ein neuer Patch nicht hoch („versuch“ liegt noch da), startet start.py beim zweiten Mal die Version davor
        bool failed = File.Exists(Path.Combine(Patch, "versuch"));
        if (server.ExitCode == ExitRestart || dropping || failed)
        {
            dropping = false;
            try
            {
                Start();
                tray.Text = "Cadence startet …";
                tray.Visible = true;
                new Thread(AfterRestart) { IsBackground = true }.Start();
                return;
            }
            catch (Exception e) { Error("Cadence konnte nicht neu starten: " + e.Message); Application.Exit(); return; }
        }
        Error("Cadence wurde unerwartet beendet. Was passiert ist, steht in:\n" + Log);
        Application.Exit();
    }

    // Nach einem Patch: Die offene Seite lädt sich selbst neu. Antwortet er nicht, gilt er als gescheitert
    static void AfterRestart()
    {
        Process p = server;
        if (WaitReady(60)) { ui.Post(delegate { tray.Text = "Cadence läuft"; }, null); return; }
        if (File.Exists(Path.Combine(Patch, "versuch"))) try { p.Kill(); } catch (InvalidOperationException) { }
    }

    // Notausgang, falls ein Patch die Oberfläche unbrauchbar macht
    static void DropPatch()
    {
        string f = Path.Combine(Patch, "stand.json");
        if (!File.Exists(f) || !System.Text.RegularExpressions.Regex.IsMatch(File.ReadAllText(f), "\"aktiv\":\\s*\\d"))
        {
            MessageBox.Show("Es läuft gerade keine Testversion.", "Cadence", MessageBoxButtons.OK, MessageBoxIcon.Information);
            return;
        }
        if (MessageBox.Show("Zur normalen Version zurück? Cadence startet neu, laufende Arbeiten brechen ab.", "Cadence", MessageBoxButtons.OKCancel, MessageBoxIcon.Question) != DialogResult.OK) return;
        File.WriteAllText(Path.Combine(Patch, "zurueck"), "");
        dropping = true;
        try { server.Kill(); } catch (InvalidOperationException) { }
    }

    // Der Installer ersetzt auch dieses Programm. Deshalb wartet eine unsichtbare PowerShell, bis es beendet ist, installiert
    // (nur Fortschrittsbalken) und startet Cadence neu. Schlägt es fehl, stellt Windows die alte Version wieder her.
    static void InstallUpdate()
    {
        string dir = Path.Combine(Home, "update"), msi = Path.Combine(dir, "Cadence.msi"), log = Path.Combine(dir, "install.log");
        if (!File.Exists(msi)) throw new FileNotFoundException("Die Update-Datei fehlt.");
        Write("=== Update " + DateTime.Now);
        string cmd = "Wait-Process -Id " + Process.GetCurrentProcess().Id + " -Timeout 60 -ErrorAction SilentlyContinue; " +
            "$p = Start-Process msiexec.exe -ArgumentList " + Quote("/i \"" + msi + "\" /passive /norestart /l*v \"" + log + "\"") + " -Wait -PassThru; " +
            "if ($p.ExitCode -notin 0, 1602, 3010) { Add-Type -AssemblyName System.Windows.Forms; " +
            "[void][System.Windows.Forms.MessageBox]::Show(" + Quote("Das Update hat nicht geklappt, Cadence startet mit der bisherigen Version. Einzelheiten stehen in:\n" + log) + ", 'Cadence') }; " +
            "Start-Process -FilePath " + Quote(Application.ExecutablePath) + " -ArgumentList '--nach-update'";
        Process.Start(new ProcessStartInfo("powershell.exe", "-NoProfile -NonInteractive -ExecutionPolicy Bypass -EncodedCommand " +
            Convert.ToBase64String(Encoding.Unicode.GetBytes(cmd))) { UseShellExecute = false, CreateNoWindow = true, WorkingDirectory = Home });
    }

    static string Quote(string text) { return "'" + text.Replace("'", "''") + "'"; }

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
