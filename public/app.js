const view = document.querySelector('#view');
const navigation = document.querySelector('#navigation');
const content = document.querySelector('#content');
const feedback = document.querySelector('#feedback');
const labels = {
  READING: '正在读取', IDENTITY_REQUIRED: '待绑定 SKU', READ_FAILED: '读取失败',
  AUTH_REQUIRED: '待重新授权', PERMISSION_DENIED: '权限不足', NEED_INFO: '待补资料',
  REVIEW: '待人工确认', VERIFYING: '待核验', SUBMIT_UNKNOWN: '提交结果未知',
  COMPLETED: '已完成', PARTIAL_SUCCESS: '部分通过', RESULT: '已核验 · 有遗留',
  PREPARED: '待发送', ACCEPTED: '模拟已受理', PROCESSING: '模拟处理中',
  THROTTLED: '限流等待', RECONCILED: '已取得核验结果', NOT_EXECUTED: '未执行',
  READY_TO_CONTINUE: '必修问题已核验 · 可继续提交',
  REJECTED: '明确拒绝', OBSERVED_MATCH: '观察到匹配 · 请求未决',
  VERIFIED_MATCH: '核验匹配', VERIFIED_DIFFERENT: '核验不一致',
  VERIFIED_REWRITTEN: '模拟平台改写', PENDING_VERIFY: '等待核验',
};
const steps = ['诊断结果', '事实与证据', '建议与确认', '执行与核验'];
const ruleLabels = {
  REQUIRED: '必填缺失', CONDITION_UNKNOWN: '条件待确认', CONDITIONAL_REQUIRED: '条件必填',
  ENUM: '枚举不符', FORMAT: '格式检查', TITLE_LENGTH: '标题过长', TITLE_REPEAT: '标题重复用词',
  BULLET_POLICY: '平台限制声明', UNSUPPORTED_CLAIM: '缺少依据', QUALITY: '可优化',
};
const dateFormat = new Intl.DateTimeFormat('zh-CN', {
  month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit',
});
let workspace;
let task;
let step = null;
let busy = false;
let surface = 'seller';
let showLogs = false;
let focusReviewField = '';
let activeIssue = '';
let verificationOffline = false;
let draft = { objective: 'improve', identifierType: 'sku', scenario: 'content', preset: 'content', analysisMode: 'compare',
  scope: ['item_name', 'bullet_point'], resetScenario: true };
let bulletDraft = null;
let bulletPreviewTimer;
const omittedRecommendations = new Map();

