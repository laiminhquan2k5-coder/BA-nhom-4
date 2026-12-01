const { test } = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { join } = require("node:path");
const vm = require("node:vm");

function fixture() {
  const ctx = vm.createContext({ Intl, structuredClone, document: { getElementById: () => null } });
  const run = (code) => vm.runInContext(code, ctx);
  for (const file of ["data.js", "ui.js", "workspace.js", "workflows.js", "management.js", "views.js"]) vm.runInContext(readFileSync(join(__dirname, file), "utf8"), ctx, { filename: file });
  const app = readFileSync(join(__dirname, "app.js"), "utf8");
  run(app.slice(app.indexOf("function routeAllowed("), app.indexOf("function renderShell(")));
  run(`
    state.loggedIn = true; state.role = "director";
    let dialog = null;
    function showDialog(options) { dialog = options; }
    function toast() {}
    state.products = [{ sku: "SW-1", name: "Barolo", unit: "Chai" }, { sku: "SW-2", name: "Chianti", unit: "Chai" }, { sku: "SW-9", name: "Chưa bán", unit: "Chai" }];
    state.orders = [
      { code: "SO-1", customerId: "KH-1", type: "Bán lẻ", created: "02/11/2026", status: "completed", total: 2000000, paid: 2000000, lines: [{ sku: "SW-1", qty: 2, price: 1 }, { sku: "SW-2", qty: 1, price: 1 }] },
      { code: "SO-2", customerId: "KH-1", type: "Bán lẻ", created: "05/11/2026", status: "pending_payment", total: 3000000, paid: 1000000, lines: [{ sku: "SW-2", qty: 3, price: 1 }] }
    ];
    state.receipts = [{ code: "PN-1", eta: "01/11/2026", status: "completed", lines: [{ sku: "SW-1", ordered: 10, received: 9 }] }];
    state.customers = [{ id: "KH-1", name: "Nhà hàng Sen Vàng", type: "Bán sỉ", contact: "", phone: "", ar: 0 }];
    state.contracts = [{ code: "HD-1", customerId: "KH-1", value: 10000000, paid: 4000000, status: "active", due: "31/12/2099", owner: "" }];
    state.payments = [
      { id: "PAY-1", record: "HD-1", customerId: "KH-1", amount: 4000000, date: "03/11/2026", method: "Chuyển khoản", reference: "FT-1", status: "confirmed", proofName: "uy-nhiem-chi.pdf" },
      { id: "PAY-2", record: "HD-1", customerId: "KH-1", amount: 3000000, date: "04/11/2026", method: "Chuyển khoản", reference: "FT-2", status: "pending_confirm" },
      { id: "PAY-3", record: "SO-2", customerId: "KH-1", amount: 1000000, date: "05/11/2026", method: "Tiền mặt", reference: "PT-3", status: "confirmed" }
    ];
    state.documents = [{ code: "HĐ-0001", type: "Hóa đơn", record: "HD-1", date: "03/11/2026", amount: 4000000, file: "hoa-don.pdf" }];
    const codes = (sku, type) => productTransactions(sku, type).map(row => row.code).join();
  `);
  return run;
}

test("product history lists sales orders and receipts with code, date, quantity and link", () => {
  const run = fixture();
  assert.equal(run('codes("SW-1")'), "SO-1,PN-1");
  assert.equal(run('codes("SW-2")'), "SO-2,SO-1");
  const receipt = JSON.parse(run('JSON.stringify(productTransactions("SW-1").find(row => row.code === "PN-1"))'));
  assert.equal(receipt.date, "01/11/2026");
  assert.equal(receipt.qty, 9);
  assert.equal(receipt.href, "#/receipts/PN-1");
  assert.equal(run('productTransactions("SW-1").find(row => row.code === "SO-1").qty'), 2);
  assert.equal(run('codes("SW-1", "receipt")'), "PN-1");
  assert.equal(run('codes("SW-1", "order")'), "SO-1");
  assert.equal(run('codes("SW-9")'), "");
  run('showProductTransactions("SW-1")');
  assert.match(run("dialog.body"), /href="#\/orders\/SO-1"/);
  assert.match(run("dialog.body"), /href="#\/receipts\/PN-1"/);
});

test("product history hides document types outside the viewer's permissions", () => {
  const run = fixture();
  run('state.role = "sales_staff"');
  assert.equal(run('codes("SW-1")'), "SO-1");
  run('showProductTransactions("SW-1")');
  assert.equal(/PN-1|Phiếu nhập/.test(run("dialog.body")), false);
  run('state.role = "warehouse_staff"');
  assert.equal(run('codes("SW-1")'), "PN-1");
});

test("customer debt shows each order or contract with confirmed, pending and remaining amounts and documents", () => {
  const run = fixture();
  run('state.role = "accountant"');
  const html = run('customerDetailHtml(customerById("KH-1"))');
  const debt = html.slice(html.indexOf("Công nợ theo đơn"), html.indexOf("Lịch sử thanh toán"));
  const rowOf = (code) => debt.slice(debt.indexOf(code), debt.indexOf("</a>", debt.indexOf(code)));
  assert.match(rowOf("HD-1"), /Đã thu 4\.000\.000/);
  assert.match(rowOf("HD-1"), /Chờ xác nhận 3\.000\.000/);
  assert.match(rowOf("HD-1"), /6\.000\.000/);
  assert.match(rowOf("HD-1"), /HĐ-0001/);
  assert.match(rowOf("SO-2"), /Thanh toán một phần/);
  assert.match(rowOf("SO-2"), /Chưa có hóa đơn/);
  assert.match(html, /uy-nhiem-chi\.pdf/);
  assert.match(html, /PAY-3[\s\S]*Chưa có tệp chứng từ/);
});

test("customer debt hides amounts from roles without payment access and invoices from roles without document access", () => {
  const run = fixture();
  run('state.role = "warehouse_manager"');
  const hidden = run('customerDetailHtml(customerById("KH-1"))');
  assert.equal(/PAY-|6\.000\.000|Chờ xác nhận/.test(hidden), false);
  run('state.role = "sales_staff"');
  const sales = run('customerDetailHtml(customerById("KH-1"))');
  assert.match(sales, /Chờ xác nhận 3\.000\.000/);
  assert.equal(/HĐ-0001|hoa-don\.pdf/.test(sales), false);
});
