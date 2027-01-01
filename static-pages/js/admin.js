// ───────────────────────── tab switching ─────────────────────────
function setTab(name, el) {
  document.querySelectorAll('.tab-content').forEach(t => t.classList.remove('active'));
  document.getElementById('tab-' + name).classList.add('active');
  document.querySelectorAll('.sb-link').forEach(l => l.classList.remove('active'));
  if (el) el.classList.add('active');

  if (name === 'dashboard') loadDashboard();
  if (name === 'orders')   loadOrders();
  if (name === 'menu') loadMenuEditor();
  if (name === 'offers') loadOffers();
  if (name === 'team') loadTeam();
  if (name === 'delivery') loadDeliveryStaff();
  if (name === 'content') loadContent();
  if (name === 'admin-management') loadAdminRoles();
}

function toast(msg) {
  const t = document.getElementById('toast-el');
  t.textContent = msg;
  t.classList.add('show');
  setTimeout(() => t.classList.remove('show'), 2500);
}

async function api(path, opts) {
  const endpoint = path.startsWith('/api/') ? path : '/api/admin' + path;
  const res = await fetch(endpoint, {
    headers: { 'Content-Type': 'application/json' },
    ...opts,
  });
  if (res.status === 401) {
    window.location.href = '/admin/login';
    throw new Error('Session expired');
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Request failed');
  return data;
}

const STATUS_LABEL = { pending: 'Pending', accepted: 'Accepted', preparing: 'Preparing', ready: 'Ready', delivered: 'Delivered', rejected: 'Rejected' };
const STATUS_CLASS = { pending: 's-pending', accepted: 's-accepted', preparing: 's-preparing', ready: 's-ready', delivered: 's-delivered', rejected: 's-rejected' };

// ───────────────────────── data-action delegation ─────────────────────────
function encodeObj(obj) {
  return btoa(encodeURIComponent(JSON.stringify(obj)));
}
function decodeObj(str) {
  return JSON.parse(decodeURIComponent(atob(str)));
}

document.addEventListener('click', (e) => {
  const el = e.target.closest('[data-action]');
  if (!el) return;
  const action = el.dataset.action;
  const id = el.dataset.id ? parseInt(el.dataset.id, 10) : null;

  switch (action) {
    case 'set-tab': setTab(el.dataset.tab, el); break;
    case 'goto-tab': setTab(el.dataset.tab, document.querySelector(`[data-tab="${el.dataset.tab}"]`)); break;
    case 'show-modal': showModal(); break;
    case 'show-addon-modal': openAddonManager(); break;
    case 'hide-addon-modal': hideAddonManager(); break;
    case 'new-addon': resetAddonForm(); break;
    case 'save-addon': saveAddon(); break;
    case 'delete-addon': deleteAddon(); break;
    case 'import-menu': importMenu(); break;
    case 'hide-modal': hideModal(); break;
    case 'submit-menu-item': submitMenuItem(); break;
    case 'edit-menu-item': openEditModal(decodeObj(el.dataset.item)); break;
    case 'toggle-availability': toggleAvailability(id); break;
    case 'toggle-stock': toggleStock(id); break;
    case 'toggle-special': toggleSpecial(id); break;
    case 'delete-menu-item': deleteMenuItem(id); break;
    case 'show-coupon-modal': showCouponModal(); break;
    case 'hide-coupon-modal': hideCouponModal(); break;
    case 'submit-coupon': submitCoupon(); break;
    case 'toggle-coupon': toggleCoupon(id); break;
    case 'delete-coupon': deleteCoupon(id); break;
    case 'show-team-modal': showTeamModal(); break;
    case 'hide-team-modal': hideTeamModal(); break;
    case 'submit-team-member': submitTeamMember(); break;
    case 'edit-team-member': openEditTeamModal(decodeObj(el.dataset.item)); break;
    case 'delete-team-member': deleteTeamMember(id); break;
    case 'show-delivery-modal': showDeliveryModal(); break;
    case 'hide-delivery-modal': hideDeliveryModal(); break;
    case 'submit-delivery-person': submitDeliveryPerson(); break;
    case 'edit-delivery-person': openEditDeliveryModal(decodeObj(el.dataset.item)); break;
    case 'toggle-delivery-person': toggleDeliveryPerson(id); break;
    case 'delete-delivery-person': deleteDeliveryPerson(id); break;
    case 'reset-delivery-password': resetDeliveryPassword(id); break;
    case 'assign-admin-role': assignAdminRole(); break;
    case 'toggle-admin-active': toggleAdminActive(el.dataset.email, el.dataset.active === 'true'); break;
    case 'save-content': saveContent(); break;
    case 'order-decision': updateOrderStatus(id, el.dataset.status, el.dataset.customCake === 'true'); break;
    case 'view-cake-reference': viewCakeReference(id, el.dataset.orderNumber); break;
    case 'load-more-orders': loadOrders(true); break;
    case 'load-more-menu': loadMenuEditor(true); break;
    case 'assign-delivery-person': assignDeliveryPerson(id); break;
    case 'download-dashboard': downloadDashboardData(); break;
    case 'initialize-order-stats': initializeOrderStats(); break;
    case 'admin-logout': window.SUREN_AUTH?.clerk?.signOut().then(() => { window.location.href = '/admin/login'; }); break;
  }
});

document.addEventListener('change', (e) => {
  const el = e.target.closest('[data-action]');
  if (!el) return;
  if (el.dataset.action === 'update-order-status') {
    updateOrderStatus(parseInt(el.dataset.id, 10), el.value);
  }
  if (el.dataset.action === 'reload-orders') {
    loadOrders();
  }
  if (el.dataset.action === 'select-addon') {
    showAddonInForm(parseInt(el.value, 10) || null);
  }
});

// ───────────────────────── dashboard ─────────────────────────
async function loadDashboard() {
  try {
    const s = await api('/stats');
    if (s.stats_ready === false) {
      document.getElementById('stat-revenue').textContent = '—';
      document.getElementById('stat-revenue-sub').textContent = 'Order totals initializing';
      document.getElementById('stat-orders').textContent = '—';
      document.getElementById('stat-orders-sub').textContent = 'Order totals initializing';
      document.getElementById('stat-pending').textContent = '—';
      const status = document.getElementById('dashboard-export-status');
      if (status && s.can_initialize && !status.querySelector('[data-action="initialize-order-stats"]')) {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'btn-sm btn-outline';
        button.dataset.action = 'initialize-order-stats';
        button.textContent = 'Start one-time totals backfill';
        status.append(' ', button);
      }
      return;
    }
    document.getElementById('stat-revenue').textContent = '₹' + s.revenue;
    document.getElementById('stat-revenue-sub').textContent = s.total_orders + ' orders · net ₹' + (s.net_revenue ?? s.revenue);
    document.getElementById('stat-orders').textContent = s.total_orders;
    document.getElementById('stat-orders-sub').textContent = s.pending_orders + ' pending';
    document.getElementById('stat-pending').textContent = s.pending_orders;
    document.getElementById('stat-menu').textContent = s.menu_count;
    updateDashboardExportStatus(s.timestamps);

    const body = document.getElementById('recent-orders-body');
    if (!s.recent_orders.length) {
      body.innerHTML = `<tr><td colspan="6" style="text-align:center;color:var(--muted);padding:24px">No recent orders found</td></tr>`;
    } else {
      body.innerHTML = s.recent_orders.map(o => `
        <tr>
          <td>${escapeHtml(o.order_number)}</td>
          <td>${escapeHtml(o.customer_name)}</td>
          <td>${o.item_count}</td>
          <td>₹${o.total}</td>
          <td><span class="tstatus ${STATUS_CLASS[o.status]}">${STATUS_LABEL[o.status]}</span></td>
          <td>${escapeHtml(o.created_at)}</td>
        </tr>
      `).join('');
    }
  } catch (err) { toast(err.message); }
}

async function initializeOrderStats() {
  if (!confirm('Before starting, make a restorable backup of staging data and pause staging orders and payments. Start the one-time totals backfill now?')) return;
  try {
    const result = await api('/stats/initialize', { method: 'POST' });
    toast(result.state === 'ready' ? 'Order totals are ready' : 'Order totals are being initialized');
    loadDashboard();
  } catch (err) { toast(err.message || 'Could not initialize order totals'); }
}

function formatDashboardTimestamp(value) {
  return value ? new Date(value).toLocaleString() : 'Not available';
}

let currentDashboardDownload = null;

function updateDashboardExportStatus(timestamps) {
  const status = document.getElementById('dashboard-export-status');
  if (!status || !timestamps) return;
  const entries = [];
  if (timestamps.last_updated_at) {
    entries.push(`Last updated: ${formatDashboardTimestamp(timestamps.last_updated_at)}`);
  }
  if (timestamps.last_download_at) {
    entries.push(`Last download: ${formatDashboardTimestamp(timestamps.last_download_at)}`);
  }
  if (currentDashboardDownload) {
    entries.push(`This download: ${formatDashboardTimestamp(currentDashboardDownload)}`);
  }
  status.textContent = entries.join(' · ');
}

async function downloadDashboardData() {
  try {
    const response = await fetch('/api/admin/dashboard/export', { method: 'POST' });
    if (response.status === 401) {
      window.location.href = '/admin/login';
      throw new Error('Session expired');
    }
    if (!response.ok) {
      const data = await response.json().catch(() => ({}));
      throw new Error(data.error || 'Could not download dashboard data');
    }
    const blob = await response.blob();
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    const disposition = response.headers.get('Content-Disposition') || '';
    const filename = disposition.match(/filename="([^"]+)"/);
    link.download = filename ? filename[1] : 'suren-pastries-dashboard.json';
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    currentDashboardDownload = new Date().toISOString();
    const status = document.getElementById('dashboard-export-status');
    if (status) {
      status.textContent = `This download: ${formatDashboardTimestamp(currentDashboardDownload)}`;
    }
    loadDashboard();
    toast('Dashboard data downloaded');
  } catch (err) {
    toast(err.message || 'Could not download dashboard data');
  }
}

