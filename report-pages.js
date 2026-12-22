/* Lays a finished report out as fixed-size pages, so nothing is cut in half and every page looks intended.
   Runs in the hidden page that becomes the PDF. Returns the number of pages, or 0 if a photo cannot be shown. */
async function layoutReportPages(width, height) {
  const report = document.querySelector('.clhmReport');
  try { await Promise.all([...document.images].map(img => img.decode())); } catch { return 0; }
  fitPhotos(report);
  const blocks = [...report.children];
  report.textContent = '';
  let page;
  const newPage = () => {
    page = document.createElement('div');
    page.className = 'reportPage';
    page.style.cssText = `width:${width}px;height:${height}px;overflow:hidden;position:relative`;
    report.append(page);
  };
  const bottom = el => el.getBoundingClientRect().bottom - page.getBoundingClientRect().top;
  const fits = () => !page.lastElementChild || bottom(page.lastElementChild) <= height;
  const used = () => page.lastElementChild ? bottom(page.lastElementChild) : 0;

  /* Splits a block that is taller than a page at the middle of its longest text. */
  function halve(el) {
    const leaves = root => [...root.querySelectorAll('*')].filter(x => !x.children.length);
    const all = leaves(el), longest = all.reduce((a, b) => b.textContent.length > a.textContent.length ? b : a, all[0]);
    const text = longest?.textContent ?? '';
    if (text.length < 40) return null;
    const space = text.indexOf(' ', text.length / 2), at = space > 0 ? space + 1 : Math.ceil(text.length / 2);
    const first = el.cloneNode(true), rest = el.cloneNode(true), i = all.indexOf(longest);
    leaves(first)[i].textContent = text.slice(0, at);
    leaves(rest)[i].textContent = text.slice(at);
    return [first, rest];
  }
  /* A card is a list of pieces that must each stay whole: a table row, a remark, a video. */
  function pieces(card) {
    const list = [];
    let heading = null;
    for (const el of [...card.children]) {
      if (el.tagName === 'H2') continue;
      if (el.tagName === 'H3') { heading = el; continue; }
      if (el.tagName === 'TABLE' && !el.closest('figure')) {
        const frame = el.cloneNode(true);
        frame.tBodies[0].textContent = '';
        for (const row of [...el.tBodies[0].rows]) { list.push({ row, frame, heading }); heading = null; }
      } else { list.push({ el, heading }); heading = null; }
    }
    return list;
  }
  function splitCard(card) {
    const title = card.querySelector('h2');
    let shell, table, frame, filled;
    const open = continued => {
      shell = card.cloneNode(false);
      if (title) {
        const h2 = title.cloneNode(true);
        if (continued) h2.append(', continued');
        shell.append(h2);
      }
      table = frame = null; filled = false;
      page.append(shell);
    };
    const add = p => {
      const added = [];
      if (p.heading) { shell.append(p.heading); added.push(p.heading); }
      if (p.row) {
        if (frame !== p.frame || p.heading) { frame = p.frame; table = frame.cloneNode(true); shell.append(table); added.push(table); }
        table.tBodies[0].append(p.row); added.push(p.row);
      } else { shell.append(p.el); added.push(p.el); table = frame = null; }
      return () => { added.reverse().forEach(x => x.remove()); };
    };
    open(false);
    let started = false;
    const queue = pieces(card);
    while (queue.length) {
      const piece = queue.shift(), before = [table, frame], undo = add(piece);
      if (fits()) { filled = started = true; continue; }
      undo(); [table, frame] = before;
      const alone = !filled && page.children.length === 1;
      if (alone) {
        const halves = halve(piece.row ?? piece.el);
        if (!halves) { add(piece); filled = started = true; continue; }
        queue.unshift(...halves.map((x, i) => ({ ...piece, heading: i ? null : piece.heading, [piece.row ? 'row' : 'el']: x })));
        continue;
      }
      if (!filled) shell.remove();
      newPage(); open(started); queue.unshift(piece);
    }
  }
  function place(block) {
    if (block.classList.contains('rNext')) {
      if (page.children.length) newPage();
      [...block.children].forEach(place);
      return;
    }
    page.append(block);
    if (fits()) return;
    block.remove();
    const room = height - used();
    if (page.children.length) {
      // Small cards move whole. Longer ones only start here when a useful part of them fits.
      newPage(); page.append(block);
      const whole = fits(); block.remove();
      if (whole && room < height * .3) { page.append(block); return; }
      page.remove(); page = report.lastElementChild;
    }
    if (block.classList.contains('rCard')) { splitCard(block); return; }
    if (page.children.length) { newPage(); place(block); return; }
    const halves = halve(block);
    if (halves) halves.forEach(place); else page.append(block);
  }
  newPage();
  blocks.forEach(place);
  return report.children.length;
}

/* Sizes each photo box to its photo, so the whole picture shows without empty bars beside it. */
function fitPhotos(report) {
  const shape = img => img.naturalWidth / img.naturalHeight || 1;
  const size = (img, width, height) => { img.style.width = width + 'px'; img.style.height = height + 'px'; };
  const within = (img, width, height) => { const h = Math.min(height, width / shape(img)); size(img, h * shape(img), h); };
  for (const img of report.querySelectorAll('.rTop figure img')) {
    const width = img.closest('.rTop').clientWidth;
    within(img, width * .55, 215);
    img.closest('figure').style.width = img.offsetWidth + 2 + 'px';
  }
  for (const img of report.querySelectorAll('.rSolo figure > img, .rMarked > img')) {
    img.style.flex = 'none';
    within(img, img.parentElement.clientWidth * .66, img.closest('.rMarked') ? 330 : 250);
  }
  for (const table of report.querySelectorAll('.rMedia:not(.rSolo):not(.rHero)')) {
    const width = table.clientWidth, gap = 8, body = table.tBodies[0], rows = [...body.rows];
    let run = [];
    const flush = next => {
      for (const line of balance(run.map(f => shape(f.querySelector('img'))), width, gap)) {
        const figures = run.splice(0, line.count), row = document.createElement('tr'), cell = row.insertCell(), box = document.createElement('div');
        cell.colSpan = 2; cell.className = 'rWide'; box.className = 'rRow';
        for (const figure of figures) {
          const img = figure.querySelector('img'), w = line.height * shape(img);
          size(img, w, line.height); figure.style.width = w + 2 + 'px'; box.append(figure);
        }
        cell.append(box); body.insertBefore(row, next);
      }
    };
    for (const row of rows) {
      if (row.querySelector('.rDamage')) { flush(row); continue; }
      run.push(...row.querySelectorAll('figure')); row.remove();
    }
    flush(null);
  }
}
/* Splits photos into full-width lines of about the same height, in their original order. */
function balance(shapes, width, gap, target = 225, tallest = 290) {
  const best = [{ cost: 0, lines: [] }];
  for (let end = 1; end <= shapes.length; end++) {
    for (let start = Math.max(0, end - 5); start < end; start++) {
      const count = end - start, full = (width - gap * (count - 1) - 2 * count) / shapes.slice(start, end).reduce((a, b) => a + b, 0);
      const height = Math.min(full, tallest), cost = best[start].cost + (height - target) ** 2 + (full > tallest ? 1e5 : 0);
      if (!best[end] || cost < best[end].cost) best[end] = { cost, lines: [...best[start].lines, { count, height: Math.floor(height * 10) / 10 }] };
    }
  }
  return best[shapes.length].lines;
}
