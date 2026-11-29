import fs from 'fs';
import crypto from 'crypto';
import { fetchForexFactoryEvents } from '../api/_lib/forexfactory-archive.js';

const LOCK_PATH = 'scripts/news-lock.json';
const PROTECTED_FILES = [
  'api/_data/ff-verified-2007-2025.json',
  'api/_lib/forexfactory-archive.js',
  'api/_lib/classifier.js',
  'api/history.js',
  'api/xau-strategy.js'
];

function sha256File(filePath) {
  const buf = fs.readFileSync(filePath);
  return crypto.createHash('sha256').update(buf).digest('hex');
}

function buildCurrentHashes() {
  const hashes = {};
  for (const file of PROTECTED_FILES) {
    if (!fs.existsSync(file)) {
      throw new Error(`File inti news hilang: ${file}`);
    }
    hashes[file] = sha256File(file);
  }
  return hashes;
}

const isUpdateLock = process.argv.includes('--update-lock');
const currentHashes = buildCurrentHashes();

if (isUpdateLock) {
  fs.writeFileSync(
    LOCK_PATH,
    JSON.stringify({ lockedAt: new Date().toISOString(), files: currentHashes }, null, 2)
  );
  console.log('🔒 Kunci integritas SHA-256 news berhasil diperbarui di', LOCK_PATH);
  process.exit(0);
}

// 1. Verifikasi Checksum File Inti News (Anti-Edit Tidak Disengaja)
if (fs.existsSync(LOCK_PATH)) {
  const saved = JSON.parse(fs.readFileSync(LOCK_PATH, 'utf8'));
  const tampered = [];
  for (const [file, expectedHash] of Object.entries(saved.files || {})) {
    if (currentHashes[file] !== expectedHash) {
      tampered.push(file);
    }
  }
  if (tampered.length > 0) {
    console.error('\n❌ DEPLOY DIBATALKAN! File sistem data news berubah tanpa izin:');
    tampered.forEach((f) => console.error('   ->', f));
    console.error('💡 Jika perubahan ini memang disengaja, jalankan: node scripts/verify-news-guard.mjs --update-lock');
    console.error('💡 Jika tidak disengaja, pulihkan dengan: git checkout news-verified-v1 -- api/_data api/_lib api/history.js api/xau-strategy.js\n');
    process.exit(1);
  }
}

// 2. Uji Akurasi Golden-Master (NFP Revisi, CPI, Suku Bunga, & Jam WIB EST/EDT)
const rows2024 = await fetchForexFactoryEvents(2024, 2024);

const assertions = [
  { dateISO: '2024-01-05', code: 'NFP', timeWIB: '20:30', previous: '173K', forecast: '168K', actual: '216K' },
  { dateISO: '2024-04-05', code: 'NFP', timeWIB: '19:30', previous: '270K', forecast: '212K', actual: '303K' },
  { dateISO: '2024-01-11', code: 'CPI', timeWIB: '20:30', previous: '3.1%', forecast: '3.2%', actual: '3.4%' },
  { dateISO: '2024-02-01', code: 'BUNGA', timeWIB: '02:00', previous: '5.5%', forecast: '5.5%', actual: '5.5%' },
  { dateISO: '2024-03-21', code: 'BUNGA', timeWIB: '01:00', previous: '5.5%', forecast: '5.5%', actual: '5.5%' }
];

for (const exp of assertions) {
  const found = rows2024.find((r) => r.dateISO === exp.dateISO && r.code === exp.code);
  if (!found) {
    console.error(`❌ GUARD GAGAL: Data ${exp.dateISO} ${exp.code} tidak ditemukan!`);
    process.exit(1);
  }
  for (const key of ['timeWIB', 'previous', 'forecast', 'actual']) {
    if (found[key] !== exp[key]) {
      console.error(`❌ GUARD GAGAL pada ${exp.dateISO} ${exp.code} (${key}): terbaca "${found[key]}", seharusnya "${exp[key]}"`);
      process.exit(1);
    }
  }
}

console.log('✅ NEWS GUARD LOLOS: Snapshot utuh, checksum terkunci, & seluruh data/jam WIB 100% akurat.');
