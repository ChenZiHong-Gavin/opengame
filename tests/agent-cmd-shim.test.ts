import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import { execFile, type ChildProcess } from 'node:child_process';
import { promisify } from 'node:util';
import { adoptAgentProcess, agentInvocation, cmdShellInvocation, resolveCmdShim } from '../gateway/agent-discovery.ts';

// Verbatim Windows wrappers written by npm's cmd-shim (npm 7+, npm 6, npm 5/yarn classic) and pnpm.
const NPM7_SHIM = [
  '@ECHO off',
  'GOTO start',
  ':find_dp0',
  'SET dp0=%~dp0',
  'EXIT /b',
  ':start',
  'SETLOCAL',
  'CALL :find_dp0',
  '',
  'IF EXIST "%dp0%\\node.exe" (',
  '  SET "_prog=%dp0%\\node.exe"',
  ') ELSE (',
  '  SET "_prog=node"',
  '  SET PATHEXT=%PATHEXT:;.JS;=;%',
  ')',
  '',
  'endLocal & goto #_undefined_# 2>NUL || title %COMSPEC% & "%_prog%"  "%dp0%\\node_modules\\@openai\\codex\\bin\\codex.js" %*',
  '',
].join('\r\n');

const NPM6_SHIM = [
  '@ECHO off',
  'SETLOCAL',
  'CALL :find_dp0',
  '',
  'IF EXIST "%dp0%\\node.exe" (',
  '  SET "_prog=%dp0%\\node.exe"',
  ') ELSE (',
  '  SET "_prog=node"',
  '  SET PATHEXT=%PATHEXT:;.JS;=;%',
  ')',
  '',
  '"%_prog%"  "%dp0%\\node_modules\\opencode-ai\\bin\\opencode" %*',
  'ENDLOCAL',
  'EXIT /b %errorlevel%',
  ':find_dp0',
  'SET dp0=%~dp0',
  'EXIT /b',
  '',
].join('\r\n');

const NPM5_SHIM = [
  '@IF EXIST "%~dp0\\node.exe" (',
  '  "%~dp0\\node.exe"  "%~dp0\\node_modules\\@anthropic-ai\\claude-code\\cli.js" %*',
  ') ELSE (',
  '  @SETLOCAL',
  '  @SET PATHEXT=%PATHEXT:;.JS;=;%',
  '  node  "%~dp0\\node_modules\\@anthropic-ai\\claude-code\\cli.js" %*',
  ')',
].join('\r\n');

const PNPM_SHIM = [
  '@SETLOCAL',
  '@IF NOT DEFINED NODE_PATH (',
  '  @SET "NODE_PATH=C:\\Users\\dev\\AppData\\Local\\pnpm\\global\\5\\node_modules\\.pnpm\\node_modules"',
  ') ELSE (',
  '  @SET "NODE_PATH=C:\\Users\\dev\\AppData\\Local\\pnpm\\global\\5\\node_modules\\.pnpm\\node_modules;%NODE_PATH%"',
  ')',
  '@IF EXIST "%~dp0\\node.exe" (',
  '  "%~dp0\\node.exe"  "%~dp0\\global\\5\\node_modules\\deepseek-harness\\bin\\dsh.js" %*',
  ') ELSE (',
  '  @SET PATHEXT=%PATHEXT:;.JS;=;%',
  '  node  "%~dp0\\global\\5\\node_modules\\deepseek-harness\\bin\\dsh.js" %*',
  ')',
].join('\r\n');

const NPM7_NODE_FLAGS_SHIM = NPM7_SHIM.replace('"%_prog%"  "%dp0%', '"%_prog%" --no-warnings --max-old-space-size=4096 "%dp0%');

const NPM7_EXE_SHIM = [
  '@ECHO off',
  'GOTO start',
  ':find_dp0',
  'SET dp0=%~dp0',
  'EXIT /b',
  ':start',
  'SETLOCAL',
  'CALL :find_dp0',
  '"%dp0%\\node_modules\\cursor-agent\\bin\\cursor-agent.exe"   %*',
  '',
].join('\r\n');

const NPM7_SH_SHIM = NPM7_SHIM
  .replace('SET "_prog=%dp0%\\node.exe"', 'SET "_prog=%dp0%\\/bin/sh.exe"')
  .replace('SET "_prog=node"', 'SET "_prog=/bin/sh"')
  .replace('@openai\\codex\\bin\\codex.js', 'tool\\bin\\tool.sh');

