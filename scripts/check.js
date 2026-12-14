/* Statik doğrulama: sözdizimi, kritik güvenlik ve yapılandırma kontrolleri. */
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const root = path.join(__dirname, '..');
const failures = [];

function read(rel) {
  return fs.readFileSync(path.join(root, rel), 'utf8');
}

function checkSyntax(rel) {
  try {
    new vm.Script(read(rel), { filename: rel });
    console.log(`✓ sözdizimi: ${rel}`);
  } catch (err) {
    failures.push(`${rel}: ${err.message}`);
  }
}

function check(condition, message) {
  if (condition) console.log(`✓ ${message}`);
  else failures.push(message);
}

['portfolioHistory.gs', 'src/theme-init.ts'].forEach(checkSyntax);

const html = read('index.html');
const apiTs = read('src/lib/api.ts');
const gs = read('portfolioHistory.gs');

check(!/\son(click|change|input|keydown|keyup|submit)\s*=/.test(html), 'index.html içinde satır içi olay işleyicisi yok');
check(html.includes('Content-Security-Policy'), 'index.html CSP meta etiketi içeriyor');
check(!html.includes('cdn.tailwindcss.com'), 'Tailwind CDN kullanılmıyor');
check(!html.includes('cdn.jsdelivr.net'), 'Chart.js CDN kullanılmıyor');
check(!apiTs.includes("searchParams.set('token'"), 'API şifresi URL sorgusuna eklenmiyor');
check(!/51\.01|55\.49/.test(gs), 'Sabit kur fallback değerleri kaldırıldı');
check(!/params\.token|parameter\.token/.test(gs), 'API şifresi URL parametresinden okunmuyor');
check(!gs.includes('BURAYA_KENDI_API_TOKENINIZI_YAZIN'), 'API token kaynak kodda tutulmuyor');
check(!gs.includes('MAX_TRANSACTIONS_IN_RESPONSE'), 'İşlem geçmişi yanıtı sabit sayıyla kesilmiyor');
check(/function doGet\(e\)\s*\{[\s\S]{0,180}METHOD_NOT_ALLOWED/.test(gs), 'GET istekleri backend tarafından reddediliyor');
check(/function addTransaction\(tx, clientId\)/.test(gs), 'İşlem ekleme idempotency anahtarı alıyor');
check(/function updateTransaction\(rowNum, txId, tx\)/.test(gs), 'İşlem güncelleme desteği mevcut');
check(/function deleteTransaction\(rowNum, txId\)/.test(gs) && gs.includes('setValue(new Date())'), 'İşlem silme yumuşak silme ve ID desteği kullanıyor');
check(apiTs.includes('TOKEN_PERSIST_KEY') && apiTs.includes("localStorage.getItem(TOKEN_PERSIST_KEY) === '1'"), '"Hatırla" seçimi eski token taşımasından korunuyor');

for (const rel of [
  'public/assets/favicon.svg',
  'public/assets/apple-touch-icon.png',
  'public/assets/icon-192.png',
  'public/assets/icon-512.png',
]) {
  check(fs.existsSync(path.join(root, rel)), `yerel varlık mevcut: ${rel}`);
}

if (failures.length) {
  console.error('\nHATA:');
  failures.forEach((f) => console.error(' ✗ ' + f));
  process.exit(1);
}
console.log('\nTüm statik kontroller geçti.');
