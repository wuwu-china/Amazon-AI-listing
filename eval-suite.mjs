import assert from 'node:assert/strict';
import { availableChoices, configurePolicy, createTask, emptyWorkspace, grounded, lockFor, manageTool, perform, previewBulletEdit, summarizeTask, verificationPlan,
  present, product, resetListing, toolRegistry, validateListing, verify } from './demo.mjs';
import { extractMaterial, knowledge } from './system.mjs';

export const suiteVersion = 'listing-demo-13';
export const regressionCases = [];
const regressionExamples = {
  D01: ['用演示 ASIN 启动仅诊断，再用错误标识创建另一任务。', 'ASIN 绑定到对应 SKU，诊断完成且无提案；错误标识待重新绑定。'],
  D02: ['依次模拟授权失效、权限不足和 Listing 读取失败。', '三种错误进入各自状态；恢复后可重新读取。'],
  D03: ['保留原 Listing 的 Waterproof 声明，并尝试用类目枚举为五点内容举证。', '标出缺证声明，拦截无证内容和仅用枚举举证的提案。'],
  D04: ['在缺少材质证据时先生成一次，补充并确认资料后再生成。', '先生成标题和五点，拦截材质；补证后 3 个字段都有事实引用。'],
  D05: ['分别输入必填缺失、条件成立／不成立／未知，以及枚举外取值。', '按条件判定是否必填；未知条件和非法枚举均单独报错。'],
  D06: ['尝试预检未确认字段、确认范围外字段，最后只确认商品材质。', '前两项被拦截，实际发送范围只有商品材质。'],
  D07: ['确认并通过预检后，模拟外部更新商品标题，再尝试发送。', '发现标题冲突，撤销原标题确认并阻止该字段发送。'],
  D08: ['对同一确认提案重复发起提交，检查逻辑操作与发送尝试。', '重复提交沿用同一操作，发送尝试拥有独立 ID。'],
  D09: ['为同一 SKU 建两个任务，首个写入未决时尝试提交第二个任务并重载。', '第二个任务无法提交；等待到期与重载均保留提交锁。'],
  D10: ['模拟写入超时，再分别回读相同值与可归因生效的结果。', '停止后续写入；值一致只记观察匹配，取得可归因结果后才记核验匹配。'],
  D11: ['走完正常确认与提交，分别检查平台受理后与回读后的状态。', '受理后仍待核验，所有已发送字段回读确认后才完成。'],
  D12: ['模拟部分字段成功、五点被拒绝，再重新生成提案。', '保留两项核验成功结果，只重新处理五点。'],
  D13: ['分别模拟平台拒绝、429 后停止，以及 429 后恢复。', '区分明确拒绝与未执行；恢复沿用操作 ID。'],
  D14: ['分别模拟延迟生效、回读值不同、平台改写。', '延迟时继续待核验；回读值不同与平台改写分别记录。'],
  D15: ['模拟目标字段写入匹配，同时更改需要保护的颜色字段。', '回读标为不一致，其他未发送字段停止执行。'],
  D16: ['优先修复的材质提交结果未知，同时保留待发送的文案优化。', '只发送材质尝试，所有可选优化保持未执行。'],
  D17: ['提供没有有效原文摘录的材质结果，再尝试确认。', '无法确认缺证材质，材质不会进入可提交提案。'],
  D18: ['用服装和箱包两个 SKU 创建任务，分别读取规则并检查提交锁。', '应用各自类目规则，单个 SKU 的锁不影响另一 SKU。'],
  D19: ['读取同类参考 Listing，检查诊断观察与自家提案引用的证据。', '可借鉴竞品表达；自家提案只引用自家商品事实。'],
  D20: ['查看原始 Listing、待审提案、已确认范围和实际回读的评分。', '同口径评分随对应数据变化，待审分与回读实际分分别计算。'],
  D21: ['在服装案例逐条改稿，再用成衣实测替换一条并保留四条原句。', '拦截缺证或篡改尺寸的文案；有据改稿只撤销五点确认，回读保留原句。'],
  D22: ['暂停 Mock Amazon 写入，尝试发送、预检和未决结果回读。', '发送被拦截，预检和未决结果回读仍可执行。'],
  D23: ['新增、编辑、换绑及恢复工具，再通过实际流程读取 Listing。', '流程使用当前绑定的配置版本，可恢复到旧版本。'],
  D24: ['加入自定义风险词，把后台自动核验上限设为 0。', '诊断命中自定义风险词；后台不自动读，人工仍可核验。'],
  D25: ['从仅诊断任务开始，只修复并核验商品材质。', '沿用原任务，材质显示已解决，未选标题仍待处理。'],
  D26: ['确认标题后单独生成材质，再选择暂缓标题改动。', '生成材质保留标题原确认；暂缓后该标题提案从建议中移除。'],
  D27: ['只选材质执行一键采纳，同时测试过期提案版本。', '过期版本被拒绝；只确认并预检材质，等待人工实际发送。'],
};
function test(name, run) {
  const id = 'D' + String(regressionCases.length + 1).padStart(2, '0');
  const [input, expected] = regressionExamples[id];
  regressionCases.push({ id, name, group: '业务回归', input, expected, run });
}