let orderPage = 1;
let orderHasMore = false;

async function loadOrders(loadNextPage = false) {
  const status = document.getElementById('order-status-filter').value;
  const body = document.getElementById('orders-body');
  const loadMore = document.getElementById('orders-load-more');
  if (loadNextPage && !orderHasMore) return;
  if (loadNextPage) {
    orderPage += 1;
    loadMore.disabled = true;
  } else {
    orderPage = 1;
    loadMore.hidden = true;
    body.innerHTML = `<tr><td colspan="8" style="text-align:center;color:var(--muted);padding:24px">Loading…</td></tr>`;
  }
  try {
    const params = new URLSearchParams({ page: String(orderPage) });
    if (status) params.set('status', status);
    const [orderResponse, deliveryPeople] = await Promise.all([
      fetch(`/api/admin/orders?${params}`),
      api('/delivery-people'),
    ]);
    if (orderResponse.status === 401) {
      window.location.href = '/admin/login';
      throw new Error('Session expired');
    }
    const orders = await orderResponse.json().catch(() => ({}));
    if (!orderResponse.ok) throw new Error(orders.error || 'Could not load orders');
    orderHasMore = orderResponse.headers.get('X-Has-More') === 'true';
    const activeDeliveryPeople = deliveryPeople.filter(person => person.active && person.registered);
    if (!orders.length) {
      if (!loadNextPage) {
        body.innerHTML = `<tr><td colspan="8" style="text-align:center;color:var(--muted);padding:24px">No orders found</td></tr>`;
      }
      loadMore.hidden = true;
      return;
    }
    const rows = orders.map(o => `
      <tr>
        <td class="order-id-cell"><span class="order-id-value">${escapeHtml(o.order_number)}</span></td>
        <td class="order-customer-cell">${escapeHtml(o.customer_name)}
          <span class="order-contact-detail">Phone: ${escapeHtml(o.customer_phone || '—')}</span>
          <span class="order-contact-detail">Email: ${escapeHtml(o.customer_email || '—')}</span>
        </td>
        <td>${escapeHtml([o.delivery_address, o.delivery_city, o.delivery_pincode].filter(Boolean).join(', ') || '—')}
          <span class="order-address-id">Address ID: ${escapeHtml(o.delivery_address_id ?? '—')}</span>
        </td>
        <td class="order-items-cell">${o.items.map(i => `${i.qty}× ${escapeHtml(i.name)}`).join(', ')}
          ${o.custom_cake_details ? `<div class="cake-order-details">
            ${escapeHtml(o.custom_cake_details.description)}
            <br>Needed: ${escapeHtml(o.custom_cake_details.required_date)}
            ${o.custom_cake_details.has_reference_image ? `<br><button class="btn-sm btn-outline" data-action="view-cake-reference" data-id="${o.id}" data-order-number="${escapeHtml(o.order_number)}">View reference photo</button><div id="cake-reference-${o.id}"></div>` : ''}
          </div>` : ''}
        </td>
        <td class="order-total-cell">₹${o.total}</td>
        <td>${escapeHtml(o.created_at || '—')}</td>
        <td class="order-channel-cell">${escapeHtml(o.channel)}</td>
        <td class="order-status-cell">
          ${o.status === 'ready' ? `
            <div class="order-delivery-assignment">
              <label class="sr-only" for="delivery-person-${o.id}">Delivery partner for order ${escapeHtml(o.order_number)}</label>
              <select class="form-input" id="delivery-person-${o.id}" style="width:auto;padding:6px 10px;font-size:12px">
                <option value="">Select partner</option>
                ${activeDeliveryPeople.map(person => `<option value="${person.id}" ${person.id === o.delivery_person_id ? 'selected' : ''}>${escapeHtml(person.name)}</option>`).join('')}
              </select>
              <button class="btn-sm btn-outline" data-action="assign-delivery-person" data-id="${o.id}" ${activeDeliveryPeople.length ? '' : 'disabled'}>Assign</button>
            </div>
            ${o.delivery_person ? `<div class="sc-change">Assigned to ${escapeHtml(o.delivery_person)}</div>` : ''}
          ` : ''}
          ${o.status === 'pending' ? `
            ${o.custom_cake_details ? `
              <label class="sr-only" for="cake-quote-${o.id}">Quote for ${escapeHtml(o.order_number)}</label>
              <input class="form-input cake-quote-input" id="cake-quote-${o.id}" type="number" min="1" max="1000000" step="1" placeholder="Quote ₹" aria-label="Cake quote in rupees">
              <button class="btn-sm btn-primary" data-action="order-decision" data-id="${o.id}" data-status="accepted" data-custom-cake="true">Set quote &amp; accept</button>
            ` : `<button class="btn-sm btn-primary" data-action="order-decision" data-id="${o.id}" data-status="${o.channel === 'online' ? 'accepted' : 'preparing'}">Accept</button>`}
            <button class="btn-sm btn-outline" data-action="order-decision" data-id="${o.id}" data-status="rejected">Reject</button>
          ` : o.status === 'accepted' ? `
            <span class="tstatus s-accepted">${o.custom_cake_details ? `Quoted ₹${o.total} · awaiting customer` : `Accepted · ${o.payment_status}`}</span>
          ` : o.status === 'rejected' ? `
            <span class="tstatus s-rejected">Rejected</span>
          ` : `
          <select class="form-input" style="width:auto;padding:6px 10px;font-size:12px" data-action="update-order-status" data-id="${o.id}">
            ${(o.status === 'preparing' ? ['preparing', 'ready'] : o.status === 'ready' ? ['ready', 'delivered'] : ['delivered']).map(s => `<option value="${s}" ${s === o.status ? 'selected' : ''}>${STATUS_LABEL[s]}</option>`).join('')}
          </select>
          `}
        </td>
      </tr>
    `).join('');
    if (loadNextPage) body.insertAdjacentHTML('beforeend', rows);
    else body.innerHTML = rows;
    loadMore.hidden = !orderHasMore;
  } catch (err) {
    if (loadNextPage) orderPage = Math.max(1, orderPage - 1);
    toast(err.message || 'Could not load orders');
    if (!loadNextPage) {
      body.innerHTML = `<tr><td colspan="8" style="text-align:center;color:var(--muted);padding:24px">Could not load orders</td></tr>`;
    }
  } finally {
    loadMore.disabled = false;
  }
}

