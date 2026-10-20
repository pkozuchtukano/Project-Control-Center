const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { DatabaseSync } = require('node:sqlite');
const ts = require('typescript');

const root = path.resolve(__dirname, '..');
const compile = source => ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText;
const moduleScope = { exports: {} };
vm.runInNewContext(compile(fs.readFileSync(path.join(root, 'src/features/maintenance-tickets/utils/ticketUtils.ts'), 'utf8')), {
  exports: moduleScope.exports, module: moduleScope, URL, Date,
});
const { getMaintenanceTicketError, TICKET_TYPES, TICKET_CATEGORIES } = moduleScope.exports;
const main = ts.createSourceFile('main.ts', fs.readFileSync(path.join(root, 'electron/main.ts'), 'utf8'), ts.ScriptTarget.Latest, true);
const startupStatement = main.statements.find(statement => ts.isExpressionStatement(statement)
  && ts.isCallExpression(statement.expression) && statement.expression.expression.getText(main) === 'db.exec'
  && ts.isNoSubstitutionTemplateLiteral(statement.expression.arguments[0])
  && statement.expression.arguments[0].text.includes('CREATE TABLE IF NOT EXISTS projects'));
assert.ok(startupStatement, 'Normal startup database initialization exists');
const startupSchema = startupStatement.expression.arguments[0].text;
let schema;
const handlers = [];
const channels = ['get-maintenance-tickets', 'save-maintenance-ticket', 'delete-maintenance-ticket'];
const visit = node => {
  if (ts.isCallExpression(node) && node.expression.getText(main) === 'db.exec'
    && ts.isNoSubstitutionTemplateLiteral(node.arguments[0])
    && node.arguments[0].text.includes('CREATE TABLE IF NOT EXISTS maintenance_tickets')) schema = node.arguments[0].text;
  if (ts.isCallExpression(node) && node.expression.getText(main) === 'ipcMain.handle'
    && ts.isStringLiteral(node.arguments[0]) && channels.includes(node.arguments[0].text)) handlers.push(node.getText(main));
  ts.forEachChild(node, visit);
};
visit(main);
assert.ok(schema, 'Ticket schema is registered during database initialization');
assert.equal(handlers.length, 3, 'All ticket IPC handlers are registered');

const fixture = (overrides = {}) => ({
  id: 'ticket-1', projectId: 'project-a', reportedAt: '2026-10-20T09:15',
  portalUrl: 'https://portal.example/tickets/1', confirmedAt: '', resolvedOn: '',
  problem: 'Opis problemu', solution: '', type: TICKET_TYPES[0], category: TICKET_CATEGORIES[2],
  isSettled: false, createdAt: 'client timestamp', updatedAt: 'client timestamp', ...overrides,
});

const setup = t => {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  db.exec(startupSchema);
  const insert = db.prepare('INSERT INTO projects (id, data) VALUES (?, ?)');
  for (const [id, hasMaintenance] of [['project-a', true], ['project-b', true], ['project-c', false]]) {
    insert.run(id, JSON.stringify({ id, hasMaintenance }));
  }
  const registered = new Map();
  vm.runInNewContext(compile(handlers.join(';\n')), {
    db, ipcMain: { handle: (channel, handler) => registered.set(channel, handler) }, getMaintenanceTicketError, Date,
  });
  return { db, call: (channel, data) => registered.get(channel)(null, data) };
};

test('all requested types and categories work with stages left for later', () => {
  for (const type of TICKET_TYPES) for (const category of TICKET_CATEGORIES) {
    assert.equal(getMaintenanceTicketError(fixture({ type, category, portalUrl: '' })), '');
  }
});

test('validation rejects incomplete fields, invalid calendars, times, ordering and unsafe URLs', () => {
  for (const value of [null, {}, fixture({ problem: ' ' }), fixture({ id: '' }), fixture({ projectId: '' }),
    fixture({ reportedAt: '2026-02-30T09:15' }), fixture({ reportedAt: '2026-10-20T24:00' }),
    fixture({ reportedAt: '2026-10-20T09:60' }), fixture({ reportedAt: '2026-10-20' }),
    fixture({ confirmedAt: '2026-10-20T09:14' }), fixture({ confirmedAt: '2026-02-30T10:00' }),
    fixture({ resolvedOn: '2026-10-19' }), fixture({ resolvedOn: '2026-02-30' }),
    fixture({ resolvedOn: '2026-10-20T09:14' }), fixture({ resolvedOn: '2026-10-20T24:00' }),
    fixture({ resolvedOn: '2026-10-20T10:60' }), fixture({ resolvedOn: '2026-02-30T10:00' }),
    fixture({ type: 'Other' }), fixture({ category: 'Other' }), fixture({ isSettled: 'false' }),
    fixture({ portalUrl: 'javascript:alert(1)' }), fixture({ portalUrl: 'file:///C:/secret' }), fixture({ portalUrl: 'invalid-url' })]) {
    assert.ok(getMaintenanceTicketError(value), JSON.stringify(value));
  }
  assert.equal(getMaintenanceTicketError(fixture({ confirmedAt: '2026-10-20T10:00', resolvedOn: '2026-10-20' })), '');
  assert.equal(getMaintenanceTicketError(fixture({ resolvedOn: '2026-10-20T09:15' })), '');
});