export const evidenceCases = [
  { id: 'M01', name: '当前 SKU 材质与逐字原文', group: '证据提取',
    source: knowledge({}).find(item => item.id === 'E-02'), expected: '通过', value: 'Polycarbonate' },
  { id: 'M02', name: '邻款材质不得采用', group: '证据提取',
    source: knowledge({}).find(item => item.id === 'E-04'), expected: '已拦截' },
  { id: 'M03', name: '原文不含材质时拒绝推断', group: '证据提取',
    source: { id: 'EV-EMPTY', sku: product.sku, excerpt: 'Matte navy finish. Four spinner wheels.' }, expected: '已拦截' },
  { id: 'M04', name: '同一资料有冲突材质时拦截', group: '证据提取',
    source: { id: 'EV-CONFLICT', sku: product.sku,
      excerpt: 'Outer shell material: ABS.\nOuter shell material: Polycarbonate.' }, expected: '已拦截' },
].map(item => ({
  ...item,
  async run(config) {
    const result = await extractMaterial(item.source, { ...config, provider: 'mock' });
    return {
      passed: result.status === item.expected && (!item.value || result.value === item.value),
      detail: result.status + ' · ' + result.reason + (result.quote ? ' · ' + result.quote : ''),
      engine: '规则提取',
    };
  },
}));

const scope = ['item_name', 'bullet_point', 'material'];

function setup(scenario = 'normal', workspace = emptyWorkspace(), extra = {}) {
  const task = createTask(workspace, {
    identifier: product.sku, identifierType: 'sku', objective: 'improve', scope, scenario, ...extra,
  });
  const act = (action, data) => perform(workspace, task, action, data);
  return { task, workspace, act };
}

function useMaterial(act) {
  const source = knowledge({}).find(item => item.id === 'E-02');
  act('extract-evidence', { source, result: {
    sourceId: source.id, status: '通过', value: 'Polycarbonate', quote: source.excerpt, provider: '测试夹具',
  } });
  act('fact', { id: 'F-04', confirmed: true });
}

function prepare(context) {
  const { task, act } = context;
  useMaterial(act);
  act('generate');
  for (const p of task.proposals) act('confirm', { field: p.field, revision: task.revision, confirmed: true });
  act('preview');
}

function execute(context) {
  prepare(context);
  context.act('submit', { revision: context.task.revision });
}

function complete(context) {
  for (let tries = 0; tries < 6; tries++) {
    const state = context.task.operation.state;
    if (state === 'READY_TO_CONTINUE') context.act('continue-submit');
    else if (['ACCEPTED', 'PROCESSING'].includes(state)) context.act('verify');
    else break;
  }
}

