import { describe, expect, it } from 'vitest';
import { doctorSpawn } from '../src/commands/doctor.js';

describe('doctor spawn (SEC-019)', () => {
  it('uses shell false on every platform, and npm.cmd only on Windows', () => {
    for (const platform of ['darwin', 'linux', 'win32'] as const) {
      const git = doctorSpawn('git', ['--version'], platform);
      expect(git.shell).toBe(false);
      expect(git.command).toBe('git');
      expect(git.args).toEqual(['--version']);
      const npm = doctorSpawn('npm', ['--version'], platform);
      expect(npm.shell).toBe(false);
      expect(npm.args.join(' ')).not.toContain('&');
      if (platform === 'win32') {
        expect(npm.command).toBe('cmd.exe');
        expect(npm.args.slice(0, 3)).toEqual(['/d', '/s', '/c']);
        expect(npm.args[3]).toContain('npm.cmd');
        expect(npm.args[3]).toContain('--version');
        expect(npm.args[3]).not.toMatch(/[&|<>^%!]/);
        expect(npm.windowsVerbatimArguments).toBe(true);
      } else {
        expect(npm.command).toBe('npm');
        expect(npm.args).toEqual(['--version']);
        expect(npm.windowsVerbatimArguments).toBe(false);
      }
    }
  });
});
