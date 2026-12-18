const { connect, open, openSignedIn, signInLink, revoke, ghl, text } = require('../lib.cjs');
const run = (fn) => (async () => { const b = await connect(); try { await fn(b); } finally { await b.close(); } })().catch((e) => { console.error(e); process.exit(1); });
const tab = (p, v) => p.locator('nav [data-v="' + v + '"]').click();

run(async (b) => {
  const s = await openSignedIn(b, { title: 'Клиент пишет STOP', goal: 'После STOP сообщения клиенту блокируются автоматически' });
  const p = s.page;
  await tab(p, 'sms');
  await s.say('Клиент Nova Fitness отвечает одним словом: STOP');
  await ghl({ type: 'InboundMessage', messageType: 'SMS', messageId: 'msg_sms_nova_stop', contactId: 'nova', body: 'STOP' });
  await p.waitForTimeout(6000);
  await s.say('Джастин открывает переписку');
  await p.locator('[data-act="thread"]', { hasText: 'Nova Fitness' }).click();
  await p.waitForSelector('#sheet');
  await p.waitForTimeout(1500);
  await s.say('Отправка закрыта, запланированные сообщения отменены. Остаётся только звонок');
  await text(p);
  await s.close('Пройдено: после STOP написать клиенту нельзя');
});
