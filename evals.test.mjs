import { test } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { mkdtemp, writeFile, unlink, rmdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { evidenceCases, regressionCases } from './eval-suite.mjs';
import { configuration, configureModel, configurePrompt, editorialReview, extractMaterial, judgeProposal, knowledge, modelChoices, modelRequest,
  promptConfiguration, publicConfiguration, suggestEvalChanges } from './system.mjs';
import { createTask, emptyWorkspace, perform, product, scoreListing, validateListing } from './demo.mjs';
import { references, saveReference } from './references.mjs';
import { fewShots, saveFewShot } from './few-shots.mjs';

for (const item of regressionCases) test(item.name, item.run);
for (const item of evidenceCases) {
  test(item.name, async () => {
    const result = await item.run({ provider: 'mock', promptVersion: 1 });
    assert.equal(result.passed, true, result.detail);
  });
}

test('服务中转使用 Chat Completions 且密钥仅发给配置地址', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'listing-relay-'));
  const credentialFile = join(dir, 'credentials.json');
  const savedFile = process.env.LISTING_LLM_CREDENTIALS_FILE;
  process.env.LISTING_LLM_CREDENTIALS_FILE = credentialFile;
  t.after(async () => {
    if (savedFile === undefined) delete process.env.LISTING_LLM_CREDENTIALS_FILE;
    else process.env.LISTING_LLM_CREDENTIALS_FILE = savedFile;
    await unlink(credentialFile);
    await rmdir(dir);
  });
  const calls = [];
  const server = createServer(async (req, res) => {
    let payload = '';
    for await (const chunk of req) payload += chunk;
    const body = JSON.parse(payload);
    calls.push({ url: req.url, key: req.headers.authorization, body });
    res.setHeader('Content-Type', 'application/json');
    const input = JSON.parse(body.messages[1].content);
    const output = body.model === 'fixture-copy-example' ? { ids: ['EX-C1'], findings: [] } :
      body.model === 'fixture-follow-up' ? { verdict: 'improved', reasons: ['标题补充了规格'], followUp: '对比同一搜索词的曝光与点击。' } :
      body.model === 'fixture-judge' ? input.focus ? { suggestions: ['复查失败用例'] } : { pass: false, reason: '无防晒证据' } :
      input.choices ? { ids: input.choices.slice(0, 1).map(item => item.id), findings: [{ field: 'item_name', reason: '标题笼统', action: '补清规格' }] } :
        input.proposals ? { verdict: 'mixed', reasons: ['仍有材质待补'] } : { value: 'Polycarbonate', quote: 'Material: Polycarbonate.' };
    res.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify(output) } }] }));
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const endpoint = 'http://127.0.0.1:' + server.address().port + '/v1';
  const key = 'unit-test-only';
  await writeFile(credentialFile, JSON.stringify({ apiKeys: { [endpoint]: key } }));
  const store = {};
  assert.equal(configuration(store).model, 'deepseek-flash');
  const actual = configureModel(store, { provider: 'relay', model: 'fixture-model', baseUrl: endpoint + '/chat/completions' });
  assert.equal(actual.keyPresent, true);
  assert.equal(JSON.stringify(actual).includes(key), false);
  const replacement = 'local-fixture-credential';
  const withKey = configureModel(store, { provider: 'relay', model: 'fixture-model', baseUrl: endpoint, apiKey: replacement });
  assert.equal(withKey.keyPresent, true);
  assert.equal(JSON.stringify(withKey).includes(replacement), false);
  assert.equal(JSON.stringify(store).includes(replacement), false);
  const prompt = configurePrompt(store, { prompt: '只采用证据中的相关字段。' });
  assert.equal(prompt.model, 'fixture-model');
  assert.equal(prompt.promptVersion, 2);
  const source = knowledge(store).find(item => item.id === 'E-02');
  assert.equal((await extractMaterial(source, configuration(store))).status, '通过');
  assert.equal(calls[0].url, '/v1/chat/completions');
  assert.equal(calls[0].key, 'Bearer ' + replacement);
  assert.equal(calls[0].body.model, 'fixture-model');
  assert.ok(calls[0].body.messages[0].content.includes(prompt.prompt));
  configureModel(store, { provider: 'relay', model: 'fixture-model', baseUrl: endpoint + '/other' });
  assert.equal(publicConfiguration(store).keyPresent, false);
  assert.equal((await extractMaterial(source, configuration(store))).status, '调用失败');
  configureModel(store, { provider: 'mock', model: 'fixture-model', baseUrl: endpoint });
  assert.equal((await extractMaterial(source, configuration(store))).provider, '本地模拟');
  assert.equal(calls.length, 1);
  assert.throws(() => configureModel(store, { role: 'judge', provider: 'relay', model: 'fixture-model', baseUrl: endpoint }), /不同/);
  const judge = configureModel(store, { role: 'judge', provider: 'relay', model: 'fixture-judge', baseUrl: endpoint });
  assert.equal(judge.keyPresent, false);
  configureModel(store, { role: 'judge', provider: 'relay', model: 'fixture-judge', baseUrl: endpoint, apiKey: 'judge-test-key' });
  const verdict = await judgeProposal(configuration(store, 'judge'), ['Material: Cotton.'], ['UPF 50+']);
  assert.deepEqual(verdict, { pass: false, reason: '无防晒证据' });
  assert.equal(calls[1].key, 'Bearer judge-test-key');
  assert.equal(calls[1].body.model, 'fixture-judge');
  const evalPrompt = configurePrompt(store, { node: 'eval', prompt: '引用原用例 ID 和预期行为。' });
  assert.deepEqual(await suggestEvalChanges(configuration(store, 'judge'), { focus: [{ id: 'J01', passed: false }] }, evalPrompt.evalPrompt), ['复查失败用例']);
  assert.match(calls[2].body.messages[0].content, /引用原用例 ID/);
  configureModel(store, { provider: 'relay', model: 'fixture-model', baseUrl: endpoint });
  const workspace = emptyWorkspace();
  const task = createTask(workspace, { objective: 'improve', scope: ['item_name'], identifierType: 'sku', identifier: product.sku, scenario: 'normal' });
  const analysis = await modelChoices(task, configuration(store));
  assert.equal(analysis.findings[0].reason, '标题笼统');
  assert.match(calls[3].body.messages[0].content, /## 输出约定/);
  assert.equal(JSON.parse(calls[3].body.messages[1].content).checks.length, 4);
  perform(workspace, task, 'generate', analysis);
  assert.equal((await editorialReview(task, task.proposals, configuration(store))).verdict, '有改善也有待处理项');
  assert.match(calls[4].body.messages[0].content, /unchanged/);
  for (const sku of ['NW-TEE-M', 'NW-TOTE-SAND']) {
    const fixture = emptyWorkspace();
    const heldOut = createTask(fixture, { objective: 'improve', scope: ['item_name'], identifierType: 'sku', identifier: sku, scenario: 'content' });
    const counts = [];
    const start = calls.length;
    for (const mode of ['none', 'generic', 'category']) {
      const config = promptConfiguration(store, mode);
      const analysis = await modelChoices(heldOut, config);
      assert.ok(analysis.model.startsWith('本地服务中转'));
      counts.push(analysis.examples.length);
      perform(fixture, heldOut, 'generate', analysis);
      const review = await editorialReview(heldOut, heldOut.proposals, config);
      assert.equal(review.verdict, '有改善也有待处理项');
      assert.equal(review.examples.length, analysis.examples.length);
    }
    assert.deepEqual(counts, [0, 2, 3]);
    for (const offset of [0, 1]) {
      const [baseline, generic, category] = [0, 2, 4].map(index => calls[start + index + offset].body.messages);
      assert.equal(generic[1].content, baseline[1].content);
      assert.equal(category[1].content, baseline[1].content);
      assert.doesNotMatch(baseline[0].content, /## 示例/);
      assert.match(category[0].content, sku === 'NW-TEE-M' ? /-SHIRT/ : /-HANDBAG/);
    }
  }
  const rejected = await modelChoices(task, { ...promptConfiguration(store), model: 'fixture-copy-example' });
  assert.match(rejected.model, /调用失败/);
  assert.equal(rejected.run.status, 'fallback');
  assert.match(rejected.run.reason, /候选或字段/);
  assert.ok(!rejected.selectedIds.includes('EX-C1'));
  const reviewed = await editorialReview(task, task.proposals, { ...promptConfiguration(store), model: 'fixture-follow-up' });
  assert.equal(reviewed.verdict, '内容有改善');
  assert.equal(reviewed.followUp, '对比同一搜索词的曝光与点击。');
});

