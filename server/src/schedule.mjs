// Scheduling by real availability (spec stage 2 item 7, stage 3 item 1). Pure functions.
// Intervals are {start, end} in epoch ms.

export function mergeBusy(intervals) {
  const s = intervals.filter(i => i.end > i.start).sort((a, b) => a.start - b.start);
  const out = [];
  for (const i of s) {
    const last = out[out.length - 1];
    if (last && i.start <= last.end) last.end = Math.max(last.end, i.end);
    else out.push({ ...i });
  }
  return out;
}

export function isBusy(busy, t) {
  return busy.some(b => t >= b.start && t < b.end);
}

// First moment >= t that is free (busy blocks are skipped).
export function nextFree(busy, t) {
  let cur = t;
  for (const b of mergeBusy(busy)) {
    if (cur >= b.start && cur < b.end) cur = b.end;
  }
  return cur;
}

// A calendar that failed to respond makes the whole window busy (spec: "время считается занятым").
export function busyWithFailures({ busy, failed, from, to }) {
  return failed && failed.length ? mergeBusy([...busy, { start: from, end: to, reason: 'calendar unavailable' }]) : mergeBusy(busy);
}

// Reminders fire at the task time only if the person is free; otherwise right after the busy block.
// Times promised to a client are not moved: they become conflicts shown in advance.
export function planReminders(items, busy, { now = Date.now(), leadMs = 0 } = {}) {
  const reminders = [], conflicts = [];
  for (const it of items) {
    if (it.done || it.at < now - 5 * 60e3) continue;
    const want = it.at - leadMs;
    if (it.promisedToClient && isBusy(busy, it.at)) {
      const suggest = roundUp(nextFree(busy, it.at) + 15 * 60e3, 15 * 60e3);
      conflicts.push({ ...it, suggest });
      continue;
    }
    const fireAt = Math.max(now, nextFree(busy, want));
    reminders.push({ ...it, fireAt, moved: fireAt !== Math.max(now, want) });
  }
  return { reminders, conflicts };
}

function roundUp(t, step) { return Math.ceil(t / step) * step; }

// Call queue order from spec stage 2 item 3.
export function callQueue({ promisedToday = [], newLeads = [], signals = [] }) {
  const tag = (arr, group) => arr.map(x => ({ ...x, group }));
  return [...tag(promisedToday, 1), ...tag(newLeads, 2), ...tag(signals, 3)]
    .sort((a, b) => a.group - b.group || (a.at || 0) - (b.at || 0));
}
