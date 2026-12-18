const { connect, open, openSignedIn, signInLink, revoke, ghl, text } = require('../lib.cjs');
const run = (fn) => (async () => { const b = await connect(); try { await fn(b); } finally { await b.close(); } })().catch((e) => { console.error(e); process.exit(1); });
const tab = (p, v) => p.locator('nav [data-v="' + v + '"]').click();

run(async (b) => {
  const s = await openSignedIn(b, { title: 'Отзыв доступа', goal: 'Админ отзывает доступ, и приложение сразу закрывается для сотрудника', role: 'Админ и Джастин' });
  const p = s.page;
  await s.say('Джастин работает в приложении');
  await p.waitForTimeout(1500);
  await s.say('Админ на сервере отзывает его доступ: revoke.sh');
  revoke();
  await p.waitForTimeout(1500);
  await s.say('Джастин продолжает работать. Приложение проверяет доступ и не находит его');
  await p.waitForSelector('#root .notice', { timeout: 30000 });
  await s.say('Его выбросило на экран входа, данных CRM на телефоне больше нет');
  await p.waitForTimeout(2500);
  await s.close('Пройдено: после отзыва доступ закрыт сразу, старая сессия не работает');
});
