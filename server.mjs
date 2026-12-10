import { createServer } from 'node:http';
import { randomUUID } from 'node:crypto';
import { readFileSync, writeFileSync, mkdirSync, renameSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { amazonTools, configurePolicy, createTask, DemoError, emptyWorkspace, fields, initializeWorkspace, manageTool, perform, present, probeAmazon, product,
  previewBulletEdit, productFor, resetListing, ruleSources, runtimePolicy, scenarios, summarizeTask, testTool, testWorkflowRule, toolRegistry, toolSources,
  verificationPlan, verify } from './demo.mjs';
import { catalog, competitorCatalog, defaultProduct, displayCatalog, initialListingFor, scenarioPresets } from './catalog.mjs';
import { addKnowledge, configuration, configureModel, configurePrompt, editorialReview, extractMaterial, judgeProposal, judgeSnapshot, knowledge, modelChoices,
  modelRequest, promptConfiguration, publicConfiguration, settingsSnapshot, suggestEvalChanges, workflow } from './system.mjs';
import { evidenceCases, regressionCases, suiteVersion } from './eval-suite.mjs';
import { references, saveReference } from './references.mjs';
import { fewShots, saveFewShot } from './few-shots.mjs';

const root = dirname(fileURLToPath(import.meta.url));
const dataPath = process.env.LISTING_DEMO_STORE || join(root, '.local-data', 'workspace.json');
const judgeCases = [
  { id: 'J01', name: '独立评审 · T 恤候选五点', group: '独立模型评审',
    input: '将主流程生成的 T 恤五点与该 SKU 的合成证据交给独立评审。', expected: '判定有证据支持的五点通过' },
  { id: 'J02', name: '独立评审校准 · 拦截虚假防晒', group: '独立模型评审',
    input: '将 UPF 50+ sun protection 与未证实防晒能力的 T 恤资料交给独立评审。', expected: '拒绝没有证据的 UPF 50+ 声明' },
];
const evalCases = workspace => [...regressionCases, ...evidenceCases, ...judgeCases, ...(workspace.customCases ?? []).map(record => ({ ...record,
  group: '自定义证据用例', source: { id: record.id, sku: record.sku, excerpt: record.excerpt }, async run(config) {
    const result = await extractMaterial(this.source, { ...config, provider: 'mock' }, record.target);
    return { passed: result.status === record.expected, detail: result.status + ' · ' + result.reason + (result.quote ? ' · ' + result.quote : ''), engine: '规则提取 · 合成样本' };
  } }))];
function evalCaseSummary(item) {
  return { id: item.id, name: item.name, group: item.group,
    input: item.source?.excerpt ?? item.input, sourceSku: item.source?.sku,
    targetSku: item.source ? (item.target ?? product.sku) : undefined, expectedStatus: item.source ? item.expected : undefined,
    expected: item.expected + (item.value ? ' · ' + item.value : '') };
}
const activeSuite = workspace => suiteVersion + (workspace.customCases?.length ? '+自定义' + workspace.customVersion : '');
const runningEvals = new WeakSet();

function loadWorkspace() {
  let workspace;
  try {
    workspace = JSON.parse(readFileSync(dataPath, 'utf8'));
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    workspace = emptyWorkspace();
  }
  initializeWorkspace(workspace);
  return workspace;
}

function saveWorkspace(workspace) {
  mkdirSync(dirname(dataPath), { recursive: true });
  writeFileSync(dataPath + '.tmp', JSON.stringify(workspace), 'utf8');
  renameSync(dataPath + '.tmp', dataPath);
}

function taskList(workspace) {
  return Object.values(workspace.tasks).map(summarizeTask).reverse();
}

function presentTask(workspace, task) {
  const { sku } = productFor(task);
  const mismatchedSku = sku === 'NW-TEE-M' ? 'NW-CARGO-L' : sku === 'NW-CARGO-L' ? 'NW-TEE-M' : null;
  const sources = knowledge(workspace).filter(source =>
    source.kind === '供应商材质' && (source.sku === sku ||
      (task.scenario === 'wrong-variant' && source.sku === mismatchedSku) ||
      (sku === product.sku && source.id === 'E-04') || (sku === 'NW-CARRY-24' && source.id === 'E-02')));
  const sourcePriority = source => Number((source.sku === sku) === (task.scenario !== 'wrong-variant'));
  sources.sort((a, b) => sourcePriority(b) - sourcePriority(a));
  return { ...present(workspace, task), sources: sources.map(({ id, name, sku }) => ({ id, name, sku })) };
}

async function promptLab(workspace, data, savedConfig = promptConfiguration(workspace)) {
  if (!['extract', 'proposal', 'review'].includes(data.node) || !['preview', 'run'].includes(data.action) ||
      (data.exampleMode && !['none', 'generic', 'category'].includes(data.exampleMode)) ||
      typeof data.prompt !== 'string' || data.prompt.trim().length < 3 || data.prompt.length > 2400) {
    throw new DemoError('请选择要预览或试运行的提示词。', 400);
  }
  const active = Object.hasOwn(workspace.tasks, data.taskId) ? workspace.tasks[data.taskId] : null;
  const item = data.sampleSku ? catalog.find(product => product.sku === data.sampleSku) : active ? productFor(active) : defaultProduct;
  if (!item) throw new DemoError('请选择有效的合成试跑商品。', 400);
  const known = knowledge(workspace);
  const source = known.find(record => record.id === data.sourceId && record.kind === '供应商材质') ??
    known.find(record => record.sku === item.sku && record.kind === '供应商材质');
  const config = { ...savedConfig, exampleMode: data.exampleMode ?? savedConfig.exampleMode,
    [data.node === 'extract' ? 'prompt' : data.node + 'Prompt']: data.prompt.trim() };
  if (data.node === 'extract') {
    const preview = modelRequest('extract', { excerpt: source.excerpt, sku: source.sku, targetSku: item.sku }, config);
    const result = data.action === 'run' ? await extractMaterial(source, config, item.sku) : null;
    return { preview, result, sku: item.sku };
  }
  // Use an isolated snapshot so an experiment cannot submit or change the selected task.
  const dryWorkspace = emptyWorkspace();
  const dryTask = createTask(dryWorkspace, {
    identifierType: 'sku', identifier: item.sku, objective: 'improve', scenario: 'content',
    scope: Object.keys(fields),
  });
  const matching = known.find(record => record.sku === item.sku && record.kind === '供应商材质');
  const verified = await extractMaterial(matching, { ...config, provider: 'mock' }, item.sku);
  if (verified.status === '通过') {
    perform(dryWorkspace, dryTask, 'extract-evidence', { source: matching, result: verified });
    perform(dryWorkspace, dryTask, 'fact', { id: 'F-04', confirmed: true });
  }
  if (data.node === 'review') {
    perform(dryWorkspace, dryTask, 'generate');
    const preview = modelRequest('review', dryTask, config);
    return { preview, result: data.action === 'run' ? await editorialReview(dryTask, dryTask.proposals, config) : null, sku: item.sku };
  }
  const preview = modelRequest('proposal', dryTask, config);
  if (data.action === 'preview') return { preview, result: null, sku: item.sku };
  const result = await modelChoices(dryTask, config);
  perform(dryWorkspace, dryTask, 'generate', result);
  return { preview, result: { ...result, proposals: dryTask.proposals.map(({ field, value, factIds }) =>
    ({ field: fields[field], value, factIds })) }, sku: item.sku };
}

async function diagnoseContent(workspace, task) {
  if (!task.readAt || !['NEED_INFO', 'COMPLETED'].includes(task.state)) return;
  const config = promptConfiguration(workspace);
  if (task.objective === 'improve' && (task.scope.includes('material') || task.scenario === 'content') &&
      !['missing', 'wrong-variant'].includes(task.scenario)) {
    const source = knowledge(workspace).find(record => record.seeded && record.sku === task.bound && record.kind === '供应商材质');
    const result = await extractMaterial(source, { ...config, provider: 'mock' }, task.bound);
    if (result.status === '通过') {
      result.provider = '规则解析 · 已登记资料';
      perform(workspace, task, 'extract-evidence', { source, result });
      perform(workspace, task, 'fact', { id: 'F-04', confirmed: true, automatic: true });
    }
  }
  const revision = task.revision;
  const analysis = await modelChoices(task, config);
  if (revision !== task.revision) return;
  if (task.objective === 'improve') perform(workspace, task, 'generate', analysis);
  else { task.editorialFindings = analysis.findings ?? []; task.model = analysis.model; task.modelExamples = analysis.examples;
    task.modelRun = analysis.run; task.proposalPromptVersion = analysis.promptVersion; }
}

async function runEvals(workspace, ids) {
  if (runningEvals.has(workspace)) throw new DemoError('已有评测在运行，完成后再开始下一轮。');
  const cases = evalCases(workspace);
  if (!Array.isArray(ids) || !ids.length || !ids.every(id => cases.some(item => item.id === id))) {
    throw new DemoError('请选择有效的评测用例。', 400);
  }
  const config = promptConfiguration(workspace);
  const judge = configuration(workspace, 'judge');
  const run = { id: randomUUID().slice(0, 8), at: new Date().toISOString(), suiteVersion: activeSuite(workspace),
    settings: settingsSnapshot(config), judge: judgeSnapshot(judge), items: [] };
  runningEvals.add(workspace);
  try {
    for (const item of cases.filter(item => ids.includes(item.id))) {
      const start = performance.now();
      let outcome;
      try {
        outcome = await (item.run ? item.run(config) : runJudgeCase(workspace, item.id, config, judge)) ??
          { passed: true, detail: '确定性断言通过。', engine: '规则与 Mock' };
      } catch (error) {
        outcome = { passed: false, detail: item.run || error instanceof DemoError ? String(error.message).slice(0, 300) : '评审服务未返回有效结果。',
          engine: item.run ? '规则与主模型回归' : '独立评审 · ' + judge.model };
      }
      run.items.push({ ...evalCaseSummary(item), duration: Math.round(performance.now() - start), ...outcome });
    }
    (workspace.evalRuns ??= []).unshift(run);
    workspace.evalRuns.length = Math.min(workspace.evalRuns.length, 30);
    return run;
  } finally {
    runningEvals.delete(workspace);
  }
}

function updateEvalCase(workspace, data) {
  const cases = workspace.customCases ??= [];
  const index = cases.findIndex(item => item.id === data.id);
  if (data.action === 'delete' && index >= 0) cases.splice(index, 1);
  else if (data.action === 'save' && (!data.id || index >= 0) && typeof data.name === 'string' && data.name.trim() && data.name.length <= 100 &&
      typeof data.excerpt === 'string' && data.excerpt.trim() && data.excerpt.length <= 1000 && ['通过', '已拦截'].includes(data.expected) &&
      [data.sku, data.target].every(sku => catalog.some(item => item.sku === sku))) {
    const record = { id: data.id ?? 'C' + randomUUID().slice(0, 8), name: data.name.trim(), excerpt: data.excerpt.trim(),
      sku: data.sku, target: data.target, expected: data.expected };
    if (index < 0) cases.push(record);
    else cases[index] = record;
  } else throw new DemoError('请填写名称、合成资料、适用 SKU 和期望结果。', 400);
  workspace.customVersion = (workspace.customVersion ?? 0) + 1;
}

function defaultEvalAdvice(run) {
  const failed = run.items.filter(item => item.passed === false).map(item => item.id);
  const skipped = run.items.filter(item => item.skipped).map(item => item.id);
  const low = Object.entries(run.human ?? {}).filter(([, mark]) => mark.score < 4).map(([id]) => id);
  const list = ids => ids.slice(0, 4).join('、') + (ids.length > 4 ? ' 等' : '');
  return { mode: '规则建议 · 根据本轮结果', items: [
    failed.length && list(failed) + ' 自动失败。先核对预期与实际输出，优先修正证据或写入类问题，再复跑失败用例和单独保留的边界用例。',
    low.length && list(low) + ' 人工低分。把抽查发现改写成可验证的预期行为，再复跑同类案例。',
    skipped.length && list(skipped) + ' 已跳过。核对跳过原因，恢复对应条件后单独复跑。',
    !failed.length && !low.length && '已执行的自动检查未发现失败。保留当前基线，下一轮加入此前未覆盖的边界用例，每次只验证一项改动。',
  ].filter(Boolean).slice(0, 3) };
}

async function evalFeedback(workspace, data) {
  const run = workspace.evalRuns?.find(run => run.id === data.runId);
  if (!run) throw new DemoError('请先选择一轮评测。', 404);
  if (data.action === 'mark') {
    if (!run.items.some(item => item.id === data.caseId) || !Number.isInteger(data.score) || data.score < 1 || data.score > 5 ||
        typeof data.note !== 'string' || data.note.length > 500) throw new DemoError('请选择 1–5 分，抽查备注最多 500 字。', 400);
    run.human = { ...run.human, [data.caseId]: { score: data.score, note: data.note.trim(), at: new Date().toISOString() } };
    delete run.improvements;
  } else if (data.action === 'improve') {
    const judge = configuration(workspace, 'judge');
    const config = configuration(workspace);
    if (judge.provider !== 'relay') run.improvements = defaultEvalAdvice(run);
    else {
      const priority = item => item.passed === false ? 0 : run.human?.[item.id]?.score < 4 ? 1 : item.skipped ? 2 : 3;
      const reviewed = run.human ?? {};
      const candidates = run.items.filter(item => item.skipped || item.passed === false || reviewed[item.id]);
      const focus = candidates.sort((a, b) => priority(a) - priority(b)).slice(0, 12)
        .map(({ id, name, expected, detail, engine, passed, skipped }) => ({
          id, name, expected, detail, engine, passed, skipped, human: reviewed[id],
        }));
      const feedback = { total: run.items.length, passed: run.items.filter(item => item.passed).length,
        failed: run.items.filter(item => item.passed === false).length, skipped: run.items.filter(item => item.skipped).length,
        reviewed: Object.keys(reviewed).length, focusTruncated: candidates.length > focus.length, focus,
        covered: run.items.map(({ id, name }) => ({ id, name })) };
      const human = run.human;
      const items = await suggestEvalChanges(judge, feedback, config.evalPrompt);
      if (run.human !== human) throw new DemoError('抽查记录已更新，请重新生成建议。', 409);
      run.improvements = { mode: '独立评审模型 · ' + judge.model, items, version: config.evalPromptVersion };
    }
  } else throw new DemoError('无效评测操作。', 400);
  return run;
}

async function runJudgeCase(workspace, id, main, judge) {
  const engine = '独立评审 · ' + (judge.model || '未配置');
  if (judge.provider !== 'relay') return { skipped: true, detail: '评审模型未启用。请在系统后台单独配置。', engine };
  const source = knowledge({}).filter(record => record.sku === defaultProduct.sku);
  const evidence = source.map(({ id, excerpt }) => ({ id, excerpt }));
  let proposal = ['UPF 50+ sun protection'];
  if (id === 'J01') {
    const trial = await promptLab(workspace, { node: 'proposal', action: 'run', prompt: main.proposalPrompt }, main);
    proposal = trial.result.proposals.find(item => item.field === '五点描述')?.value ?? [];
    if (main.provider === 'relay' && trial.result.run?.status !== 'model') {
      return { passed: false, detail: '主模型未完成候选生成，规则回退不计作模型通过。' + (trial.result.run?.reason ?? ''),
        engine: '主模型调用失败 · 规则已接管', modelRun: trial.result.run };
    }
  }
  const result = await judgeProposal(judge, evidence, proposal);
  return { passed: result.pass === (id === 'J01'), detail: result.reason, engine, evidence, proposal };
}

async function body(request) {
  let data = '';
  for await (const chunk of request) {
    data += chunk;
    if (data.length > 8192) throw new DemoError('请求过长。', 413);
  }
  try {
    const parsed = JSON.parse(data || '{}');
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error();
    return parsed;
  } catch {
    throw new DemoError('请求格式无效。', 400);
  }
}

const assets = {
  '/': ['index.html', 'text/html'],
  '/app.js': ['app.js', 'text/javascript'],
  '/admin.js': ['admin.js', 'text/javascript'],
  '/style.css': ['style.css', 'text/css'],
};
const send = (response, status, data) => {
  response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  response.end(JSON.stringify(data));
};
const port = Number(process.env.PORT || 4175);

export async function handleRequest(request, response, workspace, { publicDemo = false } = {}) {
  const save = () => { if (!publicDemo) saveWorkspace(workspace); };
  try {
    const url = new URL(request.url, 'http://localhost');
    const { pathname } = url;
    if (request.method === 'GET' && Object.hasOwn(assets, pathname)) {
      const [filename, type] = assets[pathname];
      response.writeHead(200, { 'Content-Type': type + '; charset=utf-8', 'Cache-Control': 'no-store' });
      return response.end(readFileSync(join(root, 'public', filename)));
    }
    if (pathname === '/api/workspace' && request.method === 'GET') {
      return send(response, 200, { product: defaultProduct, catalog: displayCatalog, competitorCatalog, scenarioPresets, fields, scenarios, tasks: taskList(workspace), publicDemo });
    }
    const allowedOrigins = publicDemo ? ['https://' + request.headers.host] : ['http://127.0.0.1:' + port, 'http://localhost:' + port];
    if (request.method === 'POST' && (request.headers.origin &&
        !allowedOrigins.includes(request.headers.origin))) {
      throw new DemoError('此工作台仅接受同源请求。', 403);
    }
    if (publicDemo && ['/api/system/config', '/api/system/connection'].includes(pathname)) {
      throw new DemoError('公开演示使用本地模型模拟。', 403);
    }
    if (pathname === '/api/system' && request.method === 'GET') {
      const id = url.searchParams.get('task');
      const task = Object.hasOwn(workspace.tasks, id) ? workspace.tasks[id] : Object.values(workspace.tasks).at(-1);
      return send(response, 200, { config: publicConfiguration(workspace), judge: publicConfiguration(workspace, 'judge'), knowledge: knowledge(workspace),
        catalog: displayCatalog, listings: Object.fromEntries(catalog.map(item => [item.sku,
          workspace.listings[item.sku] ?? initialListingFor(item)])),
        workflow: workflow(task), taskId: task?.id, sku: task?.bound, audit: task?.audit ?? [],
        tools: amazonTools, toolSources, ruleSources: { ...ruleSources, extract: extractMaterial.toString(),
          'evidence-rule': extractMaterial.toString() }, registry: toolRegistry(workspace), toolCalls: task?.toolCalls ?? [], policy: runtimePolicy(workspace),
        references: references(workspace),
        promptHistory: workspace.promptHistory ?? {}, examples: fewShots(workspace),
        amazon: { writePaused: Boolean(workspace.amazon?.writePaused), probe: workspace.amazon?.probe } });
    }
    if (pathname === '/api/system/policy' && request.method === 'POST') {
      const input = await body(request);
      const current = runtimePolicy(workspace);
      const policy = configurePolicy(workspace, {
        claimTerms: input.node === 'outcome' ? current.claimTerms.join('\n') : input.claimTerms,
        backgroundLimit: input.node === 'diagnose' ? current.backgroundLimit : input.backgroundLimit,
      });
      save();
      return send(response, 200, policy);
    }
    if (pathname === '/api/system/tools' && request.method === 'POST') {
      const data = await body(request);
      if (['test', 'test-draft'].includes(data.action)) {
        const isolated = { ...emptyWorkspace(), tools: structuredClone(workspace.tools) };
        const sample = createTask(isolated, { identifier: defaultProduct.sku, identifierType: 'sku', scenario: 'content', objective: 'diagnose' });
        let id = data.id;
        if (data.action === 'test-draft') {
          // An isolated draft can be tested even when its saved counterpart is bound.
          const draft = manageTool(isolated, { ...data, id: undefined, action: 'save' });
          id = draft.history[0].id;
        }
        return send(response, 200, { trial: testTool(isolated, sample, id) });
      }
      const registry = manageTool(workspace, data);
      save();
      return send(response, 200, { registry });
    }
    if (pathname === '/api/system/rule-lab' && request.method === 'POST') {
      const input = await body(request);
      const isolated = emptyWorkspace();
      if (typeof input.title !== 'string' || input.title.length > 250 || typeof input.excerpt !== 'string' || input.excerpt.length > 1000 ||
          !['pass', 'blocked'].includes(input.sample)) throw new DemoError('请核对试跑样本与输入长度。', 400);
      configurePolicy(isolated, input);
      if (['extract', 'evidence-rule'].includes(input.node)) {
        const source = { id: 'RULE-LAB', sku: input.sample === 'blocked' ? 'OTHER-SKU' : defaultProduct.sku, excerpt: input.excerpt };
        const result = await extractMaterial(source, { ...configuration(workspace), provider: 'mock' }, defaultProduct.sku);
        if (input.node === 'evidence-rule' && result.status === '通过') {
          const sample = createTask(isolated, { identifier: defaultProduct.sku, identifierType: 'sku',
            scenario: 'normal', objective: 'improve', scope: ['material'] });
          perform(isolated, sample, 'extract-evidence', { source, result });
          const fact = sample.facts.find(item => item.id === 'F-04');
          return send(response, 200, { input: source, result, fact: { id: fact.id, confirmed: fact.confirmed, quote: fact.quote } });
        }
        return send(response, 200, { input: source, result });
      }
      return send(response, 200, testWorkflowRule(isolated, input));
    }
    if (pathname === '/api/system/amazon' && request.method === 'POST') {
      const data = await body(request);
      workspace.amazon ??= {};
      if (data.action === 'probe') {
        const isolated = { ...emptyWorkspace(), tools: workspace.tools };
        const sample = createTask(isolated, { identifier: defaultProduct.sku, identifierType: 'sku', scenario: 'content', objective: 'diagnose' });
        workspace.amazon.probe = probeAmazon(isolated, sample);
      } else if (data.action === 'write-policy' && typeof data.paused === 'boolean') {
        workspace.amazon.writePaused = data.paused;
      } else throw new DemoError('请选择有效的接口操作。', 400);
      save();
      return send(response, 200, workspace.amazon);
    }
    if (pathname === '/api/system/config' && request.method === 'POST') {
      const settings = configureModel(workspace, await body(request));
      save();
      return send(response, 200, settings);
    }
    if (pathname === '/api/system/prompt' && request.method === 'POST') {
      const data = await body(request);
      if (data.restore) {
        const previous = workspace.promptHistory?.[data.node]?.find(entry => entry.version === data.restore);
        if (!previous) throw new DemoError('未找到可恢复的提示词版本。', 404);
        data.prompt = previous.prompt;
      }
      const settings = configurePrompt(workspace, data);
      save();
      return send(response, 200, settings);
    }
    if (pathname === '/api/system/prompt-lab' && request.method === 'POST') {
      return send(response, 200, await promptLab(workspace, await body(request)));
    }
    if (pathname === '/api/system/few-shots' && request.method === 'POST') {
      const examples = saveFewShot(workspace, await body(request));
      save();
      return send(response, 200, examples);
    }
    if (pathname === '/api/system/connection' && request.method === 'POST') {
      const { role } = await body(request);
      if (role === 'judge') {
        const config = configuration(workspace, 'judge');
        if (config.provider !== 'relay') throw new DemoError('请选择中转模式，保存评审模型后再测试。');
        const result = await judgeProposal(config, ['Material: Cotton.'], ['UPF 50+ sun protection']);
        return send(response, 200, { provider: config.model, status: result.pass ? '评审校准未通过' : '通过', reason: result.reason });
      }
      const config = promptConfiguration(workspace);
      const dry = await promptLab(workspace, { node: 'proposal', action: 'run', prompt: config.proposalPrompt }, config);
      const failed = config.provider === 'relay' && dry.result.run?.status !== 'model';
      return send(response, 200, { provider: dry.result.model, status: failed ? '连接未通过' : '通过',
        reason: failed ? dry.result.run?.reason ?? '主模型未返回可用的结构化诊断。' : '已完成合成 Listing 的诊断与候选选择。' });
    }
    if (pathname === '/api/system/knowledge' && request.method === 'POST') {
      const record = addKnowledge(workspace, await body(request));
      save();
      return send(response, 201, record);
    }
    if (pathname === '/api/system/references' && request.method === 'POST') {
      if (!saveReference(workspace, await body(request))) throw new DemoError('请填写完整的参考条目和有效的 HTTPS 商品页。', 400);
      save();
      return send(response, 200, references(workspace));
    }
    if (pathname === '/api/evals' && request.method === 'GET') {
      const config = configuration(workspace);
      return send(response, 200, { suiteVersion: activeSuite(workspace), config: settingsSnapshot(config), judge: judgeSnapshot(configuration(workspace, 'judge')),
        improvementPrompt: { text: config.evalPrompt, version: config.evalPromptVersion, history: workspace.promptHistory?.eval ?? [] },
        cases: evalCases(workspace).map(evalCaseSummary), custom: workspace.customCases ?? [],
        runs: (workspace.evalRuns ?? []).map(run => ({ ...run, improvements: run.improvements ?? defaultEvalAdvice(run) })) });
    }
    if (pathname === '/api/evals/cases' && request.method === 'POST') {
      updateEvalCase(workspace, await body(request));
      save();
      return send(response, 200, { ok: true });
    }
    if (pathname === '/api/evals/feedback' && request.method === 'POST') {
      const run = await evalFeedback(workspace, await body(request));
      save();
      return send(response, 200, run);
    }
    if (pathname === '/api/evals/run' && request.method === 'POST') {
      const data = await body(request);
      const run = await runEvals(workspace, data.ids);
      save();
      return send(response, 201, run);
    }
    if (pathname === '/api/tasks' && request.method === 'POST') {
      if (publicDemo && Object.keys(workspace.tasks).length >= 30) throw new DemoError('此演示会话最多保留 30 个任务。', 429);
      const task = createTask(workspace, await body(request));
      await diagnoseContent(workspace, task);
      save();
      return send(response, 201, presentTask(workspace, task));
    }
    if (pathname === '/api/reset-listing' && request.method === 'POST') {
      const { sku, scenario } = await body(request);
      resetListing(workspace, sku, scenario);
      save();
      return send(response, 200, { ok: true });
    }
    const match = pathname.match(/^\/api\/tasks\/([0-9a-f-]{36})(?:\/([a-z-]+))?$/);
    const task = match && workspace.tasks[match[1]];
    if (!task) throw new DemoError('任务或页面不存在。', 404);
    const action = match[2];
    if (!action && request.method === 'GET') return send(response, 200, presentTask(workspace, task));
    if (action && request.method === 'POST') {
      const data = await body(request);
      if (action === 'preview-bullets') return send(response, 200, previewBulletEdit(task, data.revision, data.lines));
      if (action === 'fact') delete data.automatic;
      if (action === 'generate' || action === 'extract-evidence') {
        const revision = task.revision;
        if (action === 'generate') {
          if (data.field && !task.scope.includes(data.field)) throw new DemoError('请先将此字段加入修复范围。', 400);
          Object.assign(data, await modelChoices(data.field ? { ...task, scope: [data.field] } : task, promptConfiguration(workspace)));
        }
        else {
          if (!task.bound || !task.facts.find(item => item.id === 'F-04')?.available) throw new DemoError('请先绑定商品并补充材质资料。');
          const source = knowledge(workspace).find(item => item.id === data.sourceId && item.kind === '供应商材质');
          if (!source) throw new DemoError('未找到所选证据资料。', 404);
          const config = configuration(workspace);
          const result = await extractMaterial(source, { ...config, provider: 'mock' }, task.bound);
          if (result.provider === '本地模拟') result.provider = '规则解析';
          Object.assign(data, { source, result });
        }
        if (revision !== task.revision) throw new DemoError('证据或建议已更新，请重新生成。');
      }
      if ((action === 'adopt' || action === 'preview') && task.bound && task.objective === 'improve' && !task.operation) {
        const revision = task.revision;
        const selected = task.proposals.filter(p => action === 'adopt' ? Array.isArray(data.fields) && data.fields.includes(p.field) : task.confirmations[p.field]);
        if (selected.length) data.review = await editorialReview(task, selected, promptConfiguration(workspace));
        if (task.revision !== revision) throw new DemoError('建议已更新，请重新审核。');
      }
      perform(workspace, task, action, data);
      if (action === 'rebind' || action === 'reread') await diagnoseContent(workspace, task);
      save();
      return send(response, 200, presentTask(workspace, task));
    }
    throw new DemoError('操作不存在。', 404);
  } catch (error) {
    if (!(error instanceof DemoError)) console.error(error.message);
    send(response, error.status || 500, { error: error instanceof DemoError ? error.message : '工作台暂时不可用。' });
  }
}

export function checkDueVerification(workspace, publicDemo = false) {
  for (const id of Object.values(workspace.locks ?? {})) {
    const task = workspace.tasks[id];
    const plan = task && verificationPlan(workspace, task);
    if (!plan?.dueAt || plan.dueAt > Date.now()) continue;
    try {
      verify(workspace, task, true);
    } catch (error) {
      console.error('Mock 只读核验：' + error.message);
    }
    try {
      if (!publicDemo) saveWorkspace(workspace);
    } catch (error) {
      console.error('保存核验状态：' + error.message);
    }
  }
}

export const server = process.env.LISTING_FUNCTION === '1' ? null : startLocalServer();

function startLocalServer() {
  const workspace = loadWorkspace();
  const local = createServer((request, response) => handleRequest(request, response, workspace));
  const timer = setInterval(() => checkDueVerification(workspace), 500).unref();
  local.on('close', () => clearInterval(timer));
  return local.listen(port, '127.0.0.1', () => console.log('AI Listing Demo: http://127.0.0.1:' + local.address().port));
}
