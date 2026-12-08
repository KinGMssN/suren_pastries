
function addCart(el, id, name, price, emoji) {
  let cart = JSON.parse(localStorage.getItem('surenPastriesCart') || '[]');
  if (cart.some(i => !Number.isInteger(i.item_id) || !Array.isArray(i.addon_ids))) cart = [];
  let existing = cart.find(i => i.item_id === id && i.size_id == null && i.addon_ids.length === 0);
  if (existing) { existing.quantity++; }
  else { cart.push({ item_id: id, size_id: null, addon_ids: [], quantity: 1, name, price: Number(price), emoji }); }
  localStorage.setItem('surenPastriesCart', JSON.stringify(cart));

  let cartCount = cart.reduce((s, i) => s + i.quantity, 0);
  localStorage.setItem('cartCount', cartCount);
  const cc = document.getElementById('ccount');
  if (cc) cc.textContent = cartCount;

  if (el) {
    const btn = el;
    const oldText = btn.textContent;
    btn.textContent = '✓ Added';
    btn.style.background = '#4CAF50';
    btn.style.borderColor = '#4CAF50';
    btn.style.color = '#fff';
    setTimeout(() => {
      btn.textContent = oldText;
      btn.style.background = '';
      btn.style.borderColor = '';
      btn.style.color = '';
    }, 2000);
  }
  if (typeof updateFC === 'function') updateFC();
}

function updateFC() {
  const cart = JSON.parse(localStorage.getItem('surenPastriesCart') || '[]');
  let c = cart.reduce((sum, item) => sum + (item.quantity || 0), 0);
  localStorage.setItem('cartCount', c);
  const fc = document.getElementById('nav-cart'), fb = document.getElementById('ccount');
  if (fc && fb) {
    if (c > 0) { fc.style.display = 'flex'; fb.textContent = c; }
    else { fc.style.display = 'none'; }
  }
}

function encodeObj(obj) {
  return btoa(encodeURIComponent(JSON.stringify(obj)));
}
function decodeObj(str) {
  return JSON.parse(decodeURIComponent(atob(str)));
}

document.addEventListener('click', (e) => {
  const el = e.target.closest('[data-action="add-cart"]');
  if (!el) return;
  addCart(el, parseInt(el.dataset.id, 10), el.dataset.name, parseFloat(el.dataset.price), el.dataset.emoji);
});
