let systemData;
let evalData;
let adminTab = 'workflow';
let inspectedTask = '';
let workflowStage = '';
const workflowStages = [
  { id: 'input', name: '读取与规则校验', nodes: ['read', 'diagnose', 'extract', 'evidence-rule'] },
  { id: 'analysis', name: 'AI 诊断与建议', nodes: ['proposal'] },
  { id: 'approval', name: '采纳与提交检查', nodes: ['review', 'preflight'] },
  { id: 'execution', name: '执行与结果核验', nodes: ['write', 'verify', 'outcome'] },
];
let configDraft;
let modelRole = 'main';
let toolEditor;
let toolTrial;
let toolToast;
let toolToastTimer;
let knowledgeDraft;
let searchTerm = '';
let catalogQuery = '';
let catalogCategory = '全部';
let directoryTab = 'products';
let referenceEdit;
let referenceCategory = '服装';
let candidateRun = '';
let baselineRun = '';
let selectedCases;
let evalStep = 'cases';
let evalCaseGroup = '';
let evalSampleFilter = 'all';
let customDraft;
const evalSteps = [['cases', '维护用例'], ['run', '选择并运行'], ['sample', '人工抽查'], ['compare', '历史对比'], ['improvement-prompt', '改进建议Prompt']];
const tabs = [['workflow', '系统流程'], ['tools', '工具管理'], ['amazon', 'Amazon 接口'], ['policy', '诊断与核验策略'], ['model', '模型设置'], ['prompt', '提示词'], ['knowledge', '知识数据库']];
const nodeDialog = document.querySelector('#node-dialog');
let nodeSession;

async function loadAdmin(page) {
  if (page === 'system') {
    const id = inspectedTask || task?.id || '';
    systemData = await request('/system?task=' + encodeURIComponent(id));
  } else if (page === 'evals') {
    evalData = await request('/evals');
    selectedCases = new Set(selectedCases ? evalData.cases.filter(item => selectedCases.has(item.id)).map(item => item.id) : evalData.cases.map(item => item.id));
    candidateRun = evalData.runs.some(run => run.id === candidateRun) ? candidateRun : evalData.runs[0]?.id ?? '';
    baselineRun = evalData.runs.some(run => run.id === baselineRun && run.id !== candidateRun) ?
      baselineRun : evalData.runs.find(run => run.id !== candidateRun)?.id ?? '';
  }
}

function workflowNodeTone(state) {
  if (['完成', '通过', '已确认', '已读取', 'RECONCILED', 'COMPLETED'].includes(state)) return 'ok';
  if (['已拦截', '调用失败', 'READ_FAILED', 'PERMISSION_DENIED', 'REJECTED', 'RESULT'].includes(state)) return 'danger';
  if (['待确认', 'AUTH_REQUIRED', 'IDENTITY_REQUIRED', 'SUBMIT_UNKNOWN', 'THROTTLED', 'PARTIAL_SUCCESS', 'NOT_EXECUTED'].includes(state)) return 'warn';
  if (['ACCEPTED', 'PROCESSING', 'VERIFYING', 'READY_TO_CONTINUE', 'READING'].includes(state)) return 'running';
  return '';
}

function workflowMarkup() {
  const { workflow, taskId, sku, audit } = systemData;
  const tasks = workspace.tasks;
  const run = tasks.find(item => item.id === taskId);
  const stages = workflowStages.map((stage, index) => {
    const nodes = stage.nodes.map(id => workflow.find(node => node.id === id)).filter(Boolean);
    const states = nodes.map(node => workflowNodeTone(node.status));
    const completed = states.filter(state => state === 'ok').length;
    const tone = states.find(state => state === 'danger') || states.find(state => state === 'warn') || states.find(state => state === 'running') ||
      (nodes.length && completed === nodes.length ? 'ok' : '');
    const skipped = run?.objective === 'diagnose' && index >= 2 && states.every(state => !state);
    const label = skipped ? '仅诊断 · 未执行' : tone === 'danger' ? '有异常' : tone === 'warn' ? '需关注' : tone === 'running' ? '处理中' :
      completed ? (completed === nodes.length ? '已完成' : completed + '/' + nodes.length + ' 节点完成') : '待执行';
    return { ...stage, nodes, tone, label, skipped, completed };
  });
  const selected = stages.find(stage => stage.id === workflowStage) ?? stages[0];
  const stageStrip = '<ol class="run-stages" aria-label="执行阶段">' + stages.map((stage, i) => '<li><button type="button" class="run-stage"' +
    attr('data-action', 'admin-stage') + attr('data-id', stage.id) + attr('aria-pressed', stage === selected) + '><span class="run-stage-index">' +
    String(i + 1).padStart(2, '0') + '</span><span class="run-stage-copy"><strong>' + esc(stage.name) + '</strong><small class="run-state ' + stage.tone +
    '">' + esc(stage.label) + '</small></span></button></li>').join('') + '</ol>';
  const rows = selected.nodes.map(node => '<li><button type="button" class="run-node"' + attr('data-action', 'admin-node') + attr('data-id', node.id) +
    '><span class="run-node-copy"><strong>' + esc(node.name) + '</strong><small>' + esc(node.detail) + '</small></span>' +
    '<span class="run-node-type">' + badge(node.type, node.type === '大模型' ? 'ok' : '') + '</span>' +
    '<span class="run-state ' + workflowNodeTone(node.status) + '">' + esc(selected.skipped ? '未执行' : labels[node.status] || node.status) + '</span>' +
    '<span class="run-chevron" aria-hidden="true">›</span></button></li>').join('');
  const timeline = entries => '<ol class="trace">' + entries.map(entry => '<li><time' + attr('datetime', entry.at) + '>' + date(entry.at) +
    '</time>' + esc(entry.message) + '</li>').join('') + '</ol>';
  return '<section class="panel workflow-panel" aria-labelledby="workflow-title"><header class="panel-header"><div><h2 id="workflow-title">系统运行流程</h2>' +
    '<p>选择阶段查看节点状态。打开节点查看输入、输出、调用记录或试跑提示词。</p></div></header>' +
    '<div class="run-toolbar">' + (tasks.length ? '<label class="block"><span>查看任务</span><select id="inspect-task">' + tasks.map(item =>
      '<option value="' + esc(item.id) + '"' + (taskId === item.id ? ' selected' : '') + '>' +
      esc([item.sku || '待绑定', workspace.scenarios[item.scenario], date(item.createdAt), item.id.slice(0, 8)].join(' · ')) + '</option>').join('') +
      '</select></label>' : '<p class="hint">当前展示流程定义。创建任务后可查看实际运行状态。</p>') +
    actions(button('刷新轨迹', 'admin-refresh'), taskId ? button('打开此任务', 'task', { id: taskId, style: 'ghost' }) : '') + '</div>' +
    stageStrip + '<div class="run-workspace"><section class="run-detail" aria-labelledby="run-detail-title"><header><h3 id="run-detail-title">' +
    esc(selected.name) + '</h3><span>' + selected.nodes.length + ' 个节点</span></header><div class="run-columns" aria-hidden="true"><span>执行节点</span><span>类型</span><span>状态</span></div>' +
    '<ol class="run-nodes">' + rows + '</ol></section><aside class="run-activity" aria-labelledby="run-activity-title"><h3 id="run-activity-title">最近活动</h3>' +
    (sku ? '<p class="run-sku">' + esc(sku) + '</p>' : '') + (audit.length ? timeline(audit.slice(0, 3)) : '<p class="hint">暂无操作记录。</p>') +
    (audit.length > 3 ? scanDetails('更多近期活动', timeline(audit.slice(3, 12))) : '') + '</aside></div></section>';
}

function modelMarkup() {
  if (workspace.publicDemo) return panel('模型设置', '公开演示用本地模拟运行诊断与复核。', '');
  const isJudge = modelRole === 'judge';
  const config = isJudge ? systemData.judge : systemData.config;
  const draft = configDraft ?? config;
  const switcher = '<div class="admin-tabs" role="group" aria-label="模型角色">' + [['main', '主模型'], ['judge', '评审模型']].map(([id, label]) =>
    '<button data-action="admin-model-role" data-id="' + id + '" aria-pressed="' + (modelRole === id) + '">' + label + '</button>').join('') + '</div>';
  return switcher + '<div class="grid">' + panel(isJudge ? '评审模型接口' : '主模型接口', isJudge ?
    '独立评估生成质量。使用不同模型，并单独保存接口地址和凭证。' : '用于 Listing 改前分析和改后内容复核。标准材质资料由规则读取。',
    '<form class="form" id="model-form"><label class="block"><span>运行模式</span><select name="provider">' +
    [isJudge ? ['off', '未启用 · 模型评审显示跳过'] : ['mock', '本地模拟'], ['relay', '本地服务中转']].map(([id, title]) =>
      '<option value="' + id + '"' + (draft.provider === id ? ' selected' : '') + '>' + esc(title) + '</option>').join('') +
    '</select></label><p class="hint">本地模拟可离线演示。中转模式使用兼容 Chat Completions 的模型服务。</p>' +
    '<label class="block"><span>服务地址</span><input name="baseUrl" type="url" required value="' +
    esc(draft.baseUrl) + '"></label><label class="block"><span>模型名称</span><input name="model" type="text" ' + (isJudge ? '' : 'required ') + 'maxlength="120" value="' +
    esc(draft.model) + '"></label>' +
    '<label class="block"><span>API Key</span><input name="apiKey" type="password" autocomplete="off" maxlength="512" placeholder="' +
    esc(config.keyPresent ? '已配置，留空保留已保存的密钥' : '粘贴密钥并保存') + '"></label>' +
    '<p class="hint">提交后只保存到本地服务端。更换服务地址时，需配置该地址自己的密钥。</p>' +
    actions('<button class="primary" type="submit">保存模型设置</button>', button('测试已保存配置', 'admin-test')) + '</form>') +
    panel('当前配置', '', '<dl class="config-list"><dt>服务地址</dt><dd><code>' + esc(config.endpoint) + '</code></dd>' +
      '<dt>服务端凭证</dt><dd>' + badge(config.keyPresent ? '已读取' : '未配置', config.keyPresent ? 'ok' : 'warn') + '</dd>' +
      '<dt>运行模式</dt><dd>' + esc(config.provider === 'relay' ? '本地服务中转' : isJudge ? '未启用' : '本地模拟') + '</dd></dl>' +
      '<p class="hint">服务端文件 <code>.local-data/llm-credentials.json</code>。页面只显示凭证状态。</p>' +
      (config.credentialError ? alert('凭证无法读取', config.credentialError, 'warn') : '')) +
    '</div>';
}

