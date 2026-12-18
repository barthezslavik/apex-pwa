// Turns a spoken or written due ("by Thursday", "Friday at 10am", "today 10:00", "Jan 15") into a moment in the
// sales team's time zone. past: the most recent such moment (message times), else the next one (task dues).
const DAYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

function partsIn(ms, tz) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric', weekday: 'short' })
    .formatToParts(ms).map(x => [x.type, x.value]));
  return { y: +p.year, m: +p.month - 1, d: +p.day, h: +p.hour % 24, mi: +p.minute, s: +p.second, wd: DAYS.indexOf(p.weekday.slice(0, 3).toLowerCase()) };
}
// The instant when the wall clock in tz shows y-m-d h:mi.
export function zoned(y, m, d, h, mi, tz) {
  const want = Date.UTC(y, m, d, h, mi);
  let t = want;
  for (let i = 0; i < 3; i++) { const p = partsIn(t, tz); t += want - Date.UTC(p.y, p.m, p.d, p.h, p.mi); }
  return t;
}

export function resolveDue(text, { now = Date.now(), tz, past = false, defaultHour = 17 } = {}) {
  if (text == null || text === '') return null;
  if (typeof text === 'number') return text;
  const raw = String(text).trim();
  if (/^\d{4}-\d{2}-\d{2}/.test(raw)) { const n = Date.parse(raw); return isNaN(n) ? null : n; }
  const s = raw.toLowerCase().replace(/[,.]/g, ' ');
  const rel = s.match(/\bin\s+(\d+|an?|one|two|three|half an)\s+(minute|hour|day|week)s?\b/);
  if (rel && !past) {
    const n = { a: 1, an: 1, one: 1, two: 2, three: 3, 'half an': 0.5 }[rel[1]] ?? +rel[1];
    return now + n * { minute: 60e3, hour: 3600e3, day: 864e5, week: 7 * 864e5 }[rel[2]];
  }
  const tm = s.match(/\b(\d{1,2}):(\d{2})\s*(am|pm)?\b/) || s.match(/\b(\d{1,2})\s*(am|pm)\b/);
  let h = defaultHour, mi = 0;
  if (tm) {
    const colon = tm[0].includes(':');
    h = +tm[1]; mi = colon ? +tm[2] : 0;
    const ap = colon ? tm[3] : tm[2];
    if (ap === 'pm' && h < 12) h += 12; if (ap === 'am' && h === 12) h = 0;
    if (h > 23 || mi > 59) return null;
  } else if (/\bnoon\b/.test(s)) h = 12;
  else if (/\b(morning)\b/.test(s)) h = 10;
  const t = partsIn(now, tz);
  let y = t.y, m = t.m, d = t.d;
  const mon = s.match(/\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\s+(\d{1,2})\b/);
  const wd = DAYS.findIndex(x => new RegExp('\\b' + x + '[a-z]*\\b').test(s.replace(/\bmonth\w*/g, '')));
  if (mon) {
    m = MONTHS.indexOf(mon[1]); d = +mon[2];
    let at = zoned(y, m, d, h, mi, tz);
    if (!past && at < now - 30 * 864e5) at = zoned(y + 1, m, d, h, mi, tz);
    if (past && at > now) at = zoned(y - 1, m, d, h, mi, tz);
    return at;
  }
  if (/\btomorrow\b/.test(s)) return zoned(y, m, d + 1, h, mi, tz);
  if (/\byesterday\b/.test(s)) return zoned(y, m, d - 1, h, mi, tz);
  if (wd >= 0) {
    const ahead = past ? -((t.wd - wd + 7) % 7) : ((wd - t.wd + 7) % 7) || 7;
    return zoned(y, m, d + ahead, h, mi, tz);
  }
  if (/\btoday\b|\btonight\b/.test(s) || tm) {
    const at = zoned(y, m, d, h, mi, tz);
    return past && at > now ? zoned(y, m, d - 1, h, mi, tz) : at;
  }
  return null;
}
