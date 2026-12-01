const { test } = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { join } = require("node:path");
const vm = require("node:vm");

async function fixture() {
  const ctx = vm.createContext({ Intl, structuredClone, crypto, TextEncoder, document: { getElementById: () => null, addEventListener() {} } });
  const run = (code) => vm.runInContext(code, ctx);
  for (const file of ["data.js", "ui.js", "workspace.js", "workflows.js", "management.js", "views.js", "auth.js"]) vm.runInContext(readFileSync(join(__dirname, file), "utf8"), ctx, { filename: file });
  run(`
    state.loggedIn = true; state.role = "director"; state.activeUserId = "U-001";
    let storageOK = true, message = "", openForm = null, openConfirm = null;
    persistWorkspace = () => storageOK;
    renderStorageStatus = () => {};
    function render() {}
    function closeDialog() { openForm = null; openConfirm = null; }
    function toast(text) { message = text; }
    function formError(text) { message = text; return false; }
    function showForm(title, fields, submit) { openForm = { title, fields, submit }; }
    function confirmAction(title, body, confirm) { openConfirm = { title, body, confirm }; }
    function formData(values) { return { get: key => values[key] ?? null, has: key => key in values, getAll: key => [].concat(values[key] ?? []) }; }
    const validUser = { name: "Lê Văn Bình", email: "binh.le@soulwine.vn", phone: "0901234567", dept: "Kinh doanh", role: "sales_staff", password: "Initial2026!", confirm: "Initial2026!", mustChange: "on" };
  `);
  await run("ensureSeedCredentials()");
  return run;
}

test("delete opens a confirmation naming the account, and only confirming removes it", async () => {
  const run = await fixture();
  run('dispatchAction("delete-user", { id: "U-004" })');
  assert.ok(run("openConfirm"), "delete must open a confirmation");
  assert.match(run("openConfirm.body"), /Phạm Thị Khánh Huyền/);
  assert.match(run("openConfirm.body"), /huyen\.pham@soulwine\.vn/);
  assert.ok(run('state.users.some(user => user.id === "U-004")'), "nothing is deleted before confirming");
  run("openConfirm.confirm()");
  assert.equal(run('state.users.some(user => user.id === "U-004")'), false);
  assert.equal(run('credentialByUserId("U-004")'), undefined);
  assert.equal(run('state.audit[0].action'), "Xóa tài khoản nhân sự");
  assert.equal(run('/Initial|SW-/.test(JSON.stringify(state.audit))'), false);
});

test("delete rechecks protection at confirmation and rolls back on storage failure", async () => {
  const run = await fixture();
  run('dispatchAction("delete-user", { id: "U-001" })');
  assert.equal(run("openConfirm"), null, "self delete is refused before the dialog");
  run('state.users.push({ id: "U-009", name: "Giám đốc 2", email: "gd2@soulwine.vn", dept: "Ban Giám đốc", role: "Giám đốc", roleIds: ["director"], status: "user_active" })');
  run('dispatchAction("delete-user", { id: "U-009" })');
  run('state.users.find(user => user.id === "U-001").status = "user_locked"');
  run("openConfirm.confirm()");
  assert.ok(run('state.users.some(user => user.id === "U-009")'), "refused when the actor stopped being an active director before confirming");
  assert.match(run("message"), /Chỉ Giám đốc đang hoạt động/);
  run('state.users.find(user => user.id === "U-001").status = "user_active"');
  run('dispatchAction("delete-user", { id: "U-004" }); storageOK = false; openConfirm.confirm()');
  assert.ok(run('state.users.some(user => user.id === "U-004")'));
  assert.ok(run('credentialByUserId("U-004")'));
  assert.equal(run('state.audit.some(entry => entry.action === "Xóa tài khoản nhân sự")'), false);
  assert.match(run("message"), /Chưa lưu được/);
});

