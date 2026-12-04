import test from 'node:test';
import assert from 'node:assert/strict';
import { chmod, mkdtemp, mkdir, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { archivePaths, privacyFindings, scanSource, scanPackage, scanPluginPackage, unpackChecked } from '../.github/scripts/motion-scan.mjs';
import { candidateFixture } from './release-fixture.mjs';
import { runFile, sha256, writeJSON } from '../scripts/runtime-assets.mjs';

test('privacy rules reject internal URLs, employee paths and private files without printing their values', () => {
  for (const name of ['.env', 'nested/.env.production', '.npmrc', 'outputs/log.json', 'research/info.md', 'server.key']) assert(privacyFindings(name, '').length);
  assert.equal(privacyFindings('.env.example', 'DUMMY=example').length, 0);
  assert(privacyFindings('.env.example', '', 'package').length);
  const url = 'https://' + 'workspace.' + 'feishu.cn/wiki/private';
  const text = '/' + 'Users/' + 'employee/private/file';
  assert.deepEqual(privacyFindings('README.md', url).map(x => x.rule), ['internal-link']);
  assert.deepEqual(privacyFindings('README.md', text).map(x => x.rule), ['personal-path']);
  assert(!JSON.stringify(privacyFindings('README.md', url)).includes('private'));
  for (const name of ['../escape', '/absolute', 'C:/drive', 'safe/../../outside', 'bad\\file', 'bad\tname']) assert.throws(() => archivePaths(name));
});

test('archive validation accepts the CRLF listing a Windows tar emits and still rejects unsafe entries', () => {
  const listing = 'package/\r\npackage/package.json\r\npackage/payload/openmotion-application.tar.gz';
  assert.deepEqual(archivePaths(listing), ['package/', 'package/package.json', 'package/payload/openmotion-application.tar.gz']);
  for (const name of ['../escape', '/absolute', 'C:/drive', 'bad\\file', 'bad\tname']) assert.throws(() => archivePaths(name + '\r\n'));
  // A CR inside an entry name is a control character, not a line terminator to normalise away.
  for (const name of ['bad\rname', 'a\rb', 'x\rz']) assert.throws(() => archivePaths(name), { message: /Unsafe archive entry/ });
});

test('retired Feishu community invitations are rejected in product READMEs, Studio community links, and bundled assets', async () => {
  const readme = await readFile(new URL('../README.md', import.meta.url), 'utf8');
  assert(!/add_by_link|feishu\.(?:cn|com)|larksuite\.com/i.test(readme));
  const retiredInvite = 'https://' + 'applink.' + 'feishu.cn/client/chat/chatter/add_by_link?link_token=example';
  const internal = 'https://' + 'workspace.' + 'feishu.cn/wiki/private';
  for (const kind of ['source', 'package']) {
    const prefix = kind === 'package' ? 'package/' : '';
    for (const name of [
      'README.md',
      'README.zh-CN.md',
      'README.ja.md',
      'docs/README.zh-CN.md',
      'docs/README.ja.md',
      'studio/src/motion/CommunityLink.tsx',
      'studio/build/editor-assets/index-9f1c2d3e.js',
    ]) {
      for (const value of [`<a href="${retiredInvite}">Community</a>`, `const communityUrl = '${retiredInvite}';`, internal]) {
        assert(privacyFindings(prefix + name, value, kind).some(hit => hit.rule === 'internal-link'));
      }
    }
  }
});

async function scanner(t, findings = []) {
  const work = await mkdtemp(path.join(os.tmpdir(), 'motion-scanner-test-')); t.after(() => rm(work, { recursive: true, force: true }));
  const binary = path.join(work, 'scanner');
  const script = `#!/usr/bin/env node\nimport{writeFileSync}from'node:fs'; const args=process.argv.slice(2); if(!args.includes('--redact')||!args.includes('--ignore-gitleaks-allow'))process.exit(2); writeFileSync(args[args.indexOf('--report-path')+1],JSON.stringify(${JSON.stringify(findings)}));process.exit(${findings.length ? 1 : 0});\n`;
  await writeFile(binary, script); await chmod(binary, 0o755); return { work, binary };
}

test('tracked source is scanned without ignore-file bypasses; secret errors expose only rule/path/line', async t => {
  const { work, binary } = await scanner(t, [{ File: 'source.txt', RuleID: 'fixture-secret', StartLine: 1, Secret: 'never-print-this' }]);
  const source = path.join(work, 'source'); await mkdir(source);
  await runFile('git', ['init', '-q', source]); await writeFile(path.join(source, 'source.txt'), 'synthetic fixture');
  await runFile('git', ['add', '.'], { cwd: source });
  await assert.rejects(scanSource(source, binary), error => error.message.includes('fixture-secret') && !error.message.includes('never-print-this'));
  await symlink('source.txt', path.join(source, 'link')); await runFile('git', ['add', 'link'], { cwd: source });
  await assert.rejects(scanSource(source, binary), /Tracked links/);
});

test('catalog and game template sources are scanned alongside gallery and product source without skipping privacy checks', async t => {
  const { work, binary } = await scanner(t);
  const source = path.join(work, 'source');
  const catalog = path.join(source, 'library/templates/catalog/demo/guide.md');
  const game = path.join(source, 'templates/games/demo/index.html');
  await mkdir(path.dirname(catalog), { recursive: true });
  await mkdir(path.dirname(game), { recursive: true });
  await mkdir(path.join(source, 'docs/readme'), { recursive: true });
  await writeFile(path.join(source, 'README.md'), 'Public product');
  await writeFile(path.join(source, 'docs/readme/gallery.md'), 'Public gallery');
  await writeFile(catalog, 'https://' + 'workspace.' + 'feishu.cn/wiki/private');
  await writeFile(game, 'Public game');
  await runFile('git', ['init', '-q', source]);
  await runFile('git', ['add', '.'], { cwd: source });
  await assert.rejects(scanSource(source, binary), /catalog\/demo\/guide.md.*internal-link/);
  await writeFile(catalog, 'Public catalog');
  await writeFile(game, '/' + 'Users/' + 'employee/private/file');
  await assert.rejects(scanSource(source, binary), /templates\/games\/demo\/index\.html.*personal-path/);
  await writeFile(game, 'Public game');
  const report = await scanSource(source, binary);
  assert.equal(report.status, 'passed');
  assert.equal(report.files, 4);
});

test('the scanner opens the nested application, rejects hidden private content and rejects linked archive entries', async t => {
  const f = await candidateFixture(t), { binary } = await scanner(t);
  assert.equal((await scanPackage(path.join(f.directory, f.candidate.tgz), binary)).status, 'passed');
  const templates = path.join(f.app, 'shared/template-config.json');
  await writeJSON(templates, { environment: 'prod' });
  const appArchive = path.join(f.pkg, 'payload', f.manifest.application.url.slice(2));
  const tgz = path.join(f.work, 'hidden.tgz');
  const repack = async () => {
    await runFile('tar', ['-czf', appArchive, '-C', f.app, '.']);
    await writeJSON(path.join(f.pkg, 'payload/release-npm.json'), { ...f.manifest, application: { ...f.manifest.application, sha256: await sha256(appArchive) } });
    await runFile('tar', ['-czf', tgz, '-C', f.work, 'package']);
  };
  await repack();
  await assert.rejects(scanPackage(tgz, binary), /template defaults differ/);
  await writeJSON(templates, { environment: 'dev' });
  await writeFile(path.join(f.app, '.env'), 'EXAMPLE=not-a-real-secret');
  await repack();
  await assert.rejects(scanPackage(tgz, binary), /environment-file/);
  await symlink('package.json', path.join(f.app, 'linked')); const linked = path.join(f.work, 'linked.tar.gz');
  await runFile('tar', ['-czf', linked, '-C', f.app, '.']);
  await assert.rejects(unpackChecked(linked, path.join(f.work, 'extracted')), /links and special/);
});

test('DSH release scanning inspects the plugin bytes and rejects private bundled content', async t => {
  const f = await candidateFixture(t, 'main', { dsh: true }), tool = await scanner(t);
  const archive = path.join(f.build, `openmotion-dsh-${f.candidate.version}.tgz`);
  const report = await scanPluginPackage(archive, tool.binary);
  assert.equal(report.version, f.candidate.version);
  assert.equal(report.tgzSHA256, await sha256(archive));
  await writeFile(path.join(f.work, 'dsh/package/private.md'), 'https://' + 'workspace.feishu.cn/wiki/private');
  await runFile('tar', ['-czf', archive, '-C', path.join(f.work, 'dsh'), 'package']);
  await assert.rejects(scanPluginPackage(archive, tool.binary), /internal-link/);
});