async function assignDeliveryPerson(orderId) {
  const selected = document.getElementById(`delivery-person-${orderId}`)?.value;
  if (!selected) {
    toast('Select an active delivery person');
    return;
  }
  try {
    await api(`/api/delivery/orders/${orderId}/assign`, {
      method: 'POST',
      body: JSON.stringify({ delivery_person_id: Number(selected) }),
    });
    toast('Order assigned to delivery staff');
    loadOrders();
  } catch (err) {
    toast(err.message || 'Could not assign this order');
  }
}

async function viewCakeReference(orderId, orderNumber) {
  const preview = document.getElementById(`cake-reference-${orderId}`);
  if (!preview) return;
  if (preview.firstChild) {
    if (preview.dataset.objectUrl) URL.revokeObjectURL(preview.dataset.objectUrl);
    delete preview.dataset.objectUrl;
    preview.replaceChildren();
    return;
  }
  try {
    const response = await fetch(`/api/orders/track/${encodeURIComponent(orderNumber)}/reference`);
    if (!response.ok) throw new Error('Reference photo is unavailable.');
    const objectUrl = URL.createObjectURL(await response.blob());
    const image = document.createElement('img');
    image.className = 'cake-reference-admin-image';
    image.src = objectUrl;
    image.alt = 'Customer cake reference photo';
    image.width = 800;
    image.height = 600;
    image.loading = 'lazy';
    preview.dataset.objectUrl = objectUrl;
    preview.replaceChildren(image);
  } catch (err) {
    toast(err.message || 'Could not load the reference photo.');
  }
}