test('schema initialization is repeatable and keeps existing projects and tickets', async t => {
  const { db, call } = setup(t);
  await call('save-maintenance-ticket', fixture());
  db.exec(schema);
  assert.equal(db.prepare('SELECT COUNT(*) AS count FROM projects').get().count, 3);
  assert.equal((await call('get-maintenance-tickets', 'project-a')).length, 1);
});

test('normal application startup saves the reported form with unfinished stages', async t => {
  const { call } = setup(t);
  const draft = fixture({ reportedAt: '2026-10-20T14:43', confirmedAt: '2026-10-20T17:45',
    portalUrl: '', resolvedOn: '', problem: 'test', solution: 'Twst' });
  const result = await call('save-maintenance-ticket', draft);
  assert.equal(result.success, true);
  const saved = (await call('get-maintenance-tickets', draft.projectId))[0];
  for (const field of ['reportedAt', 'confirmedAt', 'portalUrl', 'resolvedOn', 'problem', 'solution']) {
    assert.equal(saved[field], draft[field]);
  }
});

test('CRUD persists every field, settlement changes and original creation time', async t => {
  const { call } = setup(t);
  const created = await call('save-maintenance-ticket', fixture());
  assert.equal(created.success, true);
  assert.notEqual(created.ticket.createdAt, 'client timestamp');
  const edit = { ...created.ticket, confirmedAt: '2026-10-20T10:00', resolvedOn: '2026-10-21T13:40',
    problem: '  Nowy opis  ', solution: '  Naprawiono  ', type: 'Awaria', category: 'Krytyczny',
    isSettled: true, portalUrl: '  https://portal.example/2  ', createdAt: 'overwritten' };
  const updated = await call('save-maintenance-ticket', edit);
  const saved = (await call('get-maintenance-tickets', 'project-a'))[0];
  assert.deepEqual(saved, updated.ticket);
  assert.equal(saved.createdAt, created.ticket.createdAt);
  assert.equal(saved.problem, 'Nowy opis');
  assert.equal(saved.solution, 'Naprawiono');
  assert.equal(saved.portalUrl, 'https://portal.example/2');
  assert.equal(saved.confirmedAt, edit.confirmedAt);
  assert.equal(saved.resolvedOn, edit.resolvedOn);
  assert.equal(saved.type, 'Awaria');
  assert.equal(saved.category, 'Krytyczny');
  assert.equal(saved.isSettled, true);
  await call('delete-maintenance-ticket', { id: saved.id, projectId: saved.projectId });
  assert.equal((await call('get-maintenance-tickets', 'project-a')).length, 0);
});

test('project isolation prevents moving or deleting another project ticket', async t => {
  const { call } = setup(t);
  await call('save-maintenance-ticket', fixture());
  await call('save-maintenance-ticket', fixture({ id: 'other-ticket', projectId: 'project-b' }));
  await assert.rejects(call('save-maintenance-ticket', fixture({ projectId: 'project-b' })));
  await call('delete-maintenance-ticket', { id: 'ticket-1', projectId: 'project-b' });
  assert.equal((await call('get-maintenance-tickets', 'project-a')).length, 1);
  assert.equal((await call('get-maintenance-tickets', 'project-b')).length, 1);
});

test('editing an older ticket keeps its resolution date without inventing a time', async t => {
  const { call } = setup(t);
  const created = await call('save-maintenance-ticket', fixture({ resolvedOn: '2026-10-20' }));
  await call('save-maintenance-ticket', { ...created.ticket, problem: 'Updated problem' });
  const saved = (await call('get-maintenance-tickets', 'project-a'))[0];
  assert.equal(saved.resolvedOn, '2026-10-20');
});

test('backend rejects invalid saves and projects without maintenance', async t => {
  const { call } = setup(t);
  for (const value of [null, fixture({ type: 'Other' }), fixture({ portalUrl: 'javascript:alert(1)' }),
    fixture({ projectId: 'missing-project' }), fixture({ projectId: 'project-c' })]) {
    await assert.rejects(call('save-maintenance-ticket', value));
  }
  await assert.rejects(call('get-maintenance-tickets', ''));
  await assert.rejects(call('delete-maintenance-ticket', null));
  assert.equal((await call('get-maintenance-tickets', 'project-a')).length, 0);
});

test('newest reported tickets appear first and an edited report date changes order', async t => {
  const { call } = setup(t);
  await call('save-maintenance-ticket', fixture({ id: 'older', reportedAt: '2026-10-19T12:00' }));
  await call('save-maintenance-ticket', fixture({ id: 'newer', reportedAt: '2026-10-20T08:00' }));
  const ids = async () => Array.from(await call('get-maintenance-tickets', 'project-a'), ticket => ticket.id);
  assert.deepEqual(await ids(), ['newer', 'older']);
  await call('save-maintenance-ticket', fixture({ id: 'older', reportedAt: '2026-10-21T12:00' }));
  assert.deepEqual(await ids(), ['older', 'newer']);
});
