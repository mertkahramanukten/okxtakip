// BM-052: Privacy-first Portfolio Screenshot (browser OCR) & Text/CSV Importer.
// Images never leave the user's browser; Tesseract.js loads lazily only on OCR.
window.PortfolioImporter = (() => {
  const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  const BIST_COMMON = new Set([
    'THYAO','ASELS','TUPRS','GARAN','AKBNK','ISCTR','YKBNK','KCHOL','SAHOL','SISE',
    'BIMAS','EREGL','FROTO','TOASO','TCELL','TTKOM','PGSUS','TAVHL','MGROS','SASA',
    'HEKTS','ENKAI','PETKM','ARCLK','VESTL','KOZAL','KOZAA','EKGYO','DOAS','AEFES',
    'CCOLA','ULKER','ASTOR','KONTR','EUPWR','GESAN','ALARK','OYAKC','CIMSA','ODAS',
    'ZOREN','AKSEN','ENJSA','TTRAK','OTKAR','GUBRF','BRSAN','MIATK','REEDR','DOHOL'
  ]);
  const CRYPTO_COMMON = new Set([
    'BTC','ETH','SOL','XRP','BNB','SUI','DOGE','LINK','AVAX','ADA','TON','PEPE',
    'LTC','DOT','TRX','UNI','AAVE','NEAR','ARB','OP','APT','INJ','RENDER','SHIB','WIF','BONK'
  ]);
  const STOP_WORDS = new Set([
    'USD','TRY','EUR','GBP','TL','USDT','USDC','ADET','LOT','QTY','COST','PRICE','FIYAT',
    'MALIYET','DEGER','VALUE','TOTAL','TOPLAM','KAR','ZARAR','PNL','PORTFOY','HISSE',
    'KRIPTO','ETF','BIST','MIDAS','OKX','BINANCE','BUY','SELL','ALIS','SATIS','ORAN',
    'PAY','GUN','AY','YIL','NET','AVG','ORT','SPOT','CASH','NAKIT','BALANCE','BAKIYE'
  ]);

  function parseNumber(raw) {
    if (!raw) return null;
    let s = String(raw).trim().replace(/[$₺€£\s]/g, '').replace(/(?:TRY|TL|USD|USDT)$/i, '');
    if (!s || /%$/.test(s)) return null;
    const hasComma = s.includes(','), hasDot = s.includes('.');
    if (hasComma && hasDot) {
      // Determine decimal separator by which appears last
      if (s.lastIndexOf(',') > s.lastIndexOf('.')) {
        s = s.replace(/\./g, '').replace(',', '.');
      } else {
        s = s.replace(/,/g, '');
      }
    } else if (hasComma) {
      // If exactly 3 digits after comma and >= 1 digit before, treat as thousands unless < 1000 decimal
      const parts = s.split(',');
      if (parts.length === 2 && parts[1].length !== 3) s = parts[0] + '.' + parts[1];
      else if (parts.length === 2 && parts[0].length <= 2) s = parts[0] + '.' + parts[1];
      else s = s.replace(/,/g, '');
    }
    const n = Number(s);
    return Number.isFinite(n) && n >= 0 ? n : null;
  }

  function normalizeSymbol(raw, hintMarket = 'auto') {
    let s = String(raw || '').trim().toUpperCase().replace(/[^A-Z0-9.\-]/g, '');
    if (!s || STOP_WORDS.has(s)) return '';
    if (s.endsWith('/USDT')) s = s.replace('/USDT', '-USDT');
    if (s.endsWith('USDT') && s.length > 4 && !s.includes('-')) {
      const base = s.slice(0, -4);
      if (CRYPTO_COMMON.has(base) || hintMarket === 'crypto') return base + '-USDT';
    }
    if (s.includes('-USDT') || s.endsWith('.IS')) return s;
    if (hintMarket === 'bist' && /^[A-Z]{4,5}$/.test(s)) return s + '.IS';
    if (hintMarket === 'crypto' && /^[A-Z]{2,8}$/.test(s)) return s + '-USDT';
    if (BIST_COMMON.has(s)) return s + '.IS';
    if (CRYPTO_COMMON.has(s)) return s + '-USDT';
    if (/^[A-Z]{1,6}(?:\.[A-Z])?$/.test(s)) return s;
    return '';
  }

  function parsePortfolioText(text, hintMarket = 'auto') {
    const lines = String(text || '').replace(/\r/g, '\n').split('\n').map(l => l.trim()).filter(Boolean);
    const found = new Map();
    const numRe = /(?<![A-Z0-9])[$₺€]?\d[\d.,]*(?:\s*(?:%|TL|TRY|USD|USDT))?/gi;
    const symRe = /\b([A-Z]{2,6}\.IS|[A-Z]{2,8}[-/]USDT|[A-Z]{1,5}(?:\.[A-Z])?)\b/g;

    for (let idx = 0; idx < lines.length; idx++) {
      const line = lines[idx];
      // Skip header lines
      if (/^(sembol|symbol|varlık|hisse|ticker)\b/i.test(line) && /(adet|qty|maliyet|cost|fiyat)/i.test(line)) continue;

      // Support clean CSV/TSV first: SYMBOL, QTY, COST, NOTE
      const csvParts = line.split(/[;\t,]+/).map(x => x.trim()).filter(Boolean);
      if (csvParts.length >= 2 && csvParts.length <= 5 && /^[A-Za-z0-9.\-/]{1,16}$/.test(csvParts[0])) {
        const sym = normalizeSymbol(csvParts[0], hintMarket);
        const q = parseNumber(csvParts[1]);
        const c = csvParts[2] != null ? parseNumber(csvParts[2]) : 0;
        if (sym && q != null && q > 0) {
          found.set(sym, { symbol: sym, qty: q, avg_cost: c ?? 0, note: csvParts[3] || 'İçe aktarıldı', checked: true });
          continue;
        }
      }

      // Free-form / OCR line parsing
      const upper = line.toUpperCase();
      let sym = '';
      for (const m of upper.matchAll(symRe)) {
        const cand = normalizeSymbol(m[1], hintMarket);
        if (cand) { sym = cand; break; }
      }
      if (!sym) continue;

      // Collect non-percentage positive numbers on this line (and optionally next line if OCR split row)
      let numStrs = [...line.matchAll(numRe)].map(m => m[0]).filter(x => !x.includes('%'));
      if (!numStrs.length && idx + 1 < lines.length) {
        const nextHasSym = [...lines[idx + 1].toUpperCase().matchAll(symRe)].some(m => normalizeSymbol(m[1], hintMarket));
        if (!nextHasSym) {
          numStrs = [...lines[idx + 1].matchAll(numRe)].map(m => m[0]).filter(x => !x.includes('%'));
        }
      }
      const nums = numStrs.map(parseNumber).filter(n => n != null && n > 0);
      let qty = 0, avg_cost = 0;
      if (nums.length >= 2) {
        // Heuristic: if first number has currency symbol ($/₺), it's likely price/value and second is qty, else qty then cost
        if (/^[$₺€]/.test(numStrs[0].trim()) && !/^[$₺€]/.test(numStrs[1].trim())) {
          avg_cost = nums[0]; qty = nums[1];
        } else {
          qty = nums[0]; avg_cost = nums[1];
        }
      } else if (nums.length === 1) {
        qty = nums[0];
      }
      if (!found.has(sym) || (qty > 0 && found.get(sym).qty === 0)) {
        found.set(sym, { symbol: sym, qty, avg_cost, note: 'Ekran görüntüsü / içe aktarım', checked: true });
      }
    }
    return [...found.values()];
  }

  // Preprocess screenshot on an offscreen canvas: upscale & invert dark-mode screenshots for much higher OCR accuracy.
  async function preprocessImage(file) {
    const url = URL.createObjectURL(file);
    try {
      const img = await new Promise((resolve, reject) => {
        const im = new Image();
        im.onload = () => resolve(im);
        im.onerror = () => reject(new Error('Görsel okunamadı'));
        im.src = url;
      });
      const scale = img.width < 1100 ? Math.min(2, 1400 / Math.max(img.width, 1)) : 1;
      const w = Math.round(img.width * scale), h = Math.round(img.height * scale);
      const canvas = document.createElement('canvas');
      canvas.width = w; canvas.height = h;
      const ctx = canvas.getContext('2d');
      ctx.drawImage(img, 0, 0, w, h);
      const imgData = ctx.getImageData(0, 0, w, h);
      const d = imgData.data;
      let sumLum = 0;
      for (let i = 0; i < d.length; i += 16) {
        sumLum += 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
      }
      const avgLum = sumLum / (d.length / 16);
      const isDark = avgLum < 115;
      for (let i = 0; i < d.length; i += 4) {
        let g = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
        if (isDark) g = 255 - g;
        // Boost contrast slightly for crisp glyph edges
        g = Math.max(0, Math.min(255, (g - 128) * 1.35 + 128));
        d[i] = d[i + 1] = d[i + 2] = g;
      }
      ctx.putImageData(imgData, 0, 0);
      return canvas;
    } finally {
      URL.revokeObjectURL(url);
    }
  }

  let tesseractPromise = null;
  function loadTesseract() {
    if (window.Tesseract) return Promise.resolve(window.Tesseract);
    if (tesseractPromise) return tesseractPromise;
    tesseractPromise = new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = 'https://cdn.jsdelivr.net/npm/tesseract.js@5/dist/tesseract.min.js';
      s.async = true;
      s.onload = () => window.Tesseract ? resolve(window.Tesseract) : reject(new Error('OCR kütüphanesi başlatılamadı'));
      s.onerror = () => { tesseractPromise = null; reject(new Error('OCR kütüphanesi indirilemedi (internet bağlantını kontrol et)')); };
      document.head.appendChild(s);
    });
    return tesseractPromise;
  }

  let pdfjsPromise = null;
  function loadPdfJs() {
    if (window.pdfjsLib) return Promise.resolve(window.pdfjsLib);
    if (pdfjsPromise) return pdfjsPromise;
    pdfjsPromise = new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.min.js';
      s.async = true;
      s.onload = () => {
        if (!window.pdfjsLib) return reject(new Error('PDF okuyucu başlatılamadı'));
        window.pdfjsLib.GlobalWorkerOptions.workerSrc = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js';
        resolve(window.pdfjsLib);
      };
      s.onerror = () => { pdfjsPromise = null; reject(new Error('PDF kütüphanesi yüklenemedi (internet bağlantını kontrol et)')); };
      document.head.appendChild(s);
    });
    return pdfjsPromise;
  }

  async function extractPdfText(file) {
    const pdfjs = await loadPdfJs();
    const buf = await file.arrayBuffer();
    const doc = await pdfjs.getDocument({ data: buf }).promise;
    const maxPages = Math.min(doc.numPages, 15);
    const outLines = [];
    for (let p = 1; p <= maxPages; p++) {
      const page = await doc.getPage(p);
      const content = await page.getTextContent();
      const byRow = [];
      for (const it of content.items || []) {
        const str = String(it.str || '').trim();
        if (!str) continue;
        const y = Math.round((it.transform?.[5] || 0) / 4) * 4;
        const x = it.transform?.[4] || 0;
        let row = byRow.find(r => Math.abs(r.y - y) <= 4);
        if (!row) { row = { y, items: [] }; byRow.push(row); }
        row.items.push({ x, str });
      }
      byRow.sort((a, b) => b.y - a.y);
      for (const r of byRow) {
        r.items.sort((a, b) => a.x - b.x);
        outLines.push(r.items.map(i => i.str).join(' '));
      }
    }
    return outLines.join('\n');
  }

  let host = null;
  let dialog = null;
  let rows = [];
  let selectedFile = null;
  let selectedPdf = null;
  let previewUrl = null;

  const el = id => document.getElementById(id);

  function renderRows() {
    const body = el('impRows');
    const act = el('impCommitWrap');
    if (!body) return;
    if (!rows.length) {
      body.innerHTML = '<tr><td colspan="6" class="mute" style="text-align:center;padding:14px">Henüz satır yok. Ekran görüntüsü okutabilir, PDF ekstre yükleyebilir, metin yapıştırabilir veya manuel satır ekleyebilirsin.</td></tr>';
      if (act) act.hidden = true;
      return;
    }
    if (act) act.hidden = false;
    body.innerHTML = rows.map((r, i) => `<tr data-i="${i}">
      <td><input type="checkbox" data-f="checked" ${r.checked ? 'checked' : ''} aria-label="${esc(r.symbol)} seç"></td>
      <td><input type="text" data-f="symbol" value="${esc(r.symbol)}" maxlength="20" autocapitalize="characters" spellcheck="false" aria-label="Sembol"></td>
      <td><input type="number" data-f="qty" value="${r.qty}" min="0" step="any" inputmode="decimal" aria-label="Adet"></td>
      <td><input type="number" data-f="avg_cost" value="${r.avg_cost}" min="0" step="any" inputmode="decimal" aria-label="Ort. maliyet"></td>
      <td><input type="text" data-f="note" value="${esc(r.note || '')}" maxlength="120" aria-label="Not"></td>
      <td><button type="button" class="tk-del" data-impdel="${i}" aria-label="Satırı sil">×</button></td>
    </tr>`).join('');
  }

  function setFile(file) {
    if (!file || !file.type.startsWith('image/')) return;
    selectedFile = file;
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    previewUrl = URL.createObjectURL(file);
    const img = el('impPreview');
    if (img) { img.src = previewUrl; img.hidden = false; }
    el('impOcrBtn').disabled = false;
    el('impStatus').textContent = `Görsel hazır: ${file.name || 'Panodan yapıştırıldı'} (${Math.round(file.size / 1024)} KB). "Ekran Görüntüsünü Oku" butonuna bas.`;
  }

  function setPdfFile(file) {
    if (!file || (!file.type.includes('pdf') && !file.name.toLowerCase().endsWith('.pdf'))) return;
    selectedPdf = file;
    if (el('impPdfName')) el('impPdfName').textContent = `Seçilen PDF: ${file.name} (${Math.round(file.size / 1024)} KB)`;
    if (el('impPdfBtn')) el('impPdfBtn').disabled = false;
    el('impStatus').textContent = `PDF hazır: ${file.name}. "PDF Ekstreyi Oku" butonuna bas (dosya cihazından çıkmaz).`;
  }

  async function runPdfParse() {
    if (!selectedPdf) return;
    const status = el('impStatus');
    const btn = el('impPdfBtn');
    btn.disabled = true;
    status.textContent = 'PDF ekstre tarayıcı içinde okunuyor (sunucuya gönderilmez)…';
    try {
      const text = await extractPdfText(selectedPdf);
      el('impRawText').value = text;
      el('impRawWrap').hidden = false;
      const hint = el('impMarketHint').value;
      const parsed = parsePortfolioText(text, hint);
      rows = parsed.map(r => ({ ...r, note: 'PDF ekstre' }));
      renderRows();
      status.textContent = rows.length
        ? `PDF içinden ${rows.length} varlık ayrıştırıldı. Aşağıdan kontrol edip aktarabilirsin.`
        : 'PDF metni okundu ama standart satır bulunamadı. Ham metni kontrol edip "Metni Yeniden Ayrıştır" diyebilirsin.';
    } catch (err) {
      status.textContent = 'PDF okunamadı: ' + (err?.message || err);
    } finally {
      btn.disabled = !selectedPdf;
    }
  }

  async function runOcr() {
    if (!selectedFile) return;
    const status = el('impStatus');
    const prog = el('impProg');
    const btn = el('impOcrBtn');
    btn.disabled = true;
    prog.hidden = false;
    prog.value = 0.08;
    status.textContent = 'Görsel iyileştiriliyor ve tarayıcı içi OCR yükleniyor (resim cihazından çıkmaz)…';
    try {
      const [canvas, Tess] = await Promise.all([preprocessImage(selectedFile), loadTesseract()]);
      status.textContent = 'Metin okunuyor…';
      const result = await Tess.recognize(canvas, 'eng+tur', {
        logger: m => {
          if (m && typeof m.progress === 'number') {
            prog.value = Math.max(0.1, m.progress);
            if (m.status) status.textContent = `OCR: ${m.status} (%${Math.round(m.progress * 100)})`;
          }
        }
      });
      const text = result?.data?.text || '';
      el('impRawText').value = text;
      el('impRawWrap').hidden = false;
      const hint = el('impMarketHint').value;
      const parsed = parsePortfolioText(text, hint);
      rows = parsed;
      renderRows();
      status.textContent = parsed.length
        ? `${parsed.length} varlık tespit edildi. Aşağıdaki tablodan kontrol edip gerekirse düzelterek aktarabilirsin.`
        : 'Otomatik satır bulunamadı. Ham OCR metnini düzenleyip "Metni Ayrıştır" diyebilir veya manuel satır ekleyebilirsin.';
    } catch (err) {
      status.textContent = 'OCR tamamlanamadı: ' + (err?.message || err);
    } finally {
      prog.hidden = true;
      btn.disabled = !selectedFile;
    }
  }

  async function commitImport() {
    const status = el('impStatus');
    const selected = rows.filter(r => r.checked && r.symbol.trim());
    if (!selected.length) { status.textContent = 'Aktarmak için en az 1 geçerli satır seç.'; return; }
    const mergeMode = el('impMergeMode').value; // 'replace' | 'add'
    const btn = el('impCommitBtn');
    btn.disabled = true;
    status.textContent = `${selected.length} varlık portföyüne kaydediliyor…`;
    try {
      const existingMap = new Map((host.getWatchItems() || []).map(x => [x.symbol, x]));
      let okCount = 0;
      for (const r of selected) {
        const sym = r.symbol.trim().toUpperCase();
        let qty = Math.max(0, Number(r.qty) || 0);
        let cost = Math.max(0, Number(r.avg_cost) || 0);
        if (mergeMode === 'add' && existingMap.has(sym)) {
          const ex = existingMap.get(sym);
          const oldQ = Number(ex.qty) || 0, oldC = Number(ex.avg_cost) || 0;
          const totalQ = oldQ + qty;
          if (totalQ > 0) {
            cost = ((oldQ * oldC) + (qty * cost)) / totalQ;
            qty = totalQ;
          }
        }
        await host.upsertWatchItem({ symbol: sym, qty, avg_cost: cost, note: r.note || 'İçe aktarıldı' });
        okCount++;
      }
      await host.reloadWatchlist();
      status.textContent = `✓ ${okCount} varlık Takip portföyüne aktarıldı ve canlı fiyatlar güncellendi.`;
      setTimeout(() => { if (dialog?.open) dialog.close('imported'); }, 900);
    } catch (err) {
      status.textContent = 'Aktarım hatası: ' + (err?.message || err);
    } finally {
      btn.disabled = false;
    }
  }

  function mount(api) {
    host = api;
    dialog = el('impDialog');
    if (!dialog) return;

    // Progressive light-dismiss fallback when dialog.closedBy is unsupported (Safari)
    if (!('closedBy' in HTMLDialogElement.prototype)) {
      const outside = e => {
        const r = dialog.getBoundingClientRect();
        return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
      };
      let pressedOut = false;
      dialog.addEventListener('pointerdown', e => { pressedOut = outside(e); });
      dialog.addEventListener('pointerup', e => { if (pressedOut && outside(e)) dialog.close(); });
    }
    dialog.addEventListener('close', () => { dialog.returnValue = ''; });

    // Mode tabs inside modal (Screenshot OCR vs PDF Statement vs Text/CSV Paste)
    const tabs = dialog.querySelectorAll('[data-impmode]');
    tabs.forEach(btn => btn.addEventListener('click', () => {
      const m = btn.dataset.impmode;
      tabs.forEach(b => b.setAttribute('aria-pressed', String(b === btn)));
      el('impPaneShot').hidden = m !== 'shot';
      if (el('impPanePdf')) el('impPanePdf').hidden = m !== 'pdf';
      el('impPaneText').hidden = m !== 'text';
    }));

    // File input, drag-drop, and clipboard Ctrl+V paste
    const drop = el('impDrop');
    const fileInput = el('impFile');
    fileInput.addEventListener('change', () => { if (fileInput.files?.[0]) setFile(fileInput.files[0]); });
    drop.addEventListener('dragover', e => { e.preventDefault(); drop.classList.add('is-over'); });
    drop.addEventListener('dragleave', () => drop.classList.remove('is-over'));
    drop.addEventListener('drop', e => {
      e.preventDefault(); drop.classList.remove('is-over');
      const f = e.dataTransfer?.files?.[0];
      if (f) setFile(f);
    });
    const pdfInput = el('impPdfFile');
    const pdfDrop = el('impPdfDrop');
    if (pdfInput) pdfInput.addEventListener('change', () => { if (pdfInput.files?.[0]) setPdfFile(pdfInput.files[0]); });
    if (pdfDrop) {
      pdfDrop.addEventListener('dragover', e => { e.preventDefault(); pdfDrop.classList.add('is-over'); });
      pdfDrop.addEventListener('dragleave', () => pdfDrop.classList.remove('is-over'));
      pdfDrop.addEventListener('drop', e => {
        e.preventDefault(); pdfDrop.classList.remove('is-over');
        const f = e.dataTransfer?.files?.[0];
        if (f) setPdfFile(f);
      });
    }
    el('impPdfBtn')?.addEventListener('click', runPdfParse);
    window.addEventListener('paste', e => {
      if (!dialog.open) return;
      const items = e.clipboardData?.items || [];
      for (const it of items) {
        if (it.type && it.type.startsWith('image/')) {
          const f = it.getAsFile();
          if (f) { setFile(f); e.preventDefault(); break; }
        }
      }
    });

    el('impOcrBtn').addEventListener('click', runOcr);
    el('impParseTextBtn').addEventListener('click', () => {
      const txt = el('impPasteBox').value;
      const hint = el('impMarketHint').value;
      rows = parsePortfolioText(txt, hint);
      renderRows();
      el('impStatus').textContent = rows.length
        ? `${rows.length} varlık ayrıştırıldı. Kontrol edip "Seçilenleri Portföye Aktar" butonuna bas.`
        : 'Geçerli satır bulunamadı. Örnek biçim: AAPL 10 185.50 veya THYAO 200 295,40';
    });
    el('impReparseRawBtn').addEventListener('click', () => {
      rows = parsePortfolioText(el('impRawText').value, el('impMarketHint').value);
      renderRows();
      el('impStatus').textContent = `${rows.length} satır yeniden ayrıştırıldı.`;
    });
    el('impAddRowBtn').addEventListener('click', () => {
      rows.push({ symbol: '', qty: 1, avg_cost: 0, note: 'Manuel eklendi', checked: true });
      renderRows();
    });
    el('impRows').addEventListener('input', e => {
      const tr = e.target.closest('tr[data-i]');
      if (!tr) return;
      const i = Number(tr.dataset.i);
      const f = e.target.dataset.f;
      if (!rows[i] || !f) return;
      if (f === 'checked') rows[i].checked = e.target.checked;
      else if (f === 'qty' || f === 'avg_cost') rows[i][f] = Number(e.target.value) || 0;
      else if (f === 'symbol') rows[i].symbol = e.target.value.toUpperCase();
      else rows[i][f] = e.target.value;
    });
    el('impRows').addEventListener('click', e => {
      const b = e.target.closest('[data-impdel]');
      if (!b) return;
      rows.splice(Number(b.dataset.impdel), 1);
      renderRows();
    });
    el('impCommitBtn').addEventListener('click', commitImport);
    renderRows();
  }

  function open() {
    if (!dialog) return;
    if (!dialog.open) dialog.showModal();
  }

  function clear() {
    rows = [];
    selectedFile = null;
    selectedPdf = null;
    if (previewUrl) { URL.revokeObjectURL(previewUrl); previewUrl = null; }
    if (el('impPreview')) { el('impPreview').hidden = true; el('impPreview').removeAttribute('src'); }
    if (el('impPdfName')) el('impPdfName').textContent = '';
    if (el('impPdfBtn')) el('impPdfBtn').disabled = true;
    if (el('impPasteBox')) el('impPasteBox').value = '';
    if (el('impRawText')) el('impRawText').value = '';
    if (el('impRawWrap')) el('impRawWrap').hidden = true;
    if (el('impStatus')) el('impStatus').textContent = 'Ekran görüntüsü yükle, PDF ekstre seç, Ctrl+V ile yapıştır veya metin/CSV yapıştır.';
    if (el('impOcrBtn')) el('impOcrBtn').disabled = true;
    if (dialog?.open) dialog.close();
    renderRows();
  }

  return { mount, open, clear, parsePortfolioText, parseNumber, normalizeSymbol };
})();
