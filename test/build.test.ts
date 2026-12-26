import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { describe, it } from 'node:test';

describe('the app build', () => {
  it('leaves the settings page scripts as they are written', async () => {
    // compiled as TypeScript sources they gain `export {};`, a syntax error in the classic
    // script the settings page loads: the whole page would stop working
    const config = JSON.parse(await readFile(new URL('../tsconfig.json', import.meta.url), 'utf8')) as { exclude: string[] };
    assert.ok(config.exclude.includes('settings'));
    const script = await readFile(new URL('../settings/maintenance.js', import.meta.url), 'utf8');
    assert.doesNotMatch(script, /^(import|export)\b/m);
  });
});