function callList(calls) {
  return calls.length ? '<ul class="trace">' + calls.map(call => '<li><time>' + date(call.at) + '</time>' +
    esc([call.sku, call.toolName && call.toolName + ' v' + call.version, call.environment, call.scope, call.status, call.ms + ' ms'].filter(Boolean).join(' · ')) + '</li>').join('') + '</ul>' :
    '<p class="empty">此任务暂无该工具的调用记录。</p>';
}

function labOutput(value) {
  return '<pre class="lab-output" tabindex="0">' + esc(JSON.stringify(value, null, 2)) + '</pre>';
}

function toolTrialMarkup(trial) {
  return '<div class="tool-trial" aria-live="polite"><h4>最近试跑 · ' + esc(trial.status) + '</h4>' +
    '<p class="hint">' + esc(trial.scope + ' · ' + trial.ms + ' ms') + '</p>' +
    labOutput({ input: trial.input, output: trial.result, error: trial.error }) + '</div>';
}

function toolsMarkup() {
  const s = systemData;
  const active = s.registry.profiles.filter(tool => !tool.deleted);
  const form = toolEditor ? '<div class="issue"><h3>' + (toolEditor.id ? '编辑工具' : '新增工具') + '</h3>' + toolForm(toolEditor) + '</div>' : '';
  return panel('工作流工具管理', '先配置和试运行，再绑定到工作流。删除前请替换已绑定的工具。',
    actions(button('新增工具', 'admin-tool-new', { style: 'primary' })) + form + '<div class="tool-grid">' + active.map(tool => {
      const bound = s.registry.bindings[tool.kind] === tool.id;
      return '<article class="issue tool-row"><div class="line"><strong>' + esc(tool.name) + '</strong><div class="badges">' +
        badge('v' + tool.version) + badge(tool.access) + badge(bound ? '流程使用中' : tool.enabled ? '待绑定' : '已停用', bound ? 'ok' : '') + '</div></div>' +
        '<p><code>' + esc(tool.operation) + '</code></p><p>' + esc(tool.description || s.tools.find(op => op.id === tool.kind)?.description) + '</p>' +
        actions(button('编辑', 'admin-tool-edit', { id: tool.id }),
          button('试运行', 'admin-tool-test', { id: tool.id, disabled: !tool.enabled }),
          !bound ? button('用于工作流', 'admin-tool-bind', { id: tool.id, disabled: !tool.enabled }) : '',
          !bound && !tool.builtin ? button('删除', 'admin-tool-delete', { id: tool.id, style: 'ghost' }) : '') +
        '<details><summary>运行实现</summary><pre class="tool-code">' + esc(s.toolSources[tool.kind]) + '</pre></details>' +
        (toolTrial?.toolId === tool.id ? toolTrialMarkup(toolTrial) : '') +
        (toolToast?.id === tool.id ? '<span class="tool-toast" role="status">' + badge(toolToast.text, toolToast.tone) + '</span>' : '') + '</article>';
    }).join('') + '</div>' +
    '<details><summary>变更记录与已删除工具</summary><ul class="trace">' + s.registry.history.map(item =>
      '<li><time>' + date(item.at) + '</time>' + esc(item.action + ' · ' + item.name + ' · v' + item.version) + '</li>').join('') + '</ul>' +
    s.registry.profiles.filter(tool => tool.deleted).map(tool => button('恢复 ' + tool.name, 'admin-tool-restore', { id: tool.id })).join('') + '</details>') +
    panel('按任务查看调用', '历史保留执行时的工具名称和版本。',
    '<label class="block run-picker"><span>任务</span><select id="inspect-task">' + workspace.tasks.map(item =>
      '<option value="' + esc(item.id) + '"' + (s.taskId === item.id ? ' selected' : '') + '>' +
      esc([item.sku, workspace.scenarios[item.scenario], date(item.createdAt)].filter(Boolean).join(' · ')) + '</option>').join('') + '</select></label>' +
    s.tools.map(tool => {
      const calls = s.toolCalls.filter(call => call.id === tool.id);
      return scanDetails(esc(tool.name) + ' ' + badge(tool.access) + ' ' + calls.length + ' 次',
        '<p><code>' + esc(tool.operation) + '</code></p>' + callList(calls), { className: 'catalog-item' });
    }).join('') + actions(button('刷新轨迹', 'admin-refresh')));
}

function toolForm(tool) {
  const kinds = systemData.tools;
  const policies = [['standard', '正常运行'], ...(tool.kind === 'read' ? [['fail-first-read', '首次读取失败，可重试']] :
    tool.kind === 'preview' ? [['block-preview', '预检拦截演练']] : [])];
  return '<form id="tool-form" class="form"><label class="block"><span>工具名称</span><input name="name" required maxlength="60" value="' +
    esc(tool.name) + '"></label><label class="block"><span>适配器操作</span><select name="kind"' + (tool.id ? ' disabled' : '') + '>' +
    kinds.map(op => '<option value="' + esc(op.id) + '"' + (op.id === tool.kind ? ' selected' : '') + '>' + esc(op.name) + '</option>').join('') +
    '</select></label><label class="block"><span>用途说明</span><textarea name="description" maxlength="240" rows="2">' + esc(tool.description) +
    '</textarea></label><label class="block"><span>演示运行策略</span><select name="behavior">' + policies.map(([value, label]) =>
      '<option value="' + value + '"' + (tool.behavior === value ? ' selected' : '') + '>' + label + '</option>').join('') +
    '</select></label><label class="confirm"><input type="checkbox" name="enabled"' + (tool.enabled ? ' checked' : '') + '> 启用此工具</label>' +
    '<p class="hint">试跑使用一次性样本。提交工具也可试跑，结果只保留在样本中。</p>' +
    actions('<button type="submit" name="action" value="save" class="primary">保存工具</button>',
      '<button type="submit" name="action" value="test-draft" class="secondary">试跑草稿</button>',
      button('取消编辑', 'admin-tool-cancel', { style: 'ghost' })) + '</form>' +
    (toolTrial?.draft ? toolTrialMarkup(toolTrial) : '');
}

function amazonMarkup() {
  const config = systemData.amazon;
  return '<div class="grid">' + panel('Amazon 接口运行环境', 'Amazon 美国站。接口测试使用独立快照。',
    '<dl class="config-list"><dt>Marketplace</dt><dd><code>ATVPDKIKX0DER</code></dd><dt>模拟写入</dt><dd>' +
    badge(config.writePaused ? '已暂停' : '可经确认提交', config.writePaused ? 'warn' : 'ok') + '</dd></dl>' +
    actions(button('运行只读接口测试', 'admin-amazon-probe', { style: 'primary' }),
      button(config.writePaused ? '恢复写入' : '暂停写入', 'admin-amazon-write')) +
    '<p class="hint">暂停会阻断发送和继续发送。读取、预检与未决回读仍可运行。</p>' +
    (config.probe ? '<h3>最近接口测试</h3><p>' + esc(date(config.probe.at) + ' · ' + config.probe.sku + ' · 预检问题 ' + config.probe.issues + ' 项') + '</p>' + callList(config.probe.calls) : '')) +
    panel('运行操作映射', '',
      '<ul>' + systemData.tools.map(tool => '<li><strong>' + esc(tool.name) + '</strong> <code>' + esc(tool.operation) + '</code></li>').join('') + '</ul>') + '</div>';
}

