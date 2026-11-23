// 하이하이 새 도트 그림 → web/public/bird/*.png
// 실행(저장소 루트에서): node web/tools/bird-art/render.cjs   — playwright가 있는 곳에서만(이 저장소 의존성 아님)
const path = require('path');
const fs = require('fs');
const { chromium } = require('playwright');
(async () => {
  const out = path.join(__dirname, '..', '..', 'public', 'bird');
  fs.mkdirSync(out, { recursive: true });
  const b = await chromium.launch();
  const p = await b.newPage();
  await p.goto('file://' + path.join(__dirname, 'sprites.html'));
  await p.waitForFunction(() => document.title === 'done', null, { timeout: 60000 });
  const sprites = await p.evaluate(() => window.SPRITES);
  for (const [name, url] of Object.entries(sprites)) fs.writeFileSync(path.join(out, `${name}.png`), Buffer.from(url.split(',')[1], 'base64'));
  console.log(Object.keys(sprites).length, 'sprites →', out);
  await b.close();
})();
