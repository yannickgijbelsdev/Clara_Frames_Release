; The installer of Clara Studio for the current Windows user. No administrator rights needed.
; build.ps1 fills the folder "app" and gives the version.
#define Name "Clara Studio"

[Setup]
AppId={{C2E1A7F4-8D3B-4B1A-A6E5-5F0B7D92C418}
AppName={#Name}
AppVersion={#Version}
AppVerName={#Name} {#Version}
AppPublisher=Koodh
AppPublisherURL=https://frames.koodh.com/clara-studio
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
WizardSmallImageFile=..\..\studio\installer\logo-55.bmp,..\..\studio\installer\logo-110.bmp,..\..\studio\installer\logo-165.bmp
SetupIconFile=..\clara_playout\clara.ico
UninstallDisplayIcon={app}\{#Name}.exe
Compression=lzma2/max
SolidCompression=yes
OutputDir=out
OutputBaseFilename=Clara-Studio-Setup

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
en.Running=Clara Studio is still running. Close its window first, then press Retry. The radio stops when you close it.
nl.Running=Clara Studio staat nog open. Sluit eerst dat venster en druk dan op Opnieuw. De radio stopt als je het sluit.

[Tasks]
Name: "desktop"; Description: "{cm:OnDesktop}"; GroupDescription: "{cm:Shortcuts}"
Name: "startmenu"; Description: "{cm:InStartMenu}"; GroupDescription: "{cm:Shortcuts}"

[InstallDelete]
Type: files; Name: "{userdesktop}\{#Name}.lnk"; Tasks: not desktop
Type: files; Name: "{userprograms}\{#Name}.lnk"; Tasks: not startmenu
; The files of the previous version.
Type: filesandordirs; Name: "{app}\python"
Type: filesandordirs; Name: "{app}\clara_studio"
Type: filesandordirs; Name: "{app}\clara_playout"

[Files]
Source: "app\*"; DestDir: "{app}"; Flags: recursesubdirs createallsubdirs ignoreversion

[Icons]
Name: "{userprograms}\{#Name}"; Filename: "{app}\{#Name}.exe"; AppUserModelID: "Koodh.ClaraStudio"; Tasks: startmenu
Name: "{userdesktop}\{#Name}"; Filename: "{app}\{#Name}.exe"; AppUserModelID: "Koodh.ClaraStudio"; Tasks: desktop

[Run]
Filename: "{app}\{#Name}.exe"; Description: "{cm:LaunchProgram,{#Name}}"; Flags: nowait postinstall skipifsilent

[UninstallDelete]
; What Python writes itself. The music, the planning and the settings are in {localappdata}\Clara Playout and stay.
Type: filesandordirs; Name: "{app}\python"
Type: filesandordirs; Name: "{app}\clara_studio"
Type: filesandordirs; Name: "{app}\clara_playout"

[Code]
function Closed: Boolean;
var
  Waited: Integer;
begin
  Result := True;
  // An update from the program itself: the windows close by themselves.
  if ExpandConstant('{param:UPDATE|0}') = '1' then
    for Waited := 1 to 450 do
    begin
      if not CheckForMutexes('Koodh.ClaraStudio') then
        Break;
      Sleep(200);
    end;
  while CheckForMutexes('Koodh.ClaraStudio') do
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
