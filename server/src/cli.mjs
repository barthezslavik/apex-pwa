// Admin commands, run on the server:  node src/cli.mjs link justin@apexlocallabs.com [hours]
//                                     node src/cli.mjs revoke someone@apexlocallabs.com
import { config } from './config.mjs';
import { openDb } from './db.mjs';
import { makeAuth } from './auth.mjs';

const [cmd, email] = process.argv.slice(2);
const auth = makeAuth(openDb(config.dbPath), config);
if (cmd === 'link' && email) console.log(auth.loginLink(email, (Number(process.argv[4]) || 0.5) * 3600e3));
else if (cmd === 'revoke' && email) console.log('revoked:', auth.revoke(email));
else { console.error('usage: node src/cli.mjs link|revoke <email>'); process.exit(1); }