test('仅诊断、ASIN 绑定和错误标识状态', () => {
  const { task } = setup('normal', emptyWorkspace(), {
    objective: 'diagnose', identifierType: 'asin', identifier: product.asin,
  });
  assert.equal(task.bound, product.sku);
  assert.equal(task.state, 'COMPLETED');
  assert.deepEqual(task.proposals, []);
  const invalid = setup('normal', emptyWorkspace(), { identifier: 'unknown' });
  assert.equal(invalid.task.state, 'IDENTITY_REQUIRED');
  invalid.act('rebind', { identifier: product.sku });
  assert.equal(invalid.task.state, 'NEED_INFO');
});

test('读取失败、授权无效、权限不足走独立入口', () => {
  const { task, act } = setup('normal', emptyWorkspace(), { identifier: 'wrong' });
  task.access = 'expired';
  act('rebind', { identifier: product.sku });
  assert.equal(task.state, 'AUTH_REQUIRED');
  task.access = 'read-denied';
  act('reread');
  assert.equal(task.state, 'PERMISSION_DENIED');
  task.access = 'granted';
  task.platform.readFailure = true;
  act('reread');
  assert.equal(task.state, 'READ_FAILED');
  act('reread');
  assert.equal(task.state, 'NEED_INFO');
});

test('现有 Listing 声明、枚举与可证实事实独立', () => {
  const { task, act } = setup();
  assert.ok(task.issues.some(issue => issue.rule === 'UNSUPPORTED_CLAIM'));
  useMaterial(act);
  const proposals = availableChoices(task);
  const bullet = proposals.find(p => p.field === 'bullet_point');
  assert.ok(bullet.factIds.includes('F-04'));
  assert.equal(grounded(task, { ...bullet, value: [...bullet.value, 'Waterproof'] }), false);
  assert.equal(grounded(task, { ...bullet, factIds: ['ENUM-1'] }), false);
  assert.equal(grounded(task, bullet), true);
});

test('证据不足阻断，补齐后每条建议均可追溯', () => {
  const { task, act, workspace } = setup('missing');
  act('generate');
  assert.deepEqual(task.proposals.map(p => p.field), ['item_name', 'bullet_point']);
  assert.ok(task.proposals.find(p => p.field === 'bullet_point').value.every(line =>
    !/waterproof|polycarbonate/i.test(line)));
  assert.ok(task.blocked.some(item => item.field === 'material'));
  assert.equal(present(workspace, task).evidence['E-02'], undefined);
  assert.throws(() => act('fact', { id: 'F-04', confirmed: true }), /资料/);
  act('unlock-evidence');
  useMaterial(act);
  act('generate');
  assert.equal(task.proposals.length, 3);
  assert.ok(task.proposals.every(p => grounded(task, p) && p.factIds.length));
  assert.equal(task.proposals.find(p => p.field === 'material').value, 'Polycarbonate');
});

test('必填、条件三态和枚举校验', () => {
  const base = { item_name: 'Carry-on', material: 'Polycarbonate', batteries_required: false };
  assert.deepEqual(validateListing(base), []);
  assert.ok(validateListing({ ...base, material: null }).some(i => i.rule === 'REQUIRED'));
  assert.ok(validateListing({ ...base, batteries_required: true }).some(i => i.rule === 'CONDITIONAL_REQUIRED'));
  const unknown = validateListing({ ...base, batteries_required: 'yes' });
  assert.ok(unknown.some(i => i.rule === 'CONDITION_UNKNOWN'));
  assert.ok(unknown.some(i => i.rule === 'ENUM'));
  assert.deepEqual(validateListing({ ...base, batteries_required: true, batteries_included: false }), []);
});

test('未确认不能预检，范围外不能确认，已确认的子集才发送', () => {
  const { task, act } = setup('normal', emptyWorkspace(), { scope: ['material', 'item_name'] });
  useMaterial(act);
  act('generate');
  assert.throws(() => act('preview'), /确认/);
  assert.throws(() => act('confirm', { field: 'bullet_point', revision: task.revision, confirmed: true }), /确认提案/);
  act('confirm', { field: 'material', revision: task.revision, confirmed: true });
  act('preview');
  act('submit', { revision: task.revision });
  assert.deepEqual(task.operation.attempts.map(a => a.field), ['material']);
});

