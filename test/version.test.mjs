import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const cli = fileURLToPath(new URL('../cli.mjs', import.meta.url));
const packageVersion = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version;

test('version matches package.json', async () => {
  const { version } = await import('../version.mjs');
  assert.equal(version, packageVersion);
});

test('CLI prints the package version from a different working directory', () => {
  const stdout = execFileSync(process.execPath, [cli, '--version'], { cwd: tmpdir(), encoding: 'utf8' });
  assert.equal(stdout.trimEnd(), packageVersion);
});

test('CLI help lists every command on its own line', () => {
  const stdout = execFileSync(process.execPath, [cli, 'help'], { encoding: 'utf8' });
  const commands = stdout.split(/\r?\n/).map(line => line.trim().split(/\s+/)[1]);
  for (const command of ['serve', 'discover', 'doctor', 'send', 'get', 'mcp', 'call', 'help', '--help', '--version']) {
    assert.ok(commands.includes(command), `Help is missing a usage line for ${command}`);
  }
});
