// DualPost Slot Runner one-click Setup / app (Node single executable). Same exe does both:
//   DualPost-Setup.exe (anywhere)  -> installs to %LOCALAPPDATA%\DualPost, desktop + startup icon, starts the app
//   DualPost.exe (installed copy)  -> runs the Slot Runner from the extracted app folder
'use strict';
const fs = require('fs');
const path = require('path');
const os = require('os');
const cp = require('child_process');
const { createRequire } = require('module');
let sea = null; try { sea = require('node:sea'); } catch (_) {}

const VERSION = '0.5.1-beta';
const WIN = process.platform === 'win32';
const HOME = process.env.DP_INSTALL_DIR || path.join(process.env.LOCALAPPDATA || path.join(os.homedir(), '.local', 'share'), 'DualPost');
const APP = path.join(HOME, 'app');
const EXE = path.join(HOME, WIN ? 'DualPost.exe' : 'DualPost');
const VBS = path.join(HOME, 'Start-DualPost.vbs');
const VBS_BG = path.join(HOME, 'Start-DualPost-Background.vbs');
const say = (t) => console.log(t);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const same = (a, b) => path.resolve(a).toLowerCase() === path.resolve(b).toLowerCase();

// embedded app bundle: [4-byte header length][JSON header {files:[[relPath,size],...]}][file bytes...]
function bundle() {
  if (!sea || !sea.isSea || !sea.isSea()) throw new Error('bundle missing (not built as Setup.exe)');
  return Buffer.from(sea.getAsset('app.bin'));
}
function extract(buf, dir) {
  const n = buf.readUInt32LE(0); const head = JSON.parse(buf.subarray(4, 4 + n).toString('utf8'));
  let off = 4 + n;
  fs.rmSync(dir, { recursive: true, force: true });
  for (const [rel, size] of head.files) {
    const f = path.join(dir, rel); fs.mkdirSync(path.dirname(f), { recursive: true });
    fs.writeFileSync(f, buf.subarray(off, off + size)); off += size;
  }
  fs.writeFileSync(path.join(dir, '.version'), head.version || VERSION);
  return head.files.length;
}
const appVersion = () => { try { return fs.readFileSync(path.join(APP, '.version'), 'utf8').trim(); } catch (_) { return ''; } };

