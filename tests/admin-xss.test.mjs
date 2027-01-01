import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const dashboardCopies = [
  new URL("../app/static/js/admin.js", import.meta.url),
  new URL("../static-pages/js/admin.js", import.meta.url),
];

for (const path of dashboardCopies) {
  test(`customer markup is rendered as text in ${path.pathname}`, async () => {
    const source = await readFile(path, "utf8");
    const helpers = [...source.matchAll(/function escapeHtml\(value\) \{[\s\S]*?\n\}/g)];
    assert.equal(helpers.length, 1, "dashboard should define one HTML escaping helper");
    assert.match(source, /<td>\$\{escapeHtml\(o\.customer_name\)\}<\/td>/);

    const escapeHtml = new Function(`${helpers[0][0]}\nreturn escapeHtml;`)();
    const customerName = '<img src=x onerror="alert(1)">';
    const renderedCell = `<td>${escapeHtml(customerName)}</td>`;

    assert.equal(renderedCell, "<td>&lt;img src=x onerror=&quot;alert(1)&quot;&gt;</td>");
    assert.doesNotMatch(renderedCell, /<img\b/i);
  });
}