test('按商品类型匹配示例、按类目回退，保存版本及停用生效', () => {
  const store = emptyWorkspace();
  const taskFor = sku => createTask(store, { objective: 'improve', scope: ['item_name'], identifierType: 'sku', identifier: sku, scenario: 'content' });
  const shirt = taskFor('NW-TEE-M');
  const cargo = taskFor('NW-CARGO-L');
  const tote = taskFor('NW-TOTE-SAND');
  const ids = (node, task) => modelRequest(node, task, promptConfiguration(store)).examples.map(item => item.id);
  assert.deepEqual(ids('proposal', shirt), ['P-SHIRT', 'P-GOOD', 'P-MISSING']);
  assert.deepEqual(ids('proposal', cargo), ['P-APPAREL', 'P-GOOD', 'P-MISSING']);
  assert.deepEqual(ids('review', tote), ['R-HANDBAG', 'R-MIXED', 'R-SAME']);
  const example = fewShots(store).find(item => item.id === 'P-SHIRT');
  assert.throws(() => saveFewShot(store, { ...example, output: { ...example.output, ids: ['wrong-id'] } }), /JSON/);
  assert.equal(saveFewShot(store, { ...example, name: '修订尺寸范例' }).find(item => item.id === example.id).version, 2);
  assert.match(modelRequest('proposal', shirt, promptConfiguration(store)).instructions, /"id":"P-SHIRT","version":2/);
  saveFewShot(store, { ...example, enabled: false });
  assert.deepEqual(ids('proposal', shirt), ['P-APPAREL', 'P-GOOD', 'P-MISSING']);
});

