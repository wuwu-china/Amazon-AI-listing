import { createHash, randomUUID } from 'node:crypto';
import { catalog, catalogEvidence, competitorCatalog, findProduct, initialListingFor, product } from './catalog.mjs';
export { product } from './catalog.mjs';

export const fields = { item_name: '商品标题', bullet_point: '五点描述', material: '商品材质' };
export const scenarios = {
  normal: '正常闭环', content: '服装文案优化', missing: '商品事实不足', 'wrong-variant': '错 SKU 证据',
  'diagnose-only': '登机箱仅诊断',
  conflict: '提交前原值变化', 'read-failure': 'Listing 读取失败', unknown: '提交结果未知',
  delay: '延迟生效', partial: '部分成功', reject: '明确拒绝',
  throttle: '429 限流', rewrite: '模拟平台改写', different: '回读不一致',
};
export const seedEvidence = {
  ...Object.fromEntries(catalog.flatMap(catalogEvidence).map(record => [record.id, record])),
  'E-03': { id: 'E-03', name: '合成包装清单', kind: '包装清单', locator: 'NW-20 / 包装明细 / 第 1 行',
    excerpt: 'One suitcase per carton.', sku: product.sku },
};
export const schema = {
  version: 'LUGGAGE / US / Mock 投影 v0.1',
  required: ['item_name', 'material', 'batteries_required'],
  conditional: { if: 'batteries_required', equals: true, then: 'batteries_included' },
  enums: { batteries_required: [true, false], batteries_included: [true, false] },
  limits: { item_name: 200, bullet_point: 5 },
};
const ruleNames = { ...fields, batteries_required: '是否需要电池', batteries_included: '是否包含电池' };
const own = (object, key) => Object.hasOwn(object, key);
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const copy = structuredClone;
const now = () => new Date().toISOString();
const resolution = new Set(['NOT_EXECUTED', 'REJECTED', 'RECONCILED']);

export class DemoError extends Error {
  constructor(message, status = 409) {
    super(message);
    this.status = status;
  }
}
function requireValue(ok, message, status) {
  if (!ok) throw new DemoError(message, status);
}
export function emptyWorkspace() {
  return { tasks: {}, listings: {}, locks: {} };
}

const skuOf = task => task.bound ?? product.sku;
export const productFor = task => findProduct(skuOf(task)) ?? product;
export const lockFor = (workspace, sku) => workspace.locks?.[sku];

function listingFor(workspace, item, scenario) {
  return (workspace.listings ??= {})[item.sku] ??= structuredClone(initialListingFor(item, scenario));
}

export function initializeWorkspace(workspace) {
  workspace.listings ??= {};
  workspace.locks ??= {};
  if (workspace.listing) workspace.listings[product.sku] ??= workspace.listing;
  if (workspace.lock) workspace.locks[product.sku] ??= workspace.lock;
  delete workspace.listing;
  delete workspace.lock;
  for (const task of Object.values(workspace.tasks)) {
    if (task.bound) task.platform.listing = listingFor(workspace, productFor(task));
    for (const fact of task.facts) {
      if (fact.id === 'F-04') fact.name = '商品材质';
      if (fact.id === 'F-03') fact.name = '商品特点';
    }
    for (const issue of task.issues) {
      if (issue.field === 'material') issue.label = fields.material;
    }
  }
}

export function validateListing(values, rules = schema) {
  const issues = [];
  const add = (field, rule, text) => issues.push({ field, rule, text, label: ruleNames[field] });
  const missing = value => value == null || (typeof value === 'string' && !value.trim());
  for (const field of rules.required) {
    if (missing(values[field])) add(field, 'REQUIRED', '缺少必填值');
  }
  const rule = rules.conditional;
  if (rule && !rules.enums[rule.if].includes(values[rule.if])) {
    add(rule.then, 'CONDITION_UNKNOWN', '依赖值无法确认，条件必填待确认');
  } else if (rule && values[rule.if] === rule.equals && missing(values[rule.then])) {
    add(rule.then, 'CONDITIONAL_REQUIRED', '条件成立，必须补充此字段');
  }
  for (const [field, allowed] of Object.entries(rules.enums)) {
    if (!missing(values[field]) && !allowed.includes(values[field])) add(field, 'ENUM', '取值不在允许列表内');
  }
  if (typeof values.item_name !== 'string' || values.item_name.length > rules.limits.item_name || /[<>]/.test(values.item_name)) {
    if (!missing(values.item_name)) add('item_name', 'FORMAT', '标题格式或长度超出 Mock 投影限制');
  }
  if (values.bullet_point != null && (!Array.isArray(values.bullet_point) ||
      values.bullet_point.length > rules.limits.bullet_point ||
      values.bullet_point.some(item => typeof item !== 'string' || !item.trim() || /[<>]/.test(item)))) {
    add('bullet_point', 'FORMAT', '五点格式无效');
  }
  return issues;
}

function entries(task) {
  const item = productFor(task);
  const facts = id => task.facts.find(f => f.id === id)?.value;
  const material = task.facts.find(fact => fact.id === 'F-04').value;
  const usage = facts('F-06');
  const subject = facts('F-07');
  const fit = facts('F-08');
  return [
    { id: 'title-specific', field: 'item_name', value: item.title + ', ' + facts('F-02'), factIds: ['F-01', 'F-02'] },
    { id: 'title-compact', field: 'item_name', value: item.title, factIds: ['F-01'] },
    { id: 'bullets-evidence', field: 'bullet_point',
      value: [fit ?? item.identityFact, 'Material: ' + material, facts('F-03'), usage ?? facts('F-02'), subject ?? facts('F-05')],
      factIds: [fit ? 'F-08' : 'F-01', 'F-04', 'F-03', usage ? 'F-06' : 'F-02', subject ? 'F-07' : 'F-05'] },
    { id: 'bullets-without-material', field: 'bullet_point',
      value: [fit ?? item.identityFact, facts('F-03'), usage ?? facts('F-02'), subject ?? facts('F-05')],
      factIds: [fit ? 'F-08' : 'F-01', 'F-03', usage ? 'F-06' : 'F-02', subject ? 'F-07' : 'F-05'] },
    { id: 'material-spec', field: 'material', value: material, factIds: ['F-04'] },
  ].filter(proposal => task.scope.includes(proposal.field));
}

export function grounded(task, proposal) {
  if (!proposal) return false;
  const expected = proposal.id === 'bullets-manual' ? manualBullets(task, proposal.value) :
    entries(task).find(candidate => candidate.id === proposal.id);
  return Boolean(expected && same([expected.field, expected.value, expected.factIds],
    [proposal.field, proposal.value, proposal.factIds]) && expected.factIds.every(id => confirmedFact(task, id)));
}