function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, char => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
  })[char]);
}

async function updateOrderStatus(id, status, customCake = false) {
  try {
    if (status === 'rejected' && !confirm('Reject this order? The customer will be notified on the tracking page.')) {
      loadOrders();
      return;
    }
    const codCollected = status === 'delivered'
      ? confirm('Confirm that any COD payment for this order has been collected.')
      : false;
    if (status === 'delivered' && !codCollected) {
      loadOrders();
      return;
    }
    const body = { status, cod_collected: codCollected };
    if (customCake) {
      const quote = document.getElementById(`cake-quote-${id}`);
      const amount = Number(quote?.value);
      if (!Number.isSafeInteger(amount) || amount < 1 || amount > 1000000) {
        toast('Enter a quote between ₹1 and ₹1,000,000');
        return;
      }
      body.quote_total = amount;
    }
    await api(`/orders/${id}/status`, { method: 'POST', body: JSON.stringify(body) });
    toast('Order status updated');
    loadOrders();
  } catch (err) { toast(err.message); }
}

// ───────────────────────── menu editor ─────────────────────────
let editingItemId = null;
let knownCategories = new Set();
let pendingImageData = null;
let menuEditorPage = 1;
let menuEditorHasMore = false;

function fileToBase64(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
}

document.getElementById('mi-image-file').addEventListener('change', async (e) => {
  const file = e.target.files[0];
  if (!file) return;
  pendingImageData = await fileToBase64(file);
  const preview = document.getElementById('mi-image-preview');
  preview.src = pendingImageData;
  preview.style.display = 'block';
});

async function importMenu() {
  if (!confirm('Load the CSV menu choices into the live menu? This adds the missing size and add-on rows (Extra Cheese, Schezwan) for the dishes already on the menu, so the customise sheet can add them to the cart. Nothing is deleted.')) return;
  try {
    const data = await api('/menu/import', { method: 'POST', body: '{}' });
    toast(`Menu loaded: ${data.created} added, ${data.updated} updated.` + (data.not_on_menu && data.not_on_menu.length ? ` ${data.not_on_menu.length} dish(es) are not on the menu.` : ''));
    loadMenuEditor();
  } catch (err) {
    toast(err.message || 'Could not load the menu');
  }
}

async function loadMenuEditor(loadNextPage = false) {
  const grid = document.getElementById('menu-editor-grid');
  const loadMore = document.getElementById('menu-load-more');
  if (loadNextPage && !menuEditorHasMore) return;
  if (loadNextPage) {
    menuEditorPage += 1;
    loadMore.disabled = true;
  } else {
    menuEditorPage = 1;
    knownCategories = new Set();
    loadMore.hidden = true;
    grid.innerHTML = `<div style="grid-column:1/-1;text-align:center;padding:40px;color:var(--muted)">Loading…</div>`;
  }
  try {
    const response = await fetch(`/api/admin/menu?page=${menuEditorPage}`);
    if (response.status === 401) {
      window.location.href = '/admin/login';
      throw new Error('Session expired');
    }
    const items = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(items.error || 'Could not load the menu');
    menuEditorHasMore = response.headers.get('X-Has-More') === 'true';
    items.forEach(item => {
      if (item.category) knownCategories.add(item.category);
    });
    document.getElementById('category-list').innerHTML =
      [...knownCategories].map(c => `<option value="${c}">`).join('');

    if (!items.length) {
      if (!loadNextPage) {
        grid.innerHTML = `<div style="grid-column:1/-1;text-align:center;padding:40px;color:var(--muted);border:1px dashed var(--border);border-radius:12px">No menu items added yet. Click "+ Add item" to get started.</div>`;
      }
      loadMore.hidden = true;
      return;
    }
    const cards = items.map(i => `
      <div class="me-card">
        <div class="me-card-top">
          ${i.image ? `<img src="${i.image}" width="44" height="44" loading="lazy" alt="${i.name}" style="width:44px;height:44px;border-radius:8px;object-fit:cover;flex-shrink:0"/>` : `<div class="me-emoji">${i.emoji}</div>`}
          <div class="me-info">
            <div class="me-name">
              ${i.name}
              ${i.is_available ? '' : '<span style="color:var(--muted);font-weight:400"> (hidden)</span>'}
              ${i.in_stock ? '' : '<span style="color:#B3261E;font-weight:400"> (out of stock)</span>'}
              ${i.is_special ? '<span style="color:var(--accent);font-weight:400"> ★ special</span>' : ''}
            </div>
            <div class="me-cat">${i.category || 'Uncategorized'}${i.tag ? ' · ' + i.tag : ''}</div>
            <div class="me-price">₹${i.price}</div>
            <div class="me-cat">Stock: ${i.stock_quantity === null ? 'Unlimited' : i.stock_quantity}</div>
          </div>
        </div>
        <div class="me-actions">
          <button class="me-btn" data-action="edit-menu-item" data-item="${encodeObj(i)}">Edit</button>
          <button class="me-btn" data-action="toggle-availability" data-id="${i.id}">${i.is_available ? 'Hide' : 'Show'}</button>
          <button class="me-btn" data-action="toggle-stock" data-id="${i.id}">${i.in_stock ? 'Out of stock' : 'In stock'}</button>
          <button class="me-btn" data-action="toggle-special" data-id="${i.id}">${i.is_special ? 'Unset special' : 'Set special'}</button>
          <button class="me-btn me-del" data-action="delete-menu-item" data-id="${i.id}">Delete</button>
        </div>
      </div>
    `).join('');
    if (loadNextPage) grid.insertAdjacentHTML('beforeend', cards);
    else grid.innerHTML = cards;
    loadMore.hidden = !menuEditorHasMore;
  } catch (err) {
    if (loadNextPage) menuEditorPage = Math.max(1, menuEditorPage - 1);
    else grid.innerHTML = `<div style="grid-column:1/-1;text-align:center;padding:40px;color:var(--muted)">Could not load the menu</div>`;
    toast(err.message || 'Could not load the menu');
  } finally {
    loadMore.disabled = false;
  }
}

