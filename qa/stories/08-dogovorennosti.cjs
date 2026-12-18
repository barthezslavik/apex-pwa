const { connect, open, openSignedIn, signInLink, revoke, ghl, text } = require('../lib.cjs');
const run = (fn) => (async () => { const b = await connect(); try { await fn(b); } finally { await b.close(); } })().catch((e) => { console.error(e); process.exit(1); });
const tab = (p, v) => p.locator('nav [data-v="' + v + '"]').click();

run(async (b) => {
  const s = await openSignedIn(b, { title: 'Договорённости', goal: 'Кто что обещал, к какому сроку, кто выполняет; сделанное отмечается и уходит в CRM' });
  const p = s.page;
  await tab(p, 'deals');
  await s.say('Все обещания клиентам в одном списке: что, кому, к какому сроку и кто делает');
  await text(p);
  await p.evaluate(() => scrollTo({ top: 0, behavior: 'smooth' }));
  await p.waitForTimeout(800);
  await s.say('Отчёт для Mike отправлен. Джастин отмечает задачу');
  await p.locator('.card', { hasText: 'Send the report for all 6 locations' }).locator('[data-act="toggle"]').click();
  await p.waitForTimeout(2500);
  await s.say('Задача закрыта и в CRM');
  await text(p);
  await s.close('Пройдено: обещания видны, выполненное отмечается в CRM одним нажатием');
});
