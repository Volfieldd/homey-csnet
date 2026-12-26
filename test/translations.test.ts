import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, it } from 'node:test';

/** Every text the user sees exists in these languages. */
const LANGUAGES = ['en', 'fr', 'nl', 'de'];

type Json = null | boolean | number | string | Json[] | { [key: string]: Json };

const read = (file: string): Json => JSON.parse(readFileSync(file, 'utf8')) as Json;

function composeFiles(dir: string): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return entry.name === 'node_modules' ? [] : composeFiles(path);
    return entry.name.endsWith('.json') && (dir.includes('.homeycompose') || entry.name.endsWith('.compose.json')) ? [path] : [];
  });
}

/** Objects of Homey translations ({ en, fr, … }), with where they are. */
function translations(value: Json, path: string, found: [string, Record<string, string>][] = []) {
  if (Array.isArray(value)) value.forEach((item, i) => translations(item, `${path}[${i}]`, found));
  else if (value && typeof value === 'object') {
    const entries = Object.entries(value);
    if ('en' in value && entries.every(([key, text]) => key.length === 2 && typeof text === 'string')) {
      found.push([path, value as Record<string, string>]);
    } else entries.forEach(([key, item]) => translations(item, `${path}.${key}`, found));
  }
  return found;
}

function keys(value: Json, prefix = ''): string[] {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return [prefix];
  return Object.entries(value).flatMap(([key, item]) => keys(item, prefix ? `${prefix}.${key}` : key));
}

/** Units such as "Hz" or "kWh" are the same in every language: English only is fine. */
const isUnit = (path: string) => path.endsWith('.units');

describe('translations', () => {
  it('has every app text in every language', () => {
    const files = [...composeFiles('.homeycompose'), ...composeFiles('drivers'), ...composeFiles('widgets')];
    assert.ok(files.length > 10);
    const gaps = files.flatMap((file) => translations(read(file), file)
      .filter(([path]) => !isUnit(path))
      .flatMap(([path, texts]) => LANGUAGES.filter((lang) => !texts[lang]?.trim()).map((lang) => `${path} (${lang})`)));
    assert.deepEqual(gaps, []);
  });

  it('has the same locale keys in every language', () => {
    const expected = keys(read('locales/en.json')).sort();
    for (const lang of LANGUAGES) assert.deepEqual(keys(read(`locales/${lang}.json`)).sort(), expected, lang);
  });

  it('keeps Flow card arguments and tokens in every language', () => {
    const marks = (text: string) => [...text.matchAll(/\[\[\w+\]\]|!\{\{/g)].map((match) => match[0]).sort();
    const files = [...composeFiles('.homeycompose'), ...composeFiles('drivers')];
    for (const file of files) {
      for (const [path, texts] of translations(read(file), file)) {
        for (const lang of LANGUAGES) {
          if (texts[lang]) assert.deepEqual(marks(texts[lang]), marks(texts.en ?? ''), `${path} (${lang})`);
        }
      }
    }
  });

  it('has a Store text in every language', () => {
    for (const lang of LANGUAGES) assert.ok(existsSync(lang === 'en' ? 'README.txt' : `README.${lang}.txt`), lang);
    const changelog = read('.homeychangelog.json') as Record<string, Record<string, string>>;
    for (const [version, texts] of Object.entries(changelog)) {
      for (const lang of LANGUAGES) assert.ok(texts[lang], `${version} (${lang})`);
    }
  });
});

describe('wording', () => {
  const at = (language: string, key: string) => key.split('.').reduce((node, part) => (node as Record<string, Json>)[part]!, read(`locales/${language}.json`)) as string;

  it('says nothing is recorded while the journal is off, without promising 15 minute means', () => {
    for (const language of LANGUAGES) {
      assert.doesNotMatch(at(language, 'report.doc.availability.journal_off'), /15|kwartier|Viertel/i, language);
    }
  });

  it('asks only once to check the nameplate in the model suggestion', () => {
    for (const language of LANGUAGES) {
      for (const key of ['probable', 'series']) {
        assert.doesNotMatch(at(language, `maintenance.suggestion.${key}`), /plaque|nameplate|typeplaatje|Typenschild/i, `${language} ${key}`);
      }
    }
  });
});
