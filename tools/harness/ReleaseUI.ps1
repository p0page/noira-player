# Windows UI Automation worker for one ordinary Release process. Raw control
# values, authentication and UIA exceptions never go on stdout or argv.
param([switch]$Inspect)
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
[Console]::InputEncoding = [Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)

function Read-PackageIdentity([string]$directory) {
    $xml = [xml][IO.File]::ReadAllText((Join-Path $directory 'AppxManifest.xml'))
    $id = $xml.Package.Identity
    $app = @($xml.Package.Applications.Application)
    if ($app.Count -ne 1 -or $app[0].Id -cne 'App' -or $app[0].Executable -ine 'NoiraPlayer.App.exe' -or
        $app[0].EntryPoint -cne 'NoiraPlayer.App.App' -or $id.ProcessorArchitecture -ine 'x64' -or
        $id.Name -notmatch '^[a-z0-9.-]+$' -or $id.Name -match 'Integration|Lab' -or
        !$id.Publisher -or !$id.Version) { throw 'manifest' }
    return $id
}

function Get-ReleasePackage([string]$expected) {
    $id = Read-PackageIdentity $expected
    $prefix = $id.Name + '_' + $id.Version + '_x64__'
    $apps = (New-Object -ComObject Shell.Application).Namespace('shell:AppsFolder')
    $found = @($apps.Items() | Where-Object {
        $_.Path.StartsWith($id.Name + '_', [StringComparison]::Ordinal) -and $_.Path.EndsWith('!App')
    })
    if ($found.Count -ne 1) { throw 'registration' }
    $app = $found[0]
    $family = $app.ExtendedProperty('System.AppUserModel.PackageFamilyName')
    $layout = $app.ExtendedProperty('System.AppUserModel.PackageInstallPath')
    $publisher = $family.Substring($id.Name.Length+1)
    $actual = Read-PackageIdentity $layout
    if ($publisher -cnotmatch '^[a-z0-9]{13}$' -or $app.Path -cne ($family+'!App') -or
        $app.ExtendedProperty('System.AppUserModel.PackageFullName') -cne ($prefix+$publisher) -or
        $actual.Name -cne $id.Name -or $actual.Version -cne $id.Version -or
        $actual.Publisher -cne $id.Publisher -or $layout -match '[\\/]Debug[\\/]') { throw 'identity' }
    return @{layout=$layout;family=$family;version=$id.Version}
}

function Send-Result([hashtable]$value) {
    [Console]::WriteLine(($value | ConvertTo-Json -Depth 4 -Compress))
}
if ($Inspect) {
    try { Send-Result (Get-ReleasePackage ([Console]::ReadLine() | ConvertFrom-Json).layout) }
    catch { Send-Result @{error='release-not-registered'} }
    exit
}