function showModal() {
  editingItemId = null;
  pendingImageData = null;
  document.getElementById('menu-modal-title').textContent = 'Add menu item';
  ['id', 'name', 'price', 'description', 'category', 'tag', 'emoji'].forEach(f => document.getElementById('mi-' + f).value = '');
  document.getElementById('mi-sizes').value = '[]';
  document.getElementById('mi-addons').value = '[]';
  document.getElementById('mi-stock-quantity').value = '0';
  document.getElementById('mi-image-file').value = '';
  document.getElementById('mi-image-preview').style.display = 'none';
  document.getElementById('mi-in-stock').checked = true;
  document.getElementById('mi-is-special').checked = false;
  document.getElementById('modal').classList.add('show');
}
function openEditModal(item) {
  editingItemId = item.id;
  pendingImageData = null;
  document.getElementById('menu-modal-title').textContent = 'Edit menu item';
  document.getElementById('mi-id').value = item.id;
  document.getElementById('mi-name').value = item.name;
  document.getElementById('mi-price').value = item.price;
  document.getElementById('mi-description').value = item.desc || '';
  document.getElementById('mi-sizes').value = JSON.stringify(item.sizes || [], null, 2);
  document.getElementById('mi-addons').value = JSON.stringify(item.addons || [], null, 2);
  document.getElementById('mi-category').value = item.category || '';
  document.getElementById('mi-tag').value = item.tag || '';
  document.getElementById('mi-emoji').value = item.emoji || '';
  document.getElementById('mi-stock-quantity').value =
    item.stock_quantity === null ? '' : String(item.stock_quantity);
  document.getElementById('mi-image-file').value = '';
  const preview = document.getElementById('mi-image-preview');
  if (item.image) { preview.src = item.image; preview.style.display = 'block'; }
  else { preview.style.display = 'none'; }
  document.getElementById('mi-in-stock').checked = item.in_stock !== false;
  document.getElementById('mi-is-special').checked = !!item.is_special;
  document.getElementById('modal').classList.add('show');
}
function hideModal() { document.getElementById('modal').classList.remove('show'); }

async function submitMenuItem() {
  const stockValue = document.getElementById('mi-stock-quantity').value.trim();
  const stockQuantity = stockValue === '' ? null : Number(stockValue);
  if (
    (!editingItemId && stockQuantity === null)
    || (stockQuantity !== null && (!Number.isInteger(stockQuantity) || stockQuantity < 0))
  ) {
    toast('Enter a non-negative whole-number stock quantity');
    return;
  }
  const payload = {
    name: document.getElementById('mi-name').value.trim(),
    price: parseInt(document.getElementById('mi-price').value || '0', 10),
    description: document.getElementById('mi-description').value.trim(),
    category: document.getElementById('mi-category').value.trim(),
    tag: document.getElementById('mi-tag').value.trim(),
    emoji: document.getElementById('mi-emoji').value.trim() || '🍽️',
    in_stock: document.getElementById('mi-in-stock').checked,
    is_special: document.getElementById('mi-is-special').checked,
    stock_quantity: stockQuantity,
  };
  try {
    payload.sizes = JSON.parse(document.getElementById('mi-sizes').value || '[]');
    payload.addons = JSON.parse(document.getElementById('mi-addons').value || '[]');
  } catch (_error) {
    toast('Sizes and add-ons must be valid JSON'); return;
  }
  if (pendingImageData) payload.image = pendingImageData;
  if (!payload.name || !payload.category || !payload.price) {
    toast('Name, category and price are required'); return;
  }
  try {
    if (editingItemId) {
      await api(`/menu/${editingItemId}`, { method: 'PUT', body: JSON.stringify(payload) });
      toast('Item updated');
    } else {
      await api('/menu', { method: 'POST', body: JSON.stringify(payload) });
      toast('Item added to menu!');
    }
    hideModal();
    loadMenuEditor();
  } catch (err) { toast(err.message); }
}

async function toggleAvailability(id) {
  try { await api(`/menu/${id}/toggle`, { method: 'POST' }); loadMenuEditor(); }
  catch (err) { toast(err.message); }
}
async function toggleStock(id) {
  try { await api(`/menu/${id}/stock`, { method: 'POST' }); loadMenuEditor(); }
  catch (err) { toast(err.message); }
}
async function toggleSpecial(id) {
  try { await api(`/menu/${id}/special`, { method: 'POST' }); loadMenuEditor(); }
  catch (err) { toast(err.message); }
}
async function deleteMenuItem(id) {
  if (!confirm('Remove this item from the menu?')) return;
  try { await api(`/menu/${id}`, { method: 'DELETE' }); toast('Item removed'); loadMenuEditor(); }
  catch (err) { toast(err.message); }
}

let addonCatalog = [];
let addonMenuItems = [];
let addonCategories = [];
let editingAddonId = null;

async function openAddonManager() {
  document.getElementById('addonModal').classList.add('show');
  try {
    addonCatalog = await api('/addons');
    addonMenuItems = [];
    for (let page = 1; page <= 20; page++) {
      const rows = await api(`/menu?page=${page}`);
      addonMenuItems.push(...rows.filter(row => row.is_available));
      if (rows.length < 50) break;
    }
    const categories = new Map();
    addonMenuItems.forEach(item => categories.set(item.category_id, item.category));
    addonCategories = [...categories.entries()].map(([id, name]) => ({ id: Number(id), name })).sort((a, b) => a.name.localeCompare(b.name));
    document.getElementById('ad-select').innerHTML = '<option value="">New add-on</option>' +
      addonCatalog.map(addon => `<option value="${addon.id}">${escapeHtml(addon.name)}${addon.is_available ? '' : ' (unavailable)'}</option>`).join('');
    showAddonInForm(addonCatalog[0]?.id || null);
  } catch (err) { toast(err.message || 'Could not load add-ons'); }
}

