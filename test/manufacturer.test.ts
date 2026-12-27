import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  ALARM_CATALOG, ALARM_LANGUAGES, alarmEntry, alarmText,
} from '../lib/manufacturer/alarmCatalog.js';
import {
  applicableProfile, GENERIC_PROFILE, MAX_REF_LENGTH, parseUnitProfile, PROFILES, profileById, suggestProfile,
} from '../lib/manufacturer/profiles.js';
import { REFERENCES, referenceById } from '../lib/manufacturer/references.js';
import { GENERIC_PROFILE_ID, type UnitProfile } from '../lib/manufacturer/types.js';
import { DEFAULT_HEALTH_SETTINGS } from '../lib/health.js';

const unit = (patch: Partial<UnitProfile> = {}): UnitProfile => ({
  profileId: 'yutaki-s-combi-r410a-5hp', status: 'confirmed', indoorRef: null, outdoorRef: null, lastMaintenance: null, ...patch,
});

describe('references', () => {
  it('have unique ids', () => {
    assert.equal(new Set(REFERENCES.map((item) => item.id)).size, REFERENCES.length);
  });

  it('back every manufacturer figure with a document, a revision and a printed page', () => {
    for (const item of REFERENCES.filter((each) => each.origin.startsWith('MANUFACTURER_'))) {
      assert.ok(item.document && item.revision && item.page && item.models.length, item.id);
    }
  });

  it('never give a document to a rule of the application', () => {
    const rules = REFERENCES.filter((each) => each.id.startsWith('app.'));
    assert.ok(rules.length > 20);
    for (const item of rules) {
      assert.equal(item.document, null, item.id);
      assert.equal(item.page, null, item.id);
      assert.ok(['APPLICATION_HEURISTIC', 'STATISTICAL_DEVIATION', 'DATA_QUALITY'].includes(item.origin), item.id);
    }
    assert.ok(REFERENCES.every((each) => each.id.startsWith('app.') === (each.document === null)));
  });

  it('agree with the default settings of the health checks', () => {
    const pairs: [string, number][] = [
      ['app.pressure_low.min', DEFAULT_HEALTH_SETTINGS.pressureMin],
      ['app.pressure_high.max', DEFAULT_HEALTH_SETTINGS.pressureMax],
      ['app.pressure_drop.drop', DEFAULT_HEALTH_SETTINGS.pressureDrop],
      ['app.circulation.flow_min', DEFAULT_HEALTH_SETTINGS.flowMin],
      ['app.short_cycling.starts', DEFAULT_HEALTH_SETTINGS.startsPerHour],
      ['app.discharge_high.max', DEFAULT_HEALTH_SETTINGS.dischargeMax],
      ['app.backup_heater.outdoor', DEFAULT_HEALTH_SETTINGS.backupOutdoorMin],
    ];
    for (const [id, value] of pairs) assert.equal(referenceById(id)?.value, value, id);
  });

  it('give null for an unknown id', () => {
    assert.equal(referenceById('nothing'), null);
  });
});