Add-Type -AssemblyName UIAutomationClient,UIAutomationTypes
Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
[ComImport, Guid("2e941141-7f97-4756-ba1d-9decde894a3d"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IActivation {
    void ActivateApplication([MarshalAs(UnmanagedType.LPWStr)] string app,
        [MarshalAs(UnmanagedType.LPWStr)] string args, uint options, out uint pid);
}
public static class ReleaseWindow {
    public static uint Launch(string app) {
        var type = Type.GetTypeFromCLSID(new Guid("45BA127D-10A8-46EA-8AB7-56EA9078943C"));
        uint pid;
        ((IActivation)Activator.CreateInstance(type)).ActivateApplication(app, "", 0, out pid);
        return pid;
    }
    delegate bool Visit(IntPtr h, IntPtr arg);
    [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out int pid);
    [DllImport("user32.dll")] static extern bool EnumChildWindows(IntPtr h, Visit visit, IntPtr arg);
    [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
    [DllImport("user32.dll")] static extern short GetAsyncKeyState(int key);
    [DllImport("user32.dll")] static extern uint SendInput(uint count, Input[] inputs, int size);

    // The UWP CoreWindow can be a child of an ApplicationFrameHost frame.
    // Never search the desktop tree or focus an unrelated application.
    public static IntPtr OwnedRoot(int pid) {
        IntPtr root = GetForegroundWindow();
        if(root == IntPtr.Zero || !IsWindowVisible(root)) return IntPtr.Zero;
        int owner;
        GetWindowThreadProcessId(root, out owner);
        if(owner == pid) return root;
        IntPtr result = IntPtr.Zero;
        EnumChildWindows(root, (h,_) => {
            int child;
            GetWindowThreadProcessId(h, out child);
            if(child == pid && IsWindowVisible(h)) { result=h; return false; }
            return true;
        }, IntPtr.Zero);
        return result;
    }
    // x64 INPUT including the unused space of the native union.
    [StructLayout(LayoutKind.Explicit, Size=40)]
    struct Input {
        [FieldOffset(0)] public uint type;
        [FieldOffset(8)] public ushort key;
        [FieldOffset(12)] public uint flags;
    }
    public static void Navigate(int pid, ushort key) {
        if(IntPtr.Size != 8 || (key!=13 && key!=27 && key!=32 && key!=77 && (key<37 || key>40)))
            throw new InvalidOperationException();
        foreach(var k in new int[]{16,17,18,91,92,key})
            if(GetAsyncKeyState(k)<0) throw new InvalidOperationException();
        uint flags = key>=37 && key<=40 ? 1u : 0u;
        var inputs=new[]{new Input{type=1,key=key,flags=flags},new Input{type=1,key=key,flags=flags|2}};
        if(OwnedRoot(pid)==IntPtr.Zero || SendInput(2,inputs,40)!=2)
            throw new InvalidOperationException();
    }
}
"@

function Assert-Owned {
    if (!$script:owned -or $script:owned.HasExited -or
        $script:owned.StartTime.ToFileTimeUtc().ToString() -cne $script:started -or
        $script:owned.Path -ine $script:exe) { throw 'process' }
}
function Get-Root {
    Assert-Owned
    $window = [ReleaseWindow]::OwnedRoot($script:owned.Id)
    if ($window -eq [IntPtr]::Zero) { throw 'foreground' }
    return [Windows.Automation.AutomationElement]::FromHandle($window)
}
function Get-Control($criteria) {
    $root = Get-Root
    $type = if ($criteria.edit) { [Windows.Automation.ControlType]::Edit }
        elseif ($criteria.combo) { [Windows.Automation.ControlType]::ComboBox }
        else { [Windows.Automation.ControlType]::Button }
    $filter = [Windows.Automation.PropertyCondition]::new([Windows.Automation.AutomationElement]::ControlTypeProperty,$type)
    $matched = $null
    foreach ($el in $root.FindAll([Windows.Automation.TreeScope]::Descendants, $filter)) {
        $i = $el.Current
        if (!$i.IsEnabled -or ($criteria.focused -and !$i.HasKeyboardFocus)) { continue }
        if ($criteria.id) {
            if (!$i.AutomationId.StartsWith(('noira-'+$criteria.id+'--'),[StringComparison]::Ordinal)) { continue }
        } elseif ($criteria.native) {
            if ($i.AutomationId -cne $criteria.native) { continue }
        } elseif ($criteria.route) {
            # Player entries always end in the full URL. A web entry can use
            # just a bare authority if and only if the product hides its URL.
            $name = $i.Name.Trim()
            $uri = [uri]$criteria.route
            $hostOnly = $criteria.route -ceq ('https://'+$uri.Authority) -and $name -ceq $uri.Authority
            if (!$name.EndsWith((' '+$criteria.route), [StringComparison]::Ordinal) -and
                $name -cne $criteria.route -and !($hostOnly -and !$criteria.player)) { continue }
        } elseif (!$criteria.names) { throw 'selector' }
        if ($criteria.names -and $i.Name -cnotin $criteria.names) { continue }
        if ($matched) { throw 'ambiguous' }
        $matched=$el
    }
    if ($matched -and $matched.Current.IsOffscreen) {
        $scroll = $null
        if (!$matched.TryGetCurrentPattern([Windows.Automation.ScrollItemPattern]::Pattern,[ref]$scroll)) { return }
        $scroll.ScrollIntoView()
        Start-Sleep -Milliseconds 90
        if ($matched.Current.IsOffscreen) { return }
    }
    return $matched
}
function Wait-Control($criteria, [int]$milliseconds = 6500) {
    $clock=[Diagnostics.Stopwatch]::StartNew()
    do {
        $el=Get-Control $criteria
        if ($el) { return $el }
        Start-Sleep -Milliseconds 100
    } while ($clock.ElapsedMilliseconds -lt $milliseconds)
    throw 'missing'
}
function Send-Navigation([int]$key) {
    Assert-Owned
    [ReleaseWindow]::Navigate($script:owned.Id,$key)
}
function Invoke-Control($criteria) {
    $el=Wait-Control $criteria
    if ($el.Current.IsKeyboardFocusable) { $el.SetFocus() }
    $pattern=$null
    # Chromium exposes aria-pressed buttons through Toggle instead of Invoke.
    # Choose a supported pattern before dispatching; never repeat a click.
    if ($el.TryGetCurrentPattern([Windows.Automation.InvokePattern]::Pattern,[ref]$pattern)) {
        $null=Get-Root
        $pattern.Invoke()
    } elseif ($el.TryGetCurrentPattern([Windows.Automation.TogglePattern]::Pattern,[ref]$pattern)) {
        $null=Get-Root
        $pattern.Toggle()
    } else { throw 'unsupported-control' }
}
function Get-Value([string]$id) {
    $el=Wait-Control @{id=$id;edit=$true}
    if ($el.Current.IsPassword) { throw 'protected' }
    return $el.GetCurrentPattern([Windows.Automation.ValuePattern]::Pattern).Current.Value
}
function Assert-Address($address) {
    $route=$address.route
    $field=if($route){'route:url'}else{'auth:server-url'}
    $prefix=if($route){'route:'}else{'auth:'}
    if ((Get-Value $field) -cne $address.host -or (Get-Value ($prefix+'port')) -cne $address.port) { throw 'destination' }
    $button=Wait-Control @{id=($prefix+$address.scheme)}
    if ($button.GetCurrentPattern([Windows.Automation.TogglePattern]::Pattern).Current.ToggleState -ne
        [Windows.Automation.ToggleState]::On) { throw 'scheme' }
    if (!$route -and (Get-Value 'auth:username') -cne $address.username) { throw 'username' }
}
function Set-Field($command) {
    $criteria=@{id=$command.id;edit=$true}
    $el=Wait-Control $criteria
    $el.SetFocus()
    Start-Sleep -Milliseconds 120
    if (!$el.Current.HasKeyboardFocus) { throw 'edit-focus' }
    $pattern=$el.GetCurrentPattern([Windows.Automation.ValuePattern]::Pattern)
    if ($pattern.Current.IsReadOnly) { Send-Navigation 13; Start-Sleep -Milliseconds 180 }
    $el=Wait-Control $criteria
    $pattern=$el.GetCurrentPattern([Windows.Automation.ValuePattern]::Pattern)
    $protected=$command.id -ceq 'auth:password'
    if ($protected) { Assert-Address $command.address }
    $null=Get-Root
    if (!$el.Current.HasKeyboardFocus -or $el.Current.IsPassword -ne $protected -or $pattern.Current.IsReadOnly) {
        throw 'unsafe-edit'
    }
    # Never synthesize text globally, invoke a host login method or use clipboard.
    $pattern.SetValue($command.value)
    Start-Sleep -Milliseconds 180
    if (!$el.Current.HasKeyboardFocus -or (!$protected -and $pattern.Current.Value -cne $command.value)) { throw 'edit' }
    Send-Navigation 13
    Start-Sleep -Milliseconds 150
}
function Set-AlternateTrack([string]$id,[string]$state) {
    $box=Wait-Control @{native=$id;combo=$true}
    $box.SetFocus()
    $expand=$box.GetCurrentPattern([Windows.Automation.ExpandCollapsePattern]::Pattern)
    $expand.Expand()
    Start-Sleep -Milliseconds 280
    $filter=[Windows.Automation.PropertyCondition]::new([Windows.Automation.AutomationElement]::ControlTypeProperty,[Windows.Automation.ControlType]::ListItem)
    $choices=@($box.FindAll([Windows.Automation.TreeScope]::Descendants,$filter))
    # The marked movie has two audio streams plus Default, and one subtitle plus Off.
    $audio=$id -ceq 'AudioStreamBox'
    $expected=if ($audio) {3} else {2}
    if ($choices.Count -ne $expected) { throw 'track-count' }
    $options=@($choices | ForEach-Object { $_.GetCurrentPattern([Windows.Automation.SelectionItemPattern]::Pattern) })
    $index=if ($audio) {
        if ($options[2].Current.IsSelected) {1} else {2}
    } elseif ($state -eq 'on') {1} else {0}
    if ($options[$index].Current.IsSelected) { $expand.Collapse() }
    else { $null=Get-Root; $options[$index].Select() }
}

try {
    while ($null -ne ($line=[Console]::ReadLine())) {
        $c=$line | ConvertFrom-Json
        $line=$null
        $result=@{}
        switch ($c.op) {
            start {
                if ($script:owned) { throw 'warm' }
                $package=Get-ReleasePackage $c.layout
                if ($package.family -cne $c.family -or $package.version -cne $c.version -or
                    $package.layout -ine $c.layout) { throw 'target' }
                if ([Diagnostics.Process]::GetProcessesByName('NoiraPlayer.App').Length) { throw 'warm' }
                $script:exe=Join-Path $package.layout 'NoiraPlayer.App.exe'
                $before=[DateTime]::UtcNow.ToFileTimeUtc()
                $processId=[ReleaseWindow]::Launch($package.family+'!App')
                $app=Get-Process -Id $processId
                if ($app.Path -ine $script:exe -or $app.StartTime.ToFileTimeUtc() -lt $before) { throw 'ownership' }
                $null=$app.Handle # Keep the process object alive across the ownership checks and shutdown.
                $script:started=$app.StartTime.ToFileTimeUtc().ToString()
                $script:owned=$app
                $result=@{pid=$processId;started=$script:started}
            }
            ready { $result=@{ready=([ReleaseWindow]::OwnedRoot($script:owned.Id) -ne [IntPtr]::Zero)} }
            click { Invoke-Control $c }
            key { Send-Navigation $c.key }
            edit { Set-Field $c }
            submit {
                Assert-Address $c.address
                if ($c.address.route) { Invoke-Control @{id='route:save';names=@('Add','添加')} }
                else { Invoke-Control @{id='auth:submit'} }
            }
            check { $null=Wait-Control $c }
            exists { $result=@{exists=($null -ne (Get-Control $c))} }
            selected {
                $el=Wait-Control @{id='server:select'}
                if ($el.Current.AutomationId -cnotmatch '^noira-server:select--([1-9]|1[0-9]|20)$') { throw 'server-number' }
                $result=@{number=[int]$Matches[1]}
                $el.SetFocus()
            }
            focus {
                $el=Wait-Control $c
                if (!$el.Current.HasKeyboardFocus) { throw 'focus' }
            }
            track { Set-AlternateTrack $c.native $c.state }
            stop {
                Assert-Owned
                $script:owned.Kill()
                if (!$script:owned.WaitForExit(5000)) { throw 'stop' }
                $script:owned=$null
            }
            default { throw 'operation' }
        }
        $c=$null
        Send-Result $result
    }
} catch {
    $known = @('process','foreground','ambiguous','selector','missing','protected','destination','scheme',
        'username','edit-focus','unsafe-edit','edit','track-count','warm','target','ownership','focus',
        'server-number','unsupported-control','stop','registration','identity','manifest')
    $code=if ($_.Exception.Message -cin $known) { 'uia-'+$_.Exception.Message } else { 'uia-unavailable' }
    Send-Result @{error=$code}
} finally {
    if ($script:owned -and !$script:owned.HasExited) {
        Assert-Owned
        $script:owned.Kill()
        $null=$script:owned.WaitForExit(5000)
    }
}
