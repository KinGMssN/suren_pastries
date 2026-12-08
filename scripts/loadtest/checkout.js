import http from 'k6/http';
import { check, sleep } from 'k6';
import { randomString } from 'https://jslib.k6.io/k6-utils/1.4.0/index.js';

export const options = {
  scenarios: { browsing_and_checkout: { executor: 'constant-vus', vus: 30, duration: '2m' } },
  thresholds: { http_req_failed: ['rate<0.05'], http_req_duration: ['p(95)<1500'] },
};

const base = (__ENV.BASE_URL || 'http://localhost:5000').replace(/\/$/, '');
const headers = { 'Content-Type': 'application/json', Origin: base };

export default function () {
  const home = http.get(`${base}/home`);
  check(home, { 'home loads': r => r.status === 200 });
  const response = http.get(`${base}/api/menu`);
  if (!check(response, { 'menu loads': r => r.status === 200 })) return;
  sleep(Math.random() * 2 + 1);

  if (!__ENV.CUSTOMER_PHONE || !__ENV.CUSTOMER_PASSWORD) return;
  const login = http.post(`${base}/api/customer/login`, JSON.stringify({
    phone: __ENV.CUSTOMER_PHONE, password: __ENV.CUSTOMER_PASSWORD,
  }), { headers });
  if (!check(login, { 'customer login succeeds': r => r.status === 200 })) return;
  const addressResponse = http.get(`${base}/api/customer/addresses`);
  const addresses = addressResponse.json();
  if (!Array.isArray(addresses) || !addresses.length) return;

  const categories = response.json();
  const item = Object.values(categories).flat().find(row => row.in_stock);
  if (!item) return;
  const size = item.sizes?.find(row => row.is_default) || item.sizes?.[0];
  const checkout = http.post(`${base}/api/checkout`, JSON.stringify({
    items: [{ item_id: item.id, size_id: size?.id ?? null, addon_ids: [], quantity: 1 }],
    channel: 'cod', phone: __ENV.CUSTOMER_PHONE,
    address_id: addresses[0].id,
  }), {
    headers: { ...headers, 'Idempotency-Key': `k6-${__VU}-${randomString(24)}` },
  });
  check(checkout, { 'checkout accepted or safely conflicted': r => [200, 409].includes(r.status) });
  sleep(1);
}