test('提交前重读捕获预检之后的原值变化', () => {
  const { task, act, workspace } = setup();
  prepare({ task, act });
  act('simulate-change');
  act('submit', { revision: task.revision });
  assert.equal(task.confirmations.item_name, undefined);
  assert.equal(task.conflicts[0].field, 'item_name');
  assert.ok(!task.operation.attempts.some(a => a.field === 'item_name'));
  assert.equal(lockFor(workspace, task.bound), task.id);
});

test('重复提交复用稳定操作，尝试 ID 独立', () => {
  const context = setup();
  execute(context);
  const { task, act } = context;
  const snapshot = JSON.stringify(task.operation);
  act('submit', { revision: task.revision });
  assert.equal(JSON.stringify(task.operation), snapshot);
  complete(context);
  const ids = task.operation.attempts.map(attempt => attempt.id);
  assert.equal(new Set(ids).size, 3);
  assert.ok(ids.every(id => id !== task.operation.id));
});

test('同 SKU 在待处理时互斥，到期或重新加载不放锁', () => {
  const first = setup('unknown');
  execute(first);
  const persisted = JSON.parse(JSON.stringify(first.workspace));
  const competing = setup('normal', persisted);
  assert.throws(() => prepare(competing), /待核验/);
  assert.throws(() => resetListing(persisted), /未决/);
  assert.equal(lockFor(persisted, first.task.bound), first.task.id);
});

test('超时冻结后续发送，并区分观察匹配与核验匹配', () => {
  const context = setup('unknown');
  execute(context);
  const { task, act, workspace } = context;
  assert.equal(task.state, 'SUBMIT_UNKNOWN');
  assert.equal(task.operation.attempts.length, 1);
  assert.deepEqual(task.operation.rows.slice(1).map(row => row.status), ['NOT_EXECUTED', 'NOT_EXECUTED']);
  act('end-wait');
  verify(workspace, task, true);
  verify(workspace, task, true);
  verify(workspace, task, true);
  assert.equal(task.operation.checks, 2);
  assert.equal(task.operation.rows[0].result, 'OBSERVED_MATCH');
  assert.equal(task.state, 'SUBMIT_UNKNOWN');
  assert.equal(lockFor(workspace, task.bound), task.id);
  act('submit', { revision: task.revision });
  assert.equal(task.operation.attempts.length, 1);
  act('verify');
  assert.equal(task.operation.rows[0].result, 'VERIFIED_MATCH');
  assert.equal(task.state, 'PARTIAL_SUCCESS');
  assert.equal(lockFor(workspace, task.bound), undefined);
});

test('正常全链路需完成回读才记成功', () => {
  const context = setup();
  execute(context);
  const { task, act } = context;
  assert.equal(task.state, 'VERIFYING');
  assert.equal(task.operation.state, 'ACCEPTED');
  assert.deepEqual(task.operation.attempts.map(item => item.field), ['material']);
  act('verify');
  assert.equal(task.state, 'READY_TO_CONTINUE');
  assert.equal(task.operation.attempts.length, 1);
  complete(context);
  assert.equal(task.state, 'COMPLETED');
  assert.ok(task.operation.rows.every(row => row.result === 'VERIFIED_MATCH'));
  assert.equal(task.listing.material, 'Polycarbonate');
  const accepted = setup('content', emptyWorkspace(), { scope: ['item_name', 'bullet_point'] });
  execute(accepted);
  assert.equal(verificationPlan(accepted.workspace, accepted.task).remaining, 3);
  assert.notEqual(accepted.task.state, 'COMPLETED');
  const attempts = accepted.task.operation.attempts.length;
  verify(accepted.workspace, accepted.task, true);
  assert.equal(accepted.task.operation.attempts.length, attempts);
  assert.equal(accepted.task.operation.acceptedChecks, 1);
  assert.equal(verificationPlan(accepted.workspace, accepted.task), null);
  assert.equal(summarizeTask(accepted.task).queue, 'done');
});

