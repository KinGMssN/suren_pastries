function escapeHTML(value) {
  const entities = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
  return String(value ?? '').replace(/[&<>"']/g, char => entities[char]);
}
const CATEGORY_EMOJI = [['pizza','🍕'],['burger','🍔'],['sandwich','🥪'],['soup','🥣'],['biryani','🍛'],['rice','🍚'],['noodle','🍜'],['dessert','🍰'],['milk','🥤']];
let menu = {}, dishes = {}, cats = [], active = 'All', sheetDish = null;
let sheetSize = null, sheetAddons = new Set(), sheetQty = 1;

function emojiFor(category, item) {
  return CATEGORY_EMOJI.find(([word]) => (category || '').toLowerCase().includes(word))?.[1] || item.emoji || '🍽️';
}
function buildDishes() {
  cats = Object.keys(menu);
  dishes = {};
  cats.forEach(cat => {
    dishes[cat] = (menu[cat] || []).map(item => ({
      ...item, cat, sizes: item.sizes || [], addons: item.addons || [],
      emoji: emojiFor(cat, item), hasOptions: (item.sizes || []).length > 0 || (item.addons || []).length > 0,
    }));
  });
}
async function loadMenu() {
  const area = document.getElementById('items-area');
  try {
    const response = await fetch('/api/menu');
    if (!response.ok) throw new Error('Menu unavailable');
    menu = await response.json(); buildDishes(); renderTabs(); renderItems();
  } catch (_error) {
    area.innerHTML = '<div class="empty"><div class="empty-icon">⚠️</div><p>Could not load the menu right now. Please refresh.</p></div>';
  }
}
function renderTabs() {
  const count = cats.reduce((n, cat) => n + dishes[cat].length, 0);
  document.getElementById('tabs').innerHTML = `<button class="tab ${active === 'All' ? 'active' : ''}" data-action="set-active-cat" data-cat="All">All <span>(${count})</span></button>` + cats.map(cat => `<button class="tab ${cat === active ? 'active' : ''}" data-action="set-active-cat" data-cat="${escapeHTML(cat)}">${escapeHTML(cat)} <span>(${dishes[cat].length})</span></button>`).join('');
}
function renderItems() {
  const query = document.getElementById('search').value.toLowerCase().trim();
  const area = document.getElementById('items-area');
  if (query) {
    const found = cats.flatMap(cat => dishes[cat].filter(item => item.name.toLowerCase().includes(query)));
    area.innerHTML = found.length ? `<div class="category-label">Search results (${found.length})</div><div class="items-grid">${found.map(dishHTML).join('')}</div>` : '<div class="empty"><p>No dishes found.</p></div>';
    return;
  }
  const chosen = active === 'All' ? cats : [active];
  area.innerHTML = chosen.map((cat, index) => `<div class="category-label" ${index ? 'style="margin-top:40px"' : ''}>${escapeHTML(cat)} — ${dishes[cat].length} dishes</div><div class="items-grid">${dishes[cat].map(dishHTML).join('')}</div>`).join('');
}
function dishHTML(item) {
  const firstSize = item.sizes.find(size => size.is_default) || item.sizes[0];
  const price = firstSize ? Number(firstSize.price) : Number(item.price);
  const unavailable = !item.in_stock;
  const image = typeof item.image === 'string' && /^(?:https?:|\/uploads\/|data:image\/)/.test(item.image) ? item.image : '';
  return `<div class="item" style="${unavailable ? 'opacity:.55' : ''}">
    ${image ? `<div class="item-emoji" style="padding:0;overflow:hidden"><img src="${escapeHTML(image)}" width="300" height="300" loading="lazy" alt="${escapeHTML(item.name)}" style="width:100%;height:100%;object-fit:cover"/></div>` : `<div class="item-emoji">${escapeHTML(item.emoji)}</div>`}
    <div class="item-body"><div class="item-top"><div class="item-name">${escapeHTML(item.name)}</div>${item.hasOptions ? '<div class="item-tag">Customisable</div>' : ''}</div>
    <div class="item-foot"><div class="price">${item.sizes.length ? 'from ' : ''}₹${price}</div>${unavailable ? '<button class="add-btn" disabled>Unavailable</button>' : item.hasOptions ? `<button class="add-btn" data-action="customise" data-cat="${escapeHTML(item.cat)}" data-id="${item.id}">+ Add</button>` : `<button class="add-btn" data-action="add-cart" data-id="${item.id}" data-name="${escapeHTML(item.name)}" data-price="${price}" data-emoji="${escapeHTML(item.emoji)}">+ Add</button>`}</div></div></div>`;
}
function selectedSize() { return sheetDish?.sizes.find(size => size.id === sheetSize) || null; }
function selectedAddonsPrice() {
  return sheetDish.addons.filter(addon => sheetAddons.has(addon.id)).reduce((sum, addon) => sum + Number(addon.size_prices?.[String(sheetSize)] ?? addon.price), 0);
}
function sheetTotal() { return ((selectedSize() ? Number(selectedSize().price) : Number(sheetDish.price)) + selectedAddonsPrice()) * sheetQty; }
function openSheet(cat, id) {
  sheetDish = dishes[cat]?.find(item => item.id === Number(id));
  if (!sheetDish) return;
  sheetSize = sheetDish.sizes.find(size => size.is_default)?.id ?? sheetDish.sizes[0]?.id ?? null;
  sheetAddons = new Set(); sheetQty = 1; renderSheet();
  document.getElementById('sheet-overlay').classList.add('show');
  document.getElementById('custom-sheet').classList.add('show'); document.body.style.overflow = 'hidden';
}
function closeSheet() {
  document.getElementById('sheet-overlay').classList.remove('show'); document.getElementById('custom-sheet').classList.remove('show');
  document.body.style.overflow = ''; sheetDish = null;
}
function renderSheet() {
  const item = sheetDish, sections = [];
  if (item.sizes.length) sections.push(`<div class="sheet-sec-title">Choose your size</div><div class="sheet-sec-sub">Select one</div><div class="sheet-options">${item.sizes.map(size => `<button type="button" class="sheet-opt ${size.id === sheetSize ? 'selected' : ''}" data-action="sheet-size" data-id="${size.id}"><span class="sheet-opt-name">${escapeHTML(size.name)}</span><span class="sheet-opt-price">₹${Number(size.price)}</span><span class="sheet-radio"></span></button>`).join('')}</div>`);
  if (item.addons.length) sections.push(`<div class="sheet-sec-title">Add-ons</div><div class="sheet-options">${item.addons.map(addon => { const price = addon.size_prices?.[String(sheetSize)] ?? addon.price; return `<button type="button" class="sheet-opt ${sheetAddons.has(addon.id) ? 'selected' : ''}" data-action="sheet-addon" data-id="${addon.id}"><span class="sheet-opt-name">${escapeHTML(addon.name)}</span><span class="sheet-opt-price">+ ₹${Number(price)}</span><span class="sheet-check"></span></button>`; }).join('')}</div>`);
  document.getElementById('custom-sheet').innerHTML = `<button type="button" class="sheet-close" data-action="sheet-close" aria-label="Close">×</button><div class="sheet-head"><div class="sheet-thumb">${escapeHTML(item.emoji)}</div><div><div class="sheet-name">${escapeHTML(item.name)}</div><div class="sheet-sub">Choose your options</div></div></div><div class="sheet-body">${sections.join('')}</div><div class="sheet-foot"><div class="sheet-qty"><button type="button" data-action="sheet-qty" data-delta="-1">−</button><span>${sheetQty}</span><button type="button" data-action="sheet-qty" data-delta="1">+</button></div><button type="button" class="sheet-add" data-action="sheet-add" ${item.sizes.length && !sheetSize ? 'disabled' : ''}>Add Item | ₹${sheetTotal()}</button></div>`;
}
function addConfiguredItem() {
  const size = selectedSize();
  const addons = sheetDish.addons.filter(addon => sheetAddons.has(addon.id));
  const name = `${sheetDish.name}${size ? ` (${size.name})` : ''}${addons.length ? ` + ${addons.map(addon => addon.name).join(', ')}` : ''}`;
  let cart = JSON.parse(localStorage.getItem('surenPastriesCart') || '[]');
  const ids = addons.map(addon => addon.id).sort((a, b) => a - b);
  const key = row => row.item_id === sheetDish.id && row.size_id === sheetSize && JSON.stringify(row.addon_ids) === JSON.stringify(ids);
  const existing = cart.find(key), unit = (size ? Number(size.price) : Number(sheetDish.price)) + addons.reduce((sum, addon) => sum + Number(addon.size_prices?.[String(sheetSize)] ?? addon.price), 0);
  if (existing) existing.quantity += sheetQty;
  else cart.push({ item_id: sheetDish.id, size_id: sheetSize, addon_ids: ids, quantity: sheetQty, name, price: unit, emoji: sheetDish.emoji });
  localStorage.setItem('surenPastriesCart', JSON.stringify(cart)); localStorage.setItem('cartCount', cart.reduce((sum, row) => sum + row.quantity, 0));
  if (typeof updateFC === 'function') updateFC(); closeSheet();
}
document.addEventListener('click', event => {
  const el = event.target.closest('[data-action]'); if (!el) return;
  const action = el.dataset.action;
  if (action === 'set-active-cat') { active = el.dataset.cat; renderTabs(); renderItems(); }
  if (action === 'customise') openSheet(el.dataset.cat, el.dataset.id);
  if (action === 'sheet-close') closeSheet();
  if (action === 'sheet-size') { sheetSize = Number(el.dataset.id); renderSheet(); }
  if (action === 'sheet-addon') { const id = Number(el.dataset.id); sheetAddons.has(id) ? sheetAddons.delete(id) : sheetAddons.add(id); renderSheet(); }
  if (action === 'sheet-qty') { sheetQty = Math.max(1, Math.min(20, sheetQty + Number(el.dataset.delta))); renderSheet(); }
  if (action === 'sheet-add') addConfiguredItem();
});
document.addEventListener('click', event => { if (event.target.id === 'sheet-overlay') closeSheet(); });
document.addEventListener('keydown', event => { if (event.key === 'Escape' && sheetDish) closeSheet(); });
document.addEventListener('input', event => { if (event.target.id === 'search') renderItems(); });
if (typeof updateFC === 'function') updateFC();
loadMenu();
