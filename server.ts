import express from "express";
import path from "path";
import { createServer as createViteServer } from "vite";

// Keep a persistent single instance of the browser to avoid expensive spawn on each request
let browserInstance: any = null;

async function getBrowser() {
  if (browserInstance && browserInstance.connected) {
    return browserInstance;
  }
  
  if (browserInstance) {
    try {
      await browserInstance.close();
    } catch (e) {
      console.warn("Failed to close old browser instance:", e);
    }
  }

  let puppeteer: any;
  try {
    const pkg = "puppeteer";
    const puppeteerModule = await import(pkg);
    puppeteer = puppeteerModule.default || puppeteerModule;
  } catch (err) {
    try {
      const pkgCore = "puppeteer-core";
      const puppeteerCoreModule = await import(pkgCore);
      puppeteer = puppeteerCoreModule.default || puppeteerCoreModule;
    } catch (e) {
      console.warn("Puppeteer is not installed in this environment");
      throw new Error("Puppeteer is not available");
    }
  }

  browserInstance = await puppeteer.launch({
    args: [
      '--no-sandbox',
      '--disable-setuid-sandbox',
      '--disable-dev-shm-usage',
      '--disable-gpu',
      '--no-zygote',
      '--disable-features=IsolateOrigins,site-per-process',
      '--js-flags="--max-old-space-size=512"'
    ],
    headless: true,
  });
  
  return browserInstance;
}

function parseCliConfig() {
  const args = process.argv.slice(2);
  let port = Number(process.env.DEFAULT_APP_PORT) || 3000;
  let host = "0.0.0.0";

  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === "--port" && args[i + 1]) {
      const parsed = parseInt(args[i + 1], 10);
      if (!isNaN(parsed) && parsed > 0) port = parsed;
      i++;
    } else if (arg.startsWith("--port=")) {
      const parsed = parseInt(arg.slice("--port=".length), 10);
      if (!isNaN(parsed) && parsed > 0) port = parsed;
    } else if (arg === "--host" && args[i + 1]) {
      host = args[i + 1];
      i++;
    } else if (arg.startsWith("--host=")) {
      host = arg.slice("--host=".length);
    }
  }

  return { port, host };
}

