// "Clara Studio.exe": starts the program with the Python that is installed next to it.
using System;
using System.Diagnostics;
using System.IO;
using System.Reflection;
using System.Windows.Forms;

[assembly: AssemblyTitle("Clara Studio")]
[assembly: AssemblyProduct("Clara Studio")]
[assembly: AssemblyCompany("Koodh")]

static class Launcher
{
    [STAThread]
    static int Main()
    {
        string folder = AppDomain.CurrentDomain.BaseDirectory;
        try
        {
            Process.Start(new ProcessStartInfo(Path.Combine(folder, "python", "pythonw.exe"), "-m clara_playout")
            { WorkingDirectory = folder, UseShellExecute = false });
            return 0;
        }
        catch (Exception e)
        {
            MessageBox.Show("Clara Studio does not start. Install it again.\n\n" + e.Message, "Clara Studio");
            return 1;
        }
    }
}