describe('profiles', () => {
  it('set no limit at all on the generic one', () => {
    assert.equal(GENERIC_PROFILE.id, GENERIC_PROFILE_ID);
    assert.ok(Object.values(GENERIC_PROFILE.limits).every((value) => value === null));
    assert.deepEqual(GENERIC_PROFILE.references, {});
  });

  it('cover the R410A S Combi 4-6 HP and S 4-10 HP only', () => {
    assert.deepEqual(PROFILES.filter((item) => !item.generic).map((item) => `${item.series} ${item.hp}`), [
      'Yutaki S Combi 4', 'Yutaki S Combi 5', 'Yutaki S Combi 6',
      'Yutaki S 4', 'Yutaki S 5', 'Yutaki S 6', 'Yutaki S 8', 'Yutaki S 10',
    ]);
    for (const item of PROFILES.filter((each) => !each.generic)) {
      assert.equal(item.refrigerant, 'R410A');
      assert.ok([...item.indoorRefs, ...item.outdoorRefs].every((ref) => !/R1E|RW1E|RP1/.test(ref)), item.id);
    }
  });

  it('give the 5 HP S Combi its documented limits', () => {
    assert.deepEqual(profileById('yutaki-s-combi-r410a-5hp')?.limits, {
      pressureMinBar: 1,
      pressureMaxBar: 3,
      pressureSwitchOpenBar: 0.5,
      pressureSwitchCloseBar: 0.9,
      safetyValveBar: 3,
      flowMinLpm: 18.3,
      flowNominalLpm: 40,
      flowMaxLpm: 46.7,
      flowProtectionLpm: 13.3,
      minWaterVolumeL: 46,
    });
  });

  it('leave unknown what the documents do not settle', () => {
    const large = profileById('yutaki-s-r410a-8hp')!;
    assert.equal(large.limits.flowProtectionLpm, null);
    assert.equal(large.limits.pressureSwitchCloseBar, null);
  });

  it('have a reference of the same model behind every limit, and only there', () => {
    for (const item of PROFILES) {
      for (const [key, value] of Object.entries(item.limits)) {
        const id = item.references[key as keyof typeof item.references];
        assert.equal(value === null, id === undefined, `${item.id} ${key}`);
        if (id === undefined) continue;
        const reference = referenceById(id);
        assert.ok(reference?.document && reference.page, `${item.id} ${key}`);
        assert.ok(reference.models.includes(item.indoorRefs[0]!), `${item.id} ${key}`);
      }
    }
  });

  it('apply a model only once confirmed', () => {
    for (const status of ['detected', 'declared', 'probable'] as const) {
      assert.equal(applicableProfile(unit({ status })), GENERIC_PROFILE);
    }
    assert.equal(applicableProfile(unit()).hp, 5);
    assert.equal(applicableProfile(unit({ profileId: 'gone' })), GENERIC_PROFILE);
    assert.equal(applicableProfile(null), GENERIC_PROFILE);
    assert.equal(applicableProfile(undefined), GENERIC_PROFILE);
  });
});

describe('suggestion from CSNet', () => {
  it('detects the family and only guesses the size', () => {
    const suggestion = suggestProfile({ unitModel: 1, ouCapacityCode: 40 });
    assert.equal(suggestion.series, 'Yutaki S Combi');
    assert.equal(suggestion.seriesStatus, 'detected');
    assert.equal(suggestion.profileId, 'yutaki-s-combi-r410a-5hp');
    assert.equal(suggestion.profileStatus, 'probable');
    assert.equal(suggestion.candidates.length, 3);
    assert.equal(applicableProfile(unit({ profileId: suggestion.profileId!, status: suggestion.profileStatus! })), GENERIC_PROFILE);
  });

  it('reads the capacity without its high bit', () => {
    assert.equal(suggestProfile({ unitModel: 0, ouCapacityCode: 0x80 | 64 }).profileId, 'yutaki-s-r410a-8hp');
  });

  it('guesses no size it has no profile for', () => {
    for (const ouCapacityCode of [null, undefined, 0, -1, 16, 41, 40.5]) {
      const suggestion = suggestProfile({ unitModel: 1, ouCapacityCode });
      assert.equal(suggestion.profileId, null);
      assert.equal(suggestion.profileStatus, null);
    }
  });

  it('suggests nothing for another or an unknown family', () => {
    for (const unitModel of [null, undefined, -1, 2, 3, 4, 5]) {
      assert.deepEqual(suggestProfile({ unitModel, ouCapacityCode: 40 }), {
        series: null, seriesStatus: null, profileId: null, profileStatus: null, candidates: [],
      });
    }
  });
});