function confirmedFact(task, id) {
  const fact = task.facts.find(item => item.id === id);
  const source = fact && (task.evidenceSnapshots?.[fact.evidenceId] ?? seedEvidence[fact.evidenceId]);
  return fact?.confirmed && fact.sku === task.bound && source?.sku === task.bound ? fact : null;
}

function bulletOptions(task) {
  const fromAI = entries(task).filter(p => p.field === 'bullet_point' && grounded(task, p))
    .flatMap(p => p.value.map((value, i) => [value, { value, factId: p.factIds[i] }]));
  const extra = [['F-01', productFor(task).identityFact], ['F-02', confirmedFact(task, 'F-02')?.value],
    ['F-05', confirmedFact(task, 'F-05')?.value]].filter(([id, value]) => value && confirmedFact(task, id))
    .map(([factId, value]) => [value, { value, factId }]);
  return [...new Map([...fromAI, ...extra]).values()];
}

function manualBullets(task, value) {
  const max = mockAmazon.getProductTypeSchema(task).limits.bullet_point;
  if (!Array.isArray(value) || !value.length || value.length > max || new Set(value).size !== value.length) return null;
  const options = bulletOptions(task);
  const matches = value.map(line => options.find(option => option.value === line));
  return matches.every(Boolean) ? { id: 'bullets-manual', field: 'bullet_point', value, factIds: matches.map(match => match.factId) } : null;
}

export function availableChoices(task) {
  const completed = new Set([...task.archived, task.operation].filter(Boolean)
    .flatMap(operation => operation.rows.filter(row => row.result === 'VERIFIED_MATCH').map(row => row.field)));
  return entries(task).filter(candidate => !completed.has(candidate.field) &&
    grounded(task, candidate) && !same(candidate.value, task.listing[candidate.field]));
}

export function runtimePolicy(workspace) {
  return { claimTerms: [], backgroundLimit: 2, ...workspace.policy };
}

export function configurePolicy(workspace, input) {
  requireValue(typeof input.claimTerms === 'string' && input.claimTerms.length <= 320 && Number.isInteger(input.backgroundLimit) &&
    input.backgroundLimit >= 0 && input.backgroundLimit <= 2, '请填写有效的风险词与核验次数（0 至 2）。', 400);
  const claimTerms = [...new Set(input.claimTerms.toLowerCase().split(/[,，\n]/).map(term => term.trim()).filter(Boolean))];
  requireValue(claimTerms.length <= 12 && claimTerms.every(term => term.length >= 3 && term.length <= 40),
    '最多填写 12 个风险短语，每条 3 至 40 个字符。', 400);
  workspace.policy = { claimTerms, backgroundLimit: input.backgroundLimit };
  return runtimePolicy(workspace);
}

function diagnose(workspace, task) {
  const issues = mockAmazon.preview(task.listing, task);
  const bullets = task.listing.bullet_point;
  if (Array.isArray(bullets) && /waterproof/i.test(bullets.join(' '))) {
    issues.push({ field: 'bullet_point', label: fields.bullet_point, rule: 'UNSUPPORTED_CLAIM',
      text: '现有 Waterproof 声明缺少独立证据，应移除或补证。' });
  }
  const text = [task.listing.item_name, ...(Array.isArray(bullets) ? bullets : [])].map(value => String(value ?? '').toLowerCase());
  for (const term of runtimePolicy(workspace).claimTerms.filter(term => term !== 'waterproof')) {
    if (text.some(value => value.includes(term))) {
      const field = text[0]?.includes(term) ? 'item_name' : 'bullet_point';
      issues.push({ field, label: fields[field], rule: 'UNSUPPORTED_CLAIM', text: '命中自定义风险短语「' + term + '」，请核对声明依据。' });
    }
  }
  if (task.listing.item_name === productFor(task).currentTitle) {
    issues.push({ field: 'item_name', label: fields.item_name, rule: 'QUALITY',
      text: '标题可补充规格表中已确认的型号和尺寸。' });
  }
  return issues;
}

function log(task, message) {
  task.audit.unshift({ at: now(), message });
}

function addListing(workspace, task, values) {
  task.initialListing ??= copy(values);
  task.listing = copy(values);
  task.readAt = now();
  task.firstReadAt ??= task.readAt;
  const previous = task.issues;
  task.issues = diagnose(workspace, task);
  const history = task.issueHistory ??= {};
  for (const issue of [...previous, ...task.issues]) history[issueKey(issue)] ??= issue;
}

function issueKey(issue) {
  return createHash('sha256').update(JSON.stringify([issue.field, issue.rule, issue.text])).digest('hex').slice(0, 16);
}

function issueProgress(task) {
  const current = new Set(task.issues.map(issueKey));
  const history = { ...task.issueHistory, ...Object.fromEntries(task.issues.map(issue => [issueKey(issue), issue])) };
  const operations = [...task.archived, task.operation].filter(Boolean);
  return Object.entries(history).map(([id, issue]) => {
    const row = operations.flatMap(operation => operation.rows).findLast(row => row.field === issue.field);
    const active = task.operation && !resolution.has(task.operation.state) && task.operation.rows.find(item => item.field === issue.field);
    const pending = active?.sent && ['ACCEPTED', 'PROCESSING', 'SUBMIT_UNKNOWN'].includes(active.status);
    const choice = task.issueDecisions?.[id];
    const missing = issue.field === 'material' && !task.facts.find(fact => fact.id === 'F-04')?.confirmed;
    const needsReview = task.conflicts?.some(conflict => conflict.field === issue.field) ||
      ['REJECTED', 'VERIFIED_DIFFERENT', 'VERIFIED_REWRITTEN'].includes(row?.result ?? row?.status);
    let state = 'OPEN';
    if (pending) state = 'PENDING';
    else if (!current.has(id)) state = row?.result === 'VERIFIED_MATCH' ? 'RESOLVED' : 'CLEAR';
    else if (choice?.kind === 'keep') state = 'KEPT';
    else if (choice?.kind === 'defer' || missing) state = 'NEEDS_EVIDENCE';
    else if (needsReview) state = 'REVIEW';
    else if (row?.result === 'NOT_EXECUTED' || row?.status === 'NOT_EXECUTED') state = 'NOT_SENT';
    else if (task.confirmations[issue.field]) state = 'CONFIRMED';
    else if (task.proposals.some(p => p.field === issue.field)) state = 'PROPOSED';
    return { ...issue, id, state, choice, row: row ? { status: row.status, result: row.result, reason: row.reason } : null };
  });
}

function invalidateFields(task, names) {
  for (const field of names) delete task.confirmations[field];
  task.revision++;
  for (const confirmation of Object.values(task.confirmations)) confirmation.revision = task.revision;
  task.preview = null;
}

function invalidateMaterial(task) {
  const affected = task.proposals.filter(p => p.factIds.includes('F-04'));
  task.proposals = task.proposals.filter(p => !affected.includes(p));
  invalidateFields(task, affected.map(p => p.field));
}

