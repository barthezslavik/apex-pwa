const { connect, open, openSignedIn, signInLink, revoke, ghl, crm, text } = require('../lib.cjs');
const run = (fn) => (async () => { const b = await connect(); try { await fn(b); } finally { await b.close(); } })().catch((e) => { console.error(e); process.exit(1); });
const tab = (p, v) => p.locator('nav [data-v="' + v + '"]').click();

run(async (b) => {
  const s = await open(b, { fresh: true, title: 'Вход по ссылке от админа', goal: 'Без входа приложение закрыто, по ссылке Джастин сразу попадает в свой день' });
  const p = s.page;
  await s.say('Джастин открывает приложение без входа');
  await s.go('');
  await p.waitForSelector('#root .screen');
  // the screen is static: a gentle fade makes the film catch it
  await p.evaluate(() => document.querySelector('#root').animate([{ opacity: 0.6 }, { opacity: 1 }], { duration: 900 }));
  await s.say('Данных CRM не видно: нужна ссылка для входа');
  const before = await p.locator('body').innerText();
  s.check(/sign-in link/i.test(before) && !/Lakeview|Summit|TEST CRM/.test(before), 'без входа видны данные CRM');
  await p.waitForTimeout(1500);
  await s.say('Админ отправил ему одноразовую ссылку. Джастин открывает её на телефоне');
  await p.goto(signInLink());
  await p.waitForSelector('nav', { timeout: 20000 });
  await p.waitForFunction(() => /TEST CRM/.test(document.querySelector('header').innerText), null, { timeout: 20000 });
  await s.say('Он внутри: день из CRM уже на экране');
  await p.waitForTimeout(2500);
  await s.done('без ссылки приложение закрыто, по ссылке Джастин вошёл за пару секунд');
});