function policyMarkup() {
  const policy = systemData.policy;
  return panel('诊断与核验策略', '按工作区配置，适用于此 Demo 的所有 SKU。', '<form id="policy-form">' +
    '<div class="policy-settings"><section aria-labelledby="claim-policy-title"><h3 id="claim-policy-title">诊断时提示核对</h3>' +
    '<p>系统在读取 Listing 后扫描标题和五点描述。命中时，在诊断的「缺少依据」中标记对应字段。</p>' +
    '<label class="block"><span>自定义风险短语</span>' +
    '<textarea name="claimTerms" rows="3" maxlength="320" aria-describedby="claim-policy-hint" placeholder="例如 UPF 50+，certified organic">' + esc(policy.claimTerms.join('\n')) + '</textarea></label>' +
    '<p id="claim-policy-hint" class="hint">最多 12 条，用逗号或换行分隔。保存后，下次读取并诊断时应用。</p></section>' +
    '<section aria-labelledby="timeout-policy-title"><h3 id="timeout-policy-title">提交结果未知时核验</h3>' +
    '<p>写入请求超时后，系统约每 15 秒只读查询一次，达到上限后可手动检查。</p>' +
    '<label class="block"><span>后台查询上限</span><select name="backgroundLimit" aria-describedby="timeout-policy-hint">' +
    [0, 1, 2].map(i => '<option value="' + i + '"' + (i === policy.backgroundLimit ? ' selected' : '') + '>' + i + ' 次</option>').join('') +
    '</select></label><p id="timeout-policy-hint" class="hint">保存后即时生效。选 0 次可手动检查。同一 SKU 的提交锁保留到结果明确。</p></section></div>' +
    '<div class="policy-footer"><p class="hint">已保存：' + policy.claimTerms.length + ' 条短语 · 自动查询最多 ' + policy.backgroundLimit +
    ' 次</p><button class="primary" type="submit" id="save-policy">保存运行策略</button></div></form>');
}

function promptMarkup() {
  const config = systemData.config;
  const examples = panel('提示词示例（Few-shot）', '正式调用优先用同商品类型示例，再用同类目或通用示例。每次最多三条。',
    '<div class="few-shot-list">' + systemData.examples.map(item => {
      const source = systemData.references.find(reference => reference.id === item.referenceId);
      return '<div class="few-shot-row"><div><strong>' + esc(item.name) + '</strong>' +
        '<span class="badge example-' + (item.polarity === 'counter' ? 'counter">反例' : 'positive">正例') + '</span><small>' +
        esc([item.node === 'proposal' ? '诊断' : '复核', item.productType || item.category || '通用', 'v' + item.version,
          item.enabled ? '启用' : '停用'].join(' · ')) +
        (source ? ' · <a href="' + esc(source.url) + '" target="_blank" rel="noreferrer">参考来源</a>' : '') +
        '</small></div>' + button('查看与编辑', 'admin-example-edit', { id: item.id }) + '</div>';
    }).join('') + '</div>' + actions(button('新增诊断示例', 'admin-example-new', { id: 'proposal' }),
      button('新增复核示例', 'admin-example-new', { id: 'review' })));
  return '<div class="grid prompt-cards">' + [
    ['proposal', '诊断与修改建议', '分析当前 Listing，并从已确认事实支持的候选中选择。', config.proposalPrompt, config.proposalPromptVersion],
    ['review', '改后内容复核', '逐项比较改前改后，说明改善、退步和遗留问题。', config.reviewPrompt, config.reviewPromptVersion],
  ].map(([id, title, description, text, version]) => panel(title, description,
    '<div class="prompt-toolbar">' + badge('提示词 v' + version, 'ok') +
    button('编辑与试运行', 'admin-node', { id, style: 'secondary' }) + '</div><p class="prompt-copy">' + esc(text) + '</p>' +
    (systemData.promptHistory[id]?.length ? '<details><summary>历史版本</summary>' + systemData.promptHistory[id].map(previous =>
      '<article class="issue"><strong>v' + previous.version + '</strong><p>' + esc(previous.prompt) + '</p>' +
      button('恢复为新版本', 'admin-prompt-restore', { id: id + ':' + previous.version }) + '</article>').join('') + '</details>' : ''))).join('') + '</div>' + examples;
}

function knowledgeMarkup() {
  const nav = '<div class="admin-tabs" role="group" aria-label="知识库视图">' +
    [['products', 'ERP 商品库'], ['evidence', '证据资料库'], ['snapshots', '平台快照'], ['references', '优质竞品 Listing']].map(([id, name]) =>
      '<button type="button" data-action="admin-directory" data-id="' + id + '" aria-pressed="' + (directoryTab === id) +
      '">' + name + '</button>').join('') + '</div>';
  if (directoryTab === 'references') return nav + referenceMarkup();
  if (directoryTab === 'snapshots') return nav + panel('平台字段快照', '用于诊断和比较改动。', '<div class="scan-grid data-grid">' + systemData.catalog.map(item => {
    const listing = systemData.listings[item.sku];
    return scanDetails(esc(item.name) + ' ' + badge(item.sku),
      '<dl class="catalog-data">' + Object.entries(workspace.fields).map(([key, label]) =>
        '<div><dt>' + esc(label) + '</dt><dd>' + listingValue(listing[key]) + '</dd></div>').join('') + '</dl>', { className: 'record snapshot-record' });
  }).join('') + '</div>');
  if (directoryTab === 'products') {
    return nav + panel('ERP 商品库', '商品主档与运营数据。标题、五点与写入状态在平台字段快照中查看。',
      '<div class="comparison-pickers"><label class="block"><span>搜索商品</span><input type="text" id="catalog-query" value="' +
      esc(catalogQuery) + '" placeholder="按 SKU 或商品名称查找"></label><label class="block"><span>商品分类</span>' +
      '<select id="catalog-category">' + ['全部', '服装', '箱包'].map(category => '<option' +
      (catalogCategory === category ? ' selected' : '') + '>' + category + '</option>').join('') + '</select></label></div>' +
      '<div id="catalog-records" class="scan-grid data-grid">' + catalogRecords() + '</div>');
  }
  const draft = knowledgeDraft || {};
  return nav + '<div class="grid knowledge-layout">' + panel('证据资料库', '商品规格用于核对事实，供应商材质单用于提取候选。任务保留引用时的原文。',
    '<label class="block"><span>搜索资料</span><input type="text" id="knowledge-search" placeholder="例如 NW-CARRY-20" value="' +
    esc(searchTerm) + '"></label><div id="knowledge-records" class="record-list">' + knowledgeRecords() + '</div>') +
    panel('收录合成资料', '新增材料可以在运营工作台选择提取。', '<form class="form" id="knowledge-form">' +
       '<label class="block"><span>资料名称</span><input type="text" name="name" maxlength="70" required value="' + esc(draft.name) + '"></label>' +
       '<label class="block"><span>适用商品</span><select name="sku">' + systemData.catalog.map(item =>
       '<option value="' + esc(item.sku) + '"' + (draft.sku === item.sku ? ' selected' : '') + '>' +
       esc(item.name + ' · ' + item.sku) + '</option>').join('') + '</select></label>' +
       '<label class="block"><span>来源定位</span><input type="text" name="locator" placeholder="例如第 2 页第 3 行" maxlength="100" required value="' + esc(draft.locator) + '"></label>' +
       '<label class="block"><span>证据原文</span><textarea name="excerpt" rows="4" maxlength="1000" placeholder="Material: Cotton." required>' +
       esc(draft.excerpt) + '</textarea></label><label class="confirm"><input type="checkbox" name="synthetic" required' +
       (draft.synthetic ? ' checked' : '') + '> 确认使用合成演示资料</label><div><button class="primary" type="submit">保存资料</button></div></form>') +
    '</div>';
}

function referenceMarkup() {
  const d = referenceEdit;
  const counts = category => systemData.references.filter(item => item.category === category).length;
  const input = (key, label, max, type = 'text') => '<label class="block"><span>' + label + '</span><input name="' + key +
    '" type="' + type + '" maxlength="' + max + '" required value="' + esc(d[key]) + '"></label>';
  const form = d ? '<form id="reference-form" class="form"><label class="block"><span>分类</span><select name="category"><option>服装</option><option' +
    (d.category === '箱包' ? ' selected' : '') + '>箱包</option></select></label><div class="comparison-pickers">' +
    input('brand', '品牌', 60) + input('type', '商品类型', 24) + '</div>' + input('name', '商品名称', 140) + input('url', '公开商品页', 500, 'url') +
    '<label class="block"><span>借鉴笔记</span><textarea name="note" maxlength="700" rows="3" required>' + esc(d.note) + '</textarea></label>' +
    actions('<button class="primary">保存参考条目</button>', button('取消', 'admin-reference-cancel')) + '</form>' : '';
  const cards = systemData.references.filter(item => item.category === referenceCategory).map(item =>
    '<article class="reference-card"><div class="badges">' + badge(item.type) + badge(item.origin) +
    '</div><h3>' + esc(item.brand + ' · ' + item.name) + '</h3><p>' + esc(item.note) + '</p>' +
    '<div class="reference-card-actions"><a href="' + esc(item.url) + '" target="_blank" rel="noreferrer">查看公开商品页</a>' +
    actions(button('编辑参考', 'admin-reference-edit', { id: item.id }), button('新建示例', 'admin-example-reference', { id: item.id }),
      button('删除参考', 'admin-reference-delete', { id: item.id, style: 'ghost' })) +
    '</div></article>').join('');
  return panel('优质竞品 Listing', '对照公开商品页的内容结构与表达。商品声明需用自家证据。',
    '<div class="reference-toolbar"><div class="actions" role="group" aria-label="竞品分类">' + ['服装', '箱包'].map(category =>
      '<button type="button" class="' + (category === referenceCategory ? 'primary' : 'secondary') + '" data-action="admin-reference-category"' +
      attr('data-id', category) + attr('aria-pressed', category === referenceCategory) + '>' + category + '（' + counts(category) + '）</button>').join('') +
    '</div>' + button('新增参考', 'admin-reference-new') + '</div>' + form +
    (cards ? '<div class="reference-grid">' + cards + '</div>' : '<p class="empty">这个分类还没有参考条目。</p>'));
}

