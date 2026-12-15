/**
 * Cloudflare Pages 정적 빌드 스크립트 (scripts/build-pages.js)
 * - 공개 웹에 필요한 프론트엔드 파일만 dist/로 복사 (apps-script/, scripts/, README 등 제외)
 * - Cloudflare Pages 환경변수 GAS_WEB_APP_URL(또는 로컬 config.js)로 dist/config.js 자동 생성
 */
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const DIST = path.join(ROOT, 'dist');

const STATIC_FILES = [
  'index.html',
  'admin.html',
  'style.css',
  'capture-guard.js',
  'app.js',
  'admin.js',
];

function copyDirRecursive(src, dest) {
  fs.mkdirSync(dest, { recursive: true });
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    if (entry.name === '.gitkeep' || entry.name === 'fonts') continue;
    const srcPath = path.join(src, entry.name);
    const destPath = path.join(dest, entry.name);
    if (entry.isDirectory()) {
      copyDirRecursive(srcPath, destPath);
    } else {
      fs.copyFileSync(srcPath, destPath);
    }
  }
}

function resolveGasUrl() {
  const fromEnv = String(process.env.GAS_WEB_APP_URL || '').trim();
  if (fromEnv) return fromEnv;

  const localConfigPath = path.join(ROOT, 'config.js');
  if (fs.existsSync(localConfigPath)) {
    const sandbox = { window: {} };
    const vm = require('vm');
    vm.runInNewContext(fs.readFileSync(localConfigPath, 'utf8'), sandbox);
    const fromLocal = String(
      (sandbox.window.APP_CONFIG && sandbox.window.APP_CONFIG.GAS_WEB_APP_URL) || ''
    ).trim();
    if (fromLocal) return fromLocal;
  }

  return '';
}

// 1. dist 초기화
fs.rmSync(DIST, { recursive: true, force: true });
fs.mkdirSync(DIST, { recursive: true });

// 2. 프론트엔드 파일 및 assets 복사
for (const file of STATIC_FILES) {
  fs.copyFileSync(path.join(ROOT, file), path.join(DIST, file));
}
copyDirRecursive(path.join(ROOT, 'assets'), path.join(DIST, 'assets'));

// 3. dist/config.js 생성 (환경변수 또는 로컬 config.js 기반)
const gasUrl = resolveGasUrl();
const appConfig = {
  IS_TEST_MODE: !gasUrl,
  GAS_WEB_APP_URL: gasUrl,
};
fs.writeFileSync(
  path.join(DIST, 'config.js'),
  `window.APP_CONFIG = ${JSON.stringify(appConfig, null, 2)};\n`,
  'utf8'
);

// 4. 브라우저/CDN 캐시 무효화: dist HTML 내 CSS/JS 참조에 파일별 콘텐츠 해시(?v=xxxxxxxx) 자동 부착
const CACHE_BUST_TARGETS = ['style.css', 'capture-guard.js', 'config.js', 'app.js', 'admin.js'];
const fileHashes = {};
for (const file of CACHE_BUST_TARGETS) {
  const fullPath = path.join(DIST, file);
  if (fs.existsSync(fullPath)) {
    fileHashes[file] = crypto
      .createHash('sha256')
      .update(fs.readFileSync(fullPath))
      .digest('hex')
      .slice(0, 8);
  }
}

for (const htmlFile of ['index.html', 'admin.html']) {
  const htmlPath = path.join(DIST, htmlFile);
  let html = fs.readFileSync(htmlPath, 'utf8');
  for (const [asset, hash] of Object.entries(fileHashes)) {
    const escaped = asset.replace('.', '\\.');
    const pattern = new RegExp(`(href|src)=["']\\.\\/${escaped}(?:\\?v=[^"']*)?["']`, 'g');
    html = html.replace(pattern, `$1="./${asset}?v=${hash}"`);
  }
  fs.writeFileSync(htmlPath, html, 'utf8');
}

console.log(
  `[build-pages] dist/ ready (IS_TEST_MODE=${appConfig.IS_TEST_MODE}, HAS_GAS_URL=${Boolean(gasUrl)}, style=${fileHashes['style.css']}, admin=${fileHashes['admin.js']}, app=${fileHashes['app.js']})`
);
