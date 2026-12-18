// Demo data. Companies and people are fictional (as in the spec mockups).
// In production all of this comes from the Apex server (GHL + calendars + client profile).
window.DEMO = {
  user: { name: 'Justin', email: 'justin@apexlocallabs.com', tz: 'America/Chicago' },

  contacts: {
    lakeview: { company: 'Lakeview Dental', points: 6, person: 'Mike Ross', role: 'owner', phone: '+1 (312) 555-0141', mode: 'sales',
      last: '"I\'ll decide on Friday, need to check with my partner." Wants a report for all 6 locations.',
      goals: 'More implant bookings, top 3 on Maps in Naperville', problems: 'Two locations rated below 4.2, few fresh reviews',
      decides: 'Mike + partner (David Ross)', prefers: 'Calls in the morning, short texts',
      locations: [['Downtown', 4.6, 212], ['Naperville', 4.1, 58], ['Oak Park', 4.0, 41]],
      opps: 'Connect all 6 locations instead of 2',
      history: [['Nov 20', 'Call', 'Went over the network report. Promised to decide on Friday, deciding with his partner.'], ['Nov 14', 'Meet', 'First meeting, showed the Shark analysis for 6 locations.']] },
    prime: { company: 'Prime Auto Care', points: 1, person: 'Dan Lee', role: 'manager', phone: '+1 (773) 555-0187', mode: 'sales',
      last: 'New lead, not contacted yet. Form submitted 40 min ago.',
      goals: 'More brake repair calls', problems: 'Google profile has no photos or posts', decides: 'Owner (unknown), Dan collects options', prefers: '—',
      locations: [['Irving Park', 4.3, 37]], opps: '—', history: [['today', 'Lead', 'Website form: "need more customers from Maps".']] },
    summit: { company: 'Summit Clinics', points: 12, person: 'Sarah Kim', role: 'CFO', phone: '+1 (630) 555-0112', mode: 'sales',
      last: 'Network report is ready. Sarah wants to understand ROI across 12 locations.',
      goals: 'Consistent 4.5+ rating across the network', problems: 'Evanston dropped after a manager change', decides: 'CEO + Sarah', prefers: 'Meet calls only, with an agenda',
      locations: [['Evanston', 3.9, 120], ['Skokie', 4.6, 301], ['Wilmette', 4.5, 188]], opps: 'Full circle for 12 locations',
      history: [['Nov 18', 'Meet', 'Asked for a per-location report and an ROI estimate.']], meet: 'https://meet.google.com/qdx-ruvm-kfa' },
    harbor: { company: 'Harbor Vet', points: 3, person: 'Emily Shaw', role: 'owner', phone: '+1 (708) 555-0163', mode: 'sales',
      last: 'Agreed on a call Wednesday, asks to reschedule.',
      goals: 'Vaccination and checkup bookings', problems: 'Unanswered reviews', decides: 'Emily', prefers: 'SMS',
      locations: [['Oak Lawn', 4.7, 96]], opps: 'Review replies', history: [['Nov 22', 'Call', 'Agreed on a call Wednesday at 3:00 PM.']] },
    nova: { company: 'Nova Fitness', points: 2, person: 'John Miller', role: 'owner', phone: '+1 (312) 555-0178', mode: 'account',
      last: 'Client since September. Happy with call growth, wants to approve replies to negative reviews.',
      goals: 'New memberships in Lincoln Park', problems: 'Complaints about front desk wait times', decides: 'John', prefers: 'SMS during the day',
      locations: [['Lincoln Park', 4.4, 233], ['Lakeview', 4.6, 170]], opps: 'Customer video reviews', history: [['Nov 1', 'Monthly call', 'Calls +31% this month. Asked to approve replies to 1-2★ reviews.']] },
    brightside: { company: 'Brightside Dental', points: 4, person: 'Lisa Green', role: 'owner', phone: '+1 (847) 555-0129', mode: 'account',
      last: 'Monthly call, November report is ready and will go out automatically.',
      goals: 'Growth in new neighborhoods', problems: '—', decides: 'Lisa', prefers: 'Calls',
      locations: [['Glenview', 4.8, 410], ['Northbrook', 4.7, 205]], opps: 'Opening a 5th location in January', history: [['Nov 3', 'Monthly call', 'All good, opening a new location in January.']] },
    metro: { company: 'Metro Auto', points: 1, person: 'Tom Hart', role: 'owner', phone: '+1 (773) 555-0154', mode: 'account',
      last: "Didn't open the last 2 reports, missed the monthly call.",
      goals: 'Steady flow of tire service customers', problems: 'Seasonal slowdown', decides: 'Tom', prefers: 'Calls in the evening',
      locations: [['Pilsen', 4.2, 88]], opps: '—', stopped: true, history: [['Nov 10', 'SMS', 'Client replied STOP.'], ['Nov 2', 'Call', "Didn't pick up."]] },
  },

  // The day as a calendar. type: promised | lead | meet | sms | review | monthly | risk | question | doc
  events: [
    { id: 'e1', mode: 'sales', time: '10:00', type: 'promised', c: 'lakeview', k: 'Promised callback', s: 'Mike Ross, owner · deciding with partner' },
    { id: 'e2', mode: 'sales', time: '11:30', type: 'lead', c: 'prime', k: 'New lead', s: 'Dan Lee, manager · form 40 min ago' },
    { id: 'e3', mode: 'sales', time: '14:00', type: 'meet', c: 'summit', k: 'Google Meet', s: 'Sarah Kim, CFO · network report ready' },
    { id: 'e4', mode: 'sales', time: '16:00', type: 'sms', c: 'harbor', k: 'New SMS · reply ready', s: '"Can we move it to Thursday?"' },
    { id: 'a1', mode: 'account', time: '09:30', type: 'review', c: 'nova', k: '2★ review · owner approval needed', s: 'Lincoln Park · reply is ready' },
    { id: 'a2', mode: 'account', time: '11:00', type: 'monthly', c: 'brightside', k: 'Monthly call', s: 'Lisa Green, owner · report goes out automatically' },
    { id: 'a3', mode: 'account', time: '13:00', type: 'risk', c: 'metro', k: 'Churn risk', s: "Tom Hart, owner · didn't open 2 reports" },
    { id: 'a4', mode: 'account', time: '15:30', type: 'question', c: 'summit', k: 'Client question', s: 'Sarah Kim · "Why did Evanston drop?"' },
    { id: 'a5', mode: 'account', time: '16:30', type: 'doc', c: 'lakeview', k: 'Promised a report', s: 'Mike Ross · report ready to send' },
  ],

  // Busy time from calendars (personal calendars only give busy/free)
  busy: [
    { from: '12:00', to: '13:00', label: 'Busy · personal calendar' },
  ],
  // A call agreed with a client falls on busy time: show the conflict ahead of time
  conflicts: [
    { c: 'harbor', time: '12:30', text: "Emily asked for a call at 12:30, but you're busy until 13:00. Suggest 13:15?" },
  ],

  promises: [
    { id: 'p1', c: 'lakeview', text: "Call Mike back about his partner's decision", due: 'today 10:00', owner: 'Justin', done: false },
    { id: 'p2', c: 'lakeview', text: 'Send the report for all 6 locations', due: 'today', owner: 'System', done: false },
    { id: 'p3', c: 'summit', text: 'ROI estimate for 12 locations before the meeting', due: 'today 14:00', owner: 'Analyst', done: true },
    { id: 'p4', c: 'harbor', text: 'Call about the renewal', due: 'Wed, 15:00', owner: 'Justin', done: false },
    { id: 'p5', c: 'nova', text: 'Approve the 2★ review reply with John', due: 'today', owner: 'Justin', done: false },
    { id: 'p6', c: 'brightside', text: 'Set up the Google profile for the new location', due: 'by Jan 15', owner: 'Apex team', done: false },
  ],

  sms: {
    harbor: { unread: 1, msgs: [['out', 'Hi Emily! Justin from Apex here. Just a reminder about our call on Wednesday at 3:00 PM.', 'Tue 17:02'], ['in', 'Can we move it to Thursday?', '15:41']],
      drafts: ['Of course, Emily! Thursday works. Would 11:00 AM or 3:30 PM be better? — Justin, Apex', 'No problem! Here is a link to pick a time on Thursday: apex.link/b/harbor — Justin, Apex'] },
    nova: { unread: 1, msgs: [['in', 'Saw a new 2-star review. How are we going to reply?', '09:12']],
      drafts: ['John, the reply is ready: we apologize for the wait and offer a free session. OK to publish? — Justin, Apex', 'John, suggested reply: "Thanks for the feedback, we have added a second front desk person at peak hours." OK? — Justin, Apex'] },
    lakeview: { unread: 0, msgs: [['out', "Mike, thanks for the call! I'll send the network report today. — Justin, Apex", 'Nov 20']], drafts: ['Hi Mike! How did it go with your partner? Happy to call at 10:00. — Justin, Apex'] },
    metro: { unread: 0, msgs: [['out', 'Tom, your October report is ready: apex.link/r/metro — Justin, Apex', 'Nov 9'], ['in', 'STOP', 'Nov 10']], drafts: [] },
  },

  // Work number call log (from GHL). ago = minutes before the demo was first opened.
  // dir: in | out | missed; rec: has a recording; sum: summary (null = no recording)
  calls: [
    { c: 'harbor', dir: 'missed', ago: 50, dur: 0, rec: false, sum: null },
    { c: null, phone: '+1 (312) 555-0199', dir: 'in', ago: 95, dur: 74, rec: true, sum: 'New number. A bakery owner in Wicker Park asked about Maps promotion, wants a callback after 2 PM.' },
    { c: 'lakeview', dir: 'out', ago: 60 * 18, dur: 412, rec: true, sum: 'Went over the network report. Mike is deciding with his partner, answer on Friday.' },
    { c: 'nova', dir: 'in', ago: 60 * 20, dur: 185, rec: true, sum: 'John asked about the 2★ review; agreed to approve replies to negative reviews.' },
    { c: 'metro', dir: 'out', ago: 60 * 26, dur: 0, rec: false, sum: null, noanswer: true },
    { c: 'brightside', dir: 'out', ago: 60 * 44, dur: 640, rec: true, sum: 'Monthly call. All good, opening a 5th location in January.' },
    { c: 'summit', dir: 'in', ago: 60 * 47, dur: 296, rec: true, sum: 'Sarah asked for an ROI estimate for 12 locations before the meeting.' },
  ],

  // What the "AI" returns after a call (mock summary from the GHL recording and transcript)
  summaries: {
    lakeview: { text: 'Mike checked with his partner. Ready to start with 6 locations, wants the contract by Friday and a call with the partner next week.', outcome: 'Agreed', next: 'Send the contract for 6 locations', date: 'Fri, 10:00',
      tasks: [['Send the contract for 6 locations', 'System'], ['Call with David Ross', 'Justin']] },
    prime: { text: 'Dan is collecting options for the owner. Interested in a single-location plan, wants a sample report by email.', outcome: 'Call back', next: 'Send a sample report', date: 'Mon, 11:00',
      tasks: [['Send Dan a sample report', 'System'], ['Call Dan back', 'Justin']] },
    _default: { text: 'Discussed the current situation. Client is happy and wants the monthly report.', outcome: 'Agreed', next: 'Send the report', date: 'tomorrow',
      tasks: [['Send the monthly report', 'System']] },
  },
};