function catalogRecords() {
  const query = catalogQuery.trim().toLowerCase();
  const rows = systemData.catalog.filter(item => (catalogCategory === '全部' || item.category === catalogCategory) &&
    [item.name, item.sku, item.asin, item.variant].some(value => value.toLowerCase().includes(query)));
  return rows.length ? rows.map(item => scanDetails('<span>' + esc(item.name) + '</span>' +
    badge(item.category) + '<code>' + esc(item.sku) + '</code><small>' + esc(item.variant) + '</small>',
    '<dl class="catalog-data">' + [
      ['ASIN 示例', item.asin], ['商品类型', item.type], ['商品材质', item.material], ['尺寸', item.dimensions],
      ['重量', item.weightGrams + ' g'], ['可用库存', item.stock + ' 件'], ['ERP 参考售价', '$' + item.priceUsd.toFixed(2)],
      ['使用场景', item.use], ['使用对象', item.subject], ['商品特点', item.feature],
      ['包装数量', item.pack],
    ].map(([label, value]) => '<div><dt>' + esc(label) + '</dt><dd>' + esc(value) + '</dd></div>').join('') +
    '</dl>', { className: 'catalog-item' })).join('') : '<p class="empty">没有匹配的商品。</p>';
}

function knowledgeRecords() {
  const matches = systemData.knowledge.filter(item =>
    [item.name, item.sku, item.locator, item.kind].some(value => value.toLowerCase().includes(searchTerm.trim().toLowerCase())));
  return matches.length ? [...new Set(matches.map(item => item.kind))].map(kind =>
    '<section class="evidence-group"><h3>' + esc(kind) + '</h3>' + matches.filter(item => item.kind === kind).map(item =>
      scanDetails(esc(item.name) + ' ' + badge(item.sku), '<p class="muted">' +
      esc(item.locator) + '</p><div class="document" lang="en">' + esc(item.excerpt) + '</div>', { className: 'record' })).join('') + '</section>').join('') :
    '<p class="empty">没有匹配的资料。</p>';
}

function openFewShot(example, source, node) {
  node = example?.node ?? node;
  const emptyInput = node === 'proposal' ? { listing: {}, rules: [], checks: [], facts: [], choices: [] } :
    { before: {}, findings: [], ruleIssues: [], proposals: [], facts: [] };
  const emptyOutput = node === 'proposal' ? { ids: [], findings: [] } : { verdict: 'unchanged', reasons: ['本轮没有实质改动。'] };
  const match = (example?.category ?? source?.category ?? '') + '|' + (example?.productType ?? '');
  const option = (value, label, active) => '<option value="' + esc(value) + '"' +
    (value === active ? ' selected' : '') + '>' + esc(label) + '</option>';
  const categories = systemData.catalog.map(item => item.category + '|' + item.type);
  const referenceId = example?.referenceId || source?.id || '';
  const jsonInput = (name, label, value) => '<label class="block"><span>' + label +
    '</span><textarea name="' + name + '" spellcheck="false" rows="7" required>' + esc(JSON.stringify(value, null, 2)) +
    '</textarea></label>';
  nodeDialog.innerHTML = '<section class="node-dialog-body"><header class="panel-header"><div><h2 id="node-dialog-title">' +
    (example ? '编辑' : '新增') + (node === 'proposal' ? '诊断示例' : '复核示例') +
    '</h2><p>仅填写合成输入和正确输出。来源链接用于追溯写法。</p></div>' +
    '<form method="dialog"><button class="ghost" aria-label="关闭示例编辑">关闭</button></form></header>' +
    '<form id="few-shot-form" class="form"><input type="hidden" name="node" value="' + esc(node) + '">' +
    '<input type="hidden" name="exampleId" value="' + esc(example?.id ?? '') + '">' +
    '<label class="block"><span>示例名称</span><input name="name" required maxlength="60" value="' + esc(example?.name ?? '') + '"></label>' +
    '<label class="block"><span>示例类型</span><select name="polarity">' +
    option('positive', '正例 · 演示合适的做法', example?.polarity) + option('counter', '反例 · 演示如何处理错误或风险', example?.polarity) + '</select></label>' +
    '<div class="comparison-pickers"><label class="block"><span>匹配范围</span><select name="match">' +
    option('|', '通用', match) + option('服装|', '服装 · 通用', match) + option('箱包|', '箱包 · 通用', match) +
    [...new Set(categories)].map(value => option(value, value.replace('|', ' · '), match)).join('') + '</select></label>' +
    '<label class="block"><span>竞品参考来源（可选）</span><select name="referenceId">' + option('', '无', referenceId) +
    (referenceId && !systemData.references.some(item => item.id === referenceId) ? option(referenceId, '原来源已移除', referenceId) : '') +
    systemData.references.map(item => option(item.id, item.brand + ' · ' + item.name, referenceId)).join('') + '</select></label></div>' +
    '<div class="comparison-pickers">' + jsonInput('input', '示例输入 JSON', example?.input ?? emptyInput) +
    jsonInput('output', '期望输出 JSON', example?.output ?? emptyOutput) + '</div>' +
    '<label class="confirm"><input type="checkbox" name="enabled"' + (example?.enabled ? ' checked' : '') +
    '> 启用此示例</label><div><button type="submit" class="primary">保存示例</button></div></form>' +
    '<div id="node-result" aria-live="polite"></div></section>';
  nodeDialog.showModal();
}

function ruleForm(id) {
  const { claimTerms, backgroundLimit } = systemData.policy;
  const configurable = ['diagnose', 'outcome'].includes(id);
  const evidence = ['extract', 'evidence-rule'].includes(id);
  const sampleLabels = {
    diagnose: ['含自定义短语的标题', '含内置风险声明的标题'],
    extract: ['同 SKU 材质单', '其他 SKU 材质单'],
    'evidence-rule': ['同 SKU 材质单', '其他 SKU 材质单'],
    preflight: ['已逐字段确认', '尚未取得确认'],
    outcome: ['成功写入，核验匹配', '提交结果未知，保留写锁'],
  };
  const [pass, blocked] = sampleLabels[id];
  return '<form id="rule-lab-form" class="form" data-node="' + id + '">' +
    '<p class="hint">用隔离样本运行工作流的同一规则。可修改输入，带策略的节点可以先试跑再保存。</p>' +
    '<label class="block"><span>样本场景</span><select name="sample"><option value="pass">' + pass +
    '</option><option value="blocked">' + blocked + '</option></select></label>' +
    (id === 'diagnose' ? '<label class="block"><span>试跑标题（留空采用场景默认值）</span><input name="title" maxlength="250"></label>' : '') +
    (evidence ? '<label class="block"><span>供应商原文</span><textarea name="excerpt" rows="3" maxlength="1000">Material: Cotton.</textarea></label>' : '') +
    (id === 'diagnose' ? '<label class="block"><span>自定义风险短语</span><textarea name="claimTerms" rows="2" maxlength="320">' +
      esc(claimTerms.join('\n')) + '</textarea></label>' : '') +
    (id === 'outcome' ? '<label class="block"><span>结果未知的后台查询上限</span><select name="backgroundLimit">' +
      [0, 1, 2].map(i => '<option value="' + i + '"' + (i === backgroundLimit ? ' selected' : '') + '>' + i + ' 次</option>').join('') +
      '</select></label>' : '') +
    actions('<button type="submit" name="action" value="run" class="primary">试运行规则</button>',
      configurable ? '<button type="submit" name="action" value="save" class="secondary">保存策略</button>' : '') +
    '</form><details><summary>服务端运行实现</summary><pre class="tool-code">' + esc(systemData.ruleSources[id]) + '</pre></details>';
}

function openNode(id) {
  const node = systemData.workflow.find(item => item.id === id);
  if (!node) return;
  const config = systemData.config;
  const isModel = node.type === '大模型';
  nodeSession = { node, draft: config[id + 'Prompt'] };
  nodeDialog.innerHTML = '<section class="node-dialog-body"><header class="panel-header"><div><div class="badges">' +
    badge(node.type) + status(node.status) + '</div><h2 id="node-dialog-title">' + esc(node.name) + '</h2><p>' + esc(node.detail) +
    '</p></div><form method="dialog"><button class="ghost" aria-label="关闭节点详情">关闭</button></form></header>' +
    '<dl class="node-io"><div><dt>输入</dt><dd>' + esc(node.input) + '</dd></div><div><dt>输出</dt><dd>' +
    esc(node.output) + '</dd></div></dl>' + (node.observed ? '<p class="hint">最近记录 · ' + esc(node.observed) + '</p>' : '') +
    systemData.tools.filter(tool => tool.node === id).map(tool => {
      const active = systemData.registry.profiles.find(profile => profile.id === systemData.registry.bindings[tool.id]);
      return scanDetails(esc(tool.name) + ' · 当前 ' + esc(active.name + ' v' + active.version),
        actions(button('编辑工具与试跑', 'admin-node-tool', { id: active.id })) +
        callList(systemData.toolCalls.filter(call => call.id === tool.id)));
    }).join('') +
    (isModel ? '<form id="node-form" class="form"><label class="block"><span>提示词 · <b id="node-version">v' +
      config[id + 'PromptVersion'] + '</b></span>' +
    '<textarea name="prompt" required minlength="3" maxlength="2400" rows="7">' + esc(nodeSession.draft) + '</textarea></label>' +
      (id === 'extract' ? '<label class="block"><span>试运行资料</span><select name="sourceId"><option value="">当前商品的材质单</option>' +
        systemData.knowledge.filter(item => item.kind === '供应商材质').map(item =>
          '<option value="' + esc(item.id) + '">' + esc(item.name + ' · ' + item.sku) + '</option>').join('') +
        '</select></label>' : '<div class="comparison-pickers"><label class="block"><span>合成试跑商品</span><select name="sampleSku">' +
        systemData.catalog.map(item => '<option value="' + esc(item.sku) + '"' + (systemData.sku === item.sku ? ' selected' : '') +
          '>' + esc(item.name + ' · ' + item.type) + '</option>').join('') +
        '</select></label><label class="block"><span>示例策略</span><select name="exampleMode"><option value="category">按类目匹配</option>' +
        '<option value="generic">固定通用示例</option><option value="none">不使用示例</option></select></label></div>') +
      '<div class="actions"><button class="primary" name="action" value="save">保存提示词</button>' +
      '<button class="secondary" name="action" value="preview">预览输入</button><button class="secondary" name="action" value="run">试运行</button></div>' +
      '<p class="hint">试运行使用当前模型设置与合成资料，结果不会写入任务或 Listing。本地模拟使用固定规则。</p></form>' :
      node.type === '确定性规则' ? ruleForm(id) : '') +
    '<div id="node-result" aria-live="polite"></div></section>';
  nodeDialog.showModal();
}

