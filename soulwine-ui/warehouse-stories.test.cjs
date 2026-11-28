const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { join } = require("node:path");
const { test } = require("node:test");
const vm = require("node:vm");

function fixture() {
  const context = vm.createContext({ Intl, Date, structuredClone });
  for (const file of ["data.js", "ui.js", "workspace.js", "views.js", "workflows.js", "management.js"]) {
    vm.runInContext(readFileSync(join(__dirname, file), "utf8"), context, { filename: file });
  }
  const run = (code) => vm.runInContext(code, context);
  run(`
    let submit, error, fields;
    function showForm(title, html, callback) { fields = html; submit = callback; }
    function formError(message) { error = message; }
    function toast() {}
    function closeDialog() {}
    function render() {}
    state.loggedIn = true;
    state.role = "warehouse_manager";
    state.activeUserId = "U-THUKHO";
    state.products = [{ sku: "A", name: "Wine", physical: 10, held: 2, damaged: 1, min: 5, retail: 100, wholesale: 80, status: "product_active" }];
  `);
  return run;
}

test("warehouse manager can update only the stock minimum and gets an alert at equality", () => {
  const run = fixture();
  run('showStockMinimumForm("A")');
  assert.match(run("fields"), /name="min"/);
  assert.doesNotMatch(run("fields"), /name="(?:retail|wholesale|name)"/);
  assert.equal(run('actionRoles("edit-product").includes(state.role)'), false);
  assert.equal(run("stockAtMinimum(state.products[0])"), false);
  for (const value of ["", "-1", "2.5", "9007199254740992"]) {
    run(`submit(new Map([["min", ${JSON.stringify(value)}]]))`);
    assert.match(run("error"), /số nguyên không âm/);
    assert.equal(run("state.products[0].min"), 5);
  }
  run('submit(new Map([["min", "7"], ["retail", "999"]]))');
  assert.equal(run("state.products[0].min"), 7);
  assert.equal(run("state.products[0].retail"), 100);
  assert.equal(run("availableOf(state.products[0])"), 7);
  assert.equal(run("stockAtMinimum(state.products[0])"), true);
  assert.match(run("stockChip(state.products[0])"), /Chạm định mức/);
  run("recalculateNotifications()");
  assert.equal(run('state.notifications.some((item) => item.title === "A chạm định mức tồn")'), true);
  assert.match(run("state.audit[0].detail"), /5 → 7/);
  run('state.role = "warehouse_staff"; submit(new Map([["min", "9"]]));');
  assert.equal(run("state.products[0].min"), 7);
});

test("warehouse approval center lists pending warehouse work, not other roles' approvals", () => {
  const run = fixture();
  run(`
    state.approvals = [{ id: "AP-1", assignee: "accountant", status: "pending", ref: "PRIVATE-PAYMENT" }];
    state.orders = [{ code: "ORDER-WAIT", issueRequest: { status: "pending" } }, { code: "ORDER-DONE", issueRequest: { status: "confirmed" } }];
    state.receipts = [{ code: "RECEIPT-WAIT", status: "receiving", lines: [{ counted: false }] }];
    state.stocktakes = [{ code: "COUNT-WAIT", status: "reconciling", locked: true }];
    state.returns = [{ code: "RETURN-WAIT", status: "return_received" }, { code: "RETURN-FINANCE", status: "return_finance_pending" }];
    state.purchaseRequests = [{ code: "REQUEST-WAIT", status: "approved", approvals: { accountant: true, director: true } }];
  `);
  assert.equal(run('NAV_GROUPS.flatMap((group) => group.items).find((item) => item.route === "approvals").roles.includes(state.role)'), true);
  assert.equal(run("warehouseApprovalTasks().length"), 5);
  const html = run("viewApprovals()");
  for (const code of ["ORDER-WAIT", "RECEIPT-WAIT", "COUNT-WAIT", "RETURN-WAIT", "REQUEST-WAIT"]) assert.ok(html.includes(code), code);
  assert.doesNotMatch(html, /PRIVATE-PAYMENT|ORDER-DONE|RETURN-FINANCE|approve-approval|reject-approval|export-approvals/);
  run('state.ui.warehouseApprovalFilter = "Xuất kho"');
  assert.doesNotMatch(run("viewApprovals()"), /RECEIPT-WAIT/);
  run('decideApproval("AP-1", true, true); state.orders[0].issueRequest.status = "issued";');
  assert.equal(run("state.approvals[0].status"), "pending");
  assert.match(run("viewApprovals()"), /Không có công việc kho đang chờ/);
});
