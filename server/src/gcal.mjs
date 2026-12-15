// Google Calendar free/busy for the signed-in user (work calendar + personal calendars shared as free/busy).
// A calendar that fails to answer is reported in "failed" so the caller can treat the time as busy.

export function makeCalendar(cfg, { fetchImpl = fetch, getAccessToken } = {}) {
  if (!cfg.auth.googleClientId) return mockCalendar(Boolean(cfg.ghl?.token));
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