function renderAddonTargets(itemIds = [], categoryIds = []) {
  document.getElementById('ad-items').innerHTML = addonMenuItems.map(item =>
    `<label style="display:flex;gap:8px;padding:3px"><input type="checkbox" value="${item.id}" ${itemIds.includes(item.id) ? 'checked' : ''} style="width:auto"/><span>${escapeHtml(item.name)} · #${item.id}</span></label>`
  ).join('') || '<span>No available items</span>';
  document.getElementById('ad-categories').innerHTML = addonCategories.map(category =>
    `<label style="display:flex;gap:8px;padding:3px"><input type="checkbox" value="${category.id}" ${categoryIds.includes(category.id) ? 'checked' : ''} style="width:auto"/><span>${escapeHtml(category.name)} · #${category.id}</span></label>`
  ).join('') || '<span>No categories</span>';
}

function showAddonInForm(id) {
  editingAddonId = id;
  const addon = addonCatalog.find(row => row.id === id);
  document.getElementById('ad-select').value = addon ? String(addon.id) : '';
  document.getElementById('ad-name').value = addon?.name || '';
  document.getElementById('ad-price').value = addon?.price || '';
  document.getElementById('ad-available').checked = addon ? addon.is_available : true;
  document.getElementById('ad-delete').hidden = !addon;
  renderAddonTargets(addon?.item_ids || [], addon?.category_ids || []);
}

function resetAddonForm() { showAddonInForm(null); }
function hideAddonManager() { document.getElementById('addonModal').classList.remove('show'); }

async function saveAddon() {
  const item_ids = [...document.querySelectorAll('#ad-items input:checked')].map(input => Number(input.value));
  const category_ids = [...document.querySelectorAll('#ad-categories input:checked')].map(input => Number(input.value));
  const payload = {
    name: document.getElementById('ad-name').value.trim(),
    price: document.getElementById('ad-price').value,
    is_available: document.getElementById('ad-available').checked,
    item_ids, category_ids,
  };
  if (!payload.name || payload.price === '') { toast('Enter an add-on name and price'); return; }
  try {
    if (editingAddonId) await api(`/addons/${editingAddonId}`, { method: 'PUT', body: JSON.stringify(payload) });
    else await api('/addons', { method: 'POST', body: JSON.stringify(payload) });
    toast('Add-on saved'); await openAddonManager();
  } catch (err) { toast(err.message); }
}

async function deleteAddon() {
  if (!editingAddonId || !confirm('Remove this add-on from all items and categories?')) return;
  try {
    await api(`/addons/${editingAddonId}`, { method: 'DELETE' });
    toast('Add-on removed'); await openAddonManager();
  } catch (err) { toast(err.message); }
}

document.getElementById('addonModal').addEventListener('click', e => { if (e.target === document.getElementById('addonModal')) hideAddonManager(); });
document.getElementById('modal').addEventListener('click', e => { if (e.target === document.getElementById('modal')) hideModal(); });

// ───────────────────────── offers / coupons ─────────────────────────
async function loadOffers() {
  const body = document.getElementById('offers-body');
  body.innerHTML = `<tr><td colspan="7" style="text-align:center;color:var(--muted);padding:24px">Loading…</td></tr>`;
  try {
    const coupons = await api('/coupons');
    if (!coupons.length) {
      body.innerHTML = `<tr><td colspan="7" style="text-align:center;color:var(--muted);padding:24px">No offers available</td></tr>`;
      return;
    }
    body.innerHTML = coupons.map(c => `
      <tr>
        <td>${c.code}</td>
        <td>${c.description || '—'}</td>
        <td>${c.discount_type === 'percent' ? c.value + '%' : '₹' + c.value}</td>
        <td>${c.uses}${c.max_uses ? ' / ' + c.max_uses : ''}</td>
        <td>${c.expires_at || 'No expiry'}</td>
        <td><span class="tstatus ${c.is_valid ? 's-ready' : 's-pending'}">${c.is_valid ? 'Active' : 'Inactive'}</span></td>
        <td>
          <button class="me-btn" data-action="toggle-coupon" data-id="${c.id}">${c.active ? 'Disable' : 'Enable'}</button>
          <button class="me-btn me-del" data-action="delete-coupon" data-id="${c.id}">Delete</button>
        </td>
      </tr>
    `).join('');
  } catch (err) {
    body.innerHTML = `<tr><td colspan="7" style="text-align:center;color:var(--muted);padding:24px">Could not load offers</td></tr>`;
  }
}
function showCouponModal() {
  ['code', 'value', 'expiry', 'description'].forEach(f => document.getElementById('co-' + f).value = '');
  document.getElementById('co-type').value = 'percent';
  document.getElementById('couponModal').classList.add('show');
}
function hideCouponModal() { document.getElementById('couponModal').classList.remove('show'); }
async function submitCoupon() {
  const payload = {
    code: document.getElementById('co-code').value.trim(),
    discount_type: document.getElementById('co-type').value,
    value: parseInt(document.getElementById('co-value').value || '0', 10),
    expires_at: document.getElementById('co-expiry').value || null,
    description: document.getElementById('co-description').value.trim(),
  };
  if (!payload.code || !payload.value) { toast('Code and value are required'); return; }
  try {
    await api('/coupons', { method: 'POST', body: JSON.stringify(payload) });
    toast('Offer created!');
    hideCouponModal();
    loadOffers();
  } catch (err) { toast(err.message); }
}
async function toggleCoupon(id) {
  try { await api(`/coupons/${id}/toggle`, { method: 'POST' }); loadOffers(); }
  catch (err) { toast(err.message); }
}
async function deleteCoupon(id) {
  if (!confirm('Delete this offer?')) return;
  try { await api(`/coupons/${id}`, { method: 'DELETE' }); toast('Offer deleted'); loadOffers(); }
  catch (err) { toast(err.message); }
}
document.getElementById('couponModal').addEventListener('click', e => { if (e.target === document.getElementById('couponModal')) hideCouponModal(); });

// ───────────────────────── team / chefs ─────────────────────────
let editingTeamId = null;
let pendingPhotoData = null;

