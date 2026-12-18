const { connect, open, openSignedIn, signInLink, revoke, ghl, crm, text } = require('../lib.cjs');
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
  await s.say('ИИ пишет черновик по переписке и заметкам о клиенте');
  await p.waitForFunction(() => { const d = document.querySelector('#draft'); return d && d.value.trim(); }, null, { timeout: 90000 });
  await p.waitForTimeout(2000);
  if (await p.locator('[data-act="redraft"]:not([disabled])').count()) {
    await s.say('Джастин смотрит другой вариант');
    await p.locator('[data-act="redraft"]').click();
    await p.waitForTimeout(2200);
  }
  await s.say('Джастин пишет по-своему и нетерпеливо жмёт Send дважды');
  const sent0 = (await crm()).sent.length;
  await p.locator('#draft').fill("Sure, Emily! Thursday at 2pm works for me. I'll call you then. — Justin, Apex");
  await p.locator('[data-act="send"]').dblclick();
  await p.waitForTimeout(3000);
  const sent = (await crm()).sent.slice(sent0);
  s.check(sent.length === 1, 'ушло ' + sent.length + ' SMS вместо одного');
  s.check(sent.every((m) => m.contactId === 'harbor'), 'SMS ушло не тому клиенту');
  await s.say('Ушло одно сообщение через GHL с рабочего номера');
  await p.waitForTimeout(3000);
  const draft = await p.locator('#draft').inputValue().catch(() => '');
  s.check(!draft.trim(), 'после ответа ИИ снова предлагает ответить: ' + draft.slice(0, 60));
  await s.say('Нового черновика нет: Emily ещё не ответила');
  await text(p);
  await s.done('черновик готов за секунды, отправил его сам Джастин, ровно одно сообщение');
});