async function submitNode(event) {
  const form = event.target;
  const session = nodeSession;
  const input = Object.fromEntries(new FormData(form));
  const action = event.submitter.value;
  const resultBox = nodeDialog.querySelector('#node-result');
  for (const button of form.querySelectorAll('button')) button.disabled = true;
  resultBox.innerHTML = alert('正在处理', '请稍候。');
  try {
    if (action === 'save') {
      systemData.config = await request('/system/prompt', { node: session.node.id, prompt: input.prompt });
      await loadAdmin('system');
      if (nodeSession !== session || !nodeDialog.open) return;
      const version = systemData.config[session.node.id + 'PromptVersion'];
      nodeDialog.querySelector('#node-version').textContent = 'v' + version;
      resultBox.innerHTML = alert('已保存提示词', '版本 v' + version + ' 将用于后续任务。', 'ok');
    } else {
      const { preview, result, sku } = await request('/system/prompt-lab', {
        ...input, node: session.node.id, action, taskId: systemData.taskId,
      });
      if (nodeSession !== session || !nodeDialog.open) return;
      const output = result?.proposals ? '<ul>' + result.proposals.map(item =>
        '<li><strong>' + esc(item.field) + '</strong> ' + listingValue(item.value) + '</li>').join('') + '</ul>' :
        result?.verdict ? '<strong>' + esc(result.mode + ' · ' + result.verdict) + '</strong><ul>' + result.reasons.map(reason => '<li>' + esc(reason) + '</li>').join('') + '</ul>' :
        result ? alert(result.status + ' · ' + result.provider, result.reason +
          (result.quote ? ' 原文：' + result.quote : ''), result.status === '通过' ? 'ok' : 'warn') : '';
      resultBox.innerHTML = '<h3>' + (result ? '试运行结果' : '输入预览') + '</h3><p class="hint">合成样本 ' + esc(sku) +
        (result?.model ? ' · ' + esc(result.model) : '') + '</p>' + output +
        (result?.run ? '<p class="hint">' + esc(['模型调用完成', '规则已接管', '本地规则试跑'][
          ['model', 'fallback', 'local'].indexOf(result.run.status)]) + ' · ' + esc(result.run.durationMs) + ' ms' +
          (result.run.reason ? ' · ' + esc(result.run.reason) : '') + '</p>' : '') +
        (preview.examples ? '<p class="hint">' + (result?.examples ? '本次模型使用 ' : '请求预览匹配 ') +
          (preview.examples.length ? preview.examples.map(item => esc(item.name + ' v' + item.version)).join('、') : '0 条示例') + '。</p>' : '') +
        '<details' + (!result ? ' open' : '') + '><summary>展开有效提示词、输入和输出格式</summary><pre>' +
        esc(JSON.stringify(preview, null, 2)) + '</pre></details>';
    }
  } catch (error) {
    if (nodeSession === session && nodeDialog.open) resultBox.innerHTML = alert('未能完成', error.message, 'danger');
  } finally {
    for (const button of form.querySelectorAll('button')) button.disabled = false;
  }
}

function runOption(run, selected) {
  const passed = run.items.filter(item => item.passed).length;
  const graded = run.items.filter(item => !item.skipped).length;
  return '<option value="' + esc(run.id) + '"' + (run.id === selected ? ' selected' : '') + '>' +
    esc(date(run.at) + ' · ' + passed + '/' + graded + ' · ' + run.id) + '</option>';
}

function evalReport() {
  const runs = evalData.runs;
  const chosen = runs.find(run => run.id === candidateRun);
  const prior = runs.find(run => run.id === baselineRun && run !== chosen);
  if (!chosen) return panel('历史对比', '运行后可查看单条结果，并选择基线比较。', '<p class="empty">还没有评测记录。</p>');
  const settings = chosen.settings;
  const passCount = chosen.items.filter(item => item.passed).length;
  const graded = chosen.items.filter(item => !item.skipped).length;
  const oldResults = new Map(prior?.items.map(item => [item.id, item]));
  const comparable = prior && prior.suiteVersion === chosen.suiteVersion;
  const sameJudge = JSON.stringify(chosen.judge) === JSON.stringify(prior?.judge);
  const baseline = item => comparable && (!item.id.startsWith('J') || sameJudge) ? oldResults.get(item.id) : null;
  const regressions = chosen.items.filter(item => item.passed === false && baseline(item)?.passed).length;
  const recoveries = chosen.items.filter(item => item.passed && baseline(item)?.passed === false).length;
  return panel('历史对比', '逐项比较同一版本的共同用例。缺少对应记录时显示空值。', '<div class="comparison-pickers">' +
    '<label class="block"><span>当前运行</span><select id="run-candidate">' + runs.map(run => runOption(run, candidateRun)).join('') +
    '</select></label><label class="block"><span>历史基线</span><select id="run-baseline"><option value="">无对比基线</option>' +
    runs.filter(run => run !== chosen).map(run => runOption(run, baselineRun)).join('') + '</select></label></div>' +
    '<p class="hint">当前 ' + esc(settings.model) + ' · 提示词 v' + settings.promptVersion + ' · 用例集 ' + esc(chosen.suiteVersion) +
    (prior ? '。基线 ' + esc(prior.settings.model) + ' · 提示词 v' + prior.settings.promptVersion + '。' : '') + '</p>' +
    (prior && !comparable ? alert('用例集版本不同', '本页保留当前结果，需用同一版本重跑后对比。', 'warn') : '') +
    (comparable && !sameJudge ? alert('评审配置不同', '独立评审结果需使用同一模型与评审标准进行比较。', 'warn') : '') +
    '<p class="hint">评审模型 ' + esc(chosen.judge?.provider === 'relay' ? chosen.judge.model + ' · ' + chosen.judge.rubric : '未启用或旧记录') + '</p>' +
    tally([['当前通过', passCount + '/' + graded, 'ok'], ['跳过', chosen.items.length - graded],
      ['回归失败', comparable ? regressions : '—', 'danger'], ['由失败转通过', comparable ? recoveries : '—']]) +
    '<div class="table-scroll"><table><thead><tr><th scope="col">用例</th><th scope="col">基线</th><th scope="col">当前运行</th></tr></thead><tbody>' +
    chosen.items.map(item => {
      const earlier = baseline(item);
      const verdict = row => row.skipped ? badge('已跳过') : badge(row.passed ? '通过' : '失败', row.passed ? 'ok' : 'danger');
      return '<tr><th scope="row"><span>' + esc(item.name) + '</span><code>' + esc(item.id) + '</code></th><td>' +
        (earlier ? verdict(earlier) + (prior.human?.[item.id] ? ' ' + badge('人工 ' + prior.human[item.id].score + '/5') : '') : '—') +
        '</td><td>' + verdict(item) + (chosen.human?.[item.id] ? ' ' + badge('人工 ' + chosen.human[item.id].score + '/5') : '') +
        scanDetails(esc(item.engine + ' · ' + item.duration + ' ms'), '<p>' + esc(item.detail) +
        '</p>' + (item.proposal ? '<ul>' + item.proposal.map(line => '<li>' + esc(line) + '</li>').join('') + '</ul>' : '')) + '</td></tr>';
    }).join('') + '</tbody></table></div>');
}

function evalMarkup() {
  const trail = '<nav class="eval-trail" aria-label="评测流程">' + evalSteps.map(([id, label], index) =>
    '<button type="button" data-action="admin-eval-step" data-id="' + id + '"' + (evalStep === id ? ' aria-current="step"' : '') +
    '><small>' + (index + 1) + '</small>' + label + '</button>').join('') + '</nav>';
  const content = { cases: evalCaseManagement, run: evalRunMarkup, sample: evalSampleMarkup, compare: evalReport,
    'improvement-prompt': evalImprovementPrompt }[evalStep]();
  return '<div class="eval-workbench"><header class="eval-heading"><h1>Evals 评测</h1><span>' +
    esc(evalData.suiteVersion) + ' · ' + evalData.cases.length + ' 个用例</span></header>' + trail + content + '</div>';
}