test("new account stores the chosen department and rejects invalid department or role", async () => {
  const run = await fixture();
  run("showUserForm()");
  assert.match(run("openForm.fields"), /name="dept"/);
  await run('openForm.submit(formData({ ...validUser, dept: "Phòng không tồn tại" }))');
  assert.match(run("message"), /Bộ phận/);
  await run('openForm.submit(formData({ ...validUser, role: "intruder" }))');
  assert.match(run("message"), /Vai trò/);
  assert.equal(run('state.users.some(user => user.email === validUser.email)'), false);
  await run('openForm.submit(formData({ ...validUser, dept: "Kế toán" }))');
  const created = JSON.parse(run('JSON.stringify(state.users.find(user => user.email === validUser.email))'));
  assert.equal(created.dept, "Kế toán");
  assert.deepEqual(created.roleIds, ["sales_staff"]);
});

test("accounts can be searched by name, department or status", async () => {
  const run = await fixture();
  const ids = () => Array.from(run("filteredUsers().map(user => user.id)"));
  run('state.ui.userSearch = "khánh huyền"');
  assert.deepEqual(ids(), ["U-004"]);
  run('state.ui.userSearch = "kho"');
  assert.deepEqual(ids().sort(), ["U-005", "U-THUKHO"]);
  run('state.ui.userSearch = ""; state.users.find(user => user.id === "U-002").status = "user_locked"; state.ui.userFilter = "user_locked"');
  assert.deepEqual(ids(), ["U-002"]);
  run('state.ui.userFilter = "user_active"');
  assert.equal(ids().includes("U-002"), false);
  assert.ok(ids().length > 0);
});

test("editing an account updates profile, login email and audit, with validation", async () => {
  const run = await fixture();
  run('dispatchAction("edit-user", { id: "U-004" })');
  assert.ok(run("openForm"), "edit opens a form");
  assert.equal(/name="password"/.test(run("openForm.fields")), false, "edit form does not reset the password");
  await run('openForm.submit(formData({ name: "Huyền", email: "thu.pham@soulwine.vn", phone: "0901", dept: "Kinh doanh", role: "sales_staff" }))');
  assert.match(run("message"), /Email đã thuộc/);
  await run('openForm.submit(formData({ name: "Phạm Khánh Huyền", email: "huyen.new@soulwine.vn", phone: "0907654321", dept: "Kế toán", role: "accountant" }))');
  const user = JSON.parse(run('JSON.stringify(state.users.find(user => user.id === "U-004"))'));
  assert.equal(user.name, "Phạm Khánh Huyền");
  assert.equal(user.dept, "Kế toán");
  assert.deepEqual(user.roleIds, ["accountant"]);
  assert.equal(user.role, "Kế toán");
  assert.equal(run('credentialByUserId("U-004").email'), "huyen.new@soulwine.vn");
  assert.equal(run('state.audit[0].action'), "Cập nhật nhân sự");
  assert.match(run("state.audit[0].detail"), /Kinh doanh/);
  assert.match(run("state.audit[0].detail"), /Kế toán/);
});

test("the signed-in director cannot change their own role, so an active director always remains", async () => {
  const run = await fixture();
  run('showUserForm("U-001")');
  await run('openForm.submit(formData({ name: "Nguyễn Như Quỳnh", email: "quynh.nguyen@soulwine.vn", phone: "", dept: "Ban Giám đốc", role: "accountant" }))');
  assert.match(run("message"), /đang sử dụng/);
  assert.deepEqual(Array.from(run('state.users.find(user => user.id === "U-001").roleIds')), ["director"]);
});

test("a failed save leaves the edited account and audit unchanged", async () => {
  const run = await fixture();
  const before = run('JSON.stringify([state.users.find(user => user.id === "U-004"), credentialByUserId("U-004").email, state.audit.length])');
  run('showUserForm("U-004"); storageOK = false');
  await run('openForm.submit(formData({ name: "Tên mới", email: "moi@soulwine.vn", phone: "0901", dept: "Kho", role: "warehouse_staff" }))');
  assert.equal(run('JSON.stringify([state.users.find(user => user.id === "U-004"), credentialByUserId("U-004").email, state.audit.length])'), before);
  assert.match(run("message"), /Chưa lưu được/);
});