test('美国站标题长度和重复词按独立检查项计数', () => {
  const task = createTask(emptyWorkspace(), { objective: 'diagnose', scope: [], identifierType: 'sku', identifier: product.sku, scenario: 'normal' });
  const evaluateTitle = title => scoreListing(task, { ...task.listing, item_name: title }).rows.find(row => row.label === '商品标题').checks;
  assert.equal(evaluateTitle('x'.repeat(75))[0].passed, true);
  assert.equal(evaluateTitle('x'.repeat(76))[0].passed, false);
  assert.equal(evaluateTitle('Tote tote TOTE')[1].passed, false);
  assert.equal(evaluateTitle('Bag for Work and for Travel and for School')[1].passed, true);
  assert.ok(!validateListing({ ...task.listing, item_name: 'x'.repeat(75) }).some(issue => issue.rule === 'TITLE_LENGTH'));
  assert.ok(validateListing({ ...task.listing, item_name: 'x'.repeat(76) }).some(issue => issue.rule === 'TITLE_LENGTH'));
  assert.ok(validateListing({ ...task.listing, item_name: 'Tote tote TOTE' }).some(issue => issue.rule === 'TITLE_REPEAT'));
  assert.ok(!validateListing({ ...task.listing, item_name: 'Tote tote totes' }).some(issue => issue.rule === 'TITLE_REPEAT'));
});

