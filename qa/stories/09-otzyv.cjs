const { connect, open, openSignedIn, signInLink, revoke, ghl, crm, text } = require('../lib.cjs');
const run = (fn) => (async () => { const b = await connect(); try { await fn(b); } finally { await b.close(); } })().catch((e) => { console.error(e); process.exit(1); });
const tab = (p, v) => p.locator('nav [data-v="' + v + '"]').click();

run(async (b) => {
  const s = await openSignedIn(b, { title: 'Отзыв доступа', goal: 'Админ отзывает доступ, и приложение закрывается для сотрудника, даже с открытой карточкой клиента', role: 'Админ и Джастин' });
  const p = s.page;
  await s.say('Джастин смотрит карточку клиента');
  await p.locator('.ev.t-meet').first().click();
  await p.waitForSelector('#sheet');
  await p.waitForTimeout(1200);
  await s.say('Админ на сервере отзывает его доступ: revoke.sh');
  revoke();
  const t0 = Date.now();
  await s.say('Сервер сразу перестаёт отвечать этой сессии. Приложение проверяет доступ');
  await p.waitForSelector('#root .notice', { timeout: 30000 });
  const sec = Math.round((Date.now() - t0) / 1000);
  s.check(!(await p.locator('#sheet').count()), 'карточка клиента осталась на экране');
  s.check(!/Summit|Lakeview/.test(await p.locator('body').innerText()), 'данные CRM остались на экране');
  await s.say('Через ' + sec + ' с его выбросило на экран входа, данных CRM на телефоне больше нет');
  await p.waitForTimeout(2500);
  await s.done('после отзыва старая сессия не работает, телефон закрылся за ' + sec + ' с (в фильме проверка раз в 4 с, в приложении раз в минуту)');
});
