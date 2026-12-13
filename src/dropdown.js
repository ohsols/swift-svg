// Custom dropdowns: every <select> on the page gets a styled button and menu in swift's glass look.
// The real <select> stays in the page (hidden) and is kept in step, so existing code that reads
// .value or listens for "change" keeps working.

(() => {
  let openDd = null;
  // While open, the menu floats on <body> so a small box or a scrolling/clipping window (like Edit channel)
  // can't squeeze it: it's as wide as its longest option and stays on screen. It goes back in place on close.
  const close = () => { if (!openDd) return; openDd.menu.hidden = true; openDd.menu.classList.remove('dd-float'); openDd.menu.removeAttribute('style'); openDd.wrap.append(openDd.menu); openDd.btn.setAttribute('aria-expanded', 'false'); openDd.wrap.classList.remove('open'); openDd = null; };
  document.addEventListener('pointerdown', (e) => { if (openDd && !openDd.wrap.contains(e.target) && !openDd.menu.contains(e.target)) close(); }, true);
  document.addEventListener('scroll', (e) => { if (openDd && !openDd.menu.contains(e.target)) close(); }, true);   // the box moved: don't leave the menu floating
  addEventListener('resize', close); addEventListener('blur', close);

  function enhance(sel) {
    if (sel.dataset.dd || sel.multiple || sel.size > 1) return;
    sel.dataset.dd = '1';
    const wrap = document.createElement('div'); wrap.className = 'dd';
    const btn = document.createElement('button'); btn.type = 'button'; btn.className = 'dd-btn';
    btn.setAttribute('aria-haspopup', 'listbox'); btn.setAttribute('aria-expanded', 'false');
    const lbl = sel.getAttribute('aria-label') || (sel.id && document.querySelector(`label[for="${sel.id}"]`)?.textContent);
    if (lbl) btn.setAttribute('aria-label', lbl);
    const txt = document.createElement('span'); txt.className = 'dd-txt';
    const car = document.createElementNS('http://www.w3.org/2000/svg', 'svg'); car.setAttribute('viewBox', '0 0 24 24'); car.setAttribute('class', 'dd-car'); car.setAttribute('aria-hidden', 'true');
    car.innerHTML = '<path d="m6 9 6 6 6-6" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>';
    btn.append(txt, car);
    const menu = document.createElement('div'); menu.className = 'dd-menu'; menu.setAttribute('role', 'listbox'); menu.hidden = true;
    sel.parentNode.insertBefore(wrap, sel); wrap.append(sel, btn, menu);
    sel.classList.add('dd-native'); sel.tabIndex = -1; sel.setAttribute('aria-hidden', 'true');

    const sync = () => { const o = sel.options[sel.selectedIndex]; txt.textContent = o ? o.textContent : ''; btn.disabled = sel.disabled; };
    const build = () => {
      menu.replaceChildren();
      [...sel.options].forEach((o, i) => {
        if (o.hidden) return;
        const it = document.createElement('div'); it.className = 'dd-opt'; it.setAttribute('role', 'option'); it.tabIndex = -1;
        it.textContent = o.textContent; it.dataset.i = i;
        if (i === sel.selectedIndex) { it.classList.add('on'); it.setAttribute('aria-selected', 'true'); }
        if (o.disabled) it.setAttribute('aria-disabled', 'true');
        it.addEventListener('click', () => pick(i));
        menu.append(it);
      });
    };
    const pick = (i) => {
      if (sel.options[i]?.disabled) return;
      if (sel.selectedIndex !== i) { sel.selectedIndex = i; sel.dispatchEvent(new Event('input', { bubbles: true })); sel.dispatchEvent(new Event('change', { bubbles: true })); }
      sync(); close(); btn.focus();
    };
    const open = () => {
      if (btn.disabled) return; close(); build();
      btn.setAttribute('aria-expanded', 'true'); wrap.classList.add('open');
      const r = btn.getBoundingClientRect();
      menu.classList.add('dd-float'); menu.style.minWidth = r.width + 'px'; menu.style.maxWidth = (innerWidth - 16) + 'px';
      document.body.append(menu); menu.hidden = false;
      // open upwards if there isn't room below
      const below = innerHeight - r.bottom - 12, above = r.top - 12, up = below < Math.min(menu.scrollHeight, 280) && above > below;
      wrap.classList.toggle('up', up);
      menu.style.maxHeight = Math.max(120, Math.min(280, up ? above : below)) + 'px';
      if (up) menu.style.bottom = (innerHeight - r.top + 6) + 'px'; else menu.style.top = (r.bottom + 6) + 'px';
      menu.style.left = Math.max(8, Math.min(r.left, innerWidth - menu.offsetWidth - 8)) + 'px';
      if (up) menu.style.transformOrigin = 'bottom center';
      openDd = { wrap, btn, menu };
      (menu.querySelector('.on') || menu.firstChild)?.focus();
    };
    btn.addEventListener('click', () => (openDd?.wrap === wrap ? close() : open()));
    btn.addEventListener('keydown', (e) => { if (['ArrowDown', 'ArrowUp', 'Enter', ' '].includes(e.key)) { e.preventDefault(); open(); } });
    menu.addEventListener('keydown', (e) => {
      const items = [...menu.querySelectorAll('.dd-opt:not([aria-disabled])')]; const at = items.indexOf(document.activeElement);
      if (e.key === 'ArrowDown') { e.preventDefault(); items[Math.min(items.length - 1, at + 1)]?.focus(); }
      else if (e.key === 'ArrowUp') { e.preventDefault(); items[Math.max(0, at - 1)]?.focus(); }
      else if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); if (at >= 0) pick(Number(items[at].dataset.i)); }
      else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); btn.focus(); }
      else if (e.key === 'Tab') close();
    });
    sel.addEventListener('change', sync);
    // code that sets .value directly or swaps options: keep the label right
    new MutationObserver(sync).observe(sel, { childList: true, subtree: true, attributes: true });
    const desc = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value');
    Object.defineProperty(sel, 'value', { get() { return desc.get.call(this); }, set(v) { desc.set.call(this, v); sync(); }, configurable: true });
    sync();
  }

  const scan = (root) => { if (root.tagName === 'SELECT') enhance(root); root.querySelectorAll?.('select').forEach(enhance); };
  new MutationObserver((ms) => { for (const m of ms) m.addedNodes.forEach((n) => n.nodeType === 1 && scan(n)); }).observe(document.documentElement, { childList: true, subtree: true });
  scan(document);
})();