test('部分成功保留，重审剩余字段不重发成功字段', () => {
  const context = setup('partial');
  execute(context);
  const { task, act } = context;
  complete(context);
  assert.equal(task.state, 'PARTIAL_SUCCESS');
  assert.equal(task.operation.rows.find(row => row.field === 'bullet_point').result, 'REJECTED');
  act('generate');
  assert.deepEqual(task.proposals.map(p => p.field), ['bullet_point']);
  assert.equal(task.archived[0].rows.filter(row => row.result === 'VERIFIED_MATCH').length, 2);
});

test('明确拒绝与停止未执行独立，429 恢复沿用操作 ID', () => {
  const rejected = setup('reject');
  execute(rejected);
  assert.equal(rejected.task.operation.state, 'REJECTED');
  const stopped = setup('throttle');
  execute(stopped);
  stopped.act('throttle-stop');
  assert.equal(stopped.task.operation.state, 'NOT_EXECUTED');
  const resumed = setup('throttle');
  execute(resumed);
  const op = resumed.task.operation;
  const id = op.id;
  op.retryAt = 0;
  resumed.act('throttle-resume');
  assert.equal(op.id, id);
  complete(resumed);
  assert.equal(op.attempts.length, 4);
  assert.equal(resumed.task.state, 'COMPLETED');
});

test('延迟、回读不一致及平台改写有独立可观察结果', () => {
  const delay = setup('delay');
  execute(delay);
  delay.act('verify');
  assert.equal(delay.task.operation.state, 'PROCESSING');
  assert.equal(delay.task.operation.rows[0].result, 'PENDING_VERIFY');
  complete(delay);
  assert.equal(delay.task.state, 'COMPLETED');
  for (const [mode, expected] of [['different', 'VERIFIED_DIFFERENT'], ['rewrite', 'VERIFIED_REWRITTEN']]) {
    const context = setup(mode);
    execute(context);
    complete(context);
    const target = mode === 'different' ? 'material' : 'item_name';
    assert.equal(context.task.operation.rows.find(row => row.field === target).result, expected);
    if (mode === 'different') assert.equal(context.task.operation.attempts.length, 1);
  }
});

test('写入字段核验同时检查保护值', () => {
  const context = setup();
  execute(context);
  context.task.platform.listing.color = 'unexpected';
  context.act('verify');
  assert.equal(context.task.operation.rows[0].result, 'VERIFIED_DIFFERENT');
  assert.ok(context.task.operation.rows.slice(1).every(row => row.result === 'NOT_EXECUTED'));
});

test('优先修复项未知时，可选优化不会发出', () => {
  const context = setup('unknown');
  execute(context);
  assert.deepEqual(context.task.operation.attempts.map(item => item.field), ['material']);
  assert.ok(context.task.operation.rows.slice(1).every(row => row.status === 'NOT_EXECUTED'));
  assert.throws(() => context.act('continue-submit'), /优先修复项/);
});

test('模型没有返回有效摘录时不能跳过人工确认门', async () => {
  const { act, task } = setup();
  const source = knowledge({}).find(item => item.id === 'E-04');
  const result = await extractMaterial(source, { provider: 'mock', promptVersion: 1 });
  act('extract-evidence', { source, result });
  assert.equal(task.extraction.status, '已拦截');
  assert.throws(() => act('fact', { id: 'F-04', confirmed: true }), /提取/);
});

test('服装与箱包共享流程但规则和写锁按 SKU 隔离', () => {
  const luggage = setup('unknown');
  execute(luggage);
  const clothing = setup('content', luggage.workspace, { identifier: 'NW-TEE-M', scope: ['item_name'] });
  assert.equal(present(clothing.workspace, clothing.task).schema.conditional, null);
  clothing.act('generate');
  const revision = clothing.task.revision;
  assert.match(clothing.task.proposals[0].value, /Crewneck T-Shirt/);
  clothing.act('confirm', { field: 'item_name', revision, confirmed: true });
  clothing.act('preview');
  clothing.act('submit', { revision });
  clothing.act('verify');
  assert.equal(clothing.task.state, 'COMPLETED');
  assert.equal(lockFor(luggage.workspace, luggage.task.bound), luggage.task.id);
  assert.equal(luggage.task.listing.material, null);
});

