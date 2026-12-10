// Crea «Manuale di Provinia.pdf» da manuale.html (A4, numeri di pagina in basso).
// Uso, dalla cartella fotocatalogo:   node manuale/crea_pdf.js
// Serve Playwright con Chromium (npm install playwright && npx playwright install chromium).
const path = require("path");
const fs = require("fs");
const {chromium} = require("playwright");

(async () => {
  const dir = __dirname;
  const ver = fs.readFileSync(path.join(dir, "..", "VERSIONE"), "utf8").trim();
  const mesi = ["gennaio", "febbraio", "marzo", "aprile", "maggio", "giugno", "luglio", "agosto",
    "settembre", "ottobre", "novembre", "dicembre"];
  const oggi = new Date();
  const data = `${mesi[oggi.getMonth()]} ${oggi.getFullYear()}`;
  const url = "file://" + path.join(dir, "manuale.html") + `?v=${encodeURIComponent(ver)}&d=${encodeURIComponent(data)}`;
  const out = path.join(dir, "..", "Manuale di Provinia.pdf");

  const browser = await chromium.launch();
  const page = await browser.newPage();
  await page.goto(url, {waitUntil: "load"});
  await page.evaluate(() => document.fonts.ready);
  // copertina senza piè di pagina, il resto con il numero di pagina; poi un solo file
  const tmp = fs.mkdtempSync(path.join(require("os").tmpdir(), "manuale-"));
  const cover = path.join(tmp, "copertina.pdf"), body = path.join(tmp, "pagine.pdf");
  await page.pdf({path: cover, format: "A4", printBackground: true, preferCSSPageSize: true, pageRanges: "1"});
  await page.pdf({
    path: body, pageRanges: "2-", format: "A4", printBackground: true, preferCSSPageSize: true,
    displayHeaderFooter: true,
    headerTemplate: "<span></span>",
    footerTemplate: `<div style="width:100%;font-family:Inter,sans-serif;font-size:7.5pt;color:#8e8e93;
      padding:0 18mm;display:flex;justify-content:space-between">
      <span>Provinia ${ver} · Manuale d'uso</span><span class="pageNumber"></span></div>`,
  });
  await browser.close();
  const {execFileSync} = require("child_process");
  const merge = [["pdfunite", [cover, body, out]],
    ["python3", ["-c", "import sys,pypdf;w=pypdf.PdfWriter();[w.append(f) for f in sys.argv[1:-1]];w.write(sys.argv[-1])", cover, body, out]]];
  let ok = false;
  for (const [cmd, args] of merge) { try { execFileSync(cmd, args, {stdio: "ignore"}); ok = true; break; } catch {} }
  if (!ok) { fs.copyFileSync(body, out); console.log("(senza copertina: manca pdfunite o pypdf per unire i file)"); }
  fs.rmSync(tmp, {recursive: true, force: true});
  console.log("Creato:", out);
})();
