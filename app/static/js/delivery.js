const DELIVERY_API_BASE = window.API_BASE || '';
const deliveryAuth = { registerPhone: '', resetPhone: '', registerToken: '', resetToken: '', timers: {} };

const STATUS_LABEL = { pending: 'New', preparing: 'Preparing', ready: 'Ready for pickup', delivered: 'Delivered' };

function addText(parent, tag, className, value) {
  const element = document.createElement(tag);
  if (className) element.className = className;
  element.textContent = value;
  parent.appendChild(element);
  return element;
}

function showDeliveryError(message) {
  const error = document.getElementById('delivery-error');
  error.textContent = message;
  error.classList.remove('dl-success');
  error.hidden = false;
}

function showDeliveryNotice(message) {
  const notice = document.getElementById('delivery-error');
  notice.textContent = message;
  notice.classList.add('dl-success');
  notice.hidden = false;
}

function showAuthPanel(name) {
  document.querySelectorAll('.dl-auth-panel').forEach(panel => { panel.hidden = panel.id !== `delivery-panel-${name}`; });
  document.getElementById('delivery-work').hidden = true;
}

async function readResponse(response) {
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    if (response.status === 401) showLogin();
    throw new Error(data.error || 'Request failed.');
  }
  return data;
}

function showLogin() {
  showAuthPanel('login');
  document.getElementById('delivery-work').hidden = true;
}

function showWork() {
  document.querySelectorAll('.dl-auth-panel').forEach(panel => { panel.hidden = true; });
  document.getElementById('delivery-work').hidden = false;
}

function startResendCountdown(buttonId, seconds = 60) {
  const button = document.getElementById(buttonId);
  clearInterval(deliveryAuth.timers[buttonId]);
  let remaining = seconds;
  button.disabled = true;
  button.textContent = `Resend code in ${remaining}s`;
  deliveryAuth.timers[buttonId] = setInterval(() => {
    remaining -= 1;
    if (remaining <= 0) {
      clearInterval(deliveryAuth.timers[buttonId]);
      button.disabled = false;
      button.textContent = 'Resend code';
    } else button.textContent = `Resend code in ${remaining}s`;
  }, 1000);
}

function setFormError(id, message) {
  const error = document.getElementById(id);
  error.textContent = message;
  error.hidden = false;
}

function clearFormError(id) {
  const error = document.getElementById(id);
  error.textContent = '';
  error.hidden = true;
}

