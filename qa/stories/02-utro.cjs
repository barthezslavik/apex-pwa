const { connect, open, openSignedIn, signInLink, revoke, ghl, text } = require('../lib.cjs');
const run = (fn) => (async () => { const b = await connect(); try { await fn(b); } finally { await b.close(); } })().catch((e) => { console.error(e); process.exit(1); });
const tab = (p, v) => p.locator('nav [data-v="' + v + '"]').click();

run(async (b) => {
  const s = await openSignedIn(b, { title: 'Утро: что сегодня', goal: 'Джастин смотрит встречи дня: кто клиент, его роль, чем кончился прошлый разговор, ссылка на Meet' });
  const p = s.page;
  await s.say('Утро. Джастин открывает «Today»');
  await p.waitForTimeout(1500);
  await s.say('Личное время закрыто: туда не ставятся звонки и напоминания');
  await p.waitForTimeout(1500);
  await s.say('Встреча в Meet с Summit Clinics. Под ней роль контакта и итог прошлого разговора');
  await p.waitForTimeout(1500);
  await p.locator('.ev.t-meet').first().click();
  await p.waitForSelector('#sheet');
  await s.say('Карточка клиента: последний разговор, история, кнопка Meet');
  await text(p);
  await p.waitForTimeout(800);
  await s.close('Пройдено: перед встречей Джастин видит, с кем говорит и о чём договорились в прошлый раз');
});