export const mockAmazon = {
  read(task) {
    const values = copy(task.platform.listing);
    if (task.platform.readFailure) {
      task.platform.readFailure = false;
      throw new DemoError('模拟 Listing 读取失败，可重新读取。', 503);
    }
    return values;
  },
  getProductTypeSchema(task) {
    const item = task ? productFor(task) : product;
    return item.type === 'LUGGAGE' ? copy(schema) : {
      ...schema, version: item.type + ' / US / Mock 投影 v0.1',
      required: ['item_name', 'material'], conditional: null, enums: {},
    };
  },
  preview(values, task) { return validateListing(values, this.getProductTypeSchema(task)); },
  send(task, operation, row) {
    const mode = task.scenario;
    if (mode === 'throttle' && operation.attempts.length === 1) return { state: 'THROTTLED' };
    if (mode === 'reject' || (mode === 'partial' && row.field === 'bullet_point')) return { state: 'REJECTED' };
    const unknown = mode === 'unknown' && operation.attempts.length === 1;
    const job = {
      row: row.field, value: copy(row.expected),
      visibleAt: unknown || mode === 'delay' ? 2 : 1,
      terminalAt: unknown ? 3 : mode === 'delay' ? 2 : 1,
      age: 0,
      mode,
    };
    task.platform.jobs.push(job);
    if (unknown) return { state: 'SUBMIT_UNKNOWN' };
    return { state: 'ACCEPTED', submissionId: 'MOCK-' + randomUUID().slice(0, 8) };
  },
  verify(task) {
    for (const job of task.platform.jobs) {
      job.age += 1;
      if (job.age !== job.visibleAt) continue;
      if (job.mode === 'different') continue;
      const actual = job.mode === 'rewrite' && job.row === 'item_name' ? job.value.toUpperCase() : job.value;
      if (!same(actual, job.value)) job.rewritten = true;
      task.platform.listing[job.row] = copy(actual);
    }
    return {
      values: this.read(task),
      outcomes: Object.fromEntries(task.platform.jobs.map(job => [job.row, {
        terminal: job.age >= job.terminalAt,
        rewritten: Boolean(job.rewritten),
      }])),
    };
  },
};

export const amazonTools = [
  { id: 'read', name: '读取 Listing', operation: 'getListingsItem', access: '只读', node: 'read', description: '按 Seller SKU 读取平台保存的标题、五点与属性，提交前复查原值。' },
  { id: 'schema', name: '读取类目规则', operation: 'getDefinitionsProductType', access: '只读', node: 'read', description: '取得当前商品类型的必填、条件必填和格式规则。' },
  { id: 'preview', name: '提交预检', operation: 'patchListingsItem · VALIDATION_PREVIEW', access: '预检', node: 'preflight', description: '把待提交改动与当前值合并检查，返回字段问题，不写入。' },
  { id: 'send', name: '提交字段', operation: 'patchListingsItem', access: '写入', node: 'write', description: '在人工确认、预检和同 SKU 锁通过后发送，记录受理或失败状态。' },
  { id: 'verify', name: '回读核验', operation: 'getListingsItem · attributes / issues', access: '只读', node: 'verify', description: '重新读取字段和处理状态，区分观察匹配、实际生效和差异。' },
];

export const toolSources = Object.fromEntries(amazonTools.map(({ id }) => [id, mockAmazon[id === 'schema' ? 'getProductTypeSchema' : id].toString()]));

const toolBehaviors = {
  read: ['standard', 'fail-first-read'], preview: ['standard', 'block-preview'],
};

export function toolRegistry(workspace) {
  const profiles = amazonTools.map(tool => {
    const saved = workspace.tools?.profiles?.[tool.id];
    return { ...tool, kind: tool.id, enabled: true, behavior: 'standard', version: 1, builtin: true, ...saved,
      description: saved?.description || tool.description };
  });
  profiles.push(...Object.values(workspace.tools?.profiles ?? {}).filter(tool => !tool.builtin));
  return { profiles, bindings: Object.fromEntries(amazonTools.map(({ id }) => [id, workspace.tools?.bindings?.[id] ?? id])),
    history: workspace.tools?.history ?? [] };
}

export function manageTool(workspace, input) {
  const registry = toolRegistry(workspace);
  const current = registry.profiles.find(tool => tool.id === input.id);
  const saved = workspace.tools ??= { profiles: {}, bindings: {}, history: [] };
  const inUse = current && Object.values(registry.bindings).includes(current.id);
  const record = (action, tool) => {
    saved.history.unshift({ action, id: tool.id, name: tool.name, version: tool.version, at: now() });
    saved.history.length = Math.min(saved.history.length, 50);
  };
  if (input.action === 'bind') {
    requireValue(current?.enabled && !current.deleted && current.kind === input.kind, '请选择同一操作的已启用工具。', 400);
    requireValue(!Object.keys(workspace.locks ?? {}).length, '先核验待处理的提交，再切换工具绑定。');
    saved.bindings[current.kind] = current.id;
    record('绑定流程', current);
  } else if (input.action === 'delete' || input.action === 'restore') {
    requireValue(current && !current.builtin && !inUse, '内置工具保留为回退方案。已绑定工具请先换绑。');
    requireValue(input.revision === current.version, '工具版本已变化，请刷新。');
    const deleted = input.action === 'delete';
    saved.profiles[current.id] = { ...current, deleted, enabled: false, version: current.version + 1 };
    record(deleted ? '删除工具' : '恢复工具', saved.profiles[current.id]);
  } else if (input.action === 'save') {
    const base = amazonTools.find(tool => tool.id === (current?.kind ?? input.kind));
    const name = typeof input.name === 'string' ? input.name.trim() : '';
    const description = typeof input.description === 'string' ? input.description.trim() : '';
    requireValue(base && name && name.length <= 60 && description.length <= 240 && typeof input.enabled === 'boolean' &&
      (toolBehaviors[base.id] ?? ['standard']).includes(input.behavior), '请核对工具名称、操作和测试策略。', 400);
    requireValue(!input.id || current && !current.deleted && input.revision === current.version, '工具版本已变化，请刷新。');
    requireValue(!inUse || input.enabled, '已绑定工具请先换绑，再停用。');
    requireValue(!inUse || current.behavior === input.behavior || !Object.keys(workspace.locks ?? {}).length,
      '先核验待处理的提交，再修改正在使用的工具策略。');
    const profile = { ...base, id: current?.id ?? randomUUID(), kind: base.id, name, description, enabled: input.enabled,
      behavior: input.behavior, builtin: current?.builtin ?? false, version: (current?.version ?? 0) + 1 };
    saved.profiles[profile.id] = profile;
    record(current ? '保存工具' : '新增工具', profile);
  } else throw new DemoError('请选择有效的工具管理操作。', 400);
  return toolRegistry(workspace);
}