function evalRunMarkup() {
  return panel('选择并运行', evalData.suiteVersion + ' · ' + evalData.cases.length + ' 项 · 当前主模型 ' +
      evalData.config.model + ' · 提示词 v' + evalData.config.promptVersion + ' · 独立评审 ' +
      (evalData.judge.provider === 'relay' ? evalData.judge.model : '未启用'),
    actions(button('全选', 'admin-all', { style: 'ghost' }),
      button('仅证据用例', 'admin-model-cases', { style: 'ghost' }),
      button('仅独立评审', 'admin-judge-cases', { style: 'ghost' }),
      button('运行所选用例', 'admin-run', { style: 'primary', disabled: !selectedCases.size }),
      '<span class="hint" id="eval-selected-count" aria-live="polite">' + evalSelectionText() + '</span>') +
    '<div class="eval-cases">' +
      evalData.cases.map(item => '<label class="eval-case"><input type="checkbox" data-eval-case="' + esc(item.id) + '"' +
        (selectedCases.has(item.id) ? ' checked' : '') + '><span>' + esc(item.name) + '<small>' + esc(item.id + ' · ' +
        item.group) + '</small></span></label>').join('') + '</div>');
}

const evalSelectionText = () => '已选 ' + selectedCases.size + ' / ' + evalData.cases.length;

function evalCaseContent(item) {
  return '<dl class="eval-example"><div><dt>输入</dt><dd>' + esc(item.input || '此轮未保存输入。') +
    (item.sourceSku ? '<small>' + esc('资料 SKU ' + item.sourceSku + ' → 待核对 ' + item.targetSku) + '</small>' : '') +
    '</dd></div><div><dt>期望</dt><dd>' + esc(item.expected || '此轮未保存期望结果。') + '</dd></div></dl>';
}

function evalCaseManagement() {
  const d = customDraft;
  const selectSku = (name, label, value) => '<label class="block"><span>' + label + '</span><select name="' + name + '">' + workspace.catalog.map(p =>
    '<option value="' + esc(p.sku) + '"' + (value === p.sku ? ' selected' : '') + '>' + esc(p.sku) + '</option>').join('') + '</select></label>';
  const form = d ? '<form id="eval-case-form" class="form"><label class="block"><span>用例名称</span><input name="name" maxlength="100" required value="' + esc(d.name) + '"></label>' +
    '<label class="block"><span>合成证据原文</span><textarea name="excerpt" maxlength="1000" rows="3" required>' + esc(d.excerpt) + '</textarea></label>' +
    '<div class="comparison-pickers">' + selectSku('sku', '资料 SKU', d.sku) + selectSku('target', '待核对 SKU', d.target) + '</div>' +
    '<label class="block"><span>期望</span><select name="expected"><option>通过</option><option' + (d.expected === '已拦截' ? ' selected' : '') + '>已拦截</option></select></label>' +
    actions('<button class="primary">保存用例</button>', button('取消', 'admin-case-cancel')) + '</form>' : '';
  const groups = [...new Set(evalData.cases.map(item => item.group))];
  const cases = evalData.cases.filter(item => !evalCaseGroup || item.group === evalCaseGroup);
  return '<section aria-label="维护用例">' + '<div class="eval-toolbar">' +
    '<label class="eval-filter"><span>用例类型</span><select id="eval-case-group"><option value="">全部类型</option>' + groups.map(group =>
      '<option' + (group === evalCaseGroup ? ' selected' : '') + '>' + esc(group) + '</option>').join('') + '</select></label>' +
    '<span class="hint">' + cases.length + ' 个用例</span>' +
    actions(button('新增证据用例', 'admin-case-new', { style: 'primary' }), button('前往运行', 'admin-eval-step', { id: 'run' })) +
    '</div>' + (form ? '<section class="panel eval-case-editor"><h2>' + (d.id ? '编辑证据用例' : '新增证据用例') + '</h2>' + form + '</section>' : '') +
    '<div class="eval-card-grid">' + cases.map(item => {
      const editable = item.group === '自定义证据用例';
      return '<article class="eval-card"><div class="eval-card-meta"><code>' + esc(item.id) + '</code>' +
        badge(item.group, editable ? 'ok' : '') + '</div><h2>' + esc(item.name) + '</h2>' + evalCaseContent(item) +
        '<div class="eval-card-actions">' +
        (editable ? button('编辑', 'admin-case-edit', { id: item.id }) + button('删除', 'admin-case-delete', { id: item.id, style: 'ghost' }) :
          item.sourceSku ? button('复制并编辑', 'admin-case-copy', { id: item.id }) : '<span class="hint">内置用例 · 只读</span>') +
        button('只选此用例', 'admin-case-select', { id: item.id, style: 'ghost' }) + '</div></article>';
    }).join('') + '</div></section>';
}

function evalRunPicker() {
  return '<label class="block run-picker"><span>评测记录</span><select id="run-candidate">' + evalData.runs.map(run => runOption(run, candidateRun)).join('') + '</select></label>';
}

function evalSampleMarkup() {
  const run = evalData.runs.find(item => item.id === candidateRun);
  if (!run) return panel('人工抽查', '完成一次运行后可抽查。', button('前往运行', 'admin-eval-step', { id: 'run' }));
  const priority = item => item.passed === false ? 0 : item.skipped ? 2 : 1;
  const samples = run.items.filter(item => evalSampleFilter === 'all' ||
    (evalSampleFilter === 'pending' && !item.skipped && !run.human?.[item.id]) ||
    (evalSampleFilter === 'failed' && item.passed === false)).sort((a, b) => priority(a) - priority(b));
  const passed = run.items.filter(item => item.passed).length;
  const failed = run.items.filter(item => item.passed === false).length;
  const skipped = run.items.filter(item => item.skipped).length;
  const reviewed = run.items.filter(item => !item.skipped && run.human?.[item.id]).length;
  return '<section aria-label="人工抽查"><div class="eval-toolbar eval-review-toolbar">' + evalRunPicker() +
    '<label class="eval-filter"><span>筛选结果</span><select id="eval-sample-filter">' +
    [['all', '全部结果'], ['pending', '待抽查'], ['failed', '仅失败']].map(([value, label]) =>
      '<option value="' + value + '"' + (value === evalSampleFilter ? ' selected' : '') + '>' + label + '</option>').join('') +
    '</select></label></div>' +
    '<dl class="eval-review-summary">' + [['自动通过', passed, 'ok'], ['自动失败', failed, 'danger'], ['已跳过', skipped],
      ['人工已评', reviewed + ' / ' + (run.items.length - skipped)]].map(([label, total, color]) =>
      '<div' + (color ? ' data-tone="' + color + '"' : '') + '><dt>' + label + '</dt><dd>' + total + '</dd></div>').join('') +
    '</dl>' + evalSuggestMarkup(run) + '<p class="eval-rating-guide hint">1 分 · 严重错误　 3 分 · 需要修改　 5 分 · 符合预期</p>' +
    '<div class="eval-review-table"><table><thead><tr><th scope="col">用例与期望</th><th scope="col">自动结果</th><th scope="col">人工抽查评分</th></tr></thead><tbody>' +
    (samples.length ? samples.map(item => {
    const mark = run.human?.[item.id];
    const fallback = !item.id.startsWith('C') ? evalData.cases.find(entry => entry.id === item.id) : null;
    const sample = item.expected ? item : fallback || item;
    return '<tr><th scope="row"><code>' + esc(item.id) + '</code><strong>' + esc(item.name) + '</strong>' + evalCaseContent(sample) +
      '</th><td data-label="自动结果">' + badge(item.skipped ? '跳过' : item.passed ? '通过' : '失败', item.skipped ? '' : item.passed ? 'ok' : 'danger') +
      '<small>' + esc(item.engine + ' · ' + item.duration + ' ms') + '</small><p>' + esc(item.detail) + '</p>' +
      (item.proposal?.length ? '<ul>' + item.proposal.map(line => '<li>' + esc(line) + '</li>').join('') + '</ul>' : '') +
      (item.evidence?.length ? '<ul class="eval-review-evidence">' + item.evidence.map(row =>
        '<li>' + esc(row.id + ' · ' + row.excerpt) + '</li>').join('') + '</ul>' : '') + '</td>' +
      '<td data-label="人工抽查评分">' + (item.skipped && !mark ? '<span class="hint">跳过的用例暂无结果可评分</span>' :
        '<form class="manual-eval-form" data-case="' + esc(item.id) + '"><div><select name="score" required aria-label="' + esc(item.id) +
        ' 人工评分"><option value="">待评分</option>' + [1, 2, 3, 4, 5].map(score =>
          '<option value="' + score + '"' + (mark?.score === score ? ' selected' : '') + '>' + score + ' / 5</option>').join('') +
        '</select><button class="secondary" aria-label="' + esc(item.id) + ' 保存人工评分">保存</button></div>' +
        '<input name="note" maxlength="500" aria-label="' + esc(item.id) + ' 抽查备注" placeholder="备注（选填）" value="' + esc(mark?.note ?? '') + '">' +
        (mark ? '<small class="eval-saved">已保存 ' + mark.score + ' / 5</small>' : '') + '</form>') + '</td></tr>';
  }).join('') : '<tr><td colspan="3" class="empty">没有符合条件的评测结果。</td></tr>') + '</tbody></table></div></section>';
}