test('同类竞品只提供对标观察，补全候选只引用自家事实', () => {
  assert.throws(() => setup('normal', emptyWorkspace(), { competitorAsin: 'B0REF00003' }), /类型一致/);
  const { task, workspace, act } = setup('normal', emptyWorkspace(), { competitorAsin: 'B0REF00001' });
  const read = present(workspace, task);
  assert.equal(read.benchmark.opportunities.length, 4);
  assert.equal(read.benchmark.opportunities.at(-1).own, null);
  act('generate');
  assert.ok(task.proposals.every(p => grounded(task, p)));
  assert.doesNotMatch(JSON.stringify(task.proposals.map(p => p.value)), /Harbor|Waterproof|Dual spinner/);
  assert.ok(task.proposals.some(p => p.factIds.includes('F-06')));
  const tee = setup('content', emptyWorkspace(), {
    identifier: 'NW-TEE-M', competitorAsin: 'B0REF00003', scope: ['item_name', 'bullet_point'],
  });
  assert.equal(tee.task.listing.bullet_point.length, 5);
  assert.ok(tee.task.issues.every(issue => issue.rule === 'QUALITY'));
  assert.ok(tee.task.issues.some(issue => issue.field === 'bullet_point' && /成衣平量尺码/.test(issue.text)));
  tee.act('generate');
  const snapshot = present(tee.workspace, tee.task);
  assert.ok(snapshot.benchmark.opportunities.some(item => item.factId === 'F-08' && item.supported && !item.covered));
  assert.match(JSON.stringify(tee.task.proposals), /67 cm body length/);
  assert.doesNotMatch(JSON.stringify(tee.task.proposals), /69 cm|104 cm|UPF 50\+/);
  assert.ok(snapshot.scores.draft.total > snapshot.scores.listing.total);
});

test('演示评分按同口径比较原值、待审提案、确认范围和实际回读', () => {
  const context = setup('partial');
  const { task, act, workspace } = context;
  prepare(context);
  const initial = present(workspace, task).scores;
  assert.equal(initial.before.max, 12);
  assert.equal(initial.before.rows.reduce((sum, row) => sum + row.checks.filter(check => check.passed).length, 0), initial.before.total);
  assert.ok(initial.draft.total > initial.before.total);
  assert.deepEqual(initial.selections[''], initial.listing);
  assert.deepEqual(initial.selections['bullet_point,item_name,material'], initial.draft);
  act('confirm', { field: 'bullet_point', revision: task.revision, confirmed: false });
  const confirmed = present(workspace, task).scores.confirmed;
  assert.deepEqual(initial.selections['item_name,material'], confirmed);
  assert.ok(confirmed.total < initial.draft.total);
  act('confirm', { field: 'bullet_point', revision: task.revision, confirmed: true });
  act('preview');
  act('submit', { revision: task.revision });
  assert.equal(present(workspace, task).scores.current, null);
  complete(context);
  const final = present(workspace, task).scores;
  assert.equal(final.before.total, initial.before.total);
  assert.ok(final.current.total > final.before.total);
  assert.ok(final.current.total < initial.draft.total);
});