document.getElementById('tm-photo-file').addEventListener('change', async (e) => {
  const file = e.target.files[0];
  if (!file) return;
  pendingPhotoData = await fileToBase64(file);
  const preview = document.getElementById('tm-photo-preview');
  preview.src = pendingPhotoData;
  preview.style.display = 'block';
});

async function loadTeam() {
  const grid = document.getElementById('team-editor-grid');
  grid.innerHTML = `<div style="grid-column:1/-1;text-align:center;padding:40px;color:var(--muted)">Loading…</div>`;
  try {
    const team = await api('/team');
    if (!team.length) {
      grid.innerHTML = `<div style="grid-column:1/-1;text-align:center;padding:40px;color:var(--muted);border:1px dashed var(--border);border-radius:12px">No team members added yet.</div>`;
      return;
    }
    grid.innerHTML = team.map(m => `
      <div class="me-card">
        <div class="me-card-top">
          ${m.photo ? `<img src="${m.photo}" width="44" height="44" loading="lazy" alt="${m.name}" style="width:44px;height:44px;border-radius:50%;object-fit:cover;flex-shrink:0"/>` : `<div class="me-emoji">${m.avatar}</div>`}
          <div class="me-info">
            <div class="me-name">${m.name}</div>
            <div class="me-cat">${m.role || ''}</div>
          </div>
        </div>
        <div class="me-actions">
          <button class="me-btn" data-action="edit-team-member" data-item="${encodeObj(m)}">Edit</button>
          <button class="me-btn me-del" data-action="delete-team-member" data-id="${m.id}">Delete</button>
        </div>
      </div>
    `).join('');
  } catch (err) {
    grid.innerHTML = `<div style="grid-column:1/-1;text-align:center;padding:40px;color:var(--muted)">Could not load the team</div>`;
  }
}

function showTeamModal() {
  editingTeamId = null;
  pendingPhotoData = null;
  document.getElementById('team-modal-title').textContent = 'Add team member';
  ['id', 'name', 'role', 'avatar'].forEach(f => document.getElementById('tm-' + f).value = '');
  document.getElementById('tm-photo-file').value = '';
  document.getElementById('tm-photo-preview').style.display = 'none';
  document.getElementById('teamModal').classList.add('show');
}
function openEditTeamModal(member) {
  editingTeamId = member.id;
  pendingPhotoData = null;
  document.getElementById('team-modal-title').textContent = 'Edit team member';
  document.getElementById('tm-id').value = member.id;
  document.getElementById('tm-name').value = member.name;
  document.getElementById('tm-role').value = member.role || '';
  document.getElementById('tm-avatar').value = member.avatar || '';
  document.getElementById('tm-photo-file').value = '';
  const preview = document.getElementById('tm-photo-preview');
  if (member.photo) { preview.src = member.photo; preview.style.display = 'block'; }
  else { preview.style.display = 'none'; }
  document.getElementById('teamModal').classList.add('show');
}
function hideTeamModal() { document.getElementById('teamModal').classList.remove('show'); }

async function submitTeamMember() {
  const payload = {
    name: document.getElementById('tm-name').value.trim(),
    role: document.getElementById('tm-role').value.trim(),
    avatar: document.getElementById('tm-avatar').value.trim() || '👤',
  };
  if (pendingPhotoData) payload.photo = pendingPhotoData;
  if (!payload.name) { toast('Name is required'); return; }
  try {
    if (editingTeamId) {
      await api(`/team/${editingTeamId}`, { method: 'PUT', body: JSON.stringify(payload) });
      toast('Team member updated');
    } else {
      await api('/team', { method: 'POST', body: JSON.stringify(payload) });
      toast('Team member added!');
    }
    hideTeamModal();
    loadTeam();
  } catch (err) { toast(err.message); }
}
async function deleteTeamMember(id) {
  if (!confirm('Remove this team member?')) return;
  try { await api(`/team/${id}`, { method: 'DELETE' }); toast('Team member removed'); loadTeam(); }
  catch (err) { toast(err.message); }
}
document.getElementById('teamModal').addEventListener('click', e => { if (e.target === document.getElementById('teamModal')) hideTeamModal(); });

// ───────────────────────── delivery staff ─────────────────────────
let editingDeliveryId = null;

async function loadDeliveryStaff() {
  const grid = document.getElementById('delivery-editor-grid');
  grid.innerHTML = `<div style="grid-column:1/-1;text-align:center;padding:40px;color:var(--muted)">Loading…</div>`;
  try {
    const people = await api('/delivery-people');
    if (!people.length) {
      grid.innerHTML = `<div style="grid-column:1/-1;text-align:center;padding:40px;color:var(--muted);border:1px dashed var(--border);border-radius:12px">No delivery staff added yet.</div>`;
      return;
    }
    grid.innerHTML = people.map(p => `
      <div class="me-card">
        <div class="me-card-top">
          <div class="me-emoji">🚴</div>
          <div class="me-info">
            <div class="me-name">${escapeHtml(p.name)} ${!p.registered ? '<span style="color:var(--muted);font-weight:400">(password setup needed)</span>' : p.active ? '' : '<span style="color:var(--muted);font-weight:400">(inactive)</span>'}</div>
            <div class="me-cat">${escapeHtml(p.phone || 'No phone on file')}</div>
          </div>
        </div>
        <div class="me-actions">
          ${document.body.dataset.adminRole === 'super_admin' ? `
          <button class="me-btn" data-action="edit-delivery-person" data-item="${encodeObj(p)}">Edit</button>
          <button class="me-btn" data-action="reset-delivery-password" data-id="${p.id}">Reset password</button>
          <button class="me-btn" data-action="toggle-delivery-person" data-id="${p.id}">${p.active ? 'Deactivate' : 'Activate'}</button>
          <button class="me-btn me-del" data-action="delete-delivery-person" data-id="${p.id}">Delete</button>` : ''}
        </div>
      </div>
    `).join('');
  } catch (err) {
    grid.innerHTML = `<div style="grid-column:1/-1;text-align:center;padding:40px;color:var(--muted)">Could not load delivery staff</div>`;
  }
}