const esc = value => String(value ?? '').replace(/[&<>"']/g, c =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const date = value => value ? dateFormat.format(new Date(value)) : '—';
const attr = (name, value) => ' ' + name + '="' + esc(value) + '"';
const button = (text, action, options = {}) => '<button type="button" class="' +
  (options.style || 'secondary') + '"' + attr('data-action', action) +
  (options.id ? attr('data-id', options.id) : '') + (options.disabled ? ' disabled' : '') + '>' + esc(text) + '</button>';
const tone = state => ['COMPLETED', 'VERIFIED_MATCH'].includes(state) ? 'ok' :
  ['REJECTED', 'VERIFIED_DIFFERENT', 'READ_FAILED', 'PERMISSION_DENIED'].includes(state) ? 'danger' :
  ['NEED_INFO', 'SUBMIT_UNKNOWN', 'THROTTLED', 'OBSERVED_MATCH', 'PARTIAL_SUCCESS', 'VERIFIED_REWRITTEN'].includes(state) ? 'warn' : '';
const badge = (label, kind = '') => '<span class="badge ' + kind + '">' + esc(label) + '</span>';
const status = code => badge(labels[code] || code, tone(code));
const alert = (title, text, kind = '') => '<div class="alert ' + kind + '"><strong>' + esc(title) +
  '</strong><p>' + esc(text) + '</p></div>';
const panel = (heading, description, body) => '<section class="panel"><div class="panel-header"><div><h2>' +
  esc(heading) + '</h2>' + (description ? '<p>' + esc(description) + '</p>' : '') + '</div></div>' + body + '</section>';
const actions = (...children) => '<div class="actions">' + children.join('') + '</div>';
const wideReading = matchMedia('(min-width: 1000px)');
const scanDetails = (title, body, { className = '', open = false } = {}) =>
  '<details' + (open ? '' : ' data-wide-details') + (className ? attr('class', className) : '') + (open || wideReading.matches ? ' open' : '') +
  '><summary>' + title + '</summary>' + body + '</details>';
wideReading.addEventListener('change', ({ matches }) => {
  for (const section of document.querySelectorAll('[data-wide-details]')) {
    if (matches || !section.contains(document.activeElement)) section.open = matches;
  }
});
const heading = (title, description, context = '', state = '') => '<header class="page-heading"><div>' +
  (context ? '<div class="page-context">' + esc(context) + '</div>' : '') +
  '<h1 tabindex="-1">' + esc(title) + '</h1><p>' + esc(description) + '</p></div>' +
  (state ? status(state) : '') + '</header>';
const listingValue = value => Array.isArray(value) ? '<ul>' + value.map(item => '<li>' + esc(item) + '</li>').join('') + '</ul>' :
  esc(value ?? '未填写');
const values = pairs => '<div class="value-grid ' + (pairs.length === 3 ? 'three' : '') + '">' +
  pairs.map(([name, value]) => '<div><small>' + esc(name) + '</small><div lang="en">' + listingValue(value) +
    '</div></div>').join('') + '</div>';
const trace = () => '<details><summary>查看任务日志（' + task.audit.length + '）</summary><ul class="trace">' +
  task.audit.map(entry => '<li><time datetime="' + esc(entry.at) + '">' + date(entry.at) + '</time>' +
    esc(entry.message) + '</li>').join('') + '</ul></details>';
const context = () => task.product.sku + ' / ' + task.product.store + ' / ' + task.product.type;
const editable = () => !task.operation && !['AUTH_REQUIRED', 'PERMISSION_DENIED'].includes(task.state);
const operationFinished = () => ['RECONCILED', 'REJECTED', 'NOT_EXECUTED'].includes(task.operation?.state);

async function request(path, body) {
  const response = await fetch('/api' + path, body === undefined ? undefined : {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
  const data = await response.json();
  if (!response.ok) throw Error(data.error || '请求未能完成。');
  return data;
}

function editUrl(replace = false) {
  const url = new URL(location.href);
  const search = task ? new URLSearchParams({ task: task.id, step: String(step) }) : new URLSearchParams();
  if (task && activeIssue && step === 0) search.set('issue', activeIssue);
  if (surface !== 'seller') search.set('surface', surface);
  if (surface === 'system' && adminTab !== 'workflow') search.set('settings', adminTab);
  if (surface === 'system' && adminTab === 'knowledge') {
    if (directoryTab !== 'products') search.set('directory', directoryTab);
    if (directoryTab === 'references' && referenceCategory !== '服装') search.set('category', referenceCategory);
  }
  if (surface === 'system' && inspectedTask) search.set('inspect', inspectedTask);
  if (surface === 'system' && adminTab === 'workflow' && workflowStage) search.set('stage', workflowStage);
  url.search = search;
  history[replace ? 'replaceState' : 'pushState']({}, '', url);
}

function defaultStep(current) {
  return current.operation ? 3 : 0;
}

function displayNotice(message = '', type = '') {
  feedback.innerHTML = message ? '<div class="alert ' + type + '">' + esc(message) + '</div>' : '';
}

function navigationMarkup() {
  const stepButton = (i, label) => '<button type="button" class="nav-button" data-action="step" data-id="' + i + '"' +
    (step === i && task ? ' aria-current="step"' : '') +
    (!task || (i > 0 && (!task.bound || task.objective === 'diagnose')) ? ' disabled' : '') + '>' + esc(label) + '</button>';
  return '<button type="button" class="nav-button new-task" data-action="new">＋ 创建任务</button>' +
    '<div class="nav-heading">当前流程</div>' + stepButton(0, '1 · 诊断与采纳') + stepButton(3, '2 · 执行与核验') +
    (task?.bound && task.objective === 'improve' ? scanDetails('证据与编辑', stepButton(1, steps[1]) + stepButton(2, steps[2]),
      { className: 'optional-steps', open: [1, 2].includes(step) }) : '') +
    '<div class="nav-rule"></div><button type="button" class="nav-button log-button" data-action="logs" aria-expanded="' +
    showLogs + '">任务日志</button>';
}

function logMarkup() {
  if (!workspace.tasks.length) return panel('任务记录', '', '<p class="empty">创建后，任务会保存在这里。</p>');
  return [['action', '待我处理'], ['waiting', '等待核验'], ['done', '已完成']].map(([key, title]) => {
    const rows = workspace.tasks.filter(item => item.queue === key);
    return rows.length ? panel(title + '（' + rows.length + '）', '', '<div class="log-list">' +
      rows.map(item => '<div class="log-row"><span><strong>' + esc(workspace.scenarios[item.scenario]) +
        '</strong><small>' + esc(item.sku || '待绑定') + ' · ' + date(item.createdAt) + ' · ' + esc(item.id.slice(0, 8)) + '</small></span>' +
        status(item.state) + button(item.next, 'task', { id: item.id, style: key === 'action' ? 'secondary' : 'ghost' }) + '</div>').join('') +
      '</div>') : '';
  }).join('');
}

function selectedProduct() {
  return workspace.catalog.find(item => item.sku === draft.selectedSku) ?? workspace.product;
}

function caseCard() {
  const p = selectedProduct();
  return '<aside class="preview-case" aria-label="当前 ERP 商品"><div class="case-copy">' +
    '<h2>' + esc(p.name) + '</h2><p>' + esc([p.variant, p.sku, p.type].join(' · ')) + '</p><div class="metadata">' +
    [[p.fitNote ? '成衣平量' : '规格', p.dimensions], ['特点', p.feature]].map(([key, value]) =>
      '<div><span>' + esc(key) + '</span><span class="case-value">' + esc(value) + '</span></div>').join('') + '</div></div></aside>';
}

function presetMarkup() {
  const selected = workspace.scenarioPresets.find(item => item.id === draft.preset);
  const featured = { content: '日常优化', missing: '证据边界', unknown: '写入安全' };
  return panel('演示场景', '', ['日常优化', '规则检查', '异常恢复'].map(group =>
    '<div class="preset-group"><h3>' + group + '</h3><div class="preset-options">' + workspace.scenarioPresets.filter(item => item.group === group).map(item =>
      '<button type="button" class="preset"' + attr('data-feature', featured[item.id] || '') + attr('data-action', 'preset') + attr('data-id', item.id) +
      attr('aria-pressed', draft.preset === item.id) + attr('title', item.detail) + '>' +
      (featured[item.id] ? '<small aria-hidden="true">' + esc(featured[item.id]) + '</small>' : '') + esc(item.label) + '</button>').join('') + '</div></div>').join('') +
    (selected ? '<p class="preset-description hint">' + esc(selected.detail) + '</p>' : ''));
}

function createMarkup() {
  const references = workspace.competitorCatalog.filter(item => item.type === selectedProduct().type);
  return '<div class="create-grid">' + heading('诊断 Listing', '诊断自家商品，或对照同类竞品找出改进机会。') + caseCard() +
    panel('任务设置', workspace.publicDemo ? '公开演示使用合成商品，任务随本次会话临时保留。' : '', '<form id="task-form" class="form">' +
    '<fieldset><legend>分析方式</legend><div class="choices">' +
    [['own', '诊断自有 Listing'], ['compare', '分析竞品并对比']].map(([id, label]) => '<label class="option"><input type="radio" name="analysisMode" value="' +
      id + '"' + ((draft.analysisMode ?? 'own') === id ? ' checked' : '') + '>' + label + '</label>').join('') + '</div></fieldset>' +
    '<fieldset><legend>任务目标</legend><div class="choices">' +
    [['improve', '诊断并补全指定字段'], ['diagnose', '仅诊断']].map(([id, label]) => '<label class="option"><input type="radio" name="objective" value="' +
      id + '"' + (draft.objective === id ? ' checked' : '') + '>' + label + '</label>').join('') + '</div></fieldset>' +
    '<label class="block"><span>选择 ERP 商品</span><select name="selectedSku">' + ['服装', '箱包'].map(category =>
      '<optgroup label="' + category + '">' + workspace.catalog.filter(item => item.category === category).map(item =>
        '<option value="' + esc(item.sku) + '"' + (selectedProduct().sku === item.sku ? ' selected' : '') + '>' +
        esc(item.name + ' · ' + item.variant + ' · ' + item.sku) + '</option>').join('') + '</optgroup>').join('') + '</select></label>' +
    '<div class="id-grid"><label class="block"><span>标识类型</span><select name="identifierType"><option value="sku">Seller SKU</option>' +
    '<option value="asin"' + (draft.identifierType === 'asin' ? ' selected' : '') + '>ASIN</option></select></label>' +
    '<label class="block"><span>商品标识</span><input name="identifier" type="text" required maxlength="80" value="' +
    esc(draft.identifier ?? selectedProduct()[draft.identifierType]) + '"></label></div>' +
    (draft.analysisMode === 'compare' ? '<label class="block"><span>同类竞品</span><select name="competitorAsin" required>' +
      references.map(item => '<option value="' + esc(item.asin) + '">' + esc(item.title + ' · ' + item.asin) + '</option>').join('') +
      '</select></label>' : '') +
    '<fieldset id="scope-fields"' + (draft.objective === 'diagnose' ? ' hidden disabled' : '') + '><legend>本轮可修改字段</legend><div class="checks">' +
    Object.entries(workspace.fields).map(([id, label]) => '<label><input type="checkbox" name="scope" value="' + id + '"' +
      (!draft.scope || draft.scope.includes(id) ? ' checked' : '') + '>' + esc(label) + '</label>').join('') + '</div>' +
    (draft.analysisMode === 'compare' ? '<p class="hint">竞品对比覆盖标题和五点。材质只按自家商品证据核对。</p>' : '') + '</fieldset>' +
    scanDetails('高级场景设置', '<select name="scenario" aria-label="选择演示路径">' + Object.entries(workspace.scenarios).map(([key, label]) =>
      '<option value="' + key + '"' + (draft.scenario === key ? ' selected' : '') + '>' + esc(label) + '</option>').join('') +
    '</select>', { className: 'scenario-settings', open: !draft.preset && !['normal', 'content'].includes(draft.scenario) }) +
    '<label class="confirm task-snapshot"><input type="checkbox" name="resetScenario"' + (draft.resetScenario ? ' checked' : '') +
    '> 从案例起始快照开始（取消后读取当前 Listing）</label>' +
    '<div class="actions task-form-footer"><button class="primary" type="submit">' + (draft.analysisMode === 'compare' ? '读取并对标诊断' : '读取 Listing 并诊断') + '</button>' +
      button('重置模拟商品', 'reset', { style: 'ghost' }) + '</div>' +
    '</form>') + '<div class="create-scenarios">' + presetMarkup() + '</div></div>';
}

function severity(issue) {
  if (issue.rule === 'QUALITY') return 2;
  if (issue.rule === 'UNSUPPORTED_CLAIM') return 1;
  return 0;
}

function issueCounts(issues) {
  return [0, 1, 2].map(level => issues.filter(issue => severity(issue) === level).length);
}

function tally(items) {
  return '<div class="tallies">' + items.map(([label, count, kind]) =>
    '<div class="tally ' + (kind ?? '') + '"><strong>' + esc(count) + '</strong><span>' + esc(label) + '</span></div>').join('') + '</div>';
}

const scoreSources = {
  title: ['Amazon 标题规范', 'https://sellercentral.amazon.com/seller-forums/discussions/t/2f40628c-eb97-4b24-b983-cb1e331e06dc'],
  bullets: ['Amazon 五点指南', 'https://sellercentral.amazon.com/help/hub/reference/external/GX5L8BF8GLMML6CX?language=en_us'],
  schema: ['Amazon 类目属性规范', 'https://developer-docs.amazon/sp-api/docs/product-type-definitions-api'],
};
const scoreSource = ([name, url]) => '<a href="' + esc(url) + '" target="_blank" rel="noopener noreferrer">' + esc(name) + '</a>';

function scoreChanges(before, after, selection) {
  const changes = after.rows.flatMap((row, i) => row.checks.filter((check, j) => check.passed !== before.rows[i].checks[j].passed));
  if (!changes.length) return '<p class="hint score-delta">这次选择没有改变通过项。</p>';
  return '<div class="score-delta">' + changes.map(check => {
    const issue = selection && task.issueProgress.find(item => item.field === check.field &&
      !['RESOLVED', 'CLEAR', 'KEPT'].includes(item.state));
    const facts = check.factIds.map(id => task.facts.find(fact => fact.id === id && fact.confirmed)).filter(Boolean);
    const source = scoreSources[check.rule];
    const body = facts.map(fact => '<p><strong>' + esc(fact.name) + '</strong> · <span lang="en">' + esc(fact.value) +
      '</span><br><small>' + esc(task.evidence[fact.evidenceId]?.locator ?? fact.evidenceId) + '</small></p>').join('') +
      (source ? '<p>' + scoreSource(source) + '</p>' : '') +
      (issue ? '<p><a href="#issue-' + esc(issue.id) + '">查看此字段的原文与建议</a></p>' : '');
    const state = check.passed ? '新增通过' : '需要再核对';
    const title = '<span class="' + (check.passed ? 'delta-pass' : 'delta-warn') + '">' + state + '</span>' + esc(check.name);
    return body ? '<details><summary>' + title + '</summary><div>' + body + '</div></details>' : '<p>' + title + '</p>';
  }).join('') + '</div>';
}

function scoreMarkup(after, label, compareTo, current = false) {
  const before = current ? task.scores?.listing : task.scores?.before;
  if (!before) return '';
  const checklist = result => '<ul class="score-checklist">' + result.checks.map(check =>
    '<li>' + (check.passed ? '通过 · ' : '待改 · ') + esc(check.name) + '</li>').join('') + '</ul>';
  const breakdown = current ? '<details class="score-breakdown"><summary>查看全部检查明细</summary><table class="content-checks">' +
    '<thead><tr><th scope="col">评分维度</th><th scope="col">原 Listing</th>' + (after ? '<th scope="col">采纳后 · 预估</th>' : '') +
    '</tr></thead><tbody>' + before.rows.map((row, index) => '<tr><th scope="row">' + esc(row.label) +
    '</th><td>' + checklist(row) + '</td>' + (after ? '<td>' + checklist(after.rows[index]) + '</td>' : '') + '</tr>').join('') +
    '</tbody></table></details>' : '';
  return panel(after ? '优化前后评分' : 'Listing 诊断评分', '', '<table class="content-checks"><thead><tr>' +
    '<th scope="col">评分维度</th><th scope="col">' + (current ? '原 Listing' : '任务初始快照') +
    '</th>' + (after ? '<th scope="col">' + esc(label) + '</th>' : '') + '</tr></thead><tbody>' +
    '<tr class="content-score-total"><th scope="row">通过项数</th><td><strong>' + esc(before.total) +
    '</strong> / ' + esc(before.max) + '</td>' + (after ? '<td><strong>' + esc(after.total) + '</strong> / ' + esc(after.max) + '</td>' : '') + '</tr>' +
    (after && !current ? '<tr><td colspan="3">' + scoreChanges(before, after, false) + '</td></tr>' : '') +
    before.rows.map((row, i) => {
      const cells = after ? [row, after.rows[i]] : [row];
      return '<tr><th scope="row">' + esc(row.label) + '</th>' + cells.map((result, column) => {
        const gap = current && column === 0 && result.points < result.max;
        return '<td><strong' + (gap ? ' class="score-gap"' : '') + '>' +
          esc(result.points) + ' / ' + esc(result.max) + '</strong>' + (current ? '' : checklist(result)) + '</td>';
      }).join('') + '</tr>';
    }).join('') + '</tbody></table>' + breakdown +
    (compareTo ? '<p class="hint">' + esc(compareTo) + '</p>' : '') +
    '<p class="hint">每项通过计 1。评分覆盖标题、五点和类目属性。</p>' +
    '<p class="hint">' + Object.values(scoreSources).map(scoreSource).join(' · ') + '</p>');
}

function selectionScore(showChanges = false) {
  const fields = editable() ? selectedRecommendations() : [];
  const after = fields.length ? task.scores?.selections?.[[...fields].sort().join(',')] : null;
  if (showChanges) return after ? panel('预计改进', '', scoreChanges(task.scores.listing, after, true)) : '';
  return scoreMarkup(after, '采纳所选后 · 预估', after ? '按所选 ' + fields.length + ' 个字段计算，待补资料的建议暂未计入。' :
    editable() && task.proposals.length ? '勾选建议可查看改后预估分。' : '', true);
}

function bulletEditor(proposal) {
  bulletDraft = readBulletDraft();
  const ownDraft = Boolean(bulletDraft);
  const stale = ownDraft && bulletDraft.base !== proposal.value.join('\n');
  const before = Array.isArray(proposal.before) ? proposal.before : [];
  const suggested = task.bulletOriginal ?? proposal.value;
  const draftLines = ownDraft ? bulletDraft.value.split('\n') : proposal.value;
  const count = Math.min(5, Math.max(before.length, suggested.length, draftLines.length));
  return '<div class="bullet-editor"><form class="form" id="bullet-form"><div class="bullet-editor-head"><h3>逐条审改五点</h3>' +
    button('从原稿开始，只改想改的条目', 'bullet-original', { style: 'ghost' }) + '</div>' +
    '<div class="bullet-rows">' + Array.from({ length: count }, (_, i) => '<section class="bullet-row"><h4>第 ' + (i + 1) + ' 条 <span data-bullet-status></span></h4>' +
      values([['原句', before[i] ?? '原文无此条'], ['建议', suggested[i] ?? '暂无建议']]) +
      '<div class="actions">' + (before[i] ? button('保留原句', 'bullet-choice', { id: 'before:' + i, style: 'ghost' }) : '') +
      (suggested[i] ? button('使用建议', 'bullet-choice', { id: 'suggested:' + i, style: 'ghost' }) : '') + '</div>' +
      '<label class="block"><span>第 ' + (i + 1) + ' 条改稿</span><textarea name="line" rows="2" maxlength="280">' +
      esc(draftLines[i] ?? '') + '</textarea></label></section>').join('') + '</div>' +
    (ownDraft ? '<p class="hint">' + (stale ? '已恢复本地草稿。期间建议已更新，请核对新旧内容后再应用。' : '草稿已保存在此浏览器，尚未用于提交。') + '</p>' : '') +
    '<div id="bullet-feedback" role="status" class="hint"></div>' +
    scanDetails('可用的有据卖点', '<ul>' + task.bulletOptions.map(option => '<li lang="en">' +
    esc(option.value) + ' <code>' + esc(option.factId) + '</code></li>').join('') + '</ul>') +
    actions('<button class="secondary" type="submit" data-bullet-save disabled>' + (stale ? '在最新建议上校验并保存' : '校验并保存改稿') + '</button>',
      '<button type="submit" name="restore" value="yes" class="ghost">恢复 AI 建议</button>',
      ownDraft ? button('放弃本地草稿', 'discard-draft', { style: 'ghost' }) : '') + '</form></div>';
}

function openIssues() {
  return task.issueProgress.filter(issue => !['RESOLVED', 'CLEAR', 'KEPT', 'PENDING'].includes(issue.state))
    .sort((a, b) => severity(a) - severity(b) || Number(b.field === 'bullet_point') - Number(a.field === 'bullet_point'));
}

function priorityIssue() {
  return openIssues()[0];
}

function priorityMarkup() {
  const issues = openIssues();
  const counts = issueCounts(issues);
  return '<section class="panel priority-issue"><div class="priority-header"><h2>问题概览</h2><strong>' +
    issues.length + ' 项待处理 · ' + new Set(issues.map(issue => issue.field)).size + ' 个字段</strong></div>' +
    '<div class="diagnosis-totals">' + ['必须修复', '缺少依据', '可选优化'].map((label, index) =>
      '<span class="badge ' + ['danger', 'warn', ''][index] + '">' + counts[index] + ' ' + label + '</span>').join('') + '</div>' +
    '<ul class="diagnosis-items">' + issues.map((issue, index) => {
      const proposal = task.proposals.find(item => item.field === issue.field);
      const name = issue.field === 'bullet_point' && proposal ? '逐条审改五点' : '处理' + issue.label;
      const canEdit = (!task.operation || operationFinished()) && Object.hasOwn(task.fields, issue.field);
      return '<li><div><strong>' + esc(issue.label) + '</strong> ' + (index === 0 ? badge('建议先处理') : '') +
        '<p>' + esc(issue.text) + '</p></div>' + (canEdit ? button(name, 'focus-issue', { id: issue.id, style: index === 0 ? 'primary' : 'secondary' }) :
          '<a href="#issue-' + esc(issue.id) + '">查看详情</a>') + '</li>';
    }).join('') + '</ul>' + (!issues.length ? '<p class="hint">当前没有待处理的问题。</p>' : '') + '</section>';
}
function benchmarkMarkup() {
  const report = task.benchmark;
  if (!report) return '';
  return panel('竞品对标', report.asin + ' · ' + report.title,
    '<p class="hint">对比标题和五点的写法。商品材质由同 SKU 资料核对，竞品材质、图片、A+ 和关键词未纳入对比。</p>' +
    '<div class="benchmark-list">' + report.opportunities.map(item => {
      const fact = item.supported && task.facts.find(f => f.id === item.factId);
      const issue = referenceIssue(item.field);
      const canUse = fact && !item.covered && editable() && (issue || task.proposals.some(p => p.field === item.field));
      return '<article class="benchmark-card"><div class="line"><strong>' + esc(item.label) + '</strong>' +
        badge(fact ? item.covered ? '当前已覆盖' : '有自家依据' : '缺少依据 · 不可采纳', fact ? 'ok' : 'warn') + '</div>' +
        values([['竞品页面原文', item.observed], ['自家可用表达', fact ? item.own : '自家无相应独立证据']]) +
        '<div class="benchmark-actions">' + (fact ? scanDetails('自家证据', evidenceCard(fact)) :
          '<p class="hint">保留为对标观察。确认自家资料后再写入商品声明。</p>') +
        (canUse ? button(task.scope.includes(item.field) ? item.field === 'bullet_point' ? '用于五点改稿' : '审阅标题建议' :
          '加入' + task.fields[item.field] + '修改范围', 'reference-edit', { id: item.factId }) : '') +
        '</div></article>';
    }).join('') + '</div>');
}

function referenceIssue(field) {
  return task.issueProgress.find(issue => issue.field === field && !['RESOLVED', 'CLEAR', 'PENDING'].includes(issue.state));
}

function diagMarkup() {
  if (!task.bound) return heading('核对商品标识', '当前输入未匹配给定的合成 Seller SKU。', '', task.state) +
    panel('更正标识', '可以输入演示商品的对应标识。', '<form class="form" id="bind-form"><label class="block"><span>' +
      (task.identifierType === 'sku' ? 'Seller SKU' : 'ASIN') + '</span><input type="text" name="identifier" required value="' +
      esc(task.identifier) + '"></label><div><button class="primary">重新绑定并读取</button></div></form>');
  if (['READ_FAILED', 'AUTH_REQUIRED', 'PERMISSION_DENIED'].includes(task.state)) {
    return heading('读取暂时中断', '已保留任务资料和恢复位置。', context(), task.state) +
      panel('恢复读取', task.audit[0]?.message, button('重试读取', 'reread'));
  }
  const scope = task.objective === 'diagnose' ? '仅诊断' : task.scope.map(field => task.fields[field]).join('、');
  return heading('Listing 诊断结果', '查看需要处理的字段，再确认本轮改动。', context(), task.state) +
    recommendationControls() +
    '<div class="diagnostic-overview"><div class="diagnostic-summary">' + priorityMarkup() +
    '<div id="selection-changes" aria-live="polite">' + selectionScore(true) + '</div></div><div id="selection-score" aria-live="polite">' + selectionScore() + '</div></div>' +
    (task.benchmark ? '<div class="diagnostic-jumps"><a href="#diagnostic-issues">查看自家问题</a><a href="#diagnostic-benchmark">查看竞品对标</a></div>' : '') +
    '<div id="diagnostic-issues" class="diagnostic-issues">' +
    (!task.issueProgress.length && !task.proposals.length ? panel('当前未发现问题', '根据这次读取的 Listing 和已启用规则检查。', '') : '') +
    ['必须修复', '缺少依据', '可选优化'].map((label, level) => {
      const count = task.issueProgress.filter(issue => severity(issue) === level).length;
      const extra = level === 2 && !task.operation ? task.proposals.filter(p => !task.issueProgress.some(issue => issue.field === p.field &&
        !['RESOLVED', 'CLEAR', 'KEPT'].includes(issue.state))).map(p => '<div class="issue">' + proposalMarkup(p, true) +
        recommendationCheckbox(p.field) + '</div>').join('') : '';
      return count || extra ? panel(label, level === 1 ? 'Listing 已写了这些说法，但目前的自家资料无法证明。可以移除或补资料。' : '',
        (count ? issueBoard(false, level) : '') + extra) : '';
    }).join('') + '</div>' +
    (task.benchmark ? '<div id="diagnostic-benchmark">' + benchmarkMarkup() + '</div>' : '') +
    ((task.editorialFindings ?? []).length ? panel('文案诊断补充', task.model, '<ul>' + task.editorialFindings.map(item =>
      '<li><strong>' + esc(task.fields[item.field]) + '</strong> · ' + esc(item.reason) + '。' + esc(item.action) + '</li>').join('') + '</ul>') : '') +
    '<div class="scan-grid">' + scanDetails('读取信息与类目规则', '<p>读取时间 ' + date(task.readAt) + '</p><div class="metadata"><div><span>任务范围</span><strong>' +
      esc(scope) + '</strong></div></div>' +
      (task.schema.conditional ? '<p>需要电池时，必须说明是否包含电池。两个字段在 Demo 中的枚举为 true / false。</p>' : '') +
      '<a href="' + esc(task.product.schemaSource) + '" target="_blank" rel="noreferrer">Amazon 商品类型规则说明</a>', { className: 'panel' }) +
    scanDetails('Listing 原文', Object.entries(task.fields).map(([id, label]) =>
      '<div class="issue"><strong>' + esc(label) + '</strong><div lang="en">' + listingValue(task.listing[id]) + '</div></div>').join(''), { className: 'panel' }) + '</div>' +
    actions(task.objective === 'diagnose' ? button('复制问题清单', 'copy') :
      button('查看全部商品证据', 'step', { id: '1' }), button('返回创建任务', 'new', { style: 'ghost' }));
}

function selectedRecommendations() {
  return task.proposals.filter(p => !omittedRecommendations.get(task.id)?.has(p.field)).map(p => p.field);
}

function recommendationControls() {
  const fallback = task.modelRun?.status === 'fallback' ?
    alert('模型调用未完成，已切换到规则建议', task.modelRun.reason, 'warn') : '';
  if (!editable() || !task.proposals.length) return fallback;
  const fields = selectedRecommendations();
  return fallback + '<div class="adopt-bar"><div><strong id="adopt-count">已选 ' + fields.length + ' 项建议</strong>' +
    '<p class="hint">采纳表示确认所选改动。检查通过后，由你发起模拟提交。' +
    (task.modelRun?.status === 'model' ? ' · ' + esc(task.model) : '') + '</p></div>' +
    button('采纳所选并检查', 'adopt', { style: 'primary', disabled: !canAdopt(fields) }) + '</div>';
}

function canAdopt(fields = selectedRecommendations()) {
  return fields.length > 0 && !(fields.includes('bullet_point') && readBulletDraft()) && !(task.locked && !task.lockOwned);
}

function recommendationCheckbox(field) {
  return '<label class="confirm"><input type="checkbox" data-recommend' + attr('value', field) +
    (selectedRecommendations().includes(field) ? ' checked' : '') + '> 采纳' + esc(task.fields[field]) + '</label>';
}

const problemLabels = { OPEN: '待处理', PENDING: '待核验', RESOLVED: '已解决', CLEAR: '当前快照已无此问题',
  KEPT: '保留原值', NEEDS_EVIDENCE: '待补证', REVIEW: '需重审', CONFIRMED: '已确认 · 待提交', PROPOSED: '待确认', NOT_SENT: '未发送' };

function issueBoard(result = false, level = null) {
  const issues = task.issueProgress.filter(issue => level === null || severity(issue) === level).sort((a, b) => Number(['RESOLVED', 'CLEAR', 'KEPT'].includes(a.state)) -
    Number(['RESOLVED', 'CLEAR', 'KEPT'].includes(b.state)) || severity(a) - severity(b));
  if (!issues.length) return '<p class="empty">当前快照未发现演示规则中的问题。</p>';
  return '<div class="issue-list">' + issues.map(issue => {
    const active = !result && activeIssue === issue.id;
    const priority = severity(issue);
    const canChange = !task.operation || operationFinished();
    const done = ['RESOLVED', 'CLEAR', 'KEPT'].includes(issue.state);
    const supported = Object.hasOwn(task.fields, issue.field);
    const proposal = !result && task.proposals.find(p => p.field === issue.field);
    const recommendation = !task.operation && proposal && !done && task.issueProgress.find(item => item.field === issue.field &&
      !['RESOLVED', 'CLEAR', 'KEPT'].includes(item.state))?.id === issue.id;
    const move = issue.state === 'PENDING' ? button('打开核验', 'step', { id: '3' }) :
      (canChange && supported && !['RESOLVED', 'CLEAR'].includes(issue.state) ? button(active ? '收起处理' :
        issue.choice ? '继续处理' : issue.field === 'material' && issue.state === 'NEEDS_EVIDENCE' ? '补供应商面料单' : recommendation ? '查看证据或编辑' :
          issue.state === 'REVIEW' ? '回到问题重审' : '处理' + issue.label, result ? 'show-issue' : 'open-issue',
      { id: issue.id, style: priority === 0 && !active ? 'primary' : 'secondary' }) : '');
    const explanation = issue.rule === 'REQUIRED' ? issue.field === 'material' ?
      '该类目要求填写商品材质。核对供应商面料单并补齐后，才能继续提交其他修改。' :
      '该类目要求填写「' + issue.label + '」。补齐后才能继续提交其他修改。' : issue.text;
    return '<article class="issue problem-card' + (active ? ' problem-active' : '') + '"' +
      (result ? '' : attr('id', 'issue-' + issue.id)) + '><div class="issue-action"><div><div class="badges">' +
      '<strong>' + esc(issue.label) + '</strong>' +
      (result ? badge(['必须修复', '缺少依据', '可选优化'][priority], ['danger', 'warn', ''][priority]) : '') +
      badge(problemLabels[issue.state], done ? 'ok' : issue.state === 'OPEN' ? '' : 'warn') + '</div><p>' +
      esc(done ? issue.text : explanation) + '</p>' +
      (issue.choice ? '<p class="hint">处理备注 · ' + esc(issue.choice.reason) + '</p>' : '') +
      (result && issue.row?.reason ? '<p class="hint">' + esc(issue.row.reason) + '</p>' : '') +
      (!supported && !done ? '<p class="hint">该属性请到店铺后台核对，当前 Demo 列出问题供复核。</p>' : '') + '</div>' + move + '</div>' +
      (recommendation && !active ? '<div class="inline-recommendation">' + values([['当前值', proposal.before], ['建议改为', proposal.value]]) +
        proposalEvidence(proposal) + '</div>' : '') +
      (recommendation ? recommendationCheckbox(issue.field) : '') +
      (active && canChange && supported && !['RESOLVED', 'CLEAR'].includes(issue.state) ? issueEditor(issue) : '') + '</article>';
  }).join('') + '</div>';
}

function issueEditor(issue) {
  const proposal = task.proposals.find(p => p.field === issue.field);
  const material = task.facts.find(fact => fact.id === 'F-04');
  const needMaterial = issue.field === 'material' && !material.confirmed;
  const controls = issue.choice ? '<p class="hint">已暂停这个字段的建议。继续处理后可重新校验。</p>' +
    button('恢复此问题', 'resume-issue', { id: issue.id }) : (needMaterial ? materialControls(material) : '') +
    (proposal && !issue.choice ? proposalMarkup(proposal, true) : '') +
    (!issue.choice && !needMaterial && (!proposal || issue.state === 'REVIEW') ?
      actions(button('生成' + issue.label + '建议', 'generate-field', { id: issue.field, style: 'primary' })) : '') +
    (!issue.choice && !proposal && !needMaterial ? '<p class="hint">建议会使用当前 SKU 已确认的商品资料。</p>' : '') +
    decisionForm(issue);
  return '<div class="problem-editor" tabindex="-1">' + (!proposal ? '<p class="hint">当前值</p><div lang="en">' + listingValue(task.listing[issue.field]) + '</div>' : '') +
    controls + (Object.keys(task.confirmations).length ?
      actions(button('查看确认并预检', 'step', { id: '2', style: 'primary' })) : '') + '</div>';
}

function decisionForm(issue) {
  if (issue.choice) return '';
  return '<details><summary>暂缓处理或保留原值</summary><form id="decision-form" class="form"' + attr('data-issue', issue.id) + '>' +
    '<label class="block"><span>处理原因</span><input name="reason" required maxlength="180" placeholder="例如等待供应商提供材质单"></label>' +
    actions('<button type="submit" name="decision" value="defer" class="secondary">暂缓并待补证</button>', issue.rule === 'QUALITY' ?
      '<button type="submit" name="decision" value="keep" class="ghost">保留原值</button>' : '') + '</form></details>';
}

function evidenceCard(fact) {
  const doc = task.evidence[fact.evidenceId];
  return doc ? '<div class="document"><strong>' + esc(doc.name) + '</strong><p>' + esc(doc.locator) +
    ' · ' + esc(fact.evidenceId) + '</p><blockquote lang="en">' + esc(doc.excerpt) + '</blockquote></div>' : '';
}

function materialControls(fact) {
  if (!fact.available) return actions(button('补充合成材质单', 'unlock-evidence', { style: 'primary' }));
  return '<form class="form extract-form" id="evidence-form"><label class="block"><span>证据资料</span><select name="source">' +
    task.sources.map(source => '<option value="' + esc(source.id) + '"' + (task.extraction?.sourceId === source.id ? ' selected' : '') + '>' +
      esc(source.name + ' · ' + source.sku) + '</option>').join('') + '</select></label>' +
    (task.extraction ? alert(task.extraction.status + ' · ' + task.extraction.provider, task.extraction.reason,
      task.extraction.status === '通过' ? 'ok' : 'warn') : '') +
    (!task.needsExtraction && !fact.confirmed ? evidenceCard(fact) + '<p><strong>待确认材质</strong> ' + esc(fact.value) + '</p>' : '') +
    actions('<button class="secondary" type="submit">提取材质证据</button>', task.needsExtraction ? '' :
      button(fact.confirmed ? '撤销材质确认' : '确认材质事实', 'fact', { id: fact.confirmed ? 'no' : 'yes', style: fact.confirmed ? 'ghost' : 'primary' })) + '</form>';
}

function factsMarkup() {
  const material = task.facts.find(fact => fact.id === 'F-04');
  const factList = [material, ...task.facts.filter(fact => fact !== material)].map(fact => '<article class="fact"><div class="line"><h3>' + esc(fact.name) +
    ' <code>' + esc(fact.id) + '</code></h3>' + (fact.confirmed ? badge('已确认', 'ok') : badge(fact.available ? '待确认' : '缺少资料', 'warn')) +
    '</div><p class="value">' + (!fact.available ? '待补充供应商材质单' :
      fact === material && task.needsExtraction ? '请从资料提取候选值' : esc(fact.value)) +
    '</p>' + (fact.available && !(fact === material && task.needsExtraction) ?
      scanDetails('证据原文', evidenceCard(fact) +
      (fact.quote ? '<p><strong>校验通过的引文</strong> ' + esc(fact.quote) + '</p>' : ''), { open: !fact.confirmed }) : '') +
    (fact === material && editable() ? materialControls(fact) : '') + '</article>').join('');
  return heading('商品事实与证据', '核对证据后，才能将材质、尺寸等声明用于补全。', context(), task.state) +
    (!material.confirmed ?
      alert('请核对商品材质', '先提取原文并确认适用 SKU。其他已确认事实仍可用于有依据的替代建议。', 'warn') : '') +
    panel('商品事实', task.facts.filter(fact => fact.confirmed).length + ' 条已确认，商品资料均为合成。', '<div class="fact-list">' + factList + '</div>') +
    actions(button('生成补全建议', 'generate', { style: 'primary', disabled: !editable() }),
      button('返回诊断结果', 'step', { id: '0', style: 'ghost' }));
}

function proposalMarkup(p, inline = false) {
  const description = { item_name: '补清商品类型与规格，方便买家辨认。', material: '用已确认的供应商资料补齐商品材质。',
    bullet_point: /waterproof/i.test(p.before?.join?.(' ') ?? '') ? '移除缺少证据的防水声明，保留可核对的商品信息。' : '突出有证据的规格、特点与用途。' };
  return '<article class="' + (inline ? 'issue inline-proposal' : 'panel') + '"><div class="panel-header"><div><h2 tabindex="-1"' +
    attr('data-review-field', p.field) + '>' + esc(task.fields[p.field]) + '</h2><p>' + esc(description[p.field]) + '</p></div>' +
    '<div class="badges">' + badge(task.confirmations[p.field] ? '已人工确认' : '待人工确认', task.confirmations[p.field] ? 'ok' : '') + '</div></div>' +
    (p.field === 'bullet_point' && editable() ? bulletEditor(p) : values([['当前 Listing', p.before], ['补全建议', p.value]])) +
    (p.field === 'item_name' && editable() && task.titleOptions?.length > 1 ?
      '<label class="block"><span>标题表达</span><select id="title-choice">' + task.titleOptions.map(option =>
        '<option' + attr('value', option.id) + (option.id === p.id ? ' selected' : '') + '>' + esc(option.value) +
        '</option>').join('') + '</select></label>' : '') +
    proposalEvidence(p) +
    '<label class="confirm"><input type="checkbox"' + attr('data-confirm', p.field) +
    (task.confirmations[p.field] ? ' checked' : '') + (!editable() ? ' disabled' : '') + '> 确认此字段改动</label></article>';
}

function proposalEvidence(proposal) {
  const sources = new Map();
  for (const id of proposal.factIds) {
    const fact = task.facts.find(item => item.id === id);
    if (fact) sources.set(fact.evidenceId, [...(sources.get(fact.evidenceId) ?? []), fact]);
  }
  return scanDetails(proposal.factIds.length + ' 条已确认事实', '<div class="proposal-evidence-grid">' +
    [...sources.values()].map(facts => '<div><strong>' + esc(facts.map(fact => fact.name).join('、')) + '</strong>' +
      evidenceCard(facts[0]) + '</div>').join('') + '</div>', { className: 'proposal-evidence' });
}

function reviewMarkup() {
  const count = Object.keys(task.confirmations).length;
  const blocked = (task.blocked || []).filter(item => !task.facts.find(fact => fact.id === item.factId)?.confirmed)
    .map(item => task.fields[item.field] + '缺少' + (item.factId === 'F-04' ? '供应商材质证据' : '确认资料')).join('、');
  const conflict = (task.conflicts || []).length ? panel('确认后原值变化', '已撤销受影响字段的确认。独立字段重新预检后可以继续。', task.conflicts.map(item =>
    '<article class="issue"><strong>' + esc(task.fields[item.field]) + '</strong>' + values([['确认时原值', item.previous],
      ['拟提交值', item.expected], ['最新回读', item.current]]) + '</article>').join('')) : '';
  const proposals = task.proposals.map(p => proposalMarkup(p)).join('');
  return heading('补全建议与人工确认', '对照原值、建议与商品证据，逐字段决定是否提交。', context(), task.state) +
    scoreMarkup(task.scores?.draft, task.scores?.ai ? '我的改稿预估' : '全部建议预估', task.scores?.confirmed ?
      '预估仅应用本轮已确认的字段。' : '这是合并全部当前建议的预估。') +
    (task.model ? '<div class="actions">' + badge(task.model) + badge(count + ' / ' + task.proposals.length + ' 已确认') + '</div>' : '') +
    (task.locked && !task.lockOwned ? alert('同一 SKU 已有待核验任务', '当前任务可继续审阅，提交入口暂时关闭。', 'warn') : '') +
    (blocked ? alert('已移除缺证内容', blocked + '。已展示有依据的替代建议，补证后可重新生成。', 'warn') : '') + conflict +
    (proposals || panel('暂无可确认建议', '先补充资料并生成，或保留当前字段。', button('前往商品事实', 'step', { id: '1' }))) +
    actions(button('运行提交预检', 'preview', { style: 'primary', disabled: !count || !editable() || (task.locked && !task.lockOwned) }),
      button('返回事实与证据', 'step', { id: '1', style: 'ghost' }),
      conflict ? button('重读并重新生成', 'generate') : '',
      editable() && task.proposals.length ? button('模拟原值变化', 'simulate-change', { style: 'ghost', disabled: task.locked }) : '');
}

const phonePresets = [['iphone14', 'iPhone 14', 390, 844], ['iphone15max', 'iPhone 15 Pro Max', 430, 932], ['pixel7', 'Pixel 7', 412, 915]];
let selectedPhone = phonePresets[0][0];

function mobileListingPreview(preview) {
  const listing = preview?.listing;
  if (!listing || !preview.fields.length) return '';
  const title = String(listing.item_name ?? '');
  const bullets = Array.isArray(listing.bullet_point) ? listing.bullet_point : [];
  const [, , width, height] = phonePresets.find(([id]) => id === selectedPhone);
  return '<aside class="mobile-listing" aria-label="手机预览"><header><h3>手机预览</h3><p class="hint">' +
    (preview.passed ? '按本轮将提交的值合并展示' : '当前改稿预览 · 待处理预检问题') + '</p></header>' +
    '<div class="phone-devices" role="group" aria-label="手机机型">' + phonePresets.map(([id, name]) =>
      '<button type="button" data-action="phone-device" data-id="' + id + '" aria-pressed="' + (selectedPhone === id) +
      '" aria-controls="phone-preview">' + name + '</button>').join('') +
    '</div><p class="hint phone-size" role="status">' + width + ' × ' + height + ' px</p>' +
    '<div id="phone-preview" class="phone-shell" style="--phone-width:' + width + 'px;--phone-ratio:' + width + '/' + height + '">' +
    '<div class="phone-content" lang="en" tabindex="0" aria-label="Product detail preview"><div class="phone-address">amazon.com</div>' +
    '<strong class="phone-title">' + esc(title || 'Title unavailable') +
    '</strong><div class="phone-bullets"><h4>Product details</h4>' +
    (listing.color || listing.material ? '<dl>' + (listing.color ? '<dt>Color</dt><dd>' + esc(listing.color) + '</dd>' : '') +
      (listing.material ? '<dt>Material</dt><dd>' + esc(listing.material) + '</dd>' : '') + '</dl>' : '') +
    '<h4>About this item</h4>' +
    (bullets.length ? '<ul>' + bullets.map(line => '<li>' + esc(line) + '</li>').join('') + '</ul>' : '<p>No bullet points</p>') +
    '</div></div></div><p class="hint">Amazon 美国站移动网页文案预览。实际详情页还受图片、报价、变体和客户端影响。</p></aside>';
}

function listingFollowUp(op) {
  const review = task.editorialReview;
  if (op?.state !== 'RECONCILED' || !op.rows.length || !op.rows.every(row => row.result === 'VERIFIED_MATCH') ||
      !['内容有改善', '已比较改动'].includes(review?.verdict)) return '';
  const title = op.rows.some(row => row.field === 'item_name');
  const details = op.rows.some(row => ['bullet_point', 'material'].includes(row.field));
  return panel('更新后怎么验证效果', '以本次核验时间为起点，先保存同 ASIN 的改前基线。', '<ol class="listing-follow-up">' +
    '<li><strong>先看什么</strong><p>在 Business Reports 跟踪 Sessions 和 Unit Session Percentage。' +
    (title ? '标题改动可在有权限时加看 Search Query Performance 的搜索曝光与点击。' : '') +
    (details ? '五点或材质改动可结合退货原因和买家反馈，判断选购信息是否够清楚。' : '') + '</p></li>' +
    '<li><strong>波动怎么判断</strong><p>对比星期结构相同、样本充足的时段。先核对库存、价格、促销、广告和 Featured Offer。流量稳而转化降时，优先检查详情页与实际商品是否一致。</p></li>' +
    '<li><strong>下一轮怎么做</strong><p>' + (details ? '从买家反复提问的一项规格或用途开始，先补同 SKU 证据。' : '按搜索词表现挑一个待验证的标题表达。') +
    '符合条件时用 Manage Your Experiments 做 A/B。前后变化只提供线索，当前任务没有经营数据。</p></li></ol>' +
    (review.followUp ? '<p class="review-follow-up"><strong>复核模型补充</strong> ' + esc(review.followUp) + '</p>' : '') +
    '<p class="hint"><a href="https://sell.amazon.com/blog/amazon-business-reports" target="_blank" rel="noreferrer">Business Reports</a> · ' +
    '<a href="https://sell.amazon.com/tools/manage-your-experiments" target="_blank" rel="noreferrer">Manage Your Experiments</a></p>');
}

function executionMarkup() {
  const op = task.operation;
  const verification = task.verification;
  const automatic = Boolean(verification?.dueAt);
  const unknown = op?.state === 'SUBMIT_UNKNOWN';
  const preview = task.preview;
  const short = task.locked && !task.lockOwned;
  const unsaved = !op && preview?.fields.includes('bullet_point') && Boolean(readBulletDraft());
  const unselected = op ? task.proposals.filter(proposal => !op.rows.some(row => row.field === proposal.field)) : [];
  let operationActions = '';
  if (!op) operationActions = actions(button('模拟提交已确认字段', 'submit', { style: 'primary', disabled: !preview?.passed || short || task.writePaused || unsaved }),
    button('返回诊断与建议', 'step', { id: '0', style: 'ghost' }));
  if (op?.state === 'THROTTLED') operationActions = actions(button('继续限流后的原操作', 'throttle-resume', { style: 'primary', disabled: task.writePaused }),
    button('停止未发送操作', 'throttle-stop'));
  if (op?.state === 'READY_TO_CONTINUE') operationActions = actions(button('继续提交已确认字段', 'continue-submit', { style: 'primary', disabled: task.writePaused }),
    button('保留现有结果', 'throttle-stop'));
  if (verification) {
    const manual = unknown || !automatic || op.automaticCheckFailed || verificationOffline;
    operationActions = actions(
      manual && !verification.paused ? button('重新检查状态', 'verify', { style: 'secondary' }) : '',
      button('稍后查看', unknown && !task.waitEnded ? 'end-wait' : 'logs', { style: 'ghost' }));
  }
  if (op && operationFinished()) {
    const remaining = unselected.length || op.rows.some(row => row.result !== 'VERIFIED_MATCH');
    operationActions = actions(remaining ? button('处理剩余问题', 'generate', { style: 'primary' }) : '',
      button('开始新任务', 'new', { style: remaining ? 'ghost' : 'primary' }));
  }
  const checks = !preview ? '<p class="empty">预检会重读原值，并校验已确认字段及候选补丁。</p>' :
    '<p>' + (preview.passed ? badge('预检通过', 'ok') : badge('暂不能提交 · 请处理下列问题', 'danger')) +
    ' <span class="muted">计划执行 ' + preview.fields.length + ' 个字段</span></p>' +
    (preview.passed ? '<div class="submit-review">' + preview.fields.map(field => {
      const proposal = task.proposals.find(item => item.field === field);
      return proposal ? '<div><strong>' + esc(task.fields[field]) + '</strong>' +
        values([['提交前', proposal.before], ['优化后', proposal.value]]) + '</div>' : '';
    }).join('') + '</div>' : '') +
    (preview.gateField && preview.passed ? '<p class="hint">优先发送并核验' + esc(task.fields[preview.gateField]) + '，再处理其他字段。</p>' : '') +
    (preview.issues.length ? '<ul>' + preview.issues.map(issue => '<li>' + esc(issue.label + ' · ' + issue.text) + '</li>').join('') + '</ul>' : '') +
    (preview.conflicts.length ? '<p class="hint">相关字段确认已撤销，请返回审阅差异。</p>' : '');
  const resultRows = op ? [...op.rows].sort((a, b) => Number(a.result === 'VERIFIED_MATCH') - Number(b.result === 'VERIFIED_MATCH')) : [];
  const results = op ? panel('字段执行与回读', '本次模拟操作 ' + op.id + ' · ' + op.attempts.length + ' 次写尝试 · ' + op.checks + ' 次回读', resultRows.map(row =>
    '<article class="result-row"><div class="line"><h3>' + esc(task.fields[row.field]) + '</h3>' + status(row.result || row.status) + '</div>' +
    values([['提交前', row.before], ['期望值', row.expected], ['回读值', row.actual ?? '尚无回读值']]) +
    '<p>' + esc(row.reason || '等待发送，此字段尚未执行。') + '</p></article>').join('') +
    '<details><summary>发送尝试与回执</summary><ul>' + op.attempts.map(a => '<li><code>' + esc(a.id) + '</code> ' +
      esc(task.fields[a.field]) + ' · ' + esc(labels[a.state] || a.state) + (a.submissionId ? ' · ' + esc(a.submissionId) : '') + '</li>').join('') + '</ul></details>') : '';
  const openIssues = task.issueProgress.some(issue => !['RESOLVED', 'CLEAR', 'KEPT'].includes(issue.state));
  const pendingCount = op?.rows.filter(row => row.sent &&
    ['ACCEPTED', 'PROCESSING', 'SUBMIT_UNKNOWN'].includes(row.status)).length ?? 0;
  const matchingCount = op?.rows.filter(row => row.result === 'VERIFIED_MATCH').length ?? 0;
  const verificationNotice = !verification ? '' : unknown ?
    alert(task.waitEnded ? '已结束前台等待 · 任务仍待核验' : '提交结果未知 · SKU 写锁保留',
      '系统已暂停后续写入。' + (automatic ? '后台将继续有限次数的只读核验，可稍后回来查看。' :
        verification.paused ? '请恢复授权或访问权限后继续核验。' : '自动核验已结束，可以手动检查状态。'), 'warn') :
    alert(verification.paused ? '核验需要恢复访问权限' : automatic ? '已受理 · 正在自动核验' : '自动核验等待结束',
      verification.paused ? '恢复访问权限后可继续读取结果。' :
        verificationOffline ? '页面暂时无法刷新，可重新检查状态。' :
          automatic ? '系统正在只读检查字段。可离开此页，稍后从任务日志查看结果。' :
            '尚未取得最终结果。可稍后点「重新检查状态」。', automatic ? '' : 'warn');
  return heading('执行与结果核验', '查看本轮发送、回读及仍待处理的字段。', context(),
    task.state === 'COMPLETED' && openIssues ? '本轮已核验 · 仍有问题' : task.state) +
    (op ? tally([['已核验匹配', matchingCount, 'ok'], ['待核验', pendingCount],
      ['未发送', op.rows.filter(row => !row.sent && row.status !== 'REJECTED').length]]) : '') +
    verificationNotice +
    (op?.state === 'RECONCILED' && matchingCount ? alert(matchingCount + ' 个字段已核验匹配',
      task.state === 'COMPLETED' ? '已核对本轮发送字段的实际值。' : '请查看其他字段的处理结果和下一步。', 'neutral') : '') +
    (op?.state === 'THROTTLED' ? alert('模拟限流，写入未执行', '至少等待 1 秒后可恢复本次操作，或停止未发出的请求。', 'warn') : '') +
    (op?.state === 'READY_TO_CONTINUE' ? alert('优先修复项已核验', '可以继续发送此前人工确认的剩余字段。', 'ok') : '') +
    (short ? alert('同一 SKU 写锁占用', '另一个任务仍在处理或核验。', 'warn') : '') +
    (task.writePaused ? alert('写入已暂停', '可以继续预检和只读核验。恢复后可提交。', 'warn') : '') +
    (unsaved ? alert('五点有未保存草稿', '请返回人工确认，先校验并保存草稿，或放弃草稿后继续。', 'warn') : '') +
    (!op ? panel('提交前检查', '', '<div class="preflight-layout"><div>' + checks + operationActions +
      '</div>' + mobileListingPreview(preview) + '</div>') : operationActions) +
    listingFollowUp(op) +
    (task.editorialReview ? scanDetails('改后内容复核 · ' + esc(task.editorialReview.verdict), '<p class="hint">' +
      esc(task.editorialReview.mode) + '</p>' + (task.editorialReview.run?.reason ? '<p class="hint">' + esc(task.editorialReview.run.reason) + '</p>' : '') +
      '<ul>' + task.editorialReview.reasons.map(reason => '<li>' + esc(reason) + '</li>').join('') + '</ul>', { className: 'panel' }) : '') +
    scoreMarkup(task.scores?.current || (!op ? task.scores?.confirmed : null), task.scores?.current ?
      operationFinished() ? '最新回读' : '回读快照 · 待最终核验' : '已确认字段预估',
      task.scores?.current && !operationFinished() ? '回读快照已评分，字段是否生效以核验状态为准。' : '') +
    results + (op ? scanDetails('问题处理结果', issueBoard(true), { className: 'panel' }) : '') +
    (unselected.length ? panel('本轮未提交', '这些建议未进入本轮有效提交集合。',
      '<ul>' + unselected.map(proposal => '<li>' + esc(task.fields[proposal.field]) + '</li>').join('') + '</ul>') : '') +
    panel('审计记录', '', sessionTiming() + trace());
}

function sessionTiming() {
  if (!task.firstReadAt) return '';
  const elapsed = (value) => value ? Math.round((Date.parse(value) - Date.parse(task.firstReadAt)) / 1000) + ' 秒' : '尚未完成';
  return '<p class="hint">本次任务 · 从诊断到打开首个问题 ' + elapsed(task.firstRepairAt) +
    ' · 到确认首个字段 ' + elapsed(task.firstConfirmedAt) + '</p>';
}

function render(focus = false) {
  if (!workspace) return;
  navigation.innerHTML = navigationMarkup();
  document.querySelector('.workspace').classList.toggle('admin-surface', surface !== 'seller');
  document.querySelector('.workspace').classList.toggle('system-surface', surface === 'system');
  for (const control of document.querySelectorAll('.mode-switch button')) {
    if (control.dataset.id === surface) control.setAttribute('aria-current', 'page');
    else control.removeAttribute('aria-current');
  }
  view.innerHTML = surface !== 'seller' ? adminMarkup(surface) : showLogs ?
    heading('任务日志', '按任务恢复之前的工作，或检查字段级操作。') + logMarkup() :
    task ? [diagMarkup, factsMarkup, reviewMarkup, executionMarkup][step]() : createMarkup();
  const editing = view.querySelector('#bullet-form');
  if (editing) updateBulletDraft(editing, false);
  content.setAttribute('aria-busy', String(busy));
  if (focus) {
    const target = focusReviewField ? view.querySelector('[data-review-field="' + CSS.escape(focusReviewField) + '"]') :
      view.querySelector('.problem-editor');
    (target ?? view.querySelector('h1'))?.focus();
    focusReviewField = '';
  }
}

function rememberDraft(form) {
  const formData = new FormData(form);
  draft.objective = formData.get('objective');
  draft.analysisMode = formData.get('analysisMode');
  draft.competitorAsin = formData.get('competitorAsin');
  draft.scenario = formData.get('scenario');
  draft.selectedSku = formData.get('selectedSku');
  draft.resetScenario = formData.has('resetScenario');
  draft.identifierType = formData.get('identifierType');
  draft.identifier = formData.get('identifier');
  if (draft.objective === 'improve') draft.scope = formData.getAll('scope');
}

function rememberTask() {
  const { id, createdAt, state, objective, scenario, bound: sku } = task;
  const existing = workspace.tasks.find(item => item.id === id);
  if (existing) Object.assign(existing, { state, sku });
  else workspace.tasks.unshift({ id, createdAt, state, objective, scenario, sku });
}

async function change(action, data = {}) {
  task = await request('/tasks/' + task.id + '/' + action, data);
  verificationOffline = false;
  rememberTask();
  if (action === 'generate') step = 2;
  if (['adopt', 'preview', 'submit', 'verify', 'end-wait', 'throttle-resume', 'throttle-stop'].includes(action)) step = 3;
  editUrl(true);
}

async function transact(fn) {
  if (busy) return;
  const oldStep = step;
  const oldId = task?.id;
  const oldSurface = surface;
  busy = true;
  content.setAttribute('aria-busy', 'true');
  displayNotice('正在处理…');
  const active = document.activeElement;
  const focused = active?.dataset;
  try {
    await fn();
    if (feedback.textContent === '正在处理…') displayNotice();
  } catch (error) {
    displayNotice(error.message, 'danger');
  } finally {
    busy = false;
    const changed = oldId !== task?.id || oldStep !== step || oldSurface !== surface;
    render(changed);
    if (!changed && focused) {
      const selector = focused.confirm ? '[data-confirm="' + CSS.escape(focused.confirm) + '"]' :
        focused.action ? '[data-action="' + CSS.escape(focused.action) + '"]' : '';
      if (selector && !['open-issue', 'show-issue', 'focus-issue', 'reference-edit'].includes(focused.action)) document.querySelector(selector)?.focus();
    }
  }
}

function focusIssueEditor() {
  const editor = document.querySelector('.problem-editor');
  if (!editor) return;
  const row = editor.querySelector('.bullet-row');
  (row?.querySelector('textarea') ?? editor).focus({ preventScroll: true });
  (row ?? editor).scrollIntoView({ block: 'start', inline: 'nearest' });
}

document.addEventListener('click', event => {
  const target = event.target.closest('button[data-action]');
  if (!target || busy) return;
  const { action, id } = target.dataset;
  if (action === 'phone-device') {
    if (id === selectedPhone) return;
    selectedPhone = id;
    const [, , width, height] = phonePresets.find(([key]) => key === id);
    const frame = document.querySelector('#phone-preview');
    frame.style.setProperty('--phone-width', width + 'px');
    frame.style.setProperty('--phone-ratio', width + '/' + height);
    document.querySelector('.phone-size').textContent = width + ' × ' + height + ' px';
    for (const button of target.parentElement.children) button.setAttribute('aria-pressed', String(button === target));
    return;
  }
  if (action === 'bullet-choice' || action === 'bullet-original') {
    const form = target.closest('#bullet-form');
    const proposal = task.proposals.find(p => p.field === 'bullet_point');
    const controls = [...form.querySelectorAll('textarea')];
    if (action === 'bullet-original') controls.forEach((control, i) => { control.value = proposal.before?.[i] ?? ''; });
    else {
      const [source, position] = id.split(':');
      controls[position].value = (source === 'before' ? proposal.before : task.bulletOriginal ?? proposal.value)[position];
    }
    updateBulletDraft(form);
    return;
  }
  if (action === 'discard-draft') {
    saveBulletDraft(null);
    render();
    document.querySelector('#bullet-form textarea')?.focus();
    return;
  }
  if (action === 'reference-edit') {
    const reference = task.benchmark?.opportunities.find(item => item.factId === id && item.supported);
    if (!reference || !editable()) return;
    let opened = false;
    transact(async () => {
      const field = reference.field;
      const issue = referenceIssue(field);
      let proposal = task.proposals.find(item => item.field === field);
      if (issue && (!task.scope.includes(field) || issue.choice)) await change('begin-repair', { issueId: issue.id });
      if (!proposal) {
        await change('generate', { field });
        proposal = task.proposals.find(item => item.field === field);
      }
      step = 0;
      activeIssue = issue?.id ?? '';
      editUrl(true);
      if (!proposal) {
        displayNotice('暂无可用改稿。请核对该字段的资料或当前值。', 'warn');
        return;
      }
      omittedRecommendations.get(task.id)?.delete(field);
      if (field === 'bullet_point') {
        const option = task.bulletOptions.find(item => item.factId === id && item.value === reference.own);
        if (!option) {
          displayNotice('该表达需要重新核对商品证据。', 'warn');
          return;
        }
        const draft = readBulletDraft();
        const current = proposal.value.join('\n');
        const lines = (draft?.value ?? current).split('\n');
        const included = lines.some(line => line.trim() === option.value);
        if (!included) {
          const position = proposal.value.indexOf(option.value);
          const index = position >= 0 ? position : Math.min(lines.length, 4);
          lines[index] = option.value;
          saveBulletDraft({ id: task.id, base: draft?.base ?? current, value: lines.join('\n') });
        }
        displayNotice(included ? '有据表达已在五点中。可调整顺序后保存。' : '已带入自家有据表达，请检查五点并保存。', 'ok');
      }
      opened = true;
    }).then(() => {
      if (!opened) return;
      const editor = document.querySelector('.bullet-editor');
      if (reference.field === 'bullet_point' && editor) {
        if (activeIssue) focusIssueEditor();
        else {
          const row = editor.querySelector('.bullet-row');
          row?.querySelector('textarea')?.focus({ preventScroll: true });
          row?.scrollIntoView({ block: 'start' });
        }
      } else document.querySelector('[data-review-field="' + CSS.escape(reference.field) + '"]')?.focus();
    });
    return;
  }
  if (['open-issue', 'show-issue', 'focus-issue'].includes(action)) {
    transact(async () => {
      const issue = task.issueProgress.find(item => item.id === id);
      const opening = action === 'focus-issue' || step !== 0 || activeIssue !== id;
      if (opening && !issue.choice && (action !== 'focus-issue' || !task.scope.includes(issue.field))) await change('begin-repair', { issueId: id });
      activeIssue = opening ? id : '';
      step = 0;
      editUrl();
    }).then(() => {
      if (activeIssue === id) focusIssueEditor();
      else document.querySelector('#issue-' + CSS.escape(id) + ' button[data-action="open-issue"]')?.focus({ preventScroll: true });
    });
    return;
  }
  if (action === 'surface') {
    transact(async () => {
      surface = id;
      showLogs = false;
      if (id !== 'seller') await loadAdmin(id);
      editUrl();
    });
    return;
  }
  if (action.startsWith('admin-')) {
    handleAdmin(action, id);
    return;
  }
  if (action === 'logs') {
    transact(async () => {
      if (!showLogs) workspace.tasks = (await request('/workspace')).tasks;
      showLogs = !showLogs;
    }).then(() => view.querySelector('h1')?.focus());
    return;
  }
  if (action === 'preset') {
    const preset = workspace.scenarioPresets.find(item => item.id === id);
    const sample = workspace.catalog.find(item => item.sku === preset.sku);
    const scenario = preset.scenario ?? id;
    Object.assign(draft, { preset: id, scenario, selectedSku: sample.sku, identifier: sample[draft.identifierType],
      objective: preset.objective ?? 'improve', analysisMode: preset.analysisMode ?? 'own', competitorAsin: null,
      scope: scenario === 'content' ? ['item_name', 'bullet_point'] : Object.keys(workspace.fields), resetScenario: true });
    displayNotice();
    render();
    document.querySelector('[data-action=preset][data-id="' + CSS.escape(id) + '"]')?.focus();
    return;
  }
  if (action === 'step' || action === 'new' || action === 'fact-focus') {
    showLogs = false;
    if (action === 'new') { task = null; activeIssue = ''; }
    step = action === 'new' ? null : action === 'fact-focus' ? 1 : Number(id);
    editUrl();
    displayNotice();
    render(true);
    return;
  }
  transact(async () => {
    if (action === 'task') {
      const summary = workspace.tasks.find(item => item.id === id);
      task = await request('/tasks/' + id);
      activeIssue = summary?.step === 0 && summary.queue === 'action' ? priorityIssue()?.id ?? '' : '';
      surface = 'seller';
      step = summary?.step ?? defaultStep(task);
      showLogs = false;
      editUrl();
    } else if (action === 'reset') {
      rememberDraft(document.querySelector('#task-form'));
      await request('/reset-listing', { sku: selectedProduct().sku, scenario: draft.scenario });
      displayNotice('模拟商品已恢复初始值，任务历史已保留。', 'ok');
    } else if (action === 'copy') {
      await navigator.clipboard.writeText(task.issues.map(i => i.label + '：' + i.text).join('\n') || '未发现问题');
      displayNotice('已复制诊断清单。', 'ok');
    } else if (action === 'generate-field' || action === 'resume-issue') {
      await change(action === 'generate-field' ? 'generate' : 'issue-decision', action === 'generate-field' ? { field: id } : { issueId: id, kind: 'resume' });
      step = 0;
      editUrl(true);
      if (action === 'generate-field' && !task.proposals.some(p => p.field === id)) {
        displayNotice('没有可提交的改动。请核对商品证据或当前字段值。', 'warn');
      }
    } else {
      const payload = action === 'adopt' ? { fields: selectedRecommendations(), revision: task.revision } : action === 'fact' ? { id: 'F-04', confirmed: id === 'yes' } :
        action === 'submit' ? { revision: task.revision } : {};
      if (action === 'submit') {
        target.textContent = '正在提交…';
        target.disabled = true;
      }
      await change(action, payload);
      if (action === 'end-wait') {
        workspace.tasks = (await request('/workspace')).tasks;
        showLogs = true;
        focusReviewField = '';
      }
      if (action === 'fact' && id === 'yes' && step === 0 && activeIssue) {
        await change('generate', { field: 'material' });
        step = 0;
        editUrl(true);
      }
      if (action === 'generate' && id && Object.hasOwn(task.fields, id)) focusReviewField = id;
      if (action === 'simulate-change') displayNotice('已注入原值变化。运行预检可查看冲突。', 'warn');
    }
  });
});

document.addEventListener('submit', event => {
  if (!['task-form', 'evidence-form', 'bind-form', 'bullet-form', 'decision-form'].includes(event.target.id)) return;
  event.preventDefault();
  if (event.target.id === 'task-form') {
    rememberDraft(event.target);
    transact(async () => {
      task = await request('/tasks', draft);
      activeIssue = '';
      rememberTask();
      step = 0;
      editUrl();
    });
  } else if (event.target.id === 'evidence-form') {
    const sourceId = new FormData(event.target).get('source');
    transact(() => change('extract-evidence', { sourceId }));
  } else if (event.target.id === 'bind-form') {
    const identifier = new FormData(event.target).get('identifier');
    transact(() => change('rebind', { identifier }));
  } else if (event.target.id === 'decision-form') {
    const reason = new FormData(event.target).get('reason');
    transact(() => change('issue-decision', { issueId: event.target.dataset.issue, kind: event.submitter?.value, reason }));
  } else if (event.target.id === 'bullet-form') {
    const lines = bulletInputs(event.target).map(control => control.value.trim()).filter(Boolean);
    const restore = event.submitter?.name === 'restore';
    transact(async () => {
      await change('edit-bullets', { revision: task.revision, lines, restore });
      saveBulletDraft(null);
      displayNotice(restore ? '已恢复 AI 五点建议。' : '有据改稿已保存，请核对评分并确认五点。', 'ok');
    });
  }
});

function readBulletDraft() {
  try { return JSON.parse(localStorage.getItem('listing-bullets:' + task.id)) ?? (bulletDraft?.id === task.id ? bulletDraft : null); }
  catch { return bulletDraft?.id === task.id ? bulletDraft : null; }
}

function saveBulletDraft(draftValue) {
  bulletDraft = draftValue;
  try {
    const key = 'listing-bullets:' + task.id;
    if (draftValue) localStorage.setItem(key, JSON.stringify(draftValue));
    else localStorage.removeItem(key);
  } catch { /* Session editing remains available if browser storage is unavailable. */ }
}

const bulletInputs = form => [...form.querySelectorAll('textarea[name="line"]')];

function updateBulletDraft(form, persist = true) {
  const controls = bulletInputs(form);
  const value = controls.map(control => control.value).join('\n');
  const current = task.proposals.find(item => item.field === 'bullet_point').value.join('\n');
  const lines = controls.map(control => control.value.trim()).filter(Boolean);
  const dirty = lines.join('\n') !== current;
  if (persist) saveBulletDraft(dirty ? { id: task.id, base: bulletDraft?.base ?? current, value } : null);
  const feedback = form.querySelector('#bullet-feedback');
  const save = form.querySelector('[data-bullet-save]');
  save.disabled = true;
  feedback.textContent = '正在检查每条改稿…';
  for (const row of form.querySelectorAll('[data-bullet-status]')) row.textContent = '';
  const confirm = document.querySelector('[data-confirm="bullet_point"]');
  if (confirm) confirm.disabled = dirty;
  const preview = document.querySelector('[data-action="preview"]');
  if (preview) preview.disabled = dirty || !Object.keys(task.confirmations).length || (task.locked && !task.lockOwned);
  const adopt = document.querySelector('[data-action="adopt"]');
  if (adopt) adopt.disabled = !canAdopt();
  clearTimeout(bulletPreviewTimer);
  const taskId = task.id;
  const revision = task.revision;
  const currentInput = () => form.isConnected && task?.id === taskId && task.revision === revision &&
    controls.map(control => control.value).join('\n') === value;
  bulletPreviewTimer = setTimeout(async () => {
    if (!currentInput()) return;
    try {
      const result = await request('/tasks/' + taskId + '/preview-bullets', { revision, lines });
      if (!currentInput()) return;
      let index = 0;
      for (const control of controls) {
        const cell = control.closest('.bullet-row').querySelector('[data-bullet-status]');
        if (!control.value.trim()) { cell.textContent = '留空'; continue; }
        const row = result.rows[index++];
        const fact = task.facts.find(fact => fact.id === row.factId);
        cell.innerHTML = badge(row.status === 'supported' ? '有据 · ' + fact.name : row.status === 'retained' ?
          '保留原句 · 无新增声明' : '缺少依据', row.status === 'supported' ? 'ok' : row.status === 'unsupported' ? 'warn' : '');
      }
      save.disabled = !dirty || !result.valid || !result.changed;
      feedback.textContent = !result.valid ? '请删除缺证或重复内容，保留 1 至 5 条可用文案。' :
        !result.changed ? '与 Listing 原文一致。改动至少一条后可保存。' :
        '仅改五点 · 有据条目 ' + result.evidenceBefore + ' → ' + result.evidenceAfter + '。' +
        (dirty ? '草稿尚未用于提交。' : '当前版本已保存。');
    } catch (error) {
      if (currentInput()) feedback.textContent = error.message;
    }
  }, 250);
}

document.addEventListener('input', event => {
  if (event.target.matches('#bullet-form textarea')) updateBulletDraft(event.target.form);
});

document.addEventListener('change', event => {
  const control = event.target;
  if (control.id === 'title-choice') {
    transact(() => change('edit-title', { choice: control.value, revision: task.revision }))
      .then(() => document.querySelector('#title-choice')?.focus());
    return;
  }
  if (control.hasAttribute('data-recommend')) {
    const omitted = omittedRecommendations.get(task.id) ?? new Set();
    if (control.checked) omitted.delete(control.value);
    else omitted.add(control.value);
    omittedRecommendations.set(task.id, omitted);
    document.querySelector('#adopt-count').textContent = '已选 ' + selectedRecommendations().length + ' 项建议';
    document.querySelector('[data-action=adopt]').disabled = !canAdopt();
    document.querySelector('#selection-score').innerHTML = selectionScore();
    document.querySelector('#selection-changes').innerHTML = selectionScore(true);
    return;
  }
  if (control.dataset.confirm) {
    transact(() => change('confirm', { field: control.dataset.confirm, revision: task.revision, confirmed: control.checked }));
    return;
  }
  const form = document.querySelector('#task-form');
  if (!form?.contains(control)) return;
  if (control.name === 'identifierType' || control.name === 'selectedSku') {
    const selected = workspace.catalog.find(item => item.sku === form.elements.selectedSku.value);
    form.elements.identifier.value = selected[form.elements.identifierType.value];
  }
  if (['selectedSku', 'identifier', 'scenario'].includes(control.name)) {
    draft.preset = '';
    form.elements.resetScenario.checked = false;
    for (const option of document.querySelectorAll('[data-action=preset]')) option.setAttribute('aria-pressed', 'false');
    document.querySelector('.preset-description')?.remove();
  }
  if (control.name === 'objective') {
    const scope = form.querySelector('#scope-fields');
    scope.disabled = scope.hidden = control.value === 'diagnose';
  }
  rememberDraft(form);
  if (control.name === 'analysisMode' || control.name === 'selectedSku' && draft.analysisMode === 'compare') {
    render();
    document.querySelector('[name="' + control.name + '"]' + (control.name === 'analysisMode' ? ':checked' : ''))?.focus();
    return;
  }
  if (control.name === 'selectedSku') {
    document.querySelector('.preview-case').outerHTML = caseCard();
  }
});

async function restore() {
  workspace = await request('/workspace');
  const query = new URLSearchParams(location.search);
  surface = ['system', 'evals'].includes(query.get('surface')) ? query.get('surface') : 'seller';
  inspectedTask = surface === 'system' && workspace.tasks.some(item => item.id === query.get('inspect')) ? query.get('inspect') : '';
  workflowStage = surface === 'system' && workflowStages.some(item => item.id === query.get('stage')) ? query.get('stage') : '';
  if (surface === 'system') adminTab = tabs.some(([key]) => key === query.get('settings')) ? query.get('settings') : 'workflow';
  if (surface === 'system' && adminTab === 'knowledge') {
    directoryTab = ['evidence', 'snapshots', 'references'].includes(query.get('directory')) ? query.get('directory') : 'products';
    referenceCategory = query.get('category') === '箱包' ? '箱包' : '服装';
  }
  const id = query.get('task');
  const expiredDemo = workspace.publicDemo && id && !workspace.tasks.some(item => item.id === id);
  task = id && !expiredDemo ? await request('/tasks/' + id) : null;
  activeIssue = task?.issueProgress.some(issue => issue.id === query.get('issue')) ? query.get('issue') : '';
  const value = query.get('step');
  step = task ? (task.bound && task.objective === 'improve' && /^[0-3]$/.test(value) ? Number(value) : defaultStep(task)) : null;
  if (surface !== 'seller') await loadAdmin(surface);
  if (expiredDemo) {
    editUrl(true);
    displayNotice('演示会话已更新，可以重新创建任务。');
  }
  render();
}

window.addEventListener('popstate', () => transact(restore));

function start() {
  restore().catch(error => {
    content.setAttribute('aria-busy', 'false');
    view.innerHTML = panel('工作台未能加载', error.message, '<button type="button" class="secondary" id="retry-load">重新加载</button>');
    document.querySelector('#retry-load').addEventListener('click', start);
  });
}
window.addEventListener('DOMContentLoaded', start);

let refreshingVerification = false;
setInterval(async () => {
  if (busy || refreshingVerification || surface !== 'seller') return;
  const viewingQueue = showLogs && workspace?.tasks.some(item => item.queue === 'waiting');
  const viewingResult = !showLogs && step === 3 && task?.verification;
  if (!viewingQueue && !viewingResult) return;
  const displayed = task;
  refreshingVerification = true;
  try {
    if (viewingQueue) {
      const { tasks } = await request('/workspace');
      if (!busy && surface === 'seller' && showLogs && JSON.stringify(tasks) !== JSON.stringify(workspace.tasks)) {
        workspace.tasks = tasks;
        const focused = document.activeElement?.dataset;
        render();
        if (focused?.action === 'task') document.querySelector('[data-action="task"][data-id="' + CSS.escape(focused.id) + '"]')?.focus({ preventScroll: true });
      }
      return;
    }
    const fresh = await request('/tasks/' + displayed.id);
    if (!busy && task === displayed && surface === 'seller' && !showLogs && step === 3 &&
        (verificationOffline || displayed.state !== fresh.state || displayed.operation.checks !== fresh.operation?.checks ||
          displayed.verification.dueAt !== fresh.verification?.dueAt)) {
      task = fresh;
      verificationOffline = false;
      rememberTask();
      if (fresh.state === 'COMPLETED') displayNotice('模拟写入已完成字段核验。', 'neutral');
      render();
    }
  } catch {
    if (viewingResult && !busy && task === displayed && !verificationOffline) {
      verificationOffline = true;
      render();
    }
  } finally {
    refreshingVerification = false;
  }
}, 1200);
