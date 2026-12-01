const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const http = require('node:http');
const path = require('node:path');
const { chromium, webkit } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');

(async () => {
  const root = path.resolve(__dirname, '../../wwwroot');
  const output = process.env.QA_OUTPUT || path.join(root, '../../lamp-qa');
  await fs.mkdir(output, { recursive: true });
  const server = http.createServer(async (req, res) => {
    try {
      let file = path.resolve(root, '.' + decodeURIComponent(new URL(req.url, 'http://localhost').pathname));
      if (file !== root && !file.startsWith(root + path.sep)) { res.writeHead(403); return res.end(); }
      if ((await fs.stat(file)).isDirectory()) file = path.join(file, 'index.html');
      const data = await fs.readFile(file);
      const types = { '.html': 'text/html', '.js': 'application/javascript', '.css': 'text/css', '.png': 'image/png', '.webp': 'image/webp', '.svg': 'image/svg+xml', '.json': 'application/json' };
      res.writeHead(200, { 'Content-Type': types[path.extname(file)] || 'application/octet-stream' }); res.end(data);
    } catch { res.writeHead(404); res.end(); }
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const origin = process.env.QA_ORIGIN || `http://127.0.0.1:${server.address().port}`;
  try {
    for (const engine of ['chromium', 'webkit']) {
      const browser = await (engine === 'webkit' ? webkit.launch() : chromium.launch({ channel: 'msedge' }));
      try {
        for (const width of [1920, 1440, 390, 320]) {
          const page = await browser.newPage({ viewport: { width, height: 1080 }, reducedMotion: 'reduce', serviceWorkers: 'block' });
          try {
            const errors = []; page.on('pageerror', error => errors.push(error.message));
            await page.addInitScript(() => { if (!localStorage.getItem('nickolasgames-theme')) localStorage.setItem('nickolasgames-theme', 'dark'); });
            await page.goto(origin + '/uk/');
            const hero = page.locator('.hero.holmes-home'), lamp = page.locator('.holmes-lamp');
            await lamp.waitFor();
            await page.locator('.holmes-resting img').evaluate(image => image.decode());
            assert.equal(await lamp.evaluate(node => getComputedStyle(node).overflow), 'visible');
            assert.equal(await page.locator('.holmes-lamp-drop').evaluate(node => getComputedStyle(node).visibility), 'visible');
            assert.equal(await hero.evaluate(node => getComputedStyle(node).overflow), 'hidden');
            assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
            await hero.screenshot({ path: path.join(output, `lamp-fixed-${width}-${engine}.png`) });
            if (width === 1920) {
              await page.screenshot({ path: path.join(output, `lamp-fixed-viewport-${engine}.png`) });
              const bounds = await lamp.boundingBox();
              const fixed = await page.screenshot();
              const old = await page.addStyleTag({ content: '.holmes-lamp{overflow:hidden!important}' });
              const clipped = await page.screenshot(); await old.evaluate(node => node.remove());
              const pixels = await browser.newPage();
              try {
                const jumps = await pixels.evaluate(async ({ images, bounds }) => {
                  const read = async source => {
                    const image = new Image(); image.src = 'data:image/png;base64,' + source; await image.decode();
                    const canvas = document.createElement('canvas'); canvas.width = image.width; canvas.height = image.height;
                    const context = canvas.getContext('2d'); context.drawImage(image, 0, 0); return context.getImageData(0, 0, canvas.width, canvas.height);
                  };
                  const [before, after] = await Promise.all(images.map(read));
                  let strongest = { before: 0, after: 0 };
                  for (const x of [Math.round(bounds.x), Math.round(bounds.x + bounds.width)]) {
                    for (let y = Math.ceil(bounds.y + bounds.height * .6); y < Math.min(before.height, bounds.y + bounds.height - 4); y++) {
                      const jump = data => [0, 1, 2].reduce((sum, channel) => sum + Math.abs(data.data[(y * data.width + x - 2) * 4 + channel] - data.data[(y * data.width + x + 2) * 4 + channel]), 0);
                      const a = jump(before), b = jump(after);
                      if (a - b > strongest.before - strongest.after) strongest = { before: a, after: b };
                    }
                  }
                  return strongest;
                }, { images: [clipped.toString('base64'), fixed.toString('base64')], bounds });
                assert(jumps.before >= 15 && jumps.after < jumps.before / 2, JSON.stringify(jumps));
                console.log(`${engine}: clipping seam RGB jump ${jumps.before} -> ${jumps.after}`);
              } finally { await pixels.close(); }
            }
            await page.evaluate(() => { localStorage.setItem('nickolasgames-theme', 'light'); });
            await page.reload(); await lamp.waitFor();
            assert.equal(await page.locator('.holmes-lamp-drop').evaluate(node => getComputedStyle(node).visibility), 'hidden');
            assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
            assert.deepEqual(errors, []);
          } finally { await page.close(); }
        }
        console.log(`${engine}: PASS dark/light hero, 320/390/1440/1920px, diffused beam, lamp and image rendering`);
      } finally { await browser.close(); }
    }
  } finally { await new Promise(resolve => server.close(resolve)); }
})().catch(error => { console.error(error); process.exitCode = 1; });
