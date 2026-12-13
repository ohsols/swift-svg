// swift+ pricing page: plans from config.js (window.SWIFT_CONFIG.plus). Each card's button is the
// live Stripe checkout link for that plan — monthly subscription or one-time permanent access.

(() => {
  const cfg = window.SWIFT_CONFIG?.plus || { currency: '$', plans: [] };
  const plansEl = document.getElementById('plus-plans');
  const noteEl = document.getElementById('plus-note');

  const money = (n) => cfg.currency + (Number.isInteger(n) ? n : n.toFixed(2));
  const CHECK = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 6 9 17l-5-5"/></svg>';

  if (noteEl) {
    noteEl.textContent = cfg.note || '';
    noteEl.hidden = !cfg.note;
  }

  function el(tag, cls, text) {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  }

  function card(plan) {
    const art = el('article', 'plan' + (plan.featured ? ' featured' : ''));
    if (plan.badge) art.append(el('span', 'plan-badge', plan.badge));
    art.append(el('h2', null, plan.name), el('p', 'plan-blurb', plan.blurb));

    const price = el('div', 'plan-price');
    const label = plan.price.period === 'month' ? '/ month'
      : plan.price.period === 'year' ? '/ year'
      : 'one-time';
    price.append(el('b', null, money(plan.price.amount)), el('span', null, label));
    art.append(price);
    art.append(el('p', 'plan-sub', plan.price.note || ''));

    const cta = el('a', 'plan-cta', plan.cta);
    if (plan.stripe) {
      cta.href = plan.stripe;
      cta.target = '_blank';
      cta.rel = 'noopener noreferrer';
    } else {
      cta.setAttribute('aria-disabled', 'true');
    }
    art.append(cta);

    const list = el('ul');
    for (const f of plan.features) {
      const li = el('li');
      li.insertAdjacentHTML('afterbegin', CHECK); // fixed markup, no config text goes through innerHTML
      li.append(el('span', null, f));
      list.append(li);
    }
    art.append(list);
    return art;
  }

  plansEl.replaceChildren(...cfg.plans.map(card));
})();