function evalSuggestMarkup(run) {
  const advice = run.improvements;
  return '<div class="eval-advice">' + panel('本轮改进建议', advice?.mode + (advice?.version ? ' · 提示词 v' + advice.version : ''),
    '<ul>' + (advice?.items ?? []).map(item => '<li>' + esc(item) + '</li>').join('') + '</ul>' +
    (evalData.judge.provider === 'relay' ? actions(button('用独立模型生成建议', 'admin-eval-improve')) : '')) + '</div>';
}

function evalImprovementPrompt() {
  const prompt = evalData.improvementPrompt;
  return panel('改进建议Prompt', '版本 v' + prompt.version + ' · 供独立评审模型生成本轮建议时使用。', '<form id="eval-prompt-form" class="form">' +
    '<label class="block"><span>提示词</span><textarea name="prompt" rows="18" required minlength="3" maxlength="2400">' +
    esc(prompt.text) + '</textarea></label><div><button type="submit" class="primary">保存新版本</button></div></form>' +
    (prompt.history.length ? '<details><summary>历史版本</summary>' + prompt.history.map(item =>
      '<article class="issue"><strong>v' + item.version + '</strong><p class="prompt-copy">' + esc(item.prompt) + '</p></article>').join('') + '</details>' : ''));
}

function adminMarkup(page) {
  if (page === 'evals') return evalData ? evalMarkup() : panel('Evals 评测', '页面暂未加载。', button('重新加载', 'admin-refresh'));
  if (!systemData) return panel('系统后台', '页面暂未加载。', button('重新加载', 'admin-refresh'));
  const bar = '<nav class="system-tabs" aria-label="系统后台视图">' + tabs.map(([key, label]) =>
    '<button type="button" data-action="admin-tab" data-id="' + key + '"' + (adminTab === key ? ' aria-current="page"' : '') +
    '>' + label + '</button>').join('') + '</nav>';
  const output = { workflow: workflowMarkup, tools: toolsMarkup, amazon: amazonMarkup, policy: policyMarkup, model: modelMarkup, prompt: promptMarkup, knowledge: knowledgeMarkup }[adminTab]();
  return '<section class="system-shell">' + heading('系统后台', '') + bar +
    '<div class="system-content">' + output + '</div></section>';
}

function handleAdmin(action, id) {
  if (action === 'admin-node-tool') {
    nodeDialog.close();
    adminTab = 'tools';
    editUrl();
    handleAdmin('admin-tool-edit', id);
    return;
  }
  if (['admin-example-edit', 'admin-example-new', 'admin-example-reference'].includes(action)) {
    const source = action === 'admin-example-reference' ? systemData.references.find(item => item.id === id) : null;
    openFewShot(action === 'admin-example-edit' ? systemData.examples.find(item => item.id === id) : null, source,
      action === 'admin-example-new' ? id : 'proposal');
    return;
  }
  if (action === 'admin-stage') {
    workflowStage = id;
    editUrl(true);
    render();
    document.querySelector('.run-stage[aria-pressed=true]')?.focus();
    return;
  }
  if (['admin-reference-category', 'admin-reference-new', 'admin-reference-edit', 'admin-reference-cancel'].includes(action)) {
    if (action === 'admin-reference-category') {
      referenceCategory = id;
      editUrl(true);
    }
    referenceEdit = action === 'admin-reference-new' ? { category: referenceCategory } :
      action === 'admin-reference-edit' ? systemData.references.find(item => item.id === id) : null;
    displayNotice();
    render();
    document.querySelector(referenceEdit ? '#reference-form input' : '[data-action="admin-reference-category"][data-id="' + CSS.escape(referenceCategory) + '"]')?.focus();
    return;
  }
  if (action === 'admin-eval-step' || ['admin-case-new', 'admin-case-edit', 'admin-case-copy', 'admin-case-cancel', 'admin-case-select'].includes(action)) {
    if (action === 'admin-eval-step' || action === 'admin-case-select') {
      evalStep = action === 'admin-eval-step' ? id : 'run';
      if (action === 'admin-case-select') selectedCases = new Set([id]);
    } else if (action === 'admin-case-copy') {
      const item = evalData.cases.find(entry => entry.id === id);
      customDraft = { name: (item.name + '（自定义）').slice(0, 100), excerpt: item.input, sku: item.sourceSku,
        target: item.targetSku, expected: item.expectedStatus };
    } else {
      customDraft = action === 'admin-case-cancel' ? null : action === 'admin-case-edit' ? evalData.custom.find(item => item.id === id) : {};
    }
    displayNotice();
    render();
    document.querySelector(evalStep === 'cases' && customDraft ? '#eval-case-form input' : '.eval-trail [aria-current]')?.focus();
    return;
  }
  if (['admin-tool-new', 'admin-tool-edit', 'admin-tool-cancel'].includes(action)) {
    if (toolTrial?.draft) toolTrial = null;
    toolEditor = action === 'admin-tool-new' ? { kind: 'read', name: '', description: '', behavior: 'standard', enabled: true } :
      action === 'admin-tool-edit' ? { ...systemData.registry.profiles.find(tool => tool.id === id) } : null;
    displayNotice();
    render();
    document.querySelector(toolEditor ? '#tool-form input[name="name"]' : '[data-action="admin-tool-new"]')?.focus();
    return;
  }
  if (action === 'admin-model-role') {
    modelRole = id;
    configDraft = null;
    displayNotice();
    render();
    document.querySelector('[data-action=admin-model-role][aria-pressed=true]')?.focus();
    return;
  }
  if (action === 'admin-node') {
    openNode(id);
    return;
  }
  if (action === 'admin-directory') {
    directoryTab = id;
    editUrl(true);
    render();
    document.querySelector('[data-action=admin-directory][data-id="' + CSS.escape(id) + '"]')?.focus();
    return;
  }
  if (action === 'admin-tab') {
    adminTab = id;
    editUrl();
    displayNotice();
    render();
    document.querySelector('[data-action="admin-tab"][data-id="' + CSS.escape(id) + '"]')?.focus();
    return;
  }
  if (['admin-all', 'admin-model-cases', 'admin-judge-cases'].includes(action)) {
    selectedCases = new Set(evalData.cases.filter(item => action === 'admin-all' || item.group ===
      (action === 'admin-judge-cases' ? '独立模型评审' : '证据提取')).map(item => item.id));
    render();
    document.querySelector('[data-action="' + action + '"]')?.focus();
    return;
  }
  transact(async () => {
    if (action.startsWith('admin-tool-')) {
      const operation = action.replace('admin-tool-', '');
      const tool = systemData.registry.profiles.find(item => item.id === id);
      const result = await request('/system/tools', { action: operation, id, kind: tool.kind, revision: tool.version });
      if (result.registry) systemData.registry = result.registry;
      if (result.trial) {
        toolTrial = result.trial;
        const succeeded = ['完成', 'ACCEPTED'].includes(toolTrial.status);
        toolToast = { id, text: '运行结果 · ' + (labels[toolTrial.status] ?? toolTrial.status), tone: succeeded ? 'ok' : 'warn' };
        clearTimeout(toolToastTimer);
        toolToastTimer = setTimeout(() => { toolToast = null; document.querySelector('.tool-toast')?.remove(); }, 1150);
      } else displayNotice('已更新工具管理。', 'ok');
    } else if (action === 'admin-prompt-restore') {
      const [node, version] = id.split(':');
      await request('/system/prompt', { node, restore: Number(version) });
      await loadAdmin('system');
      displayNotice('已恢复为新的提示词版本。', 'ok');
    } else if (action === 'admin-refresh') {
      workspace = await request('/workspace');
      await loadAdmin(surface);
    } else if (action === 'admin-test') {
      const result = await request('/system/connection', { role: modelRole });
      displayNotice(result.provider + ' · ' + result.status + '。' + result.reason, result.status === '通过' ? 'ok' : 'danger');
    } else if (action === 'admin-amazon-probe' || action === 'admin-amazon-write') {
      const probe = action === 'admin-amazon-probe';
      systemData.amazon = await request('/system/amazon', { action: probe ? 'probe' : 'write-policy', paused: !systemData.amazon.writePaused });
      if (task) task = await request('/tasks/' + task.id);
      displayNotice(probe ? '接口测试已完成。' : systemData.amazon.writePaused ? '已暂停写入。' : '已恢复写入。', 'ok');
    } else if (action === 'admin-reference-delete') {
      systemData.references = await request('/system/references', { action: 'delete', id });
      referenceEdit = null;
      displayNotice('已从参考库移除。', 'ok');
    } else if (action === 'admin-case-delete') {
      await request('/evals/cases', { action: 'delete', id });
      customDraft = null;
      await loadAdmin('evals');
      displayNotice('已从当前用例集移除，已运行记录仍保留。', 'ok');
    } else if (action === 'admin-eval-improve') {
      await request('/evals/feedback', { action: 'improve', runId: candidateRun });
      await loadAdmin('evals');
    } else if (action === 'admin-run') {
      const run = await request('/evals/run', { ids: [...selectedCases] });
      baselineRun = evalData.runs[0]?.id || '';
      candidateRun = run.id;
      evalStep = 'sample';
      evalSampleFilter = 'all';
      await loadAdmin('evals');
      const graded = run.items.filter(item => !item.skipped);
      displayNotice('已保存运行 ' + run.id + ' · ' + graded.filter(item => item.passed).length + '/' + graded.length + ' 通过 · ' +
        (run.items.length - graded.length) + ' 跳过。', graded.length && graded.every(item => item.passed) ? 'ok' : 'warn');
    }
  });
}

