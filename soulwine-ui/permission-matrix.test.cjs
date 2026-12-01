const { test } = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { join } = require("node:path");
const vm = require("node:vm");

function fixture() {
  const ctx = vm.createContext({ Intl, structuredClone, document: { getElementById: () => null } });
  const run = (code) => vm.runInContext(code, ctx);
  for (const file of ["data.js", "ui.js", "workspace.js", "workflows.js", "management.js", "views.js"]) run(readFileSync(join(__dirname, file), "utf8"), { filename: file });
  const app = readFileSync(join(__dirname, "app.js"), "utf8");
  const start = app.indexOf("function routeAllowed(");
  const end = app.indexOf("function renderShell(", start);
  assert.ok(start >= 0 && end > start);
  run(app.slice(start, end));
  run(`
    state.loggedIn = true; state.role = "director"; state.activeUserId = "U-001";
    let storageOK = true, message = "";
    persistWorkspace = () => storageOK;
    function render() {}
    function toast(text) { message = text; }
    renderStorageStatus = () => {};
    function save(roles) {
      savePermissionMatrix({ get: () => "", getAll: key => key === "new-order" ? roles : actionRoles(key) });
    }
    function saveAll(overrides) {
      savePermissionMatrix({ get: () => "", getAll: key => overrides[key] || actionRoles(key) });
    }
  `);
  return run;
}

test("director always retains every permission regardless of saved configuration", () => {
  const run = fixture();
  const keys = run("CONFIGURABLE_ACTIONS.map(e => e[1])");
  for (const key of keys) assert.ok(run(`actionRoles("${key}").includes("director")`), key);
  run('save(actionRoles("new-order"))');
  assert.match(run("message"), /Không có quyền nào thay đổi/);
  for (const key of keys) assert.ok(run(`actionRoles("${key}").includes("director")`), key);
  run('save(["director"])');
  assert.ok(run('actionRoles("new-order").includes("director")'));
  assert.equal(run('actionRoles("new-order").includes("sales_manager")'), false);
  for (const key of keys) assert.ok(run(`actionRoles("${key}").includes("director")`), key);
  run('save(["director", "sales_manager", "sales_staff"])');
  assert.ok(run('actionRoles("new-order").includes("sales_manager")'));
});

test("director can grant permissions beyond defaults to other roles without a reason", () => {
  const run = fixture();
  assert.equal(run('actionRoles("new-order").includes("accountant")'), false);
  assert.equal(run('actionRoles("new-order").includes("director")'), true);
  run('save(["director", "accountant", "sales_staff"])');
  assert.equal(run('actionRoles("new-order").join()'), "director,accountant,sales_staff");
  assert.equal(run('actionRoles("edit-order").join()'), "director,accountant,sales_staff");
  assert.ok(run("state.audit[0].detail").includes("Tạo / sửa / hủy đơn hàng"));
  assert.ok(!run("state.audit[0].detail").includes("undefined"));
  assert.equal(run("state.audit[0].detail").includes("Lý do"), false);
  run('state.role = "accountant"');
  assert.ok(run('actionRoles("new-order").includes("accountant")'));
  assert.equal(run('actionRoles("issue-order").includes("accountant")'), false);
  run('state.role = "director"; saveAll({ "new-quote": ["director", "warehouse_staff"], "new-purchase-request": ["director", "sales_staff"] })');
  run('state.role = "warehouse_staff"');
  assert.equal(run('routeAllowed("quotes")'), true);
  assert.equal(run('quoteEditable({ status: "draft" })'), true);
  run('state.role = "sales_staff"');
  assert.equal(run('routeAllowed("purchase-requests")'), true);
  assert.equal(run('actionRoles("auto-purchase-request").includes("sales_staff")'), true);
  run('state.role = "director"; saveAll({ "new-order": ["director", "sales_manager"], "confirm-receipt": ["director", "warehouse_staff"] })');
  assert.equal(run('actionRoles("confirm-receipt").join()'), "director,warehouse_staff");
  assert.equal(run('actionRoles("return-receipt").join()'), "director,warehouse_staff");
  run('state.role = "warehouse_staff"');
  assert.ok(run('actionRoles("confirm-receipt").includes("warehouse_staff")'));
});

test("staff start with the expected job permissions, while admin controls remain director-only", () => {
  const run = fixture();
  const defaults = {
    accountant: ["open-payment"],
    sales_manager: ["new-product", "new-quote", "new-order", "request-issue"],
    sales_staff: ["new-quote", "new-order", "open-payment", "request-issue"],
    warehouse_manager: ["open-reserve", "issue-order", "confirm-receipt", "new-purchase-request", "complete-stocktake"],
    warehouse_staff: []
  };
  for (const [role, expected] of Object.entries(defaults)) {
    const actual = Array.from(run(`CONFIGURABLE_ACTIONS.filter(entry => actionRoles(entry[1]).includes(${JSON.stringify(role)})).map(entry => entry[1])`));
    assert.deepEqual(actual, expected, role);
    for (const action of ["new-user", "configure-permissions", "delete-user", "reset-user-password"]) assert.equal(run(`actionRoles(${JSON.stringify(action)}).includes(${JSON.stringify(role)})`), false);
  }
});

test("invalid roles rejected; storage failure rolls back; non-director cannot save", () => {
  const run = fixture();
  run('savePermissionMatrix({ get: () => "", getAll: key => key === "new-order" ? ["director", "intruder"] : ["director"] })');
  assert.match(run("message"), /Vai trò không hợp lệ/);
  assert.equal(run('actionRoles("new-order").join()'), "director,sales_manager,sales_staff");
  run('storageOK = false; save(["director"])');
  assert.equal(run('actionRoles("new-order").join()'), "director,sales_manager,sales_staff");
  assert.equal(run("state.audit.length"), 0);
  run('storageOK = true; state.role = "sales_manager"; save(["director"])');
  assert.equal(run('actionRoles("new-order").join()'), "director,sales_manager,sales_staff");
  assert.equal(run("state.audit.length"), 0);
});
