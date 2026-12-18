const { connect, open, openSignedIn, signInLink, revoke, ghl, crm, text } = require('../lib.cjs');
const run = (fn) => (async () => { const b = await connect(); try { await fn(b); } finally { await b.close(); } })().catch((e) => { console.error(e); process.exit(1); });
const tab = (p, v) => p.locator('nav [data-v="' + v + '"]').click();

run(async (b) => {
  const s = await openSignedIn(b, { title: 'Утро: что сегодня', goal: 'Джастин смотрит день: обещанные звонки, встречи, кто клиент и чем кончился прошлый разговор' });
  const p = s.page;
  await s.say('Утро. Джастин открывает «Today»');
  await p.waitForTimeout(1200);
  const prog = await p.locator('.prog').innerText();
  s.check(!/\b0 tasks\b/.test(prog), 'в плане дня 0 задач, хотя звонки на сегодня есть');
  await s.say('В плане обещанные звонки и встреча. Личное время закрыто для звонков и напоминаний');
  await text(p);
  await p.evaluate(() => scrollTo({ top: 0, behavior: 'smooth' }));
  await p.waitForTimeout(800);
  await s.say('Встреча в Meet с Summit Clinics');
  await p.locator('.ev.t-meet').first().click();
  await p.waitForSelector('#sheet');
  await s.say('Карточка клиента: последний разговор, история, кнопка Meet');
  const meet = await p.locator('#sheet a', { hasText: 'Meet' }).getAttribute('href').catch(() => '');
  s.check(/meet\.google\.com\/[a-z]{3}-[a-z]{4}-[a-z]{3}/.test(meet || ''), 'кнопка Meet ведёт не в комнату встречи: ' + meet);
  await text(p);
  await p.waitForTimeout(800);
  await s.done('перед встречей Джастин видит, с кем говорит, о чём договорились и куда заходить');
});