function invokeAmazon(workspace, task, id, call, scope, profileId) {
  const start = performance.now();
  const registry = toolRegistry(workspace);
  const profile = registry.profiles.find(tool => tool.id === (profileId ?? registry.bindings[id]));
  const entry = { id, toolId: profile?.id, toolName: profile?.name, version: profile?.version,
    sku: task.bound, environment: 'Mock', at: now(), scope };
  try {
    requireValue(profile?.enabled && !profile.deleted && profile.kind === id, '工作流未绑定可用工具。');
    if (profile.behavior === 'fail-first-read') {
      const key = profile.id + ':' + profile.version;
      const failures = task.toolFailures ??= {};
      if (!failures[key]) {
        failures[key] = true;
        throw new DemoError('工具策略模拟读取失败，可以重试。', 503);
      }
    }
    const result = profile.behavior === 'block-preview' ? [{ rule: 'TOOL_POLICY', label: '工具预检', text: '工具策略已拦截本次预检。' }] : call();
    entry.status = result?.state ?? (id === 'preview' && result.length ? '校验有问题' : '完成');
    return result;
  } catch (error) {
    entry.status = error.status ? 'HTTP ' + error.status : '失败';
    throw error;
  } finally {
    entry.ms = Math.round(performance.now() - start);
    (task.toolCalls ??= []).unshift(entry);
    task.toolCalls.length = Math.min(task.toolCalls.length, 60);
  }
}

function requireWriteEnabled(workspace) {
  requireValue(!workspace.amazon?.writePaused, 'Amazon 接口管理已暂停 Mock 写入。可继续只读核验。');
}

export function probeAmazon(workspace, task) {
  const issues = invokeAmazon(workspace, task, 'preview', () => mockAmazon.preview(task.listing, task), '独立样本预检');
  return { at: now(), sku: task.bound, issues: issues.length, calls: task.toolCalls };
}

export function testTool(workspace, task, profileId) {
  const profile = toolRegistry(workspace).profiles.find(tool => tool.id === profileId && !tool.deleted);
  requireValue(profile && profile.kind !== 'send', '请选择支持独立试运行的工具。', 400);
  const handlers = { read: () => mockAmazon.read(task), schema: () => mockAmazon.getProductTypeSchema(task),
    preview: () => mockAmazon.preview(task.listing, task), verify: () => mockAmazon.verify(task) };
  task.toolCalls = [];
  task.toolFailures = {};
  try {
    invokeAmazon(workspace, task, profile.kind, handlers[profile.kind], '隔离样本 · ' + profile.name, profileId);
  } catch (error) {
    if (!(error instanceof DemoError)) throw error;
  }
  return task.toolCalls[0];
}

export function createTask(workspace, data) {
  const { objective, identifierType, identifier, scenario } = data;
  requireValue(['diagnose', 'improve'].includes(objective), '请选择有效任务目标。', 400);
  requireValue(['sku', 'asin'].includes(identifierType) && typeof identifier === 'string', '请选择 SKU 或 ASIN。', 400);
  requireValue(own(scenarios, scenario), '请选择有效演示场景。', 400);
  const scope = objective === 'diagnose' ? [] : data.scope;
  requireValue(Array.isArray(scope) && scope.every(field => own(fields, field)) &&
    (objective === 'diagnose' || scope.length > 0), '至少选择一个有效补全字段。', 400);
  const task = {
    id: randomUUID(), createdAt: now(), objective, scope: [...new Set(scope)], scenario, identifierType,
    identifier: identifier.trim().toUpperCase(), state: 'READING', revision: 0,
    platform: { listing: {}, jobs: [], readFailure: scenario === 'read-failure' },
    facts: [],
    proposals: [], confirmations: {}, archived: [], audit: [], issues: [],
    operation: null, listing: {}, access: 'granted', needsExtraction: true, evidenceSnapshots: {},
  };
  const item = findProduct(task.identifier, identifierType);
  if (data.competitorAsin) {
    const reference = competitorCatalog.find(entry => entry.asin === data.competitorAsin);
    requireValue(item && reference?.type === item.type, '请选择与自有商品类型一致的 Mock 竞品。', 400);
    task.competitor = copy(reference);
  }
  if (item && data.resetScenario === true) resetListing(workspace, item.sku, scenario);
  workspace.tasks[task.id] = task;
  bindAndRead(workspace, task);
  return task;
}

export function resetListing(workspace, sku = product.sku, scenario = 'normal') {
  const item = findProduct(sku);
  requireValue(item, '未找到要重置的商品。', 404);
  requireValue(!lockFor(workspace, sku), '先核验该 SKU 的未决操作，再重置模拟商品。');
  Object.assign(listingFor(workspace, item, scenario), initialListingFor(item, scenario));
}

function bindAndRead(workspace, task) {
  const item = findProduct(task.identifier, task.identifierType);
  if (!item) {
    task.state = 'IDENTITY_REQUIRED';
    log(task, '未匹配到 Seller SKU，请核对标识。');
    return;
  }
  if (task.bound !== item.sku) {
    task.bound = item.sku;
    task.platform.listing = listingFor(workspace, item, task.scenario);
    const [spec, material] = catalogEvidence(item);
    task.facts = [
      ['F-01', '型号与尺寸', item.title, spec.id],
      ['F-02', '颜色', item.color, spec.id],
      ['F-03', '商品特点', item.feature, spec.id],
      ['F-04', '商品材质', '', material.id],
      ['F-05', '包装数量', item.pack, spec.id],
      ['F-06', '使用场景', item.use, spec.id],
      ['F-07', '使用对象', item.subject, spec.id],
      ...(item.fitNote ? [['F-08', '成衣平量规格', item.fitNote, spec.id]] : []),
    ].map(([id, name, value, evidenceId]) => ({
      id, name, value, evidenceId, sku: item.sku, confirmed: id !== 'F-04',
      confirmedBy: id !== 'F-04' ? '合成 ERP 规格' : null, confirmedAt: id !== 'F-04' ? now() : null,
      available: !(task.scenario === 'missing' && id === 'F-04'),
    }));
  }
  if (task.access !== 'granted') {
    task.state = task.access === 'expired' ? 'AUTH_REQUIRED' : 'PERMISSION_DENIED';
    return;
  }
  try {
    const values = invokeAmazon(workspace, task, 'read', () => mockAmazon.read(task), '读取当前快照');
    invokeAmazon(workspace, task, 'schema', () => mockAmazon.getProductTypeSchema(task), '读取 ' + item.type);
    addListing(workspace, task, values);
    task.state = task.objective === 'diagnose' ? 'COMPLETED' : 'NEED_INFO';
    log(task, 'Mock Listing 与 Schema 已读取。');
  } catch (error) {
    task.state = 'READ_FAILED';
    log(task, error.message);
  }
}