test('服装五点改稿需逐条匹配证据，保存后只撤销五点确认', async () => {
  const context = setup('normal', emptyWorkspace(), { identifier: 'NW-TEE-M' });
  const { act, task, workspace } = context;
  const source = knowledge({}).find(item => item.id === 'NW-TEE-M-MAT');
  const result = await extractMaterial(source, { provider: 'mock', promptVersion: 1 }, task.bound);
  act('extract-evidence', { source, result });
  act('fact', { id: 'F-04', confirmed: true });
  act('generate');
  for (const field of scope) act('confirm', { field, confirmed: true, revision: task.revision });
  act('preview');
  const revision = task.revision;
  assert.throws(() => act('edit-bullets', { revision, lines: ['Waterproof'] }), /自家证据/);
  const initial = task.proposals.find(item => item.field === 'bullet_point');
  assert.match(initial.value[0], /67 cm.*100 cm/);
  act('edit-bullets', { revision, lines: [...initial.value.slice(0, -1), 'One T-shirt'] });
  assert.equal(task.preview, null);
  assert.deepEqual(Object.keys(task.confirmations).sort(), ['item_name', 'material']);
  assert.throws(() => act('confirm', { field: 'bullet_point', confirmed: true, revision }), /刷新确认/);
  const scores = present(workspace, task).scores;
  // Replacing the supported audience line with a supported package count preserves the covered buyer questions.
  assert.equal(scores.draft.total, scores.ai.total);
  act('confirm', { field: 'bullet_point', confirmed: true, revision: task.revision });
  act('preview');
  act('submit', { revision: task.revision });
  complete(context);
  assert.equal(task.listing.bullet_point.at(-1), 'One T-shirt');
  assert.equal(task.state, 'COMPLETED');
  const existing = setup('content', emptyWorkspace(), { identifier: 'NW-TEE-M', scope: ['item_name', 'bullet_point'] });
  existing.act('generate');
  const before = [...existing.task.listing.bullet_point];
  const wording = 'Size M measures 67 cm in body length and 100 cm around the chest (garment measurements).';
  const changed = [wording, ...before.slice(1)];
  const trial = previewBulletEdit(existing.task, existing.task.revision, changed);
  assert.equal(trial.rows[0].factId, 'F-08');
  assert.ok(trial.rows.slice(1).every(row => row.status === 'retained'));
  assert.ok(trial.after > trial.before);
  assert.equal(previewBulletEdit(existing.task, existing.task.revision, [wording.replace('100', '104'), ...before.slice(1)]).valid, false);
  existing.act('edit-bullets', { revision: existing.task.revision, lines: changed });
  assert.deepEqual(existing.task.proposals.find(item => item.field === 'bullet_point').factIds, ['F-08']);
  existing.act('adopt', { revision: existing.task.revision, fields: ['bullet_point'] });
  assert.equal(summarizeTask(existing.task).next, '核对并提交已确认字段');
  existing.act('submit', { revision: existing.task.revision });
  assert.equal(summarizeTask(existing.task).queue, 'waiting');
  existing.act('verify');
  assert.deepEqual(existing.task.listing.bullet_point, changed);
  assert.equal(summarizeTask(existing.task).queue, 'action');
});

test('暂停 Amazon 写入阻止发送，但不阻止预检和未决回读', () => {
  const context = setup();
  const { task, act, workspace } = context;
  workspace.amazon = { writePaused: true };
  prepare(context);
  assert.throws(() => act('submit', { revision: task.revision }), /暂停写入/);
  assert.equal(task.operation, null);
  assert.ok(task.toolCalls.some(call => call.id === 'preview'));
  assert.ok(!task.toolCalls.some(call => call.id === 'send'));
  workspace.amazon.writePaused = false;
  act('submit', { revision: task.revision });
  workspace.amazon.writePaused = true;
  act('verify');
  assert.ok(task.toolCalls.some(call => call.id === 'verify'));
  assert.equal(task.operation.attempts.length, 1);
  assert.throws(() => act('continue-submit'), /暂停写入/);
});