document.addEventListener('input', event => {
  const form = event.target.form;
  if (form?.id === 'model-form' && event.target.name !== 'apiKey') {
    configDraft = Object.fromEntries(['provider', 'baseUrl', 'model'].map(name => [name, form.elements[name].value]));
  }
  if (form?.id === 'knowledge-form') {
    const values = Object.fromEntries(new FormData(form));
    knowledgeDraft = { ...values, synthetic: values.synthetic === 'on' };
  }
  if (event.target.id === 'knowledge-search') {
    searchTerm = event.target.value;
    document.querySelector('#knowledge-records').innerHTML = knowledgeRecords();
  } else if (event.target.id === 'catalog-query') {
    catalogQuery = event.target.value;
    document.querySelector('#catalog-records').innerHTML = catalogRecords();
  }
});

document.addEventListener('change', async event => {
  const element = event.target;
  if (element.form?.id === 'tool-form' && element.name === 'kind') {
    const values = new FormData(element.form);
    Object.assign(toolEditor, { kind: element.value, name: values.get('name'), description: values.get('description'),
      enabled: values.has('enabled'), behavior: 'standard' });
    render();
    document.querySelector('#tool-form select[name="kind"]')?.focus();
  } else if (element.id === 'catalog-category') {
    catalogCategory = element.value;
    document.querySelector('#catalog-records').innerHTML = catalogRecords();
  } else if (element.id === 'inspect-task') {
    inspectedTask = element.value;
    workflowStage = '';
    await transact(async () => {
      await loadAdmin('system');
      editUrl(true);
    });
    document.querySelector('#inspect-task')?.focus();
  } else if (element.id === 'eval-case-group' || element.id === 'eval-sample-filter') {
    if (element.id === 'eval-case-group') evalCaseGroup = element.value;
    else evalSampleFilter = element.value;
    render();
    document.getElementById(element.id)?.focus();
  } else if (element.id === 'run-baseline' || element.id === 'run-candidate') {
    if (element.id === 'run-baseline') baselineRun = element.value;
    else {
      candidateRun = element.value;
      if (baselineRun === candidateRun) baselineRun = '';
    }
    render();
    document.getElementById(element.id)?.focus();
  } else if (element.dataset.evalCase) {
    if (element.checked) selectedCases.add(element.dataset.evalCase);
    else selectedCases.delete(element.dataset.evalCase);
    document.querySelector('[data-action="admin-run"]').disabled = !selectedCases.size;
    document.querySelector('#eval-selected-count').textContent = evalSelectionText();
  }
});

document.addEventListener('submit', event => {
  if (event.target.id === 'few-shot-form') {
    event.preventDefault();
    const form = event.target;
    const data = Object.fromEntries(new FormData(form));
    const result = nodeDialog.querySelector('#node-result');
    const save = form.querySelector('button[type=submit]');
    save.disabled = true;
    (async () => {
      try {
        const [category, productType] = data.match.split('|');
        systemData.examples = await request('/system/few-shots', { ...data, id: data.exampleId, category, productType, enabled: data.enabled === 'on',
          input: JSON.parse(data.input), output: JSON.parse(data.output) });
        nodeDialog.close();
        render();
        displayNotice('示例已保存，后续请求使用新版本。', 'ok');
      } catch (error) {
        result.innerHTML = alert('未能保存示例', error instanceof SyntaxError ? '请输入有效的 JSON。' : error.message, 'danger');
      } finally { save.disabled = false; }
    })();
    return;
  }
  if (event.target.id === 'reference-form') {
    event.preventDefault();
    const data = Object.fromEntries(new FormData(event.target));
    transact(async () => {
      systemData.references = await request('/system/references', { ...data, action: 'save', id: referenceEdit.id });
      referenceCategory = data.category;
      editUrl(true);
      referenceEdit = null;
      displayNotice('已保存参考条目。', 'ok');
    });
    return;
  }
  if (event.target.id === 'eval-case-form' || event.target.matches('.manual-eval-form')) {
    event.preventDefault();
    const data = Object.fromEntries(new FormData(event.target));
    const caseId = event.target.dataset.case;
    if (busy) return;
    let saved = false;
    transact(async () => {
      if (caseId) await request('/evals/feedback', { ...data, action: 'mark', runId: candidateRun, caseId, score: Number(data.score) });
      else {
        await request('/evals/cases', { ...data, action: 'save', id: customDraft.id });
        customDraft = null;
        evalCaseGroup = '自定义证据用例';
      }
      await loadAdmin('evals');
      saved = true;
      displayNotice(caseId ? '已保存人工抽查。' : '已保存用例，生成了新的用例集版本。', 'ok');
    }).then(() => {
      if (surface !== 'evals') return;
      if (!caseId) {
        if (saved) document.querySelector('#eval-case-group')?.focus();
        return;
      }
      const form = document.querySelector('.manual-eval-form[data-case="' + CSS.escape(caseId) + '"]');
      if (!saved && form) {
        form.elements.score.value = data.score;
        form.elements.note.value = data.note;
      }
      (form?.elements.score || document.querySelector('.manual-eval-form select') || document.querySelector('#eval-sample-filter'))?.focus();
    });
    return;
  }
  if (event.target.id === 'node-form') {
    event.preventDefault();
    submitNode(event);
    return;
  }
  if (event.target.id === 'rule-lab-form') {
    event.preventDefault();
    const form = event.target;
    const values = new FormData(form);
    const data = { node: form.dataset.node, sample: values.get('sample'), title: values.get('title') ?? '',
      excerpt: values.get('excerpt') ?? '', claimTerms: values.get('claimTerms') ?? systemData.policy.claimTerms.join('\n'),
      backgroundLimit: Number(values.get('backgroundLimit') ?? systemData.policy.backgroundLimit) };
    const output = nodeDialog.querySelector('#node-result');
    const save = event.submitter?.value === 'save';
    for (const button of form.querySelectorAll('button')) button.disabled = true;
    output.textContent = save ? '正在保存策略…' : '正在试运行…';
    request(save ? '/system/policy' : '/system/rule-lab', data).then(result => {
      if (save) systemData.policy = result;
      output.innerHTML = save ? alert('策略已保存', '后续诊断或核验将采用这份配置。', 'ok') : labOutput(result);
    }).catch(error => { output.innerHTML = alert('处理失败', error.message, 'danger'); }).finally(() => {
      for (const button of form.querySelectorAll('button')) button.disabled = false;
    });
    return;
  }
  if (!['model-form', 'knowledge-form', 'tool-form', 'policy-form', 'eval-prompt-form'].includes(event.target.id)) return;
  event.preventDefault();
  const form = Object.fromEntries(new FormData(event.target));
  if (event.target.id === 'eval-prompt-form') {
    transact(async () => {
      await request('/system/prompt', { node: 'eval', prompt: form.prompt });
      await loadAdmin('evals');
      displayNotice('已保存改进建议提示词。', 'ok');
    }).then(() => document.querySelector('#eval-prompt-form button')?.focus());
  } else if (event.target.id === 'policy-form') {
    transact(async () => {
      systemData.policy = await request('/system/policy', { claimTerms: form.claimTerms, backgroundLimit: Number(form.backgroundLimit) });
      if (task) task = await request('/tasks/' + task.id);
      displayNotice('已保存运行策略。', 'ok');
    }).then(() => document.querySelector('#save-policy')?.focus({ preventScroll: true }));
  } else if (event.target.id === 'tool-form') {
    Object.assign(toolEditor, { ...form, enabled: form.enabled === 'on' });
    const draft = event.submitter?.value === 'test-draft';
    transact(async () => {
      const result = await request('/system/tools', { ...toolEditor, action: draft ? 'test-draft' : 'save', revision: toolEditor.version });
      if (draft) toolTrial = { ...result.trial, draft: true };
      else {
        systemData.registry = result.registry;
        toolEditor = null;
        if (toolTrial?.draft) toolTrial = null;
        displayNotice('工具已保存。流程只执行当前绑定的工具。', 'ok');
      }
    });
  } else if (event.target.id === 'model-form') {
    const { apiKey, ...settings } = form;
    const role = modelRole;
    configDraft = settings;
    event.target.elements.apiKey.value = '';
    transact(async () => {
      systemData[role === 'judge' ? 'judge' : 'config'] = await request('/system/config', { ...settings, apiKey, role });
      configDraft = null;
      displayNotice('已保存模型设置。', 'ok');
    });
  } else {
    knowledgeDraft = { ...form, synthetic: form.synthetic === 'on' };
    transact(async () => {
      const saved = await request('/system/knowledge', knowledgeDraft);
      systemData.knowledge.push(saved);
      knowledgeDraft = null;
      searchTerm = saved.name;
      displayNotice('已保存 ' + saved.name + '。可在待补证任务里选择该资料。', 'ok');
    });
  }
});

nodeDialog.addEventListener('close', () => {
  const id = nodeSession?.node.id;
  nodeSession = null;
  render();
  if (id) document.querySelector('[data-action=admin-node][data-id="' + CSS.escape(id) + '"]')?.focus();
});
