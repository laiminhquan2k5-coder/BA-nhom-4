const { test } = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { join } = require("node:path");
const vm = require("node:vm");

function fixture() {
  const ctx = vm.createContext({ Intl, structuredClone, document: { getElementById: () => null, querySelector: () => null } });
  const run = (code) => vm.runInContext(code, ctx);
  for (const file of ["data.js", "ui.js", "workspace.js", "workflows.js", "management.js", "views.js"]) vm.runInContext(readFileSync(join(__dirname, file), "utf8"), ctx, { filename: file });
  const app = readFileSync(join(__dirname, "app.js"), "utf8");
  const start = app.indexOf("function printRecord(");
  run(app.slice(start, app.indexOf("\n}\n", start) + 2));
  run(`
    state.loggedIn = true; state.role = "sales_manager"; state.activeUserId = "U-003";
    let message = "", openForm = null, printed = "";
    const window = { open: () => ({ document: { write(html) { printed = html; }, close() {} } }) };
    persistWorkspace = () => true;
    function render() {}
    function closeDialog() { openForm = null; }
    function toast(text) { message = text; }
    function formError(text) { message = text; return false; }
    function showForm(title, fields, submit) { openForm = { title, fields, submit }; }
    function formData(values) { return { get: key => values[key] ?? null, has: key => key in values, getAll: key => [].concat(values[key] ?? []) }; }
    const product = (sku, name, category, origin, status = "product_active") => ({ sku, name, category, origin, volume: "750 ml", abv: "13%", unit: "Chai", retail: 900000, wholesale: 800000, min: 0, supplier: "", physical: 10, held: 0, damaged: 0, status });
    state.products = [
      product("SW-0001", "Château Lumières 2019", "Vang đỏ", "Pháp"),
      product("SW-0002", "Barolo Classico", "Vang đỏ", "Ý"),
      product("SW-0003", "Chablis Premier Cru", "Vang trắng", "Pháp"),
      product("SW-0004", "Bordeaux Cũ", "Vang đỏ", "Pháp", "product_inactive")
    ];
    const newWine = { sku: "SW-0100", name: "Rioja Reserva", category: "Vang đỏ", unit: "Thùng", retail: "5400000", wholesale: "4800000", min: "0", supplier: "", origin: "Tây Ban Nha", volume: "6 chai / thùng", abv: "14%", description: "Vang Tempranillo ủ sồi 24 tháng", conversion: "6" };
  `);
  return run;
}

test("new product picks packaging from the catalog and stores description and conversion factor", async () => {
  const run = fixture();
  run("showProductForm()");
  assert.match(run("openForm.fields"), /<select[^>]*name="volume"/);
  assert.match(run("openForm.fields"), /name="description"/);
  assert.match(run("openForm.fields"), /name="conversion"/);
  run('openForm.submit(formData({ ...newWine, volume: "Tự nhập 999 ml" }))');
  assert.match(run("message"), /quy cách/i);
  run('openForm.submit(formData({ ...newWine, conversion: "0" }))');
  assert.match(run("message"), /quy đổi/i);
  run('openForm.submit(formData({ ...newWine, conversion: "-2" }))');
  assert.match(run("message"), /quy đổi/i);
  assert.equal(run('state.products.some(item => item.sku === "SW-0100")'), false);
  run("openForm.submit(formData(newWine))");
  const saved = JSON.parse(run('JSON.stringify(productBySku("SW-0100"))'));
  assert.equal(saved.volume, "6 chai / thùng");
  assert.equal(saved.description, "Vang Tempranillo ủ sồi 24 tháng");
  assert.equal(saved.conversion, 6);
});

test("conversion factor stays optional, and a bad edit keeps the saved version", async () => {
  const run = fixture();
  run('showProductForm(); openForm.submit(formData({ ...newWine, conversion: "" }))');
  assert.equal(run('productBySku("SW-0100").conversion'), null);
  run('showProductForm("SW-0100"); openForm.submit(formData({ ...newWine, description: "Mô tả mới", conversion: "-1", retail: "1" }))');
  const kept = JSON.parse(run('JSON.stringify(productBySku("SW-0100"))'));
  assert.equal(kept.description, "Vang Tempranillo ủ sồi 24 tháng");
  assert.equal(kept.retail, 5400000);
  run('showProductForm("SW-0100"); openForm.submit(formData({ ...newWine, description: "Mô tả mới", conversion: "12", retail: "5500000" }))');
  assert.equal(run('productBySku("SW-0100").description'), "Mô tả mới");
  assert.equal(run('productBySku("SW-0100").conversion'), 12);
});

test("an existing packaging value outside the catalog can still be kept when editing", () => {
  const run = fixture();
  run('productBySku("SW-0001").volume = "Hộp gỗ đặc biệt"');
  run('showProductForm("SW-0001")');
  assert.match(run("openForm.fields"), /<option value="Hộp gỗ đặc biệt" selected>/);
  run('openForm.submit(formData({ ...newWine, sku: "SW-0001", name: "Château Lumières 2019", volume: "Hộp gỗ đặc biệt", conversion: "" }))');
  assert.equal(run('productBySku("SW-0001").volume'), "Hộp gỗ đặc biệt");
  assert.equal(run('productBySku("SW-0001").name'), "Château Lumières 2019");
});

test("catalog search combines keyword, wine type, origin and status, and clearing restores the list", () => {
  const run = fixture();
  const skus = () => Array.from(run("filteredProducts().map(item => item.sku)"));
  run('state.ui.productCategory = "Vang đỏ"; state.ui.productOrigin = "Pháp"');
  assert.deepEqual(skus(), ["SW-0001", "SW-0004"]);
  run('state.ui.productFilter = "active"');
  assert.deepEqual(skus(), ["SW-0001"]);
  run('state.ui.productSearch = "barolo"');
  assert.deepEqual(skus(), []);
  run("render = () => {}; clearActiveFilters()");
  assert.equal(skus().length, 4);
  assert.match(run("viewProducts()"), /data-product-filter="productCategory"/);
  assert.match(run("viewProducts()"), /<option value="Ý">/);
});

test("a warehouse manager can manage products only after the director grants it in the matrix", () => {
  const run = fixture();
  run('state.role = "warehouse_manager"');
  assert.equal(run('["new-product", "edit-product", "toggle-product"].some(action => actionRoles(action).includes("warehouse_manager"))'), false);
  run('state.settings.actionRoles = { "new-product": ["director", "sales_manager", "warehouse_manager"] }');
  assert.equal(run('["new-product", "edit-product", "toggle-product"].every(action => actionRoles(action).includes("warehouse_manager"))'), true);
});

test("printed order lists each line's recorded unit price, not the current list price", () => {
  const run = fixture();
  run(`state.orders = [{ code: "SO-1", customerId: "", lines: [{ sku: "SW-0001", qty: 2, price: 850000 }, { sku: "SW-0002", qty: 1, price: 700000 }], total: 2400000 }];
       productBySku("SW-0001").wholesale = 999000;
       printRecord("order", "SO-1")`);
  const html = run("printed");
  assert.match(html, /Đơn giá/);
  assert.match(html, /850\.000/);
  assert.match(html, /1\.700\.000/);
  assert.match(html, /700\.000/);
  assert.equal(/999\.000/.test(html), false);
});
