const fs = require('fs');
const path = require('path');
const src = path.join(__dirname, '..', 'node_modules', 'chart.js', 'dist', 'chart.umd.js');
const dest = path.join(__dirname, '..', 'assets', 'chart.umd.js');
if (!fs.existsSync(src)) {
  console.error('chart.js bulunamadı. Önce: npm install chart.js@4.4.7 --save-dev');
  process.exit(1);
}
fs.copyFileSync(src, dest);
const size = fs.statSync(dest).size;
console.log(`chart.umd.js kopyalandı (${(size / 1024).toFixed(1)} KB)`);