async function fixture(t: test.TestContext, files: string[]) {
  const root = await mkdtemp(path.join(os.tmpdir(), 'openmotion-cmd-shim-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  for (const file of files) {
    const full = path.join(root, ...file.split('/'));
    await mkdir(path.dirname(full), { recursive: true });
    await writeFile(full, '');
  }
  return root;
}

async function writeShim(root: string, name: string, source: string) {
  const shim = path.join(root, name);
  await writeFile(shim, source);
  return shim;
}

test('npm 7+, npm 6, npm 5/yarn and pnpm cmd-shims resolve to their Node entry without a shell', async t => {
  const root = await fixture(t, [
    'node_modules/@openai/codex/bin/codex.js',
    'node_modules/opencode-ai/bin/opencode',
    'node_modules/@anthropic-ai/claude-code/cli.js',
    'global/5/node_modules/deepseek-harness/bin/dsh.js',
  ]);
  const cases: [string, string, string][] = [
    ['codex.cmd', NPM7_SHIM, 'node_modules/@openai/codex/bin/codex.js'],
    ['opencode.cmd', NPM6_SHIM, 'node_modules/opencode-ai/bin/opencode'],
    ['claude.cmd', NPM5_SHIM, 'node_modules/@anthropic-ai/claude-code/cli.js'],
    ['dsh.CMD', PNPM_SHIM, 'global/5/node_modules/deepseek-harness/bin/dsh.js'],
  ];
  for (const [name, source, target] of cases) {
    const shim = await writeShim(root, name, source);
    assert.deepEqual(await agentInvocation(shim, ['acp', '--model', 'x y']), {
      bin: process.execPath,
      args: [path.join(root, ...target.split('/')), 'acp', '--model', 'x y'],
    }, name);
  }
});

test('cmd-shims keep shebang Node flags and run packaged executables directly', async t => {
  const root = await fixture(t, [
    'node_modules/@openai/codex/bin/codex.js',
    'node_modules/cursor-agent/bin/cursor-agent.exe',
  ]);
  const flagged = await writeShim(root, 'codex.cmd', NPM7_NODE_FLAGS_SHIM);
  assert.deepEqual(await agentInvocation(flagged, ['--version']), {
    bin: process.execPath,
    args: ['--no-warnings', '--max-old-space-size=4096', path.join(root, 'node_modules/@openai/codex/bin/codex.js'), '--version'],
  });
  const exe = await writeShim(root, 'cursor-agent.cmd', NPM7_EXE_SHIM);
  assert.deepEqual(await agentInvocation(exe, ['-p']), { bin: path.join(root, 'node_modules/cursor-agent/bin/cursor-agent.exe'), args: ['-p'] });
});

test('unrecognised or missing shim targets fall back to an escaped cmd.exe invocation only when allowed', async t => {
  const root = await fixture(t, ['node_modules/tool/bin/tool.sh']);
  const sh = await writeShim(root, 'tool.cmd', NPM7_SH_SHIM);
  assert.equal(await resolveCmdShim(sh, NPM7_SH_SHIM), null);
  // The npm 7 wrapper points at a file that does not exist here, so it must not be trusted.
  const missing = await writeShim(root, 'codex.cmd', NPM7_SHIM);
  assert.equal(await resolveCmdShim(missing, NPM7_SHIM), null);
  const custom = await writeShim(root, 'custom.bat', '@echo off\r\ncall "C:\\Tools\\agent\\run.bat" %*\r\n');

  for (const shim of [sh, missing, custom]) {
    await assert.rejects(agentInvocation(shim, ['--version']), /Unsupported CLI shim/);
    const command = await agentInvocation(shim, ['--version'], { allowShell: true });
    assert.deepEqual(command.spawnOptions, { windowsVerbatimArguments: true });
    assert.deepEqual(command.args.slice(0, 3), ['/d', '/s', '/c']);
  }
});

test('cmd.exe fallback escapes shell metacharacters so arguments cannot run commands', () => {
  const command = cmdShellInvocation('C:\\Program Files\\Agent (x86)\\agent.cmd', ['hi & calc', '"quoted"', 'a|b>c', 'trail\\'], 'C:\\Windows\\System32\\cmd.exe');
  assert.equal(command.bin, 'C:\\Windows\\System32\\cmd.exe');
  assert.deepEqual(command.spawnOptions, { windowsVerbatimArguments: true });
  const line = command.args[3];
  assert.equal(line, [
    '"C:\\Program^ Files\\Agent^ ^(x86^)\\agent.cmd',
    '^^^"hi^^^ ^^^&^^^ calc^^^"',
    '^^^"\\^^^"quoted\\^^^"^^^"',
    '^^^"a^^^|b^^^>c^^^"',
    '^^^"trail\\\\^^^""',
  ].join(' '));
  // Every cmd.exe operator in user input stays caret-escaped.
  const userPart = line.slice(line.indexOf(' ') + 1, -1);
  assert.doesNotMatch(userPart, /(?<!\^)[&|<>]/);
  assert.throws(() => cmdShellInvocation('C:\\a.cmd', ['line1\nline2']), /multi-line/);
});

test('cmd.exe fallback rejects expansion characters in arguments and wrapper paths', () => {
  for (const value of ['%PATH%', '100%', 'a^b', '!PATH!', 'hello!']) {
    assert.throws(() => cmdShellInvocation('C:\\agent.cmd', [value]), /cannot be passed through cmd\.exe without changing their contents/);
    assert.throws(() => cmdShellInvocation(`C:\\${value}\\agent.cmd`, ['--version']), /cannot be passed through cmd\.exe without changing their contents/);
  }
});

test('real Windows CALL wrappers preserve supported arguments and reject expansion before launch', { skip: process.platform !== 'win32' }, async t => {
  const root = await fixture(t, []);
  const echo = path.join(root, 'echo.cjs');
  await writeFile(echo, 'console.log(JSON.stringify(process.argv.slice(2)))');
  const args = ['', 'hello world', '中文参数', 'hi & echo CHANGED', 'a|b>c', '"quoted"', 'trail\\'];
  for (const delayed of ['DisableDelayedExpansion', 'EnableDelayedExpansion']) {
    const shim = await writeShim(root, `${delayed}.cmd`, `@echo off\r\nsetlocal ${delayed}\r\ncall "${process.execPath}" "${echo}" %*\r\n`);
    for (const value of ['%PR191_CANARY%', 'a^b', '!PR191_CANARY!']) {
      await assert.rejects(agentInvocation(shim, [value], { allowShell: true }), /cannot be passed through cmd\.exe without changing their contents/);
    }
    const command = await agentInvocation(shim, args, { allowShell: true });
    const { stdout } = await promisify(execFile)(command.bin, command.args, {
      ...command.spawnOptions, windowsHide: true, timeout: 10_000,
      env: { ...process.env, PR191_CANARY: 'EXPANDED_CANARY' },
    });
    assert.deepEqual(JSON.parse(stdout), args, delayed);
  }
});

test('recognised npm shims bypass fallback restrictions and preserve prompt contents', async t => {
  const root = await fixture(t, ['node_modules/@openai/codex/bin/codex.js']);
  const entry = path.join(root, 'node_modules/@openai/codex/bin/codex.js');
  await writeFile(entry, 'console.log(JSON.stringify(process.argv.slice(2)))');
  const shim = await writeShim(root, 'codex.cmd', NPM7_SHIM);
  const args = ['%PATH%', 'a^b', '!PATH!', 'line1\nline2'];
  const command = await agentInvocation(shim, args, { allowShell: true });
  assert.deepEqual(command, {
    bin: process.execPath,
    args: [entry, ...args],
  });
  const { stdout } = await promisify(execFile)(command.bin, command.args, { windowsHide: true, timeout: 10_000 });
  assert.deepEqual(JSON.parse(stdout), args);
});

test('cmd-shim parsing ignores comments and statements that do not start with the launcher', async t => {
  const root = await fixture(t, ['scripts/check.js', 'node_modules/agent/cli.js']);
  const commented = await writeShim(root, 'agent.cmd', '@echo off\r\nrem node "%~dp0\\scripts\\check.js" %*\r\n:: node "%~dp0\\scripts\\check.js" %*\r\n"C:\\Tools\\agent.exe" %*\r\n');
  assert.equal(await resolveCmdShim(commented, await import('node:fs/promises').then(fs => fs.readFile(commented, 'utf8'))), null);
  const called = 'call node "%~dp0\\node_modules\\agent\\cli.js" %*';
  assert.equal(await resolveCmdShim(path.join(root, 'agent.cmd'), called), null);
});

test('cmd.exe fallback children stop their whole process tree on Windows only', () => {
  const fake = () => Object.assign(new EventEmitter(), { pid: undefined, exitCode: null, signalCode: null, kill: () => true }) as unknown as ChildProcess;
  const direct = fake(); const directKill = direct.kill;
  assert.equal(adoptAgentProcess(direct, undefined, 'win32').kill, directKill);
  const posix = fake(); const posixKill = posix.kill;
  assert.equal(adoptAgentProcess(posix, { windowsVerbatimArguments: true }, 'linux').kill, posixKill);
  const windows = fake(); const windowsKill = windows.kill;
  const adopted = adoptAgentProcess(windows, { windowsVerbatimArguments: true }, 'win32');
  assert.notEqual(adopted.kill, windowsKill);
  // Without a pid there is no tree to kill, so it falls back to the original kill.
  assert.equal(adopted.kill(), true);

  const killed: number[] = [];
  let fallbackKills = 0;
  const running = Object.assign(fake(), { pid: 4321, kill: () => { fallbackKills++; return true; } }) as unknown as ChildProcess;
  const tree = adoptAgentProcess(running, { windowsVerbatimArguments: true }, 'win32', pid => { killed.push(pid); });
  assert.equal(tree.kill(), true);
  assert.deepEqual(killed, [4321]);
  assert.equal(fallbackKills, 0);

  const noTaskkill = Object.assign(fake(), { pid: 99, kill: () => { fallbackKills++; return true; } }) as unknown as ChildProcess;
  adoptAgentProcess(noTaskkill, { windowsVerbatimArguments: true }, 'win32', () => { throw new Error('taskkill missing'); }).kill();
  assert.equal(fallbackKills, 1);

  const exited = Object.assign(fake(), { pid: 7, exitCode: 0, kill: () => { fallbackKills++; return false; } }) as unknown as ChildProcess;
  adoptAgentProcess(exited, { windowsVerbatimArguments: true }, 'win32', pid => { killed.push(pid); }).kill();
  assert.deepEqual(killed, [4321]);
});
