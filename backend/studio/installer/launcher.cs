// "Clara Frames Studio.exe": starts the program with the Python that is installed next to it.
using System;
using System.Diagnostics;
using System.IO;
using System.Reflection;
using System.Windows.Forms;

[assembly: AssemblyTitle("Clara Frames Studio")]
[assembly: AssemblyProduct("Clara Frames Studio")]
[assembly: AssemblyCompany("Koodh")]

static class Launcher
{
    [STAThread]
    static int Main()
    {
        string folder = AppDomain.CurrentDomain.BaseDirectory;
        try
        {
            Process.Start(new ProcessStartInfo(Path.Combine(folder, "python", "pythonw.exe"), "-m clara_studio")
            { WorkingDirectory = folder, UseShellExecute = false });
            return 0;
        }
        catch (Exception e)
        {
            MessageBox.Show("Clara Frames Studio does not start. Install it again.\n\n" + e.Message, "Clara Frames Studio");
            return 1;
        }
    }
}
