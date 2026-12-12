// Reads goals from Neon, renders the report image with the app's own drawing code, sends it to Telegram.
import { chromium } from 'playwright';
import { pathToFileURL } from 'node:url';
import path from 'node:path';

const { DATABASE_URL, TG_TOKEN, TG_CHAT } = process.env;
const FORCE = (process.env.FORCE_PERIODS || '').split(',').map(s => s.trim()).filter(Boolean);
for (const [k, v] of Object.entries({ DATABASE_URL, TG_TOKEN, TG_CHAT })) {
  if (!v) { console.error(`Missing secret ${k}`); process.exit(1); }
}

// Today in Riyadh
const parts = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Riyadh', year: 'numeric', month: '2-digit', day: '2-digit', weekday: 'short' }).formatToParts(new Date());
const get = t => parts.find(p => p.type === t).value;
const ref = `${get('year')}-${get('month')}-${get('day')}`;
const weekday = get('weekday');
const tomorrow = new Date(Date.UTC(+get('year'), +get('month') - 1, +get('day') + 1));
const periods = FORCE.length ? FORCE : ['day', ...(weekday === 'Fri' ? ['week'] : []), ...(tomorrow.getUTCDate() === 1 ? ['month'] : [])];
console.log('Date', ref, weekday, 'periods', periods.join(','));

const host = new URL(DATABASE_URL.replace(/^postgres(ql)?:/, 'https:')).host;
const res = await fetch(`https://${host}/sql`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json', 'Neon-Connection-String': DATABASE_URL },
  body: JSON.stringify({ query: 'SELECT id,title,period,"key",pct FROM goals ORDER BY updated_at', params: [] }),
});
const j = await res.json();
if (!res.ok) { console.error('Neon error', j.message || res.status); process.exit(1); }
const items = j.rows.map(r => ({ id: r.id, title: r.title, period: r.period, key: r.key, pct: Number(r.pct) }));
console.log('Goals loaded:', items.length);

const browser = await chromium.launch();
const page = await browser.newPage();
await page.goto(pathToFileURL(path.resolve('index.html')).href, { waitUntil: 'networkidle' });
for (const period of periods) {
  const out = await page.evaluate(([p, r, it]) => window.__makeSheet(p, r, it), [period, ref, items]);
  const fd = new FormData();
  fd.append('chat_id', TG_CHAT);
  fd.append('caption', out.caption);
  fd.append('photo', new Blob([Buffer.from(out.b64, 'base64')], { type: 'image/png' }), `report-${period}.png`);
  const r = await fetch(`https://api.telegram.org/bot${TG_TOKEN}/sendPhoto`, { method: 'POST', body: fd });
  const t = await r.json();
  if (!t.ok) { console.error('Telegram error', t.description); process.exit(1); }
  console.log('Sent', period);
}
await browser.close();
