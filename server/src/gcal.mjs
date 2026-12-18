// Google Calendar free/busy for the signed-in user (work calendar + personal calendars shared as free/busy).
// A calendar that fails to answer is reported in "failed" so the caller can treat the time as busy.

export function makeCalendar(cfg, { fetchImpl = fetch, getAccessToken, ghl } = {}) {
  if (!cfg.auth.googleClientId) return ghl && !ghl.mock && ghl.freeSlots ? ghlCalendar(cfg, ghl) : mockCalendar(Boolean(cfg.ghl?.token));
  return {
    mock: false,
    async freeBusy(user, { from, to }) {
      const token = await getAccessToken(user);
      const ids = ['primary', ...cfg.google.extraCalendars];
      const res = await fetchImpl('https://www.googleapis.com/calendar/v3/freeBusy', {
        method: 'POST',
        headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
        body: JSON.stringify({ timeMin: new Date(from).toISOString(), timeMax: new Date(to).toISOString(), items: ids.map(id => ({ id })) }),
      });
      if (!res.ok) return { busy: [], failed: ids };
      const data = await res.json();
      const busy = [], failed = [];
      for (const [id, cal] of Object.entries(data.calendars || {})) {
        if (cal.errors?.length) { failed.push(id); continue; }
        for (const b of cal.busy || []) busy.push({ start: Date.parse(b.start), end: Date.parse(b.end), calendar: id === 'primary' ? 'work' : 'personal' });
      }
      return { busy, failed };
    },
  };
}

function mockCalendar(empty) {
  return {
    mock: true,
    async freeBusy() {
      if (empty) return { busy: [], failed: [] }; // real CRM data: don't invent busy time
      const d = new Date(); d.setHours(12, 0, 0, 0);
      return { busy: [{ start: d.getTime(), end: d.getTime() + 60 * 60e3, calendar: 'personal' }], failed: [] };
    },
  };
}

// Busy time as GHL sees it. The user connects all calendars (work, personal, family) in GHL; GHL leaves those times out
// of the free slots. A gap between two free slots is busy, minus the CRM's own appointments (shown as meetings).
export function busyFromSlots(slots, appointments = [], tz) {
  const day = (n) => new Date(n).toLocaleDateString('en-CA', tz ? { timeZone: tz } : {});
  if (slots.length < 2) return [];
  let step = Infinity;
  for (let i = 1; i < slots.length; i++) { const d = slots[i] - slots[i - 1]; if (d > 0 && d < step) step = d; }
  const busy = [];
  for (let i = 1; i < slots.length; i++) {
    const a = slots[i - 1] + step, b = slots[i];
    if (b <= a || day(slots[i - 1]) !== day(b)) continue;
    let parts = [[a, b]];
    for (const ap of appointments) parts = parts.flatMap(([s, e]) => ap.end <= s || ap.start >= e ? [[s, e]] : [[s, Math.max(s, ap.start)], [Math.min(e, ap.end), e]].filter(([x, y]) => y - x >= 5 * 60e3));
    for (const [s, e] of parts) busy.push({ start: s, end: e, calendar: 'personal', reason: 'Busy' });
  }
  return busy;
}

function ghlCalendar(cfg, ghl) {
  return {
    mock: false, source: 'ghl',
    async freeBusy(user, { from, to }) {
      try {
        const [slots, events] = await Promise.all([ghl.freeSlots({ start: from, end: to, tz: cfg.tz }), ghl.calendarEvents({ start: from, end: to }).catch(() => [])]);
        if (!slots) return { busy: [], failed: [] }; // no booking calendar: nothing to say
        const appts = (events || []).map(e => ({ start: Date.parse(e.startTime), end: Date.parse(e.endTime) })).filter(e => !isNaN(e.start) && !isNaN(e.end));
        return { busy: busyFromSlots(slots, appts, cfg.tz), failed: [] };
      } catch { return { busy: [], failed: ['ghl'] }; }
    },
  };
}
