const { connect, open, openSignedIn, signInLink, revoke, ghl, text } = require('../lib.cjs');
const run = (fn) => (async () => { const b = await connect(); try { await fn(b); } finally { await b.close(); } })().catch((e) => { console.error(e); process.exit(1); });
const tab = (p, v) => p.locator('nav [data-v="' + v + '"]').click();

run(async (b) => {
  const s = await openSignedIn(b, { title: 'SMS с готовым ответом', goal: 'На сообщение клиента ИИ готовит ответ, Джастин выбирает, правит и отправляет сам' });
  const p = s.page;
  await tab(p, 'sms');
  await s.say('Emily из Harbor Vet просит перенести звонок');
  await p.waitForTimeout(1200);
  await p.locator('[data-act="thread"]', { hasText: 'Harbor Vet' }).click();
  await p.waitForSelector('#draft');
  await s.say('ИИ пишет черновик по всей истории клиента');
  await p.waitForFunction(() => { const d = document.querySelector('#draft'); return d && d.value && !/Writing a draft/.test(d.value); }, null, { timeout: 90000 });
  await p.waitForTimeout(2000);
  if (await p.locator('[data-act="redraft"]:not([disabled])').count()) {
    await s.say('Джастин смотрит другой вариант');
    await p.locator('[data-act="redraft"]').click();
    await p.waitForTimeout(2200);
  }
  await s.say('Дописывает время и отправляет. Без его нажатия ничего не уходит');
  const d = p.locator('#draft');
  const v = await d.inputValue();
  await d.fill(v.replace(/\s*— Justin, Apex\s*$/, '') + ' Thursday 2pm works. — Justin, Apex');
  await p.locator('[data-act="send"]').click();
  await p.waitForTimeout(2500);
  await s.say('Сообщение ушло через GHL с рабочего номера');
  await text(p);
  await s.close('Пройдено: ответ готов за секунды, отправил его сам Джастин');
});
