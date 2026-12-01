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
    state.loggedIn = true; state.role = "sales_staff"; state.activeUserId = "U-004";
    let message = "", openForm = null;
    persistWorkspace = () => true;
    function render() {}
    function closeDialog() { openForm = null; }
    function toast(text) { message = text; }
    function formError(text) { message = text; return false; }
    function showForm(title, fields, submit) { openForm = { title, fields, submit }; }
    function formData(values) { return { get: key => values[key] ?? null, has: key => key in values, getAll: key => [].concat(values[key] ?? []) }; }
    state.customers = [
      { id: "KH-001", name: "Công ty Minh An", contact: "Nguyễn Văn Minh", type: "Bán sỉ", kind: "business", phone: "0901000001", email: "", tax: "0101234567", address: "1 Láng Hạ", shippingAddresses: ["1 Láng Hạ", "Kho Cầu Giấy"], invoiceAddress: "", ar: 0 },
      { id: "KH-002", name: "Trần Văn Hùng", contact: "Trần Văn Hùng", type: "Bán lẻ", kind: "individual", phone: "0901000003", email: "", tax: "", address: "5 Kim Mã", ar: 0 }
    ];
    const base = { name: "Nhà hàng Sen Vàng", contact: "Lê Thu Hà", type: "Bán sỉ", kind: "individual", phone: "0912345678", email: "", tax: "", invoiceAddress: "", address: "12 Hàng Bài", extraAddress: [], extraRecipient: [], extraPhone: [] };
  `);
  return run;
}

test("legal entity type is chosen separately from the wholesale or retail group", () => {
  const run = fixture();
  run("showCustomerForm()");
  assert.match(run("openForm.fields"), /<select[^>]*name="kind"/);
  run("openForm.submit(formData(base))");
  const household = JSON.parse(run('JSON.stringify(state.customers.find(item => item.name === "Nhà hàng Sen Vàng"))'));
  assert.equal(household.type, "Bán sỉ");
  assert.equal(household.kind, "individual");
  assert.match(household.id, /^KH-/);
  run('showCustomerForm(); openForm.submit(formData({ ...base, name: "Công ty Lẻ", phone: "0912000000", type: "Bán lẻ", kind: "business", tax: "0109876543-001" }))');
  const company = JSON.parse(run('JSON.stringify(state.customers.find(item => item.name === "Công ty Lẻ"))'));
  assert.equal(company.type, "Bán lẻ");
  assert.equal(company.kind, "business");
});

test("a business profile needs a valid tax code, and an invalid kind is rejected", () => {
  const run = fixture();
  const count = () => run("state.customers.length");
  run('showCustomerForm(); openForm.submit(formData({ ...base, kind: "business", tax: "" }))');
  assert.match(run("message"), /mã số thuế/i);
  run('openForm.submit(formData({ ...base, kind: "business", tax: "12AB" }))');
  assert.match(run("message"), /mã số thuế/i);
  run('openForm.submit(formData({ ...base, kind: "alien" }))');
  assert.match(run("message"), /pháp nhân/i);
  assert.equal(count(), 2);
});

test("customer search matches the customer code together with the group filter", () => {
  const run = fixture();
  run('state.ui.customerSearch = "kh-001"');
  assert.deepEqual(Array.from(run("filteredCustomers().map(item => item.id)")), ["KH-001"]);
  run('state.ui.customerFilter = "retail"');
  assert.deepEqual(Array.from(run("filteredCustomers().map(item => item.id)")), []);
});

test("wholesale addresses keep their own recipient and phone under one customer code", () => {
  const run = fixture();
  run('showCustomerForm("KH-001")');
  assert.match(run("openForm.fields"), /name="extraRecipient"/);
  run(`openForm.submit(formData({ ...base, name: "Công ty Minh An", contact: "Nguyễn Văn Minh", phone: "0901000001", kind: "business", tax: "0101234567", address: "1 Láng Hạ",
    extraAddress: ["Kho Cầu Giấy", "Chi nhánh Hải Phòng", ""], extraRecipient: ["Phạm Thủ Kho", "Lê Nhận", ""], extraPhone: ["0903000001", "0903000002", ""] }))`);
  assert.equal(run("state.customers.length"), 2);
  const entries = JSON.parse(run('JSON.stringify(customerShippingEntries(customerById("KH-001")))'));
  assert.deepEqual(entries.map((entry) => entry.address), ["1 Láng Hạ", "Kho Cầu Giấy", "Chi nhánh Hải Phòng"]);
  assert.deepEqual(entries[2], { address: "Chi nhánh Hải Phòng", recipient: "Lê Nhận", phone: "0903000002" });
  assert.deepEqual(Array.from(run('customerShippingAddresses(customerById("KH-001"))')), ["1 Láng Hạ", "Kho Cầu Giấy", "Chi nhánh Hải Phòng"]);
  assert.match(run('shippingAddressFields(customerById("KH-001"))'), /Chi nhánh Hải Phòng · Lê Nhận · 0903000002/);
});

test("editing a customer keeps the contact person the form does not show", () => {
  const run = fixture();
  run(`showCustomerForm("KH-001"); openForm.submit(formData({ ...base, name: "Công ty Minh An", phone: "0901000001", kind: "business", tax: "0101234567", address: "1 Láng Hạ" }))`);
  assert.equal(run('customerById("KH-001").contact'), "Nguyễn Văn Minh");
});

test("an address row missing its address or with a bad phone is not saved", () => {
  const run = fixture();
  const before = run('JSON.stringify(customerById("KH-001"))');
  const edit = (extra) => run(`showCustomerForm("KH-001"); openForm.submit(formData({ ...base, name: "Công ty Minh An", phone: "0901000001", kind: "business", tax: "0101234567", address: "1 Láng Hạ", ...${JSON.stringify(extra)} }))`);
  edit({ extraAddress: [""], extraRecipient: ["Người nhận"], extraPhone: ["0903000001"] });
  assert.match(run("message"), /thiếu địa chỉ/i);
  edit({ extraAddress: ["Kho mới"], extraRecipient: ["Người nhận"], extraPhone: ["12"] });
  assert.match(run("message"), /điện thoại/i);
  assert.equal(run('JSON.stringify(customerById("KH-001"))'), before);
});

test("an order cannot use an address saved for another customer", () => {
  const run = fixture();
  assert.equal(run('selectedShippingAddress(formData({ savedAddress: "Kho Cầu Giấy" }), customerById("KH-001"))'), "Kho Cầu Giấy");
  assert.equal(run('selectedShippingAddress(formData({ savedAddress: "Kho Cầu Giấy" }), customerById("KH-002"))'), "");
});
