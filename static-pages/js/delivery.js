const DELIVERY_STATUS_LABEL = { ready: 'Ready', delivered: 'Delivered' };

function deliveryText(parent, tag, className, value) {
  const element = document.createElement(tag);
  if (className) element.className = className;
  element.textContent = value;
  parent.appendChild(element);
  return element;
}

function deliveryMessage(message) {
  const error = document.getElementById('delivery-error');
  error.textContent = message;
  error.hidden = !message;
}

async function responseJson(response) {
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || 'Request failed.');
  return data;
}

function renderDeliveryOrder(order) {
  const card = document.createElement('article');
  card.className = 'dl-card';
  const top = document.createElement('div');
  top.className = 'dl-top';
  deliveryText(top, 'strong', '', order.order_number);
  deliveryText(top, 'span', 'dl-status', DELIVERY_STATUS_LABEL[order.status] || order.status);
  card.appendChild(top);

  const customer = document.createElement('div');
  customer.className = 'dl-customer';
  customer.appendChild(document.createTextNode(`${order.customer_name || 'Customer'} · `));
  const phone = document.createElement('a');
  const safePhone = String(order.customer_phone || '').replace(/[^\d+]/g, '');
  phone.href = `tel:${safePhone}`;
  phone.textContent = order.customer_phone || '';
  customer.appendChild(phone);
  card.appendChild(customer);

  const address = document.createElement('div');
  address.className = 'dl-address';
  deliveryText(address, 'span', 'dl-address-id', `Address ID: ${order.delivery_address_id ?? '—'}`);
  deliveryText(address, 'span', 'dl-area', `Area: ${order.delivery_city || 'Not specified'}`);
  const addressText = [order.delivery_address, order.delivery_city, order.delivery_pincode].filter(Boolean).join(', ');
  const mapLink = document.createElement('a');
  mapLink.href = `https://maps.google.com/?q=${encodeURIComponent(addressText)}`;
  mapLink.target = '_blank';
  mapLink.rel = 'noopener';
  mapLink.textContent = addressText;
  address.appendChild(mapLink);
  card.appendChild(address);

  deliveryText(card, 'div', 'dl-items', order.items.map(item => `${item.qty}× ${item.name}`).join(', '));
  deliveryText(card, 'div', 'dl-total', `₹${order.total} · ${order.channel === 'cod' ? 'Cash on delivery' : order.channel}`);
  if (order.status === 'ready') {
    const actions = document.createElement('div');
    actions.className = 'dl-actions';
    const button = deliveryText(actions, 'button', 'dl-btn dl-btn-deliver', 'Mark delivered');
    button.type = 'button';
    button.dataset.action = 'mark-delivered';
    button.dataset.id = order.id;
    button.dataset.cod = String(order.channel === 'cod');
    card.appendChild(actions);
  }
  return card;
}

async function loadDeliveryOrders() {
  const work = document.getElementById('delivery-work');
  const login = document.getElementById('delivery-panel-login');
  const list = document.getElementById('delivery-orders');
  const signout = document.getElementById('delivery-signout');
  const name = sessionStorage.getItem('surenDeliveryName') || 'Delivery partner';
  try {
    deliveryMessage('');
    const orders = await responseJson(await fetch('/api/delivery/orders'));
    login.hidden = true;
    work.hidden = false;
    signout.hidden = false;
    document.getElementById('delivery-welcome').textContent = `Signed in as ${name}`;
    list.replaceChildren();
    if (!orders.length) {
      deliveryText(list, 'p', 'dl-empty', 'No orders are assigned to you.');
    } else {
      orders.forEach(order => list.appendChild(renderDeliveryOrder(order)));
    }
  } catch (error) {
    work.hidden = true;
    signout.hidden = true;
    const message = error instanceof Error ? error.message : 'Could not load assigned deliveries.';
    if (/session is unavailable|authentication|required/i.test(message)) {
      sessionStorage.removeItem('surenDeliveryToken');
      sessionStorage.removeItem('surenDeliveryName');
      login.hidden = false;
      deliveryMessage('Your delivery session has expired. Please sign in again.');
      return;
    }
    deliveryMessage(message);
  }
}

document.getElementById('delivery-login-form').addEventListener('submit', async event => {
  event.preventDefault();
  const form = event.currentTarget;
  const button = form.querySelector('button[type="submit"]');
  button.disabled = true;
  deliveryMessage('');
  try {
    const credentials = Object.fromEntries(new FormData(form));
    const session = await responseJson(await fetch('/api/delivery/login', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(credentials),
    }));
    sessionStorage.setItem('surenDeliveryName', session.name);
    form.reset();
    await loadDeliveryOrders();
  } catch {
    deliveryMessage('Invalid name, mobile number, or password.');
  } finally {
    button.disabled = false;
  }
});

async function markDelivered(orderId, isCod) {
  const codCollected = isCod ? confirm('Did you collect the cash payment for this order?') : false;
  if (isCod && !codCollected) return;
  if (!confirm('Mark this order as delivered?')) return;
  try {
    await responseJson(await fetch(`/api/delivery/orders/${encodeURIComponent(orderId)}/deliver`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ cod_collected: codCollected }),
    }));
    await loadDeliveryOrders();
  } catch (error) {
    deliveryMessage(error instanceof Error ? error.message : 'Could not update this order.');
  }
}

document.addEventListener('click', async event => {
  const target = event.target;
  if (!(target instanceof Element)) return;
  const passwordToggle = target.closest('[data-password-toggle]');
  if (passwordToggle) {
    const input = document.getElementById(passwordToggle.dataset.passwordToggle);
    if (input instanceof HTMLInputElement) {
      input.type = input.type === 'password' ? 'text' : 'password';
      passwordToggle.textContent = input.type === 'password' ? 'Show' : 'Hide';
    }
    return;
  }
  const button = target.closest('[data-action="mark-delivered"]');
  if (button) {
    await markDelivered(Number(button.dataset.id), button.dataset.cod === 'true');
    return;
  }
  if (target.closest('[data-action="delivery-logout"]')) {
    let logoutError = '';
    try {
      await responseJson(await fetch('/api/delivery/logout', { method: 'POST' }));
    } catch {
      logoutError = 'Could not revoke the delivery session. It will still expire automatically.';
    } finally {
      sessionStorage.removeItem('surenDeliveryName');
      document.getElementById('delivery-work').hidden = true;
      document.getElementById('delivery-panel-login').hidden = false;
      document.getElementById('delivery-signout').hidden = true;
      deliveryMessage(logoutError);
    }
  }
});

(async () => {
  await window.SUREN_BRIDGE_READY;
  if (sessionStorage.getItem('surenDeliveryToken')) await loadDeliveryOrders();
  window.setInterval(() => {
    if (sessionStorage.getItem('surenDeliveryToken')) void loadDeliveryOrders();
  }, 20000);
})();
