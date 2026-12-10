import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtemp, writeFile, unlink, rmdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { evidenceCases, regressionCases } from './eval-suite.mjs';
import { configuration, configureModel, configurePrompt, editorialReview, extractMaterial, judgeProposal, knowledge, modelChoices, publicConfiguration, suggestEvalChanges } from './system.mjs';
import { createTask, emptyWorkspace, perform, product } from './demo.mjs';
import { references, saveReference } from './references.mjs';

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
    const output = body.model === 'fixture-judge' ? Array.isArray(input) ? { suggestions: ['复查失败用例'] } : { pass: false, reason: '无防晒证据' } :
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
  assert.deepEqual(await suggestEvalChanges(configuration(store, 'judge'), [{ id: 'J01', passed: false }]), ['复查失败用例']);
  configureModel(store, { provider: 'relay', model: 'fixture-model', baseUrl: endpoint });
  const workspace = emptyWorkspace();
  const task = createTask(workspace, { objective: 'improve', scope: ['item_name'], identifierType: 'sku', identifier: product.sku, scenario: 'normal' });
  const analysis = await modelChoices(task, configuration(store));
  assert.equal(analysis.findings[0].reason, '标题笼统');
  perform(workspace, task, 'generate', analysis);
  assert.equal((await editorialReview(task, task.proposals, configuration(store))).verdict, '有改善也有待处理项');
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
