const { connect, open, openSignedIn, signInLink, revoke, ghl, crm, text } = require('../lib.cjs');
const run = (fn) => (async () => { const b = await connect(); try { await fn(b); } finally { await b.close(); } })().catch((e) => { console.error(e); process.exit(1); });
const tab = (p, v) => p.locator('nav [data-v="' + v + '"]').click();

run(async (b) => {
  const s = await openSignedIn(b, { title: 'Звонки без записи и пропущенные', goal: 'Входящие и исходящие видны в журнале; звонок без записи не пропадает, а помечен' });
  const p = s.page;
  await tab(p, 'log');
  await s.say('Журнал звонков Джастина');
  await p.waitForTimeout(800);
  await ghl({ type: 'InboundMessage', messageType: 'CALL', messageId: 'msg_call_prime_missed', contactId: 'prime', from: '+1 (773) 555-0187', callDuration: 0, callStatus: 'no-answer' });
  await s.say('Dan из Prime Auto Care звонил, Джастин не успел взять трубку');
  await p.locator('.card', { hasText: 'Prime Auto Care' }).waitFor({ timeout: 30000 });
  await p.waitForTimeout(1500);
  await ghl({ type: 'InboundMessage', messageType: 'CALL', messageId: 'msg_call_harbor', contactId: 'harbor', from: '+1 (708) 555-0163', callDuration: 95, callStatus: 'completed', attachments: [] });
  await s.say('Emily из Harbor Vet поговорила с Джастином, но запись в GHL не сохранилась');
  await p.locator('.card', { hasText: 'Harbor Vet' }).locator('.tag.red').waitFor({ timeout: 60000 });
  await s.say('Звонок не пропал: он в журнале с пометкой «no recording»');
  await p.waitForTimeout(1500);
  await p.locator('.card', { hasText: 'Harbor Vet' }).locator('[data-act="callinfo"]').click();
  await p.waitForSelector('#sheet');
  const card = await p.locator('#sheet').innerText();
  s.check(/Recording unavailable/.test(card) && !/No conversation/.test(card), 'у разговора 1:35 написано «' + (card.match(/No conversation|Recording unavailable/) || ['?'])[0] + '»');
  await s.say('Разговор был, записи нет: так и написано');
  await p.waitForTimeout(2500);
  await s.done('пропущенный звонок и разговор без записи видны в журнале и подписаны верно');
});
