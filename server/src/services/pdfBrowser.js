import puppeteer from 'puppeteer-core';

// On a small Render instance, launching multiple copies of Chromium can use
// the entire print timeout. Only the browser process is shared between jobs.
let browser;
let queue = Promise.resolve();

function enqueue(task) {
  const result = queue.then(task);
  queue = result.catch(() => {});
  return result;
}

async function getBrowser(executablePath) {
  if (browser?.connected) return browser;
  browser = await puppeteer.launch({
    executablePath,
    headless: true,
    pipe: true,
    timeout: 90000,
    protocolTimeout: 60000,
    args: [
      '--disable-dev-shm-usage', '--disable-gpu', '--disable-extensions',
      ...(process.getuid?.() === 0 ? ['--no-sandbox'] : []),
    ],
  });
  return browser;
}

async function closeBrowser() {
  const previous = browser;
  browser = undefined;
  if (previous?.connected) await previous.close().catch(() => previous.process()?.kill());
}

export function warmPdfBrowser() {
  if (!process.env.RENDER || !process.env.CHROME_BIN) return;
  return enqueue(async () => {
    await getBrowser(process.env.CHROME_BIN);
    console.info('[PDF] Chromium ready');
  });
}

export function stopPdfBrowser() {
  return enqueue(closeBrowser);
}

export function convertHtmlToPdfWithBrowser(executablePath, html) {
  return enqueue(async () => {
    for (let attempt = 1; attempt <= 2; attempt++) {
      const start = Date.now();
      let stage = 'launch';
      try {
        const instance = await getBrowser(executablePath);
        stage = 'create page';
        const context = await instance.createBrowserContext();
        try {
          const page = await context.newPage();
          await page.setJavaScriptEnabled(false);
          await page.setOfflineMode(true);
          stage = 'load template';
          await page.setContent(html, { waitUntil: 'load', timeout: 45000 });
          stage = 'print';
          const bytes = Buffer.from(await page.pdf({
            format: 'A4', preferCSSPageSize: true, printBackground: true,
            displayHeaderFooter: false, timeout: 60000,
          }));
          if (!bytes.subarray(0, 5).equals(Buffer.from('%PDF-')) ||
              !bytes.subarray(-64).includes('%%EOF')) throw new Error('Incomplete PDF');
          console.info(`[PDF] Printed ${bytes.length} bytes in ${Date.now() - start}ms`);
          return bytes;
        } finally {
          await context.close();
        }
      } catch (error) {
        console.warn(`[PDF] Attempt ${attempt} failed during ${stage} after ${Date.now() - start}ms: ${error.name} ${error.code || ''}`);
        await closeBrowser();
        if (attempt === 2) throw error;
      } finally {
        // One-shot local scripts should exit as soon as printing completes.
        if (!process.env.RENDER) await closeBrowser();
      }
    }
  });
}