async function postDelivery(path, payload) {
  const response = await fetch(`${DELIVERY_API_BASE}/api/delivery/${path}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload),
  });
  return readResponse(response);
}

async function requestDeliveryCode(phone, path, errorId, panel, resendId) {
  clearFormError(errorId);
  try {
    const result = await postDelivery(path, { phone });
    if (panel === 'register-otp') deliveryAuth.registerPhone = phone;
    else deliveryAuth.resetPhone = phone;
    showAuthPanel(panel);
    startResendCountdown(resendId, result.resend_after || 60);
  } catch (err) { setFormError(errorId, err.message || 'Could not send a verification code.'); }
}

document.getElementById('delivery-register-phone-form').addEventListener('submit', event => {
  event.preventDefault();
  requestDeliveryCode(document.getElementById('register-phone').value.trim(), 'register/request-otp', 'register-phone-error', 'register-otp', 'register-resend');
});

document.getElementById('delivery-register-otp-form').addEventListener('submit', async event => {
  event.preventDefault(); clearFormError('register-otp-error');
  try {
    const result = await postDelivery('register/verify-otp', { phone: deliveryAuth.registerPhone, code: document.getElementById('register-code').value });
    deliveryAuth.registerToken = result.verification_token;
    showAuthPanel('register-password');
  } catch (err) { setFormError('register-otp-error', err.message); }
});

document.getElementById('delivery-register-password-form').addEventListener('submit', async event => {
  event.preventDefault(); clearFormError('register-password-error');
  const password = document.getElementById('register-password').value;
  const confirm_password = document.getElementById('register-confirm-password').value;
  try {
    await postDelivery('register/complete', { phone: deliveryAuth.registerPhone, verification_token: deliveryAuth.registerToken, password, confirm_password });
    document.getElementById('delivery-phone').value = deliveryAuth.registerPhone;
    document.getElementById('delivery-password').value = '';
    deliveryAuth.registerToken = '';
    showAuthPanel('login'); showDeliveryNotice('Account created. Sign in with your phone number and password.');
  } catch (err) { setFormError('register-password-error', err.message); }
});

document.getElementById('delivery-reset-phone-form').addEventListener('submit', event => {
  event.preventDefault();
  requestDeliveryCode(document.getElementById('reset-phone').value.trim(), 'password-reset/request-otp', 'reset-phone-error', 'reset-otp', 'reset-resend');
});

document.getElementById('delivery-reset-otp-form').addEventListener('submit', async event => {
  event.preventDefault(); clearFormError('reset-otp-error');
  try {
    const result = await postDelivery('password-reset/verify-otp', { phone: deliveryAuth.resetPhone, code: document.getElementById('reset-code').value });
    deliveryAuth.resetToken = result.verification_token;
    showAuthPanel('reset-password');
  } catch (err) { setFormError('reset-otp-error', err.message); }
});

document.getElementById('delivery-reset-password-form').addEventListener('submit', async event => {
  event.preventDefault(); clearFormError('reset-password-error');
  const password = document.getElementById('reset-password').value;
  const confirm_password = document.getElementById('reset-confirm-password').value;
  try {
    await postDelivery('password-reset/complete', { phone: deliveryAuth.resetPhone, verification_token: deliveryAuth.resetToken, password, confirm_password });
    document.getElementById('delivery-phone').value = deliveryAuth.resetPhone;
    document.getElementById('delivery-password').value = '';
    deliveryAuth.resetToken = '';
    showAuthPanel('login'); showDeliveryNotice('Password updated. Sign in with your new password.');
  } catch (err) { setFormError('reset-password-error', err.message); }
});

async function loadOrders() {
  const list = document.getElementById('delivery-orders');
  list.replaceChildren();
  addText(list, 'p', 'dl-empty', 'Loading…');
  try {
    const res = await fetch(DELIVERY_API_BASE + '/api/delivery/orders');
    const orders = await readResponse(res);
    showWork();
    list.replaceChildren();
    if (!orders.length) {
      addText(list, 'p', 'dl-empty', 'No orders assigned to you need delivery right now.');
      return;
    }
    orders.forEach(order => {
      const card = document.createElement('article');
      card.className = 'dl-card';
      const top = document.createElement('div');
      top.className = 'dl-top';
      addText(top, 'strong', '', order.order_number);
      addText(top, 'span', 'dl-status', STATUS_LABEL[order.status] || order.status);
      card.appendChild(top);

      const customer = document.createElement('div');
      customer.className = 'dl-customer';
      customer.appendChild(document.createTextNode((order.customer_name || 'Customer') + ' · '));
      const phone = document.createElement('a');
      const safePhone = String(order.customer_phone || '').replace(/[^\d+]/g, '');
      phone.setAttribute('href', 'tel:' + safePhone);
      phone.textContent = order.customer_phone || '';
      customer.appendChild(phone);
      card.appendChild(customer);

      addText(card, 'div', 'dl-assigned', `Delivering: ${order.delivery_person || 'Delivery staff'}`);
      const address = document.createElement('div');
      address.className = 'dl-address';
      addText(address, 'span', 'dl-address-id', `Address ID: ${order.delivery_address_id ?? '—'}`);
      addText(address, 'span', 'dl-area', `Area: ${order.delivery_city || 'Not specified'}`);
      const mapsUrl = 'https://maps.google.com/?q=' + encodeURIComponent(
        [order.delivery_address, order.delivery_city, order.delivery_pincode].filter(Boolean).join(', ')
      );
      const mapLink = document.createElement('a');
      mapLink.setAttribute('href', mapsUrl);
      mapLink.setAttribute('target', '_blank');
      mapLink.setAttribute('rel', 'noopener');
      mapLink.textContent = [order.delivery_address, order.delivery_city, order.delivery_pincode].filter(Boolean).join(', ');
      address.append(document.createTextNode('📍 '), mapLink);
      card.appendChild(address);

      addText(card, 'div', 'dl-items', order.items.map(item => `${item.qty}× ${item.name}`).join(', '));
      addText(card, 'div', 'dl-total', `₹${order.total} · ${order.channel === 'cod' ? 'Cash on delivery' : order.channel}`);
      if (order.status === 'ready') {
        const actions = document.createElement('div');
        actions.className = 'dl-actions';
        const button = addText(actions, 'button', 'dl-btn dl-btn-deliver', 'Mark delivered');
        button.type = 'button';
        button.dataset.action = 'mark-delivered';
        button.dataset.id = order.id;
        button.dataset.cod = String(order.channel === 'cod');
        card.appendChild(actions);
      } else {
        addText(card, 'p', 'dl-empty', 'The order must be marked ready by an administrator before delivery.');
      }
      list.appendChild(card);
    });
  } catch (err) {
    list.replaceChildren();
    addText(list, 'p', 'dl-empty', err.message || 'Could not load orders.');
  }
}

async function login(event) {
  event.preventDefault();
  const error = document.getElementById('delivery-error');
  error.hidden = true;
  try {
    const res = await fetch(DELIVERY_API_BASE + '/api/delivery/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        phone: document.getElementById('delivery-phone').value.trim(),
        password: document.getElementById('delivery-password').value,
      }),
    });
    await readResponse(res);
    document.getElementById('delivery-password').value = '';
    showWork();
    await loadOrders();
  } catch (err) {
    showDeliveryError(err.message);
  }
}

async function logout() {
  try {
    await fetch(DELIVERY_API_BASE + '/api/delivery/logout', { method: 'POST' });
  } finally {
    showLogin();
    document.getElementById('delivery-orders').replaceChildren();
  }
}

async function markDelivered(orderId, isCod) {
  const codCollected = isCod ? confirm('Did you collect the cash payment for this order?') : false;
  if (isCod && !codCollected) {
    alert('The order cannot be marked delivered until the COD payment is collected.');
    return;
  }
  if (!confirm('Mark this order as delivered?')) return;
  try {
    const res = await fetch(DELIVERY_API_BASE + '/api/delivery/orders/' + orderId + '/deliver', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ cod_collected: codCollected }),
    });
    await readResponse(res);
    loadOrders();
  } catch (err) { alert(err.message || 'Could not update order.'); }
}

// ───────────────────────── event delegation ─────────────────────────
document.addEventListener('click', (e) => {
  const el = e.target.closest('[data-action]');
  if (el) {
    const id = parseInt(el.dataset.id, 10);
    if (el.dataset.action === 'mark-delivered') markDelivered(id, el.dataset.cod === 'true');
    if (el.dataset.action === 'delivery-logout') logout();
    if (el.dataset.action === 'resend-registration') requestDeliveryCode(deliveryAuth.registerPhone, 'register/request-otp', 'register-otp-error', 'register-otp', 'register-resend');
    if (el.dataset.action === 'resend-reset') requestDeliveryCode(deliveryAuth.resetPhone, 'password-reset/request-otp', 'reset-otp-error', 'reset-otp', 'reset-resend');
  }
  const flow = e.target.closest('[data-flow]')?.dataset.flow;
  if (flow) {
    if (flow === 'register-phone') document.getElementById('register-phone').value = document.getElementById('delivery-phone').value;
    if (flow === 'reset-phone') document.getElementById('reset-phone').value = document.getElementById('delivery-phone').value;
    showAuthPanel(flow);
  }
  const toggle = e.target.closest('[data-password-toggle]');
  if (toggle) {
    const input = document.getElementById(toggle.dataset.passwordToggle);
    input.type = input.type === 'password' ? 'text' : 'password';
    toggle.textContent = input.type === 'password' ? 'Show' : 'Hide';
    toggle.setAttribute('aria-label', input.type === 'password' ? 'Show password' : 'Hide password');
  }
});
document.getElementById('delivery-login-form').addEventListener('submit', login);

fetch(DELIVERY_API_BASE + '/api/delivery/orders')
  .then(readResponse)
  .then(() => { showWork(); loadOrders(); })
  .catch(() => showLogin());

setInterval(() => {
  if (!document.getElementById('delivery-work').hidden) loadOrders();
}, 20000);