test('标题可以换序或改用同义词，但规格错误仍不通过', () => {
  const task = createTask(emptyWorkspace(), { objective: 'diagnose', identifierType: 'sku', identifier: 'NW-TEE-M', scenario: 'content' });
  const check = item_name => scoreListing(task, { ...task.listing, item_name }).rows[1].checks[2].passed;
  assert.equal(check('Size M White Crewneck Tee by Northway'), true);
  assert.equal(check('Northway Crewneck Tee, Size L'), false);
  assert.equal(check('Northway Crewneck Tee, Size M and Size L'), false);
});

test('平台限制声明与泛化用语分层处理，混纺只接受有据配比', async () => {
  const listing = { item_name: 'Canvas Tote', material: 'Cotton', batteries_required: false };
  assert.ok(validateListing({ ...listing, bullet_point: ['Eco-friendly tote'] }).some(issue => issue.rule === 'BULLET_POLICY'));
  assert.ok(!validateListing({ ...listing, bullet_point: ['Durable canvas', 'Premium finish'] }).length);
  const source = { id: 'BLEND', sku: product.sku, excerpt: 'Fabric composition: 90% polyester, 10% elastane.' };
  const config = { provider: 'mock', promptVersion: 1 };
  const extracted = await extractMaterial(source, config);
  assert.equal(extracted.value, '90% Polyester, 10% Elastane');
  assert.equal(extracted.quote, source.excerpt);
  assert.equal((await extractMaterial({ ...source, excerpt: 'Fabric composition: 90% polyester, 5% elastane.' }, config)).status, '已拦截');
  assert.equal((await extractMaterial({ ...source, excerpt: source.excerpt + '\nMaterial: Cotton.' }, config)).status, '已拦截');
});

