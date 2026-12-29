; The installer of Clara Frames Studio for the current Windows user. No administrator rights needed.
; build.ps1 fills the folder "app" and gives the version.
#define Name "Clara Frames Studio"

[Setup]
AppId={{7B0B6B0E-52C1-4B7E-9C39-0F1D6C6A4E21}
AppName={#Name}
AppVersion={#Version}
AppVerName={#Name} {#Version}
AppPublisher=Koodh
AppPublisherURL=https://frames.koodh.com
VersionInfoVersion={#Version}
DefaultDirName={localappdata}\Programs\{#Name}
PrivilegesRequired=lowest
MinVersion=10.0
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
DisableWelcomePage=yes
DisableDirPage=yes
DisableProgramGroupPage=yes
WizardStyle=modern
WizardSmallImageFile=logo-55.bmp,logo-110.bmp,logo-165.bmp
SetupIconFile=..\clara_studio\window\studio.ico
UninstallDisplayIcon={app}\{#Name}.exe
Compression=lzma2/max
SolidCompression=yes
OutputDir=out
OutputBaseFilename=Clara-Frames-Studio-Setup

[Languages]
Name: "en"; MessagesFile: "compiler:Default.isl"
Name: "nl"; MessagesFile: "compiler:Languages\Dutch.isl"

[CustomMessages]
en.Shortcuts=Make a shortcut:
nl.Shortcuts=Maak een snelkoppeling:
en.OnDesktop=On the desktop
nl.OnDesktop=Op het bureaublad
en.InStartMenu=In the Start menu
nl.InStartMenu=In het startmenu
en.Running=Clara Frames Studio is still running. Close its window first, then press Retry. A running broadcast stops when you close it.
nl.Running=Clara Frames Studio staat nog open. Sluit eerst dat venster en druk dan op Opnieuw. Een lopende uitzending stopt als je het sluit.

[Tasks]
Name: "desktop"; Description: "{cm:OnDesktop}"; GroupDescription: "{cm:Shortcuts}"
Name: "startmenu"; Description: "{cm:InStartMenu}"; GroupDescription: "{cm:Shortcuts}"

[InstallDelete]
Type: files; Name: "{userdesktop}\{#Name}.lnk"; Tasks: not desktop
Type: files; Name: "{userprograms}\{#Name}.lnk"; Tasks: not startmenu
; The files of the previous version, and those of the installation with scripts from before 0.14.
Type: filesandordirs; Name: "{app}\python"
Type: filesandordirs; Name: "{app}\clara_studio"
Type: filesandordirs; Name: "{localappdata}\{#Name}\.venv"
Type: filesandordirs; Name: "{localappdata}\{#Name}\python"
Type: filesandordirs; Name: "{localappdata}\{#Name}\clara_studio"
Type: files; Name: "{localappdata}\{#Name}\uv*.exe"
Type: files; Name: "{localappdata}\{#Name}\requirements.txt"
Type: dirifempty; Name: "{localappdata}\{#Name}"

[Files]
Source: "app\*"; DestDir: "{app}"; Flags: recursesubdirs createallsubdirs ignoreversion

[Icons]
; The program copies the first one when somebody asks for a shortcut in its window.
Name: "{app}\{#Name}"; Filename: "{app}\{#Name}.exe"; WorkingDir: "{app}"; AppUserModelID: "Koodh.ClaraFramesStudio"
Name: "{userprograms}\{#Name}"; Filename: "{app}\{#Name}.exe"; AppUserModelID: "Koodh.ClaraFramesStudio"; Tasks: startmenu
Name: "{userdesktop}\{#Name}"; Filename: "{app}\{#Name}.exe"; AppUserModelID: "Koodh.ClaraFramesStudio"; Tasks: desktop

[Run]
Filename: "{app}\{#Name}.exe"; Description: "{cm:LaunchProgram,{#Name}}"; Flags: nowait postinstall skipifsilent

[UninstallDelete]
; What Python writes itself. The settings and recordings of the user are somewhere else and stay.
Type: filesandordirs; Name: "{app}\python"
Type: filesandordirs; Name: "{app}\clara_studio"
; Shortcuts that were made in the window of the program.
Type: files; Name: "{userdesktop}\{#Name}.lnk"
Type: files; Name: "{userprograms}\{#Name}.lnk"
Type: files; Name: "{app}\shortcuts.txt"

[Code]
function Closed: Boolean;
begin
  Result := True;
  while FindWindowByWindowName('{#Name}') <> 0 do
    if SuppressibleMsgBox(CustomMessage('Running'), mbError, MB_RETRYCANCEL, IDCANCEL) = IDCANCEL then
    begin
      Result := False;
      Exit;
    end;
end;

function InitializeSetup: Boolean;
begin
  Result := Closed;
end;

function InitializeUninstall: Boolean;
begin
  Result := Closed;
end;

procedure CurUninstallStepChanged(Step: TUninstallStep);
var
  Made: TArrayOfString;
  I: Integer;
begin
  if (Step = usUninstall) and LoadStringsFromFile(ExpandConstant('{app}\shortcuts.txt'), Made) then
    for I := 0 to GetArrayLength(Made) - 1 do
      if ExtractFileName(Made[I]) = '{#Name}.lnk' then
        DeleteFile(Made[I]);
end;