function editable(task) {
  requireValue(task.bound && task.objective === 'improve', '此任务没有可编辑字段。');
  requireValue(task.access === 'granted', task.access === 'expired' ? 'Mock 授权已失效。' : '当前权限不允许修改。');
  requireValue(!task.operation || resolution.has(task.operation.state), '当前操作待处理，请在执行页处理。');
}

function buildProposals(task, selectedIds) {
  const choices = availableChoices(task);
  const selected = [];
  for (const field of task.scope) {
    const options = choices.filter(candidate => candidate.field === field);
    const choice = options.find(candidate => selectedIds?.includes(candidate.id)) ?? options[0];
    if (choice) selected.push({ ...choice, before: copy(task.listing[field]) });
  }
  return selected;
}

function composed(values, proposals) {
  return { ...values, ...Object.fromEntries(proposals.map(p => [p.field, p.value])) };
}

function scoreListing(task, listing) {
  const issues = mockAmazon.preview(listing, task);
  const normalize = value => String(value ?? '').trim().toLowerCase();
  const item = productFor(task);
  const fact = id => confirmedFact(task, id);
  const matches = (value, id) => Boolean(fact(id) && normalize(value) === normalize(fact(id).value));
  const title = [item.title, item.title + ', ' + fact('F-02')?.value];
  const modelTitle = Boolean(fact('F-01') && (normalize(listing.item_name) === normalize(title[0]) ||
    fact('F-02') && normalize(listing.item_name) === normalize(title[1])));
  const bullets = Array.isArray(listing.bullet_point) ? listing.bullet_point : [];
  const supported = bullets.filter(bullet => ['F-02', 'F-03', 'F-05', 'F-06', 'F-07', 'F-08'].some(id => matches(bullet, id)) ||
    Boolean(fact('F-01') && normalize(bullet) === normalize(item.identityFact)) ||
    Boolean(fact('F-04') && normalize(bullet) === normalize('Material: ' + fact('F-04').value)));
  const groundedMaterial = matches(listing.material, 'F-04');
  const coverage = ['F-03', 'F-06', 'F-07'].filter(id => bullets.some(bullet => matches(bullet, id))).length;
  const rows = [
    { label: '类目规则', max: 35, points: Math.max(0, 35 - issues.length * 15), detail: issues.length + ' 项 Mock Schema 问题' },
    { label: '事实可追溯', max: 35, points: (modelTitle ? 10 : 0) + (groundedMaterial ? 10 : 0) +
      (bullets.length ? Math.round(15 * supported.length / bullets.length) : 0),
    detail: supported.length + '/' + bullets.length + ' 条五点可追溯；材质' + (groundedMaterial ? '有已确认依据' : '尚无已确认依据') },
    { label: '买家信息覆盖', max: 30, points: (modelTitle ? 9 : 0) + coverage * 7,
      detail: (modelTitle ? '标题有可核对的商品规格' : '标题缺少可核对的商品规格') + '；特点、场景、对象覆盖 ' + coverage + '/3' },
  ];
  return { total: rows.reduce((sum, row) => sum + row.points, 0), rows };
}

function benchmark(task) {
  const reference = task.competitor;
  if (!reference) return null;
  const item = productFor(task);
  return { ...reference, opportunities: [
    { label: '标题明确商品类型与规格', observed: reference.title, own: item.title, factId: 'F-01', field: 'item_name' },
    { label: '用具体设计说明商品特点', observed: reference.bullets[0], own: item.feature, factId: 'F-03', field: 'bullet_point' },
    { label: '说明适用场景', observed: reference.bullets[1], own: item.use, factId: 'F-06', field: 'bullet_point' },
    { label: '性能或认证需独立证明', observed: reference.bullets[2], own: null },
  ].map(opportunity => ({ ...opportunity, supported: Boolean(confirmedFact(task, opportunity.factId)),
    covered: Boolean(opportunity.field && String(task.listing[opportunity.field]).toLowerCase()
      .includes(opportunity.own.toLowerCase())) })) };
}

function checkSubmission(workspace, task) {
  const lock = lockFor(workspace, skuOf(task));
  const locked = lock && lock !== task.id;
  requireValue(!locked, '同一 SKU 有待核验的任务，当前任务只读。');
  requireValue(task.access === 'granted', '访问权限不足。');
  const current = invokeAmazon(workspace, task, 'read', () => mockAmazon.read(task), '提交前重读');
  const confirmed = task.proposals.filter(p => task.confirmations[p.field]?.revision === task.revision);
  requireValue(confirmed.length > 0, '先逐字段确认，再运行提交预检。');
  const dependencyChange = ['batteries_required', 'batteries_included'].some(field => !same(task.listing[field], current[field]));
  const conflicts = confirmed.filter(p => dependencyChange || !same(current[p.field], p.before) || !grounded(task, p));
  const valid = confirmed.filter(p => !conflicts.includes(p));
  const issues = invokeAmazon(workspace, task, 'preview', () => mockAmazon.preview(composed(current, valid), task), valid.map(p => fields[p.field]).join('、'));
  const needsRepair = mockAmazon.preview(current, task).length > 0;
  const repair = needsRepair ? valid.find(p => !mockAmazon.preview(composed(current, [p]), task).length) : null;
  if (needsRepair && !repair && !issues.length) {
    issues.push({ rule: 'GROUP_REQUIRED', label: '提交范围', text: '当前字段需作为一个依赖组生效，演示适配器暂不发送该组。' });
  }
  const ordered = repair ? [repair, ...valid.filter(p => p !== repair)] : valid;
  return { current, valid: ordered, conflicts, issues, gateField: repair?.field };
}

function preview(workspace, task) {
  const check = checkSubmission(workspace, task);
  const { current, conflicts, valid } = check;
  task.conflicts = conflicts.map(p => ({ field: p.field, previous: p.before, current: current[p.field], expected: p.value }));
  for (const p of conflicts) delete task.confirmations[p.field];
  task.preview = {
    at: now(), passed: valid.length > 0 && !check.issues.length, issues: check.issues,
    fields: valid.map(p => p.field), conflicts: task.conflicts, gateField: check.gateField,
  };
  if (conflicts.length) {
    task.state = 'REVIEW';
    log(task, '原值或依赖已变化，相关确认已撤销。');
  }
  if (task.preview.passed) log(task, 'Mock VALIDATION_PREVIEW 通过。');
  return check;
}

function idFor(task, candidates) {
  const identity = candidates.map(p => [p.field, p.before, p.value, task.confirmations[p.field].id]).sort();
  return createHash('sha256').update(JSON.stringify([task.id, product.seller, product.marketplace, skuOf(task), task.revision, identity]))
    .digest('hex').slice(0, 20);
}

