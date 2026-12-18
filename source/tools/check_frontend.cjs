/**
 * 检查 Vite 构建产物与 Flask SPA 壳是否一致（替代旧版在 DOM 桩里跑 app.js 的检查）。
 */
const fs = require('fs');
const path = require('path');
const ROOT = path.resolve(__dirname, '..');
const spa = path.join(ROOT, 'static', 'spa');
const manifestPath = path.join(spa, '.vite', 'manifest.json');
const errors = [];
const fail = (m) => errors.push(m);
if (!fs.existsSync(manifestPath)) {
  console.error('缺少 source/static/spa/.vite/manifest.json，请先在 source/webui 运行 npm run build');
  process.exit(1);
}
let manifest;
try { manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8')); } catch (e) { fail('manifest.json 解析失败: ' + e.message); }
const entry = manifest && manifest['index.html'];
if (!entry || !entry.file) fail('manifest 缺少 index.html 入口');
if (entry) {
  const files = [entry.file, ...(entry.css || [])];
  for (const f of files) {
    const p = path.join(spa, f);
    if (!fs.existsSync(p)) fail('缺少构建产物: ' + f);
    else if (fs.statSync(p).size < 1000) fail('构建产物过小: ' + f);
  }
  const jsPath = path.join(spa, entry.file);
  if (fs.existsSync(jsPath)) {
    const js = fs.readFileSync(jsPath, 'utf8');
    for (const needle of ['番剧检索', '番剧库', '系统日志', 'music/search', '/api/settings']) {
      if (!js.includes(needle)) fail('入口 JS 缺少关键内容: ' + needle);
    }
    if (js.length < 100000) fail('入口 JS 体积异常: ' + js.length);
  }
}
const template = path.join(ROOT, 'templates', 'index.html');
if (!fs.existsSync(template)) fail('缺少 source/templates/index.html');
else {
  const html = fs.readFileSync(template, 'utf8');
  if (!html.includes('id="root"')) fail('模板缺少 #root 挂载点');
  if (!html.includes('spa_js')) fail('模板没有引用 Flask 注入的 spa_js');
  if (/static\/js\/(views|app\/)/.test(html)) fail('模板仍在引用旧版 static/js');
}
const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'webui', 'package.json'), 'utf8'));
if (!pkg.scripts || !pkg.scripts.build || !pkg.scripts.typecheck) fail('webui/package.json 缺少 build/typecheck 脚本');
for (const srcFile of ['src/main.tsx', 'src/mo/MoApp.tsx', 'src/mo/store.tsx', 'src/mo/VideoPlayer.tsx']) {
  if (!fs.existsSync(path.join(ROOT, 'webui', srcFile))) fail('缺少前端源码: ' + srcFile);
}
if (errors.length) {
  console.error('前端构建检查失败:');
  for (const e of errors) console.error('  - ' + e);
  process.exit(1);
}
console.log('前端构建检查通过：' + entry.file + ' (' + fs.statSync(path.join(spa, entry.file)).size + ' bytes), css ' + (entry.css || []).join(', '));
