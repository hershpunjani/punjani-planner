// Makes the key pair phones use to trust this app's notifications.
// Usage: npm run vapid
import { webcrypto as crypto } from 'node:crypto';

const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
const jwk = await crypto.subtle.exportKey('jwk', pair.privateKey);
const raw = new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey));
const publicKey = Buffer.from(raw).toString('base64url');
const privateJWK = JSON.stringify({ kty: jwk.kty, crv: jwk.crv, x: jwk.x, y: jwk.y, d: jwk.d });

console.log('1) Paste this into wrangler.jsonc as VAPID_PUBLIC_KEY:\n');
console.log(`   ${publicKey}\n`);
console.log('2) Run this, then paste the line below when it asks:\n');
console.log('   npx wrangler secret put VAPID_PRIVATE_JWK\n');
console.log(`   ${privateJWK}\n`);
console.log('Keep the second one private.');