function settle(workspace, task) {
  const operation = task.operation;
  if (operation.rows.some(row => ['ACCEPTED', 'PROCESSING', 'SUBMIT_UNKNOWN'].includes(row.status))) return;
  if (operation.rows.some(row => row.status === 'THROTTLED')) return;
  if (operation.rows.some(row => row.status === 'PREPARED')) {
    const gate = operation.rows.find(row => row.field === operation.gateField);
    if (gate?.result === 'VERIFIED_MATCH' && !mockAmazon.preview(task.listing, task).length) {
      operation.state = task.state = 'READY_TO_CONTINUE';
      return;
    }
    stopUnsent(operation, '必填修复未核验通过，停止后续发送。');
  }
  const successes = operation.rows.filter(row => row.result === 'VERIFIED_MATCH').length;
  const sent = operation.rows.filter(row => row.sent).length;
  operation.state = sent ? 'RECONCILED' : operation.rows.some(row => row.status === 'REJECTED') ? 'REJECTED' : 'NOT_EXECUTED';
  task.state = successes === operation.rows.length ? 'COMPLETED' : successes ? 'PARTIAL_SUCCESS' : 'RESULT';
  delete workspace.locks[skuOf(task)];
  log(task, '模拟执行已结案，保留全部字段结果。');
}

function stopUnsent(operation, reason) {
  for (const row of operation.rows.filter(row => ['PREPARED', 'THROTTLED'].includes(row.status))) {
    row.status = row.result = 'NOT_EXECUTED';
    row.reason = reason;
  }
}

function sendRemaining(workspace, task) {
  requireWriteEnabled(workspace);
  const operation = task.operation;
  const next = operation.rows.filter(row => row.status === 'PREPARED' || row.status === 'THROTTLED');
  for (const row of next) {
    const listing = invokeAmazon(workspace, task, 'read', () => mockAmazon.read(task), '每字段发送前重读');
    const proposal = task.proposals.find(p => p.field === row.field);
    if (!same(listing[row.field], row.before) || !grounded(task, proposal) ||
      task.confirmations[row.field]?.revision !== task.revision ||
      ['batteries_required', 'batteries_included'].some(field => !same(listing[field], task.listing[field]))) {
      row.status = 'NOT_EXECUTED';
      row.result = 'NOT_EXECUTED';
      row.reason = '发送前原值、依赖或确认发生变化。';
      delete task.confirmations[row.field];
      continue;
    }
    if (invokeAmazon(workspace, task, 'preview', () => mockAmazon.preview(composed(listing, [proposal]), task), fields[row.field]).length) {
      row.status = row.result = 'NOT_EXECUTED';
      row.reason = '按发送前实际值单独预检未通过。';
      continue;
    }
    const attempt = { id: randomUUID(), field: row.field, at: now() };
    operation.attempts.push(attempt);
    const response = invokeAmazon(workspace, task, 'send', () => mockAmazon.send(task, operation, row), fields[row.field]);
    Object.assign(attempt, response);
    row.status = response.state;
    if (response.state === 'THROTTLED') {
      operation.state = task.state = 'THROTTLED';
      operation.retryAt = Date.now() + 1000;
      row.reason = '明确限流，该次尝试未执行。';
      log(task, '模拟 429，提交在安全点暂停。');
      return;
    }
    if (response.state === 'REJECTED') {
      row.result = 'REJECTED';
      row.reason = 'Mock 拒绝该字段请求。';
      continue;
    }
    row.sent = true;
    row.reason = response.state === 'ACCEPTED' ? '请求已受理，等待处理证据。' : '响应超时，可能已写入。';
    if (response.state === 'SUBMIT_UNKNOWN') {
      operation.state = task.state = 'SUBMIT_UNKNOWN';
      stopUnsent(operation, '发生写入超时，已停止尚未发送的请求。');
      log(task, '提交结果未知。尚未发送的字段已停止，保留 SKU 提交锁。');
      return;
    }
    if (row.field === operation.gateField) {
      log(task, '已发送优先修复项。其他字段等待修复项只读核验。');
      break;
    }
  }
  operation.state = 'ACCEPTED';
  task.state = 'VERIFYING';
  log(task, 'Mock 已返回请求回执，开始等待字段回读。');
  settle(workspace, task);
}

function submit(workspace, task) {
  if (task.operation) return;
  requireWriteEnabled(workspace);
  editable(task);
  requireValue(task.preview?.passed, '先运行 Mock 提交预检。');
  if (task.scenario === 'conflict' && !task.conflictInjected && task.preview.fields.includes('item_name')) {
    task.platform.listing.item_name = productFor(task).currentTitle + ' (外部更新)';
    task.conflictInjected = true;
    log(task, '模拟确认后平台原值变化。');
  }
  const { valid, current, gateField } = preview(workspace, task);
  if (!task.preview.passed) return;
  const id = idFor(task, valid);
  requireValue(!task.archived.some(operation => operation.id === id), '同一操作已处理。');
  (workspace.locks ??= {})[skuOf(task)] = task.id;
  task.operation = {
    id, state: 'PREPARED', attempts: [], checks: 0, backgroundChecks: 0, gateField,
    protectedValues: { color: current.color, batteries_required: current.batteries_required,
      batteries_included: current.batteries_included },
    rows: valid.map(p => ({ field: p.field, before: copy(p.before), expected: copy(p.value), status: 'PREPARED' })),
  };
  log(task, '取得 SKU 提交权，已登记本地操作标识。');
  sendRemaining(workspace, task);
}

export function verify(workspace, task, background = false) {
  const operation = task.operation;
  requireValue(operation && ['ACCEPTED', 'PROCESSING', 'SUBMIT_UNKNOWN'].includes(operation.state), '当前没有需要核验的操作。');
  requireValue(task.access === 'granted', '授权或访问权限中断，恢复后继续只读核验。');
  if (background && operation.backgroundChecks >= runtimePolicy(workspace).backgroundLimit) return;
  if (background) operation.backgroundChecks += 1;
  operation.checks += 1;
  const { values, outcomes } = invokeAmazon(workspace, task, 'verify', () => mockAmazon.verify(task), background ? '后台只读核验' : '手动只读核验');
  for (const row of operation.rows.filter(item => item.sent && item.status !== 'RECONCILED')) {
    row.actual = values[row.field];
    row.checkedAt = now();
    const matching = same(row.expected, row.actual);
    const outcome = outcomes[row.field];
    const protectedMatch = Object.entries(operation.protectedValues).every(([field, value]) => same(values[field], value));
    if (!outcome?.terminal) {
      row.result = matching ? 'OBSERVED_MATCH' : 'PENDING_VERIFY';
      if (row.status !== 'SUBMIT_UNKNOWN') row.status = 'PROCESSING';
      row.reason = matching ? '已观察到字段匹配，原请求处理仍未确认结束。' : 'Mock 尚未提供处理终止证据。';
      continue;
    }
    row.status = 'RECONCILED';
    row.result = matching && protectedMatch ? 'VERIFIED_MATCH' :
      outcome.rewritten && protectedMatch ? 'VERIFIED_REWRITTEN' : 'VERIFIED_DIFFERENT';
    row.reason = protectedMatch ? 'Mock 请求已结束，已完成字段回读。' : '保护字段出现差异，需人工核对。';
  }
  addListing(workspace, task, values);
  if (operation.state !== 'SUBMIT_UNKNOWN') operation.state = 'PROCESSING';
  log(task, '已执行第 ' + operation.checks + ' 次 Mock 只读核验。');
  settle(workspace, task);
}

