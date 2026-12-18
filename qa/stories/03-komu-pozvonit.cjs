const { connect, open, openSignedIn, signInLink, revoke, ghl, crm, text } = require('../lib.cjs');
const run = (fn) => (async () => { const b = await connect(); try { await fn(b); } finally { await b.close(); } })().catch((e) => { console.error(e); process.exit(1); });
const tab = (p, v) => p.locator('nav [data-v="' + v + '"]').click();

run(async (b) => {
  const s = await openSignedIn(b, { title: 'Кому позвонить', goal: 'Очередь звонков по важности; звонок идёт через Lead Connector с рабочего номера' });
  const p = s.page;
  await s.say('Джастин открывает очередь звонков');
  await tab(p, 'call');
  await p.waitForTimeout(800);
  const q = (await p.locator('main').innerText()).replace(/\s+/g, ' ');
  s.check(/Lakeview/.test(q.slice(0, q.indexOf('Gomez') > 0 ? q.indexOf('Gomez') : q.length)), 'обещанный на сегодня звонок Mike не стоит в начале очереди');
  s.check(!/Google profile/.test(q.slice(0, q.indexOf('Gomez') > 0 ? q.indexOf('Gomez') : q.length)), 'в обещанных звонках задача не про звонок');
  await s.say('Сверху обещанные на сегодня звонки, потом новые заявки, потом клиенты с сигналом');
  await text(p);
  await p.evaluate(() => scrollTo({ top: 0, behavior: 'smooth' }));
  await p.waitForTimeout(800);
  await s.say('Новая заявка Gomez Bakery: с ней ещё никто не говорил');
  await p.locator('.card', { hasText: 'Gomez Bakery' }).locator('[data-act="call"]').click();
  await p.waitForSelector('#sheet');
  await s.say('Звонок через Lead Connector: с рабочего номера Apex и с записью');
  await p.waitForTimeout(1200);
  await p.locator('[data-act="lc"]').click();
  await p.waitForTimeout(1500);
  await s.say('Контакт открыт в Lead Connector. Дальше Джастин звонит там');
  await p.waitForTimeout(2000);
  await s.done('Джастин видит, кому звонить первым, и звонит через рабочий номер');
});
