/*
 * The settings page served on this computer with a fake Homey object and invented "test
 * data", to look at it; nothing of an account or a Homey is read.
 *
 *   node --import tsx scripts/preview-settings.ts [fragments folder]
 *
 * Then http://127.0.0.1:4173/?lang=fr (add &journal=off, &share=yes). PORT changes the port.
 * The optional folder holds translation fragments not yet merged into locales/*.json.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { createServer, type ServerResponse } from 'node:http';
import { join } from 'node:path';

import { PROFILES } from '../lib/manufacturer/profiles.js';
import type { UnitProfile } from '../lib/manufacturer/types.js';
import type { Intervention } from '../lib/monitoring/interventions.js';
import type {
  Availability, EventView, JobStatus, MaintenanceState, Period,
} from '../lib/report/request.js';

const PORT = Number(process.env.PORT) || 4173;
const FRAGMENTS = process.argv[2];
const DAY_MS = 86_400_000;
const TYPES: Readonly<Record<string, string>> = {
  '/': 'text/html', '/maintenance.js': 'text/javascript', '/maintenance.css': 'text/css',
};

type Tree = { [key: string]: unknown };

function merge(into: Tree, from: Tree): Tree {
  for (const [key, value] of Object.entries(from)) {
    into[key] = typeof value === 'object' && value !== null ? merge((into[key] ?? {}) as Tree, value as Tree) : value;
  }
  return into;
}

function translations(lang: string): Tree {
  const tree = JSON.parse(readFileSync(`locales/${lang}.json`, 'utf8')) as Tree;
  if (!FRAGMENTS) return tree;
  for (const file of readdirSync(FRAGMENTS).filter((name) => name.endsWith('.json'))) {
    merge(tree, (JSON.parse(readFileSync(join(FRAGMENTS, file), 'utf8')) as Record<string, Tree>)[lang] ?? {});
  }
  return tree;
}

const day = (ago: number) => new Date(Date.now() - ago * DAY_MS).toISOString().slice(0, 10);

const settings: Record<string, unknown> = { journal: true, poll_interval: 1 };
let profile: UnitProfile = {
  profileId: 'generic', status: 'detected', indoorRef: null, outdoorRef: null, lastMaintenance: day(200),
};
const events: EventView[] = [
  {
    id: 'e1',
    code: 'pressure_low',
    title: 'Test data: low water pressure',
    level: 2,
    state: 'ACTIVE',
    stateLabel: 'In progress (test)',
    firstSeen: Date.now() - 5 * DAY_MS,
    lastSeen: Date.now() - 3_600_000,
    occurrences: 4,
    comment: null,
    details: [{ key: 'Test field: confidence', value: 'medium' }, { key: 'Test field: checks', value: 'Look at the pressure gauge.' }],
  },
  {
    id: 'e2',
    code: 'short_cycling',
    title: 'Test data: many short compressor runs, a long title to see how it wraps on a phone',
    level: 4,
    state: 'RESOLVED',
    stateLabel: 'Resolved (test)',
    firstSeen: Date.now() - 40 * DAY_MS,
    lastSeen: Date.now() - 30 * DAY_MS,
    occurrences: 1,
    comment: 'Test comment <b>not markup</b>',
  },
];
let interventions: Intervention[] = [{
  id: 'i1',
  unit: 1,
  type: 'pump_speed_change',
  time: Date.parse(`${day(20)}T12:00:00Z`),
  description: 'Test data: speed raised',
  oldValue: '60',
  newValue: '80',
  comment: null,
  events: [],
  createdAt: Date.now(),
}];
const jobs = new Map<string, number>();
let next = 0;

const state = (): MaintenanceState => ({
  units: [
    {
      id: 1, name: 'Test heat pump', profile, suggestion: { profileId: PROFILES[1]!.id, label: `${PROFILES[1]!.name} (test)` },
    },
    {
      id: 2,
      name: 'Second test heat pump with a long name',
      profile: {
        profileId: 'generic', status: 'declared', indoorRef: null, outdoorRef: null, lastMaintenance: null,
      },
      suggestion: null,
    },
  ],
  profiles: PROFILES.map(({ id, name }) => ({ id, name })),
  journalEnabled: settings.journal === true,
  retention: {
    journalDays: Number(settings.retention_journal_days ?? 90),
    historyDays: Number(settings.retention_history_days ?? 400),
    interventionDays: Number(settings.retention_intervention_days) || null,
  },
  storage: { used: 12_400_000, estimated: 88_000_000 },
  today: day(0),
});

function availability(requested: Period): Availability {
  return {
    requested,
    available: { from: requested.from, to: requested.to },
    rows: 41_230,
    coverage: 0.93,
    usableDays: 28,
    events: events.length,
    unavailable: ['Test metric: discharge temperature', 'Test metric: electric power'],
    resolution: 'mixed',
    journalEnabled: settings.journal === true,
    notes: ['Test note: two days have no reading.'],
    quality: [{ metric: 'Test metric: pressure', rating: 'High' }, { metric: 'Test metric: flow', rating: 'Partial' }],
    speeds: [60, 70],
  };
}

const REPORT = `<!DOCTYPE html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'"></head>
<body style="font-family:sans-serif"><h1>Test data report</h1>${'<p>Invented text to see the preview scroll.</p>'.repeat(40)}
<script>document.body.textContent = 'a script ran: the sandbox is broken';</script></body></html>`;

function api(method: string, url: URL, body: Record<string, unknown>): unknown {
  const route = `${method} ${url.pathname}`;
  const query = (name: string) => url.searchParams.get(name) ?? '';
  switch (route) {
    case 'GET /journal': return [day(0), day(1)];
    case 'GET /journal/day': return { csv: 'time,test\n0,test data\n' };
    case 'DELETE /journal': return true;
    case 'GET /maintenance': return state();
    case 'PUT /maintenance/profile':
      profile = body.profile as UnitProfile;
      return profile;
    case 'GET /report/availability': return availability({ from: query('from'), to: query('to') });
    case 'POST /report': {
      next += 1;
      jobs.set(`job${next}`, Date.now());
      return { job: `job${next}` };
    }
    case 'GET /report/status': {
      const progress = Math.min(1, (Date.now() - (jobs.get(query('job')) ?? 0)) / 3000);
      return { state: progress === 1 ? 'done' : 'running', progress, error: null } satisfies JobStatus;
    }
    case 'GET /report/preview': return { html: REPORT };
    case 'GET /report/file': {
      const csv = query('format').endsWith('csv');
      return {
        filename: `test-data-${query('format')}.${csv ? 'csv' : query('format')}`,
        mime: csv ? 'text/csv' : 'application/pdf',
        base64: Buffer.from(csv ? 'test,data\n1,2\n' : '%PDF-1.4\n% test data\n').toString('base64'),
      };
    }
    case 'DELETE /report': return jobs.delete(query('job'));
    case 'GET /events': return query('unit') === '1' ? events : [];
    case 'POST /events/acknowledge': {
      const event = events.find((item) => item.id === body.id);
      if (event) Object.assign(event, { state: 'ACKNOWLEDGED', stateLabel: 'Acknowledged (test)' });
      return true;
    }
    case 'POST /events/comment': {
      const event = events.find((item) => item.id === body.id);
      if (event) event.comment = String(body.comment);
      return true;
    }
    case 'GET /changes':
      return query('unit') === '1' ? [{ time: Date.now() - 20 * DAY_MS, kind: 'pump_speed', text: 'Test data: pump speed 60 to 80' }] : [];
    case 'GET /interventions': return interventions.filter((item) => String(item.unit) === query('unit'));
    case 'POST /interventions': {
      next += 1;
      const added = {
        ...(body as unknown as Intervention),
        id: typeof body.id === 'string' ? body.id : `i${next + 1}`,
        time: typeof body.time === 'number' ? body.time : Date.parse(`${String(body.date)}T12:00:00Z`),
      };
      interventions = [...interventions.filter((item) => item.id !== added.id), added];
      return added;
    }
    case 'DELETE /interventions':
      interventions = interventions.filter((item) => item.id !== query('id'));
      return true;
    case 'DELETE /data':
      events.length = 0;
      interventions = [];
      return true;
    default: throw new Error(`No such route: ${route}`);
  }
}

/** Stands for /homey.js: the calls the page makes, and roughly Homey's own look. */
function homeyScript(lang: string, journal: boolean | null, share: boolean): string {
  if (journal !== null) settings.journal = journal;
  return `(() => {
  const texts = ${JSON.stringify(translations(lang))};
  const __ = (key, values) => {
    let text = key.split('.').reduce((node, part) => (node ? node[part] : undefined), texts);
    if (typeof text !== 'string') return key;
    for (const [name, value] of Object.entries(values || {})) text = text.split('__' + name + '__').join(String(value));
    return text;
  };
  const post = (url, data, done) => fetch(url, { method: 'POST', body: JSON.stringify(data) })
    .then((res) => res.json())
    .then((out) => done(out.error ? new Error(out.error) : null, out.result), (err) => done(err));
  if (${share}) { navigator.canShare = () => true; navigator.share = async () => {}; }
  const style = document.createElement('style');
  style.textContent = 'body{font-family:system-ui,sans-serif;margin:0;padding:16px;font-size:15px;line-height:1.4}'
    + '.homey-form-fieldset{border:0;padding:0;margin:0 0 16px}.homey-form-group{margin:0 0 12px}'
    + '.homey-form-label{display:block;font-weight:600;margin-bottom:4px}'
    + '.homey-form-input,.homey-form-select{font:inherit;padding:8px;border:1px solid #888;border-radius:6px;width:100%;box-sizing:border-box}'
    + '.homey-form-hint{color:#555;font-size:13px}'
    + '[class^="homey-button"]{font:inherit;font-weight:600;padding:12px;border-radius:8px;border:1px solid #1668c1;width:100%;margin:6px 0}'
    + '[class^="homey-button-primary"]{background:#1668c1;color:#fff}[class^="homey-button-secondary"]{background:#fff;color:#1668c1}'
    + '[class^="homey-button-danger"]{background:#fff;color:#a40000;border-color:#a40000}';
  document.head.appendChild(style);
  const Homey = {
    __,
    get: (key, done) => post('/settings', { key }, done),
    set: (key, value, done) => post('/settings', { key, value }, done),
    api: (method, path, body, done) => post('/api', { method, path, body }, done),
    confirm: (text, icon, done) => done(null, window.confirm(text)),
    ready: () => {},
  };
  window.addEventListener('load', () => {
    document.querySelectorAll('[data-i18n]').forEach((node) => { node.textContent = __(node.dataset.i18n); });
    window.onHomeyReady(Homey);
  });
})();`;
}