function ps(script) { return cp.execFileSync('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command', script], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }); }
const q = (s) => "'" + String(s).replace(/'/g, "''") + "'";

function chromeFound() {
  if (!WIN) return true;
  return [process.env.PROGRAMFILES, process.env['PROGRAMFILES(X86)'], process.env.LOCALAPPDATA].filter(Boolean).some((p) => fs.existsSync(path.join(p, 'Google', 'Chrome', 'Application', 'chrome.exe')));
}

async function stopOld() {
  // ask a running runner to quit (token from its data folder), then make sure the old exe is gone
  try {
    const tok = fs.readFileSync(path.join(process.env.APPDATA || path.join(os.homedir(), '.config'), 'DualPost', 'token.txt'), 'utf8').trim();
    await fetch('http://127.0.0.1:47321/shutdown', { method: 'POST', headers: { 'X-DP-Token': tok } }).catch(() => {});
    await sleep(800);
  } catch (_) {}
  if (WIN) { try { cp.execFileSync('taskkill', ['/IM', 'DualPost.exe', '/F'], { stdio: 'ignore' }); } catch (_) {} await sleep(500); }
}

async function install() {
  say('==============================================');
  say('  DualPost Studio PC ' + VERSION + ' - Setup');
  say('==============================================');
  if (!chromeFound()) { say('\nGoogle Chrome nahi mila. Pehle Chrome install karo (google.com/chrome), phir ye Setup dobara chalao.'); return pause(1); }
  say('\n1/4 Purana DualPost band kar raha hoon (agar chal raha ho)...'); await stopOld();
  say('2/4 Files copy ho rahi hain: ' + HOME);
  fs.mkdirSync(HOME, { recursive: true });
  const n = extract(bundle(), APP);
  fs.copyFileSync(process.execPath, EXE);
  say('    ' + n + ' files ready.');
  if (WIN) {
    say('3/4 Desktop icon aur auto-start bana raha hoon...');
    // runs minimized so a stray click cannot freeze it (QuickEdit), and QuickEdit off for its console
    fs.writeFileSync(VBS, 'Set s = CreateObject("WScript.Shell")\r\ns.Run """' + EXE + '""", 7, False\r\n');
    fs.writeFileSync(VBS_BG, 'Set s = CreateObject("WScript.Shell")\r\ns.Environment("PROCESS")("DP_BG") = "1"\r\ns.Run """' + EXE + '""", 7, False\r\n');
    try { cp.execFileSync('reg', ['add', 'HKCU\\Console\\' + EXE.replace(/\\/g, '_'), '/v', 'QuickEdit', '/t', 'REG_DWORD', '/d', '0', '/f'], { stdio: 'ignore' }); } catch (_) {}
    try {
      ps(`$w = New-Object -ComObject WScript.Shell;
foreach ($p in @([Environment]::GetFolderPath('Desktop'), [Environment]::GetFolderPath('Startup'), [Environment]::GetFolderPath('Programs'))) {
  Remove-Item -ErrorAction SilentlyContinue (Join-Path $p 'DualPost Slot Runner.lnk');
  $bg = ($p -eq [Environment]::GetFolderPath('Startup'));
  $l = $w.CreateShortcut((Join-Path $p 'DualPost Studio.lnk'));
  $l.TargetPath = (Join-Path $env:WINDIR 'System32\\wscript.exe'); $l.Arguments = '"' + $(if ($bg) { ${q(VBS_BG)} } else { ${q(VBS)} }) + '"';
  $l.WorkingDirectory = ${q(HOME)}; $l.IconLocation = ${q(EXE)} + ',0'; $l.Description = 'DualPost Channel Slots'; $l.Save() }`);
    } catch (e) { say('    (icon nahi bana: ' + String(e.message || e).split('\n')[0] + ')'); }
  }
  say('4/4 DualPost chalu kar raha hoon...');
  if (WIN) cp.spawn('wscript.exe', [VBS], { detached: true, stdio: 'ignore', env: { ...process.env, DP_OPEN_TOOL: '1' } }).unref();
  else cp.spawn(EXE, [], { detached: true, stdio: 'ignore', env: { ...process.env, DP_OPEN_TOOL: '1' } }).unref();
  say('\nHo gaya! DualPost Studio apni window mein khul raha hai.');
  say('Desktop par "DualPost Studio" icon hai. PC on hote hi slots ka kaam background mein chalu rahega.');
  say('Ye window 10 second mein band ho jayegi.');
  await sleep(10000); process.exit(0);
}

function pause(code) { say('\nEnter dabao band karne ke liye.'); process.stdin.resume(); process.stdin.once('data', () => process.exit(code || 0)); }

function run() {
  if (!fs.existsSync(path.join(APP, 'runner.js'))) {
    // installed exe without app folder (deleted?) -> unpack again from itself
    try { extract(bundle(), APP); } catch (e) { say('App files nahi mile: ' + e.message + '\nDualPost-Setup.exe dobara chalao.'); return pause(1); }
  }
  say('(Is window ko minimize rehne do, band mat karo.)');
  process.chdir(APP);
  createRequire(path.join(APP, 'runner.js'))('./runner.js');
}

const arg = process.argv.slice(2);
if (arg.includes('--install') || (!same(process.execPath, EXE) && !arg.includes('--run'))) {
  install().catch((e) => { say('\nSetup fail: ' + (e.stack || e)); pause(1); });
} else {
  if (appVersion() && appVersion() !== VERSION) { try { extract(bundle(), APP); } catch (_) {} }
  run();
}
