// Creates Dad and Hersh with secret setup links.
// Usage:  npm run make-users -- https://punjani-planner.YOURNAME.workers.dev
// It writes scripts/users.sql (run it with wrangler) and prints each person's link.
import { randomBytes } from 'node:crypto';
import { writeFileSync } from 'node:fs';

const base = (process.argv[2] || 'http://localhost:8787').replace(/\/$/, '');
const secret = () => randomBytes(24).toString('base64url');

const people = [
  { id: 'dad', name_en: 'Dad', name_gu: 'પપ્પા', settings: { lang: 'both', autoRead: true } },
  { id: 'hersh', name_en: 'Hersh', name_gu: 'હર્ષ', settings: { lang: 'en' } }
];

const q = (s) => `'${String(s).replace(/'/g, "''")}'`;
let sql = '';
const links = [];
for (const p of people) {
  const token = secret();
  const feed = secret();
  sql += `INSERT INTO users (id, name_en, name_gu, token, feed_token, settings) VALUES (${q(p.id)}, ${q(p.name_en)}, ${q(p.name_gu)}, ${q(token)}, ${q(feed)}, ${q(JSON.stringify(p.settings))})
  ON CONFLICT(id) DO UPDATE SET token = excluded.token, feed_token = excluded.feed_token;\n`;
  links.push(`${p.name_en}: ${base}/#join=${token}`);
}
writeFileSync(new URL('./users.sql', import.meta.url), sql);
console.log('Wrote scripts/users.sql. Load it with:');
console.log('  npx wrangler d1 execute punjani-planner --remote --file scripts/users.sql\n');
console.log('Setup links (keep these private; anyone with a link can use the app as that person):');
for (const l of links) console.log(`  ${l}`);
console.log('\nRunning this again makes NEW links and the old ones stop working.');