function send(res: ServerResponse, status: number, type: string, content: string | Buffer): void {
  res.writeHead(status, { 'content-type': `${type}; charset=utf-8`, 'cache-control': 'no-store' });
  res.end(content);
}

// the language and switches of the last page asked for: /homey.js carries none
let asked = new URLSearchParams();

createServer((req, res) => {
  const url = new URL(req.url ?? '/', 'http://127.0.0.1');
  if (req.method === 'GET' && TYPES[url.pathname]) {
    if (url.pathname === '/') asked = url.searchParams;
    send(res, 200, TYPES[url.pathname]!, readFileSync(join('settings', url.pathname === '/' ? 'index.html' : url.pathname)));
    return;
  }
  if (url.pathname === '/homey.js') {
    const lang = ['fr', 'nl', 'de'].includes(asked.get('lang') ?? '') ? asked.get('lang')! : 'en';
    send(res, 200, 'text/javascript', homeyScript(lang, asked.has('journal') ? asked.get('journal') !== 'off' : null, asked.get('share') === 'yes'));
    return;
  }
  if (req.method !== 'POST') {
    send(res, 404, 'text/plain', 'Not found');
    return;
  }
  let raw = '';
  req.on('data', (chunk: Buffer) => {
    raw += chunk.toString();
  });
  req.on('end', () => {
    try {
      const data = JSON.parse(raw) as {
        key?: string; value?: unknown; method?: string; path?: string; body?: Record<string, unknown>;
      };
      let result: unknown;
      if (url.pathname === '/settings') {
        if (data.value !== undefined) settings[data.key!] = data.value;
        result = settings[data.key!] ?? null;
      } else {
        result = api(data.method!, new URL(data.path!, 'http://127.0.0.1'), data.body ?? {});
      }
      send(res, 200, 'application/json', JSON.stringify({ result }));
    } catch (error) {
      send(res, 200, 'application/json', JSON.stringify({ error: (error as Error).message }));
    }
  });
}).listen(PORT, '127.0.0.1', () => console.log(`Settings preview on http://127.0.0.1:${PORT}/?lang=en`));