export function perform(workspace, task, action, data = {}) {
  if (action === 'begin-repair' || action === 'issue-decision') {
    requireValue(task.bound && task.access === 'granted' && (!task.operation || resolution.has(task.operation.state)), '请完成当前核验后再调整修复范围。');
    const issue = issueProgress(task).find(item => item.id === data.issueId);
    requireValue(issue && !['RESOLVED', 'CLEAR', 'PENDING'].includes(issue.state), '问题已解决或正在核验，请刷新。');
    if (action === 'begin-repair') {
      requireValue(own(fields, issue.field), '此字段需要在模拟店铺之外处理。');
      task.objective = 'improve';
      if (!task.scope.includes(issue.field)) {
        task.scope.push(issue.field);
        invalidateFields(task, []);
      }
      if (task.issueDecisions) delete task.issueDecisions[issue.id];
      task.firstRepairAt ??= now();
      if (!task.operation) task.state = task.proposals.length ? 'REVIEW' : 'NEED_INFO';
      log(task, '从问题清单处理 ' + issue.label + ' · ' + issue.id);
    } else {
      requireValue(['keep', 'defer', 'resume'].includes(data.kind), '请选择有效的问题处理动作。', 400);
      requireValue(data.kind !== 'keep' || issue.rule === 'QUALITY', '仅可对可选优化保留原值。');
      requireValue(data.kind !== 'keep' || !task.issues.some(item => item.field === issue.field && item.rule !== 'QUALITY'),
        '同一字段仍存在需要处理的规则或证据问题，暂不能保留原值。');
      const decisions = task.issueDecisions ??= {};
      if (data.kind === 'resume') delete decisions[issue.id];
      else {
        const reason = typeof data.reason === 'string' ? data.reason.trim() : '';
        requireValue(reason && reason.length <= 180, '请填写暂缓或保留原值的原因。', 400);
        decisions[issue.id] = { kind: data.kind, reason, at: now() };
        task.proposals = task.proposals.filter(p => p.field !== issue.field);
        invalidateFields(task, [issue.field]);
      }
      log(task, '更新问题处理决定 · ' + issue.label + ' · ' + data.kind);
    }
  } else if (action === 'rebind') {
    requireValue(task.state === 'IDENTITY_REQUIRED' && typeof data.identifier === 'string', '任务当前无需重绑。');
    task.identifier = data.identifier.trim().toUpperCase();
    bindAndRead(workspace, task);
  } else if (action === 'reread') {
    requireValue(['READ_FAILED', 'AUTH_REQUIRED', 'PERMISSION_DENIED'].includes(task.state), '当前阶段无需重读。');
    if (task.operation && !resolution.has(task.operation.state)) verify(workspace, task);
    else bindAndRead(workspace, task);
  } else if (action === 'unlock-evidence') {
    editable(task);
    task.facts.find(fact => fact.id === 'F-04').available = true;
    log(task, '已收到合成供应商材质单。');
  } else if (action === 'extract-evidence') {
    editable(task);
    requireValue(task.facts.find(f => f.id === 'F-04').available, '先补充可用的材质资料。');
    task.extraction = data.result;
    log(task, '材质证据提取 · ' + data.result.status + ' · ' + data.result.sourceId);
    if (data.result.status === '通过') {
      const fact = task.facts.find(item => item.id === 'F-04');
      Object.assign(fact, { value: data.result.value, evidenceId: data.result.sourceId, confirmed: false,
        confirmedBy: null, confirmedAt: null, quote: data.result.quote });
      (task.evidenceSnapshots ??= {})[data.result.sourceId] = data.source;
      task.needsExtraction = false;
      invalidateMaterial(task);
      task.state = 'NEED_INFO';
    }
  } else if (action === 'fact') {
    editable(task);
    const fact = task.facts.find(item => item.id === data.id);
    requireValue(fact?.available, '先补充该事实的可用资料。');
    requireValue(fact.id !== 'F-04' || !data.confirmed || !task.needsExtraction, '先提取并核对材质原文。');
    requireValue(typeof data.confirmed === 'boolean', '缺少确认结果。', 400);
    fact.confirmed = data.confirmed;
    fact.confirmedBy = data.confirmed ? data.automatic === true ? '同 SKU 结构化资料校验' : 'Demo 卖家运营' : null;
    fact.confirmedAt = data.confirmed ? now() : null;
    invalidateMaterial(task);
    task.state = 'NEED_INFO';
    log(task, (data.confirmed ? '已确认 ' : '撤销确认 ') + fact.id);
  } else if (action === 'generate') {
    editable(task);
    const field = data.field;
    requireValue(!field || task.scope.includes(field), '请先将此字段加入修复范围。', 400);
    addListing(workspace, task, invokeAmazon(workspace, task, 'read', () => mockAmazon.read(task), '生成建议前读取'));
    if (task.operation) {
      task.archived.push(task.operation);
      task.operation = null;
      task.platform.jobs = [];
    }
    const held = new Set(issueProgress(task).filter(issue => issue.choice && !['RESOLVED', 'CLEAR'].includes(issue.state)).map(issue => issue.field));
    const next = buildProposals(task, data.selectedIds).filter(p => !held.has(p.field) && (!field || p.field === field));
    task.proposals = field ? [...task.proposals.filter(p => p.field !== field), ...next] : next;
    task.conflicts = field ? (task.conflicts ?? []).filter(item => item.field !== field) : [];
    invalidateFields(task, field ? [field] : Object.keys(task.confirmations));
    if (!field || field === 'bullet_point') task.originalBullets = next.find(p => p.field === 'bullet_point') ?? null;
    task.blocked = entries(task).filter(p => !grounded(task, p))
      .flatMap(p => p.factIds.filter(id => !task.facts.find(f => f.id === id)?.confirmed).map(factId => ({ field: p.field, factId })));
    task.model = data.model ?? '本地模拟';
    if (!field) task.editorialFindings = data.findings ?? [];
    task.proposalPromptVersion = data.promptVersion;
    task.state = task.proposals.length ? 'REVIEW' : 'NEED_INFO';
    log(task, '生成 ' + task.proposals.length + ' 条建议。');
  } else if (action === 'edit-bullets') {
    editable(task);
    requireValue(task.revision === data.revision && !task.operation, '建议已更新，请刷新后重试。');
    const index = task.proposals.findIndex(p => p.field === 'bullet_point');
    requireValue(index >= 0, '请先生成五点建议。');
    const current = task.proposals[index];
    const original = task.originalBullets ?? current;
    const next = data.restore === true ? original : manualBullets(task, data.lines);
    requireValue(next && grounded(task, next), '改稿需要 1 至 5 条不重复、逐条有自家证据的卖点。');
    if (same(current.value, next.value)) return;
    task.originalBullets = original;
    task.proposals[index] = { ...next, before: current.before };
    delete task.confirmations.bullet_point;
    task.revision++;
    for (const confirmed of Object.values(task.confirmations)) confirmed.revision = task.revision;
    task.preview = null;
    log(task, data.restore === true ? '恢复 AI 五点建议，原五点确认已撤销。' : '运营保存有据五点改稿，原五点确认已撤销。');
  } else if (action === 'confirm') {
    editable(task);
    requireValue(task.revision === data.revision && typeof data.confirmed === 'boolean', '建议已更新，请刷新确认。');
    const proposal = task.proposals.find(item => item.field === data.field);
    requireValue(proposal && grounded(task, proposal), '该字段缺少可确认提案。');
    if (data.confirmed && !task.confirmations[data.field]) {
      task.confirmations[data.field] = { id: randomUUID(), revision: task.revision, at: now(), by: 'Demo 卖家运营' };
      task.firstConfirmedAt ??= task.confirmations[data.field].at;
    } else if (!data.confirmed) delete task.confirmations[data.field];
    task.preview = null;
    log(task, (data.confirmed ? '已确认 ' : '已取消确认 ') + fields[data.field]);
  } else if (action === 'adopt') {
    editable(task);
    requireValue(!task.operation && (!lockFor(workspace, skuOf(task)) || lockFor(workspace, skuOf(task)) === task.id),
      '当前 SKU 有待核验的操作，请先完成核验。');
    requireValue(task.revision === data.revision && Array.isArray(data.fields) && data.fields.length &&
      new Set(data.fields).size === data.fields.length && data.fields.every(field => grounded(task, task.proposals.find(p => p.field === field))),
    '建议已变化或没有选中可提交字段，请重新确认。');
    const selected = new Set(data.fields);
    for (const p of task.proposals) perform(workspace, task, 'confirm', { field: p.field, revision: task.revision, confirmed: selected.has(p.field) });
    task.editorialReview = data.review;
    preview(workspace, task);
  } else if (action === 'preview') {
    editable(task);
    task.editorialReview = data.review;
    preview(workspace, task);
  } else if (action === 'submit') {
    requireValue(task.revision === data.revision, '确认版本已变更。');
    submit(workspace, task);
  } else if (action === 'verify') verify(workspace, task);
  else if (action === 'continue-submit') {
    requireValue(task.operation?.state === 'READY_TO_CONTINUE' && lockFor(workspace, skuOf(task)) === task.id &&
      task.access === 'granted', '先完成优先修复项的核验。');
    sendRemaining(workspace, task);
  }
  else if (action === 'end-wait') {
    requireValue(task.state === 'SUBMIT_UNKNOWN', '当前未处于结果未知状态。');
    task.waitEnded = true;
    log(task, '已结束前台等待，任务和 SKU 提交锁继续保持。');
  } else if (action === 'throttle-resume') {
    requireValue(task.operation?.state === 'THROTTLED' && lockFor(workspace, skuOf(task)) === task.id && task.access === 'granted', '没有可恢复的限流操作。');
    requireValue(Date.now() >= task.operation.retryAt, '请等退避时间结束。');
    requireValue(task.operation.attempts.filter(a => a.state === 'THROTTLED').length < 5, '限流次数已达上限。');
    sendRemaining(workspace, task);
  } else if (action === 'throttle-stop') {
    requireValue(['THROTTLED', 'READY_TO_CONTINUE'].includes(task.operation?.state), '没有可停止的待发送操作。');
    stopUnsent(task.operation, '已停止未发送的操作。');
    task.operation.state = 'PROCESSING';
    task.state = 'VERIFYING';
    settle(workspace, task);
  } else if (action === 'simulate-change') {
    editable(task);
    requireValue(!lockFor(workspace, skuOf(task)), '当前 SKU 有未决操作。');
    task.platform.listing.item_name = productFor(task).currentTitle + ' (Seller Central Mock)';
    log(task, '注入外部原值变化。');
  } else throw new DemoError('操作不存在。', 404);
}

