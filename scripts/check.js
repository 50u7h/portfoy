/* Statik doğrulama: sözdizimi, kritik güvenlik/dağıtım kontrolleri. */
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

['assets/app.js', 'assets/init.js', 'sw.js', 'portfolioHistory.gs'].forEach(checkSyntax);

const html = read('index.html');
const app = read('assets/app.js');
const sw = read('sw.js');
const gs = read('portfolioHistory.gs');
const manifest = JSON.parse(read('manifest.json'));

check(!/\son(click|change|input|keydown|keyup|submit)\s*=/.test(html), 'index.html içinde satır içi olay işleyicisi yok');
check(html.includes('Content-Security-Policy'), 'index.html CSP meta etiketi içeriyor');
check(!html.includes('cdn.tailwindcss.com'), 'Tailwind CDN kullanılmıyor');
check(!html.includes('cdn.jsdelivr.net'), 'Chart.js CDN kullanılmıyor');
check(!app.includes("searchParams.set('token'"), 'API şifresi URL sorgusuna eklenmiyor');
check(!app.includes('DEFAULT_FX_AVG_COST'), 'Sabit döviz maliyeti kaldırıldı');
check(!/51\.01|55\.49/.test(app) && !/51\.01|55\.49/.test(read('portfolioHistory.gs')), 'Sabit kur fallback değerleri kaldırıldı');
check(sw.includes("request.method !== 'GET'"), 'Service worker yazma isteklerini önbelleğe almıyor');
check(!/params\.token|parameter\.token/.test(gs), 'API şifresi URL parametresinden okunmuyor');
check(/function doGet\(e\)\s*\{[\s\S]{0,180}METHOD_NOT_ALLOWED/.test(gs), 'GET istekleri backend tarafından reddediliyor');
check(/function addTransaction\(tx, clientId\)/.test(gs), 'İşlem ekleme idempotency anahtarı alıyor');
check(/function deleteTransaction\(rowNum\)/.test(gs) && gs.includes('setValue(new Date())'), 'İşlem silme yumuşak silme kullanıyor');

check(app.includes('TOKEN_PERSIST_KEY') && app.includes("localStorage.getItem(TOKEN_PERSIST_KEY) === '1'"), '"Hatırla" seçimi eski token taşımasından korunuyor');

const swVersion = (sw.match(/const ASSET_VERSION = '([^']+)'/) || [])[1];
const htmlVersions = [...html.matchAll(/\?v=([0-9A-Za-z._-]+)/g)].map(m => m[1]);
check(!!swVersion && htmlVersions.length > 0 && htmlVersions.every(v => v === swVersion), 'sw.js ve index.html varlık sürümleri aynı');

for (const id of ['loginView', 'mainView', 'settingsModal', 'txModal', 'custodyModal', 'toastContainer']) {
  check(html.includes(`id="${id}"`), `index.html #${id} içeriyor`);
}

const assetRefs = [...html.matchAll(/(?:src|href)="\.\/(assets\/[^"?]+)(?:\?[^"]*)?"/g)].map(m => m[1]);
assetRefs.forEach(rel => check(fs.existsSync(path.join(root, rel)), `yerel varlık mevcut: ${rel}`));

check(manifest.lang === 'tr', 'manifest dil bilgisi tr');
check(Array.isArray(manifest.icons) && manifest.icons.every(i => i.src.startsWith('./assets/')), 'manifest ikonları yerel');
manifest.icons.forEach(i => {
  const rel = i.src.replace(/^\.\//, '');
  check(fs.existsSync(path.join(root, rel)), `manifest ikonu mevcut: ${rel}`);
});

if (failures.length) {
  console.error('\nHATA:');
  failures.forEach(f => console.error(' ✗ ' + f));
  process.exit(1);
}
console.log('\nTüm statik kontroller geçti.');