describe('stored or posted unit profile', () => {
  it('keeps a valid one', () => {
    const value = unit({ indoorRef: 'RWD-5.0NW1E-220S', outdoorRef: 'RAS-5WHVNPE', lastMaintenance: '2026-03-14' });
    assert.deepEqual(parseUnitProfile(value, '2026-12-26'), value);
  });

  it('refuses an unknown profile or status', () => {
    for (const value of [null, 'generic', 3, [], {}, { profileId: 'x', status: 'confirmed' }, { profileId: 'generic', status: 'sure' }]) {
      assert.equal(parseUnitProfile(value), null);
    }
  });

  it('cleans and bounds the nameplate references', () => {
    const parsed = parseUnitProfile(unit({ indoorRef: '  =<b>RWD-5.0\n NW1E</b> ', outdoorRef: 'A'.repeat(5000) }))!;
    assert.equal(parsed.indoorRef, 'bRWD-5.0 NW1E/b');
    assert.equal(parsed.outdoorRef?.length, MAX_REF_LENGTH);
    const empty = parseUnitProfile({
      profileId: 'generic', status: 'declared', indoorRef: ' ;"= ', outdoorRef: 42,
    })!;
    assert.equal(empty.indoorRef, null);
    assert.equal(empty.outdoorRef, null);
    assert.equal(empty.lastMaintenance, null);
  });

  it('keeps only a real past date', () => {
    const dateOf = (lastMaintenance: unknown) => parseUnitProfile({ ...unit(), lastMaintenance }, '2026-12-26')!.lastMaintenance;
    assert.equal(dateOf('2026-12-26'), '2026-12-26');
    for (const value of ['2026-12-27', '2026-02-30', '2026-13-01', '1999-01-01', '26/12/2026', '', 20260101]) assert.equal(dateOf(value), null);
  });
});

describe('alarm catalogue', () => {
  it('documents the Yutaki S and S Combi codes, once each', () => {
    const codes = ALARM_CATALOG.map((item) => item.code);
    assert.equal(new Set(codes).size, codes.length);
    for (const code of [70, 72, 73, 74, 75, 76, 79, 80, 81, 83, 84]) assert.ok(codes.includes(code), String(code));
  });

  it('leaves out the codes of other families', () => {
    for (const code of [23, 71, 101, 102, 106, 129, 135, 151, 157]) assert.equal(alarmEntry(code), null, String(code));
  });

  it('gives every entry a source with its page, applicable profiles and four languages', () => {
    for (const item of ALARM_CATALOG) {
      assert.ok(item.sources.length && item.sources.every((source) => source.document && source.revision && source.page), item.display);
      assert.ok(item.profileIds.length && item.profileIds.every((id) => profileById(id)?.generic === false), item.display);
      for (const language of ALARM_LANGUAGES) {
        const text = item.texts[language];
        assert.ok(text.meaning && text.checks, `${item.display} ${language}`);
        assert.equal(text.trigger === null, item.texts.en.trigger === null, `${item.display} ${language}`);
        assert.equal(text.consequence === null, item.texts.en.consequence === null, `${item.display} ${language}`);
      }
    }
  });

  it('looks up the lettered codes as CSNet encodes them', () => {
    // high byte set, low byte as decodeCode expects it
    assert.equal(alarmEntry(0x100 | 154)?.display, 'EE');
    assert.equal(alarmEntry(238)?.display, 'EE');
    assert.equal(alarmEntry(91)?.display, '5B');
    // 3E is not the indoor alarm 62
    assert.equal(alarmEntry(0x100 | 34), null);
    assert.equal(alarmEntry(62)?.code, 62);
  });

  it('gives null for no alarm, an unknown code or another family', () => {
    for (const code of [null, undefined, 0, -1, 1.5, 999]) assert.equal(alarmEntry(code), null);
    assert.equal(alarmEntry(19, 2), null);
    assert.equal(alarmEntry(70, 3), null);
    assert.equal(alarmEntry(70, 1)?.code, 70);
    assert.equal(alarmEntry(70, null)?.code, 70);
  });

  it('keeps the second tank sensor to the S Combi', () => {
    assert.ok(alarmEntry(10)!.profileIds.every((id) => id.startsWith('yutaki-s-combi-')));
  });

  it('falls back on English', () => {
    const item = alarmEntry(83)!;
    assert.equal(alarmText(item, 'fr'), item.texts.fr);
    assert.equal(alarmText(item, 'it'), item.texts.en);
  });
});