async function startServer() {
  const app = express();
  const { port: PORT, host: HOST } = parseCliConfig();

  // Middleware for parsing large HTML payloads
  app.use(express.json({ limit: '50mb' }));

  // Health check routes
  app.get("/api/health", (_req, res) => {
    res.json({ status: "ok" });
  });

  app.get("/healthz", (_req, res) => {
    res.send("ok");
  });

  // Server-side proxy for Quran page text (bypasses browser CORS & network restrictions)
  const quranServerCache = new Map<number, any>();
  app.get("/api/quran-page-text/:page", async (req, res) => {
    const pageNum = parseInt(req.params.page, 10);
    if (isNaN(pageNum) || pageNum < 1 || pageNum > 604) {
      res.status(400).json({ error: "Invalid page number" });
      return;
    }

    if (quranServerCache.has(pageNum)) {
      res.setHeader("Cache-Control", "public, max-age=86400");
      res.json(quranServerCache.get(pageNum));
      return;
    }

    try {
      const upstreamUrl = `https://api.quran.com/api/v4/verses/by_page/${pageNum}?words=true&per_page=50&word_fields=text_uthmani,line_number,position`;
      const response = await fetch(upstreamUrl, {
        headers: { "Accept": "application/json" }
      });

      if (!response.ok) {
        throw new Error(`Upstream returned ${response.status}`);
      }

      const data = await response.json();
      quranServerCache.set(pageNum, data);
      res.setHeader("Cache-Control", "public, max-age=86400");
      res.json(data);
    } catch (err: any) {
      console.error(`Failed to fetch page ${pageNum} from upstream:`, err?.message || err);
      res.status(502).json({ error: "Failed to fetch page text from upstream", details: err?.message });
    }
  });

  // API constraints
  app.post("/api/pdf", async (req, res) => {
    let page: any = null;
    let browser: any = null;
    try {
      const { html, orientation = "landscape" } = req.body;
      
      if (!html) {
        res.status(400).send("محتوى HTML مفقود");
        return;
      }

      try {
        browser = await getBrowser();
      } catch (e: any) {
        console.info("Puppeteer is not available in this server environment. Fallback to client-side PDF generation.");
        res.status(501).json({ error: "Puppeteer is not available", clientFallback: true });
        return;
      }

      console.log("Creating new page...");
      page = await browser.newPage();
      
      console.log("Setting content...");
      // Wait for network idle so Google Fonts finish loading before rendering PDF
      try {
        await page.setContent(html, { waitUntil: "networkidle0" as any, timeout: 12000 });
      } catch (e) {
        console.warn("networkidle0 timeout, falling back to domcontentloaded:", e);
        await page.setContent(html, { waitUntil: "domcontentloaded", timeout: 10000 });
      }
      
      console.log("Evaluating fonts...");
      // Explicitly wait for fonts to load and apply
      try {
        await page.evaluate(async () => {
          if (document.fonts) {
            await Promise.race([
              document.fonts.ready,
              new Promise(resolve => setTimeout(resolve, 3000))
            ]);
          }
        });
      } catch (e) {
        console.warn("Font loading timeout:", e);
      }

      console.log("Generating PDF...");
      await page.emulateMediaType('print');
      const pdfBuffer = await page.pdf({
        format: "A4",
        landscape: orientation === "landscape",
        printBackground: true,
        preferCSSPageSize: true,
        margin: {
          top: "4mm",
          right: "4mm",
          bottom: "4mm",
          left: "4mm",
        },
        timeout: 60000
      });
      console.log("PDF generated successfully.");

      res.setHeader("Content-Type", "application/pdf");
      res.setHeader("Content-Disposition", 'attachment; filename="report.pdf"');
      res.status(200).send(Buffer.from(pdfBuffer));
      
    } catch (error: any) {
      console.error("Error creating PDF:", error);
      res.status(500).send("Internal Server Error: " + error.message);
    } finally {
      if (page) {
        try {
          await page.close();
        } catch (e) {
          console.error("Failed to close page:", e);
        }
      }
    }
  });

  let vite: any = null;
  // Vite middleware for development (start initializing immediately without blocking port bind)
  if (process.env.NODE_ENV !== "production") {
    const vitePromise = createViteServer({
      server: {
        middlewareMode: true,
        hmr: false,
        ws: false,
        allowedHosts: true,
      },
      appType: "spa",
    }).then((instance) => {
      vite = instance;
      return instance;
    });

    vitePromise.catch((err) => {
      console.error("Failed to initialize Vite dev server:", err);
    });

    app.use(async (req, res, next) => {
      try {
        const viteServer = vite || (await vitePromise);
        viteServer.middlewares(req, res, next);
      } catch (err) {
        next(err);
      }
    });
  } else {
    const distPath = path.join(process.cwd(), 'dist');
    app.use(express.static(distPath));
    app.use((req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  const server = app.listen(PORT, HOST, () => {
    console.log(`\n  VITE v6.2.0  ready\n`);
    console.log(`  ➜  Local:   http://localhost:${PORT}/`);
    console.log(`  ➜  Network: http://${HOST}:${PORT}/\n`);
  });

  server.on("error", (err) => {
    console.error("HTTP server error:", err);
    process.exit(1);
  });

  let shuttingDown = false;
  const shutdown = async () => {
    if (shuttingDown) return;
    shuttingDown = true;

    const forceExitTimer = setTimeout(() => process.exit(0), 1500);
    forceExitTimer.unref?.();

    try {
      server.closeAllConnections?.();
      server.close();
      if (vite) await vite.close();
      if (browserInstance) await browserInstance.close();
    } catch (_) {}
    process.exit(0);
  };

  process.on("SIGTERM", shutdown);
  process.on("SIGINT", shutdown);
}

startServer().catch((err) => {
  console.error("Failed to start server:", err);
  process.exit(1);
});