test('应用 HTTP 边界保留确认门、同 SKU 写锁与只读核验', { timeout: 10000 }, async t => {
  const dir = await mkdtemp(join(tmpdir(), 'listing-http-'));
  const store = join(dir, 'workspace.json');
  let server;
  t.after(async () => {
    if (server?.listening) await new Promise(resolve => server.close(resolve));
    await unlink(store).catch(error => { if (error.code !== 'ENOENT') throw error; });
    await rmdir(dir);
  });
  const environment = { PORT: '0', LISTING_DEMO_STORE: store };
  const previous = Object.fromEntries(Object.keys(environment).map(key => [key, process.env[key]]));
  try {
    Object.assign(process.env, environment);
    ({ server } = await import('./server.mjs'));
  } finally {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
  if (!server.listening) await once(server, 'listening');
  const base = new URL('http://127.0.0.1:' + server.address().port);
  const api = async (path, data) => {
    const response = await fetch(new URL('/api' + path, base), data && {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data),
    });
    return { code: response.status, task: await response.json() };
  };
  const create = scenario => api('/tasks', { identifierType: 'sku', identifier: 'NW-CARGO-L',
    objective: 'improve', scenario, scope: ['item_name', 'bullet_point', 'material'] });
  const { code, task } = await create('unknown');
  assert.equal(code, 201);
  const path = '/tasks/' + task.id;
  assert.equal((await api(path + '/submit', { revision: task.revision })).code, 409);
  const adopted = await api(path + '/adopt', { fields: task.proposals.map(item => item.field), revision: task.revision });
  assert.equal(adopted.task.preview.passed, true);
  assert.ok(adopted.task.preview.listing.item_name);
  const submitted = await api(path + '/submit', { revision: adopted.task.revision });
  assert.equal(submitted.task.operation.state, 'SUBMIT_UNKNOWN');
  assert.equal(submitted.task.operation.attempts.length, 1);
  const second = await create('unknown');
  assert.equal(second.task.locked, true);
  const blocked = await api('/tasks/' + second.task.id + '/adopt', {
    fields: second.task.proposals.map(item => item.field), revision: second.task.revision,
  });
  assert.equal(blocked.code, 409);
  const checked = await api(path + '/verify', {});
  assert.equal(checked.task.operation.checks, 1);
  assert.equal(checked.task.operation.attempts.length, 1);
  assert.equal(checked.task.lockOwned, true);

  await t.test('隔离试跑可命中草稿规则并处理未知结果，工作区状态仍一致', async () => {
    const trial = (await api('/system/tools', { action: 'test-draft', kind: 'preview', name: '试跑拦截',
      description: '', enabled: true, behavior: 'block-preview' })).task.trial;
    assert.equal(trial.result[0].rule, 'TOOL_POLICY');
    assert.ok(trial.input.listing.item_name);
    const before = (await api('/system')).task;
    assert.ok(!before.registry.profiles.some(tool => tool.name === '试跑拦截'));
    const lab = (node, sample, extra = {}) => api('/system/rule-lab', { node, sample, claimTerms: 'eco-friendly',
      backgroundLimit: 1, title: '', excerpt: 'Material: Cotton.', ...extra });
    assert.equal((await lab('diagnose', 'pass')).task.issues[0].rule, 'UNSUPPORTED_CLAIM');
    const evidence = (await lab('evidence-rule', 'pass')).task;
    assert.equal(evidence.result.status, '通过');
    assert.equal(evidence.fact.confirmed, false);
    assert.equal((await lab('evidence-rule', 'blocked')).task.result.status, '已拦截');
    assert.equal((await lab('preflight', 'blocked')).task.passed, false);
    assert.equal((await lab('preflight', 'pass')).task.passed, true);
    const outcome = (await lab('outcome', 'blocked')).task;
    assert.equal(outcome.state, 'SUBMIT_UNKNOWN');
    assert.equal(outcome.initialCheck.remaining, 1);
    assert.equal(outcome.lockRetained, true);
    assert.deepEqual((await api('/system')).task.policy, before.policy);
    assert.equal((await api(path)).task.operation.checks, 1);
  });

  await t.test('评测建议随人工抽查更新，改进提示词独立保存', async () => {
    const initial = (await api('/evals')).task;
    const caseId = initial.cases.find(item => item.group !== '独立模型评审').id;
    const { task: run } = await api('/evals/run', { ids: [caseId, 'J01'] });
    const readAdvice = async () => (await api('/evals')).task.runs.find(item => item.id === run.id).improvements.items;
    assert.ok((await readAdvice()).some(item => item.includes('J01')));
    assert.equal((await api('/evals/feedback', { runId: run.id, action: 'mark', caseId, score: 2, note: '需要核对依据' })).code, 200);
    assert.ok((await readAdvice()).some(item => item.includes(caseId) && item.includes('人工低分')));
    const prompt = initial.improvementPrompt.text + '\n先核对抽查中提供的具体证据。';
    assert.equal((await api('/system/prompt', { node: 'eval', prompt })).code, 200);
    const updated = (await api('/evals')).task.improvementPrompt;
    assert.equal(updated.version, initial.improvementPrompt.version + 1);
    assert.equal(updated.text, prompt);
    assert.equal(updated.history[0].prompt, initial.improvementPrompt.text);
  });
});

test('公开参考库每类十条，编辑和移除仅影响工作区', () => {
  const store = {};
  const initial = references(store);
  assert.equal(initial.filter(item => item.category === '服装').length, 10);
  assert.equal(initial.filter(item => item.category === '箱包').length, 10);
  assert.equal(new Set(initial.map(item => item.url)).size, 20);
  const first = initial[0];
  assert.equal(saveReference(store, { ...first, action: 'save', url: 'javascript:void(0)' }), false);
  assert.equal(saveReference(store, { ...first, action: 'save', note: '保留领型和版型信息。' }), true);
  assert.equal(references(store)[0].note, '保留领型和版型信息。');
  assert.equal(saveReference(store, { action: 'delete', id: first.id }), true);
  assert.equal(references(store).length, 19);
  assert.equal(references({}).length, 20);
});