function showDeliveryModal() {
  editingDeliveryId = null;
  document.getElementById('delivery-modal-title').textContent = 'Add delivery person';
  ['id', 'name', 'phone', 'password'].forEach(f => document.getElementById('dp-' + f).value = '');
  document.getElementById('dp-password').required = true;
  document.getElementById('deliveryModal').classList.add('show');
}
function openEditDeliveryModal(person) {
  editingDeliveryId = person.id;
  document.getElementById('delivery-modal-title').textContent = 'Edit delivery person';
  document.getElementById('dp-id').value = person.id;
  document.getElementById('dp-name').value = person.name;
  document.getElementById('dp-phone').value = person.phone || '';
  document.getElementById('dp-password').value = '';
  document.getElementById('dp-password').required = false;
  document.getElementById('deliveryModal').classList.add('show');
}
function hideDeliveryModal() { document.getElementById('deliveryModal').classList.remove('show'); }

async function submitDeliveryPerson() {
  const payload = {
    name: document.getElementById('dp-name').value.trim(),
    phone: document.getElementById('dp-phone').value.trim(),
  };
  const password = document.getElementById('dp-password').value;
  if (password) payload.password = password;
  if (!payload.name) { toast('Name is required'); return; }
  try {
    if (editingDeliveryId) {
      await api(`/delivery-people/${editingDeliveryId}`, { method: 'PUT', body: JSON.stringify(payload) });
      toast('Delivery person updated');
    } else {
      await api('/delivery-people', { method: 'POST', body: JSON.stringify(payload) });
      toast('Delivery person added!');
    }
    hideDeliveryModal();
    loadDeliveryStaff();
  } catch (err) { toast(err.message); }
}
async function toggleDeliveryPerson(id) {
  try { await api(`/delivery-people/${id}/toggle`, { method: 'POST' }); loadDeliveryStaff(); }
  catch (err) { toast(err.message); }
}
async function deleteDeliveryPerson(id) {
  if (!confirm('Remove this delivery person?')) return;
  try { await api(`/delivery-people/${id}`, { method: 'DELETE' }); toast('Delivery person removed'); loadDeliveryStaff(); }
  catch (err) { toast(err.message); }
}
async function resetDeliveryPassword(id) {
  const password = prompt('Enter a new password with at least 12 characters:');
  if (password === null) return;
  try {
    await api(`/delivery-people/${id}/password`, { method: 'POST', body: JSON.stringify({ password }) });
    toast('Delivery password reset');
  } catch (err) { toast(err.message); }
}
document.getElementById('deliveryModal').addEventListener('click', e => { if (e.target === document.getElementById('deliveryModal')) hideDeliveryModal(); });

async function loadAdminRoles() {
  const grid = document.getElementById('admin-roles-grid');
  grid.innerHTML = '<div style="grid-column:1/-1;text-align:center;padding:24px;color:var(--muted)">Loading…</div>';
  try {
    const roles = await api('/roles');
    if (!roles.length) {
      grid.innerHTML = '<div style="grid-column:1/-1;text-align:center;padding:24px;color:var(--muted)">No role assignments found.</div>';
      return;
    }
    grid.innerHTML = roles.map(account => `
      <div class="me-card">
        <div class="me-info">
          <div class="me-name">${escapeHtml(account.email)} ${account.hasClerkUser ? '' : '<span style="color:var(--muted);font-weight:400">(awaiting Clerk sign-in)</span>'}</div>
          <div class="me-cat">${account.role === 'super_admin' ? 'Super Admin' : 'Admin'} · ${account.active ? 'Active' : 'Inactive'}</div>
        </div>
        <div class="me-actions">
          <button class="me-btn" data-action="toggle-admin-active" data-email="${escapeHtml(account.email)}" data-active="${account.active}">${account.active ? 'Deactivate' : 'Activate'}</button>
        </div>
      </div>
    `).join('');
  } catch (err) {
    grid.innerHTML = '<div style="grid-column:1/-1;text-align:center;padding:24px;color:var(--muted)">Could not load administrators.</div>';
    toast(err.message || 'Could not load administrators.');
  }
}

async function assignAdminRole() {
  const email = document.getElementById('admin-role-email').value.trim();
  const role = document.getElementById('admin-role-select').value;
  if (!email) { toast('Enter an email address'); return; }
  try {
    await api('/roles', { method: 'POST', body: JSON.stringify({ email, role }) });
    document.getElementById('admin-role-email').value = '';
    toast('Administrator role saved');
    await loadAdminRoles();
  } catch (err) { toast(err.message || 'Could not assign the administrator role'); }
}

async function toggleAdminActive(email, active) {
  if (!confirm(`${active ? 'Deactivate' : 'Activate'} ${email}?`)) return;
  try {
    await api(`/roles/${encodeURIComponent(email)}/active`, {
      method: 'POST', body: JSON.stringify({ active: !active }),
    });
    toast(`Administrator ${active ? 'deactivated' : 'activated'}`);
    await loadAdminRoles();
  } catch (err) { toast(err.message || 'Could not update administrator access'); }
}

// ───────────────────────── site content ─────────────────────────
const CONTENT_FIELDS = [
  'phone_display', 'email', 'address_short', 'address_full',
  'hero_title_line1', 'hero_title_line2', 'hero_title_em', 'hero_sub',
  'stat_years', 'stat_dishes', 'stat_guests',
];
async function loadContent() {
  try {
    const data = await api('/content');
    CONTENT_FIELDS.forEach(f => {
      const el = document.getElementById('c-' + f);
      if (el && data[f] !== undefined) el.value = data[f];
    });
  } catch (err) { toast(err.message); }
}
async function saveContent() {
  const payload = {};
  CONTENT_FIELDS.forEach(f => {
    const el = document.getElementById('c-' + f);
    if (el) payload[f] = el.value;
  });
  try {
    await api('/content', { method: 'POST', body: JSON.stringify(payload) });
    toast('Changes saved!');
  } catch (err) { toast(err.message); }
}

loadDashboard();