export function present(workspace, task) {
  const { platform, ...result } = task;
  const before = task.initialListing ?? task.listing;
  const selected = task.proposals.filter(p => task.confirmations[p.field]?.revision === task.revision && grounded(task, p));
  const pending = task.proposals.filter(p => grounded(task, p));
  // The Demo supports three editable fields. Score their subsets once for instant selection feedback.
  const selections = pending.reduce((subsets, proposal) =>
    [...subsets, ...subsets.map(subset => [...subset, proposal])], [[]]);
  const manual = pending.some(p => p.id === 'bullets-manual');
  const scores = task.readAt && task.bound ? {
    before: scoreListing(task, before),
    listing: scoreListing(task, task.listing),
    selections: Object.fromEntries(selections.map(subset => [subset.map(p => p.field).sort().join(','),
      scoreListing(task, composed(task.listing, subset))])),
    draft: pending.length ? scoreListing(task, composed(task.listing, pending)) : null,
    ai: manual && grounded(task, task.originalBullets) ? scoreListing(task,
      composed(task.listing, [...pending.filter(p => p.field !== 'bullet_point'), task.originalBullets])) : null,
    confirmed: selected.length ? scoreListing(task, composed(task.listing, selected)) : null,
    current: task.operation?.checks ? scoreListing(task, task.listing) : null,
  } : null;
  return {
    ...result, scores, issueProgress: issueProgress(task), writePaused: Boolean(workspace.amazon?.writePaused), backgroundLimit: runtimePolicy(workspace).backgroundLimit,
    bulletOptions: task.proposals.some(p => p.field === 'bullet_point') ? bulletOptions(task) : [],
    benchmark: benchmark(task), product: productFor(task), schema: mockAmazon.getProductTypeSchema(task), fields,
    locked: Boolean(lockFor(workspace, skuOf(task))), lockOwned: lockFor(workspace, skuOf(task)) === task.id,
    evidence: Object.fromEntries(Object.entries({ ...seedEvidence, ...task.evidenceSnapshots }).filter(([id]) =>
      task.facts.some(fact => fact.evidenceId === id && fact.available))),
  };
}