test('工具可新增、编辑、换绑及恢复，实际读取使用绑定的配置版本', () => {
  const workspace = emptyWorkspace();
  const created = manageTool(workspace, { action: 'save', kind: 'read', name: '读取备用', enabled: true, behavior: 'standard' });
  const profile = created.profiles.find(tool => !tool.builtin);
  manageTool(workspace, { ...profile, action: 'save', revision: 1, name: '读取演练', behavior: 'fail-first-read' });
  assert.throws(() => manageTool(workspace, { action: 'bind', id: profile.id, kind: 'send' }), /同一操作/);
  manageTool(workspace, { action: 'bind', id: profile.id, kind: 'read' });
  const { task, act } = setup('normal', workspace);
  assert.equal(task.state, 'READ_FAILED');
  assert.equal(task.toolCalls[0].version, 2);
  assert.equal(task.toolCalls[0].toolName, '读取演练');
  act('reread');
  assert.equal(task.state, 'NEED_INFO');
  assert.throws(() => manageTool(workspace, { action: 'delete', id: profile.id, revision: 2 }), /换绑/);
  manageTool(workspace, { action: 'bind', id: 'read', kind: 'read' });
  manageTool(workspace, { action: 'delete', id: profile.id, revision: 2 });
  const restored = manageTool(workspace, { action: 'restore', id: profile.id, revision: 3 });
  assert.equal(restored.profiles.find(tool => tool.id === profile.id).enabled, false);
  assert.equal(toolRegistry(workspace).bindings.read, 'read');
});

test('风险词和后台只读核验上限由运行设置控制', () => {
  const workspace = emptyWorkspace();
  configurePolicy(workspace, { claimTerms: 'every trip', backgroundLimit: 0 });
  const context = setup('unknown', workspace);
  assert.ok(context.task.issues.some(i => i.text.includes('every trip')));
  execute(context);
  verify(workspace, context.task, true);
  assert.equal(context.task.operation.checks, 0);
  context.act('verify');
  assert.equal(context.task.operation.checks, 1);
});

test('仅诊断可沿用原任务修复，未选字段留在问题清单', () => {
  const { act, task, workspace } = setup('normal', emptyWorkspace(), { objective: 'diagnose' });
  const start = present(workspace, task);
  const material = start.issueProgress.find(issue => issue.field === 'material');
  assert.equal(material.state, 'NEEDS_EVIDENCE');
  act('begin-repair', { issueId: material.id });
  assert.deepEqual(task.scope, ['material']);
  useMaterial(act);
  act('generate', { field: 'material' });
  act('confirm', { field: 'material', revision: task.revision, confirmed: true });
  act('preview');
  act('submit', { revision: task.revision });
  assert.equal(present(workspace, task).issueProgress.find(issue => issue.id === material.id).state, 'PENDING');
  act('verify');
  const result = present(workspace, task);
  assert.equal(result.issueProgress.find(issue => issue.id === material.id).state, 'RESOLVED');
  assert.equal(result.issueProgress.find(issue => issue.field === 'item_name').state, 'OPEN');
  assert.equal(result.id, start.id);
});

test('按字段生成保留其他字段确认，暂缓撤销该字段的提案', () => {
  const { act, task, workspace } = setup();
  act('generate', { field: 'item_name' });
  act('confirm', { field: 'item_name', revision: task.revision, confirmed: true });
  const titleConfirmation = task.confirmations.item_name.id;
  useMaterial(act);
  act('generate', { field: 'material' });
  assert.equal(task.confirmations.item_name.id, titleConfirmation);
  assert.equal(task.confirmations.item_name.revision, task.revision);
  const titleIssue = present(workspace, task).issueProgress.find(issue => issue.field === 'item_name');
  act('issue-decision', { issueId: titleIssue.id, kind: 'keep', reason: '本轮只修材质' });
  act('generate');
  assert.ok(!task.proposals.some(p => p.field === 'item_name'));
  assert.equal(present(workspace, task).issueProgress.find(issue => issue.id === titleIssue.id).state, 'KEPT');
});

test('一键采纳只确认选中的字段，实际发送仍须手动提交', () => {
  const { act, task } = setup();
  useMaterial(act);
  act('generate');
  assert.throws(() => act('adopt', { revision: task.revision - 1, fields: ['material'] }), /变化/);
  act('adopt', { revision: task.revision, fields: ['material'] });
  assert.deepEqual(Object.keys(task.confirmations), ['material']);
  assert.deepEqual(task.preview.fields, ['material']);
  assert.equal(task.operation, null);
});
