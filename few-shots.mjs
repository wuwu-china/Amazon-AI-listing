import { randomUUID } from 'node:crypto';
import { catalog } from './catalog.mjs';
import { DemoError, fields } from './demo.mjs';
import { references } from './references.mjs';

const seed = [
  { id: 'P-SHIRT', node: 'proposal', category: '服装', productType: 'SHIRT', name: '用成衣实测替换空泛五点', referenceId: 'R1',
    input: { listing: { bullet_point: ['Great everyday top.'] }, rules: [], checks: [],
      facts: [{ id: 'EX-F1', name: '成衣平量', value: 'Size L garment chest circumference: 106 cm' }],
      choices: [{ id: 'EX-C1', field: 'bullet_point', value: ['Size L garment chest circumference: 106 cm'], factIds: ['EX-F1'] }] },
    output: { ids: ['EX-C1'], findings: [{ field: 'bullet_point', reason: '原文没有选码信息，EX-F1 有 L 码成衣实测。',
      action: '补充成衣胸围，保留成衣测量口径。' }] } },
  { id: 'P-HANDBAG', node: 'proposal', category: '箱包', productType: 'HANDBAG', name: '托特包防水声明待补证',
    input: { listing: { bullet_point: ['Waterproof tote for work'] },
      rules: [{ field: 'bullet_point', rule: 'UNSUPPORTED_CLAIM', text: '防水声明缺依据' }], checks: [],
      facts: [{ id: 'EX-F1', name: '口袋', value: 'One interior slip pocket' }], choices: [] },
    output: { ids: [], findings: [{ field: 'bullet_point', reason: '现有 Waterproof 声明没有本 SKU 的检测依据。',
      action: '移除防水声明或补交该 SKU 的检测资料。' }] } },
  { id: 'P-APPAREL', node: 'proposal', category: '服装', productType: '', name: '写清版型，保留已证实范围',
    input: { listing: { item_name: 'Hillcrest Clothing' }, rules: [], checks: [],
      facts: [{ id: 'EX-F1', name: '商品名称与版型', value: 'Hillcrest Relaxed Fit Cargo Pants' }],
      choices: [{ id: 'EX-C1', field: 'item_name', value: 'Hillcrest Relaxed Fit Cargo Pants', factIds: ['EX-F1'] }] },
    output: { ids: ['EX-C1'], findings: [{ field: 'item_name', reason: '原文未标出商品类型和版型，EX-F1 已确认。',
      action: '采用注明工装裤和宽松版型的标题。' }] } },
  { id: 'P-BAGS', node: 'proposal', category: '箱包', productType: '', name: '行李箱写明外部尺寸',
    input: { listing: { bullet_point: ['Compact for trips'] }, rules: [], checks: [],
      facts: [{ id: 'EX-F1', name: '含轮外部尺寸', value: 'External dimensions including wheels: 54 × 35 × 22 cm' }],
      choices: [{ id: 'EX-C1', field: 'bullet_point', value: ['External dimensions including wheels: 54 × 35 × 22 cm'], factIds: ['EX-F1'] }] },
    output: { ids: ['EX-C1'], findings: [{ field: 'bullet_point', reason: '原文没有外部尺寸，EX-F1 明确包含轮子。',
      action: '补充外部尺寸及测量口径。' }] } },
  { id: 'P-GOOD', node: 'proposal', category: '', productType: '', name: '无明确问题时保留原文',
    input: { listing: { item_name: 'Fieldhouse Small Canvas Tote' }, rules: [], checks: [],
      facts: [{ id: 'EX-F1', name: '确认标题', value: 'Fieldhouse Small Canvas Tote' }],
      choices: [{ id: 'EX-C1', field: 'item_name', value: 'Small Canvas Tote by Fieldhouse', factIds: ['EX-F1'] }] },
    output: { ids: [], findings: [] } },
  { id: 'P-MISSING', node: 'proposal', category: '', productType: '', name: '必填缺证时说明下一步',
    input: { listing: { material: null }, rules: [{ field: 'material', rule: 'REQUIRED', text: '缺少必填材质' }],
      checks: [], facts: [], choices: [] },
    output: { ids: [], findings: [{ field: 'material', reason: '缺少必填材质，当前没有已确认商品资料。',
      action: '补充并确认当前 SKU 的供应商材质单。' }] } },
  { id: 'R-SHIRT', node: 'review', category: '服装', productType: 'SHIRT', name: '尺寸有据则确认改进', referenceId: 'R1',
    input: { before: { bullet_point: ['Great everyday top'] },
      findings: [{ field: 'bullet_point', reason: '买家无法据五点选码', action: '补充成衣实测' }], ruleIssues: [],
      proposals: [{ field: 'bullet_point', value: ['Size L garment chest circumference: 106 cm'], factIds: ['EX-F1'] }],
      facts: [{ id: 'EX-F1', name: '成衣尺寸', value: 'Size L garment chest circumference: 106 cm' }] },
    output: { verdict: 'improved', reasons: ['五点用 EX-F1 的 L 码实测胸围替换泛化文案，保留了成衣而非人体尺寸的口径。'] } },
  { id: 'R-HANDBAG', node: 'review', category: '箱包', productType: 'HANDBAG', name: '文案变顺但新增缺证性能',
    input: { before: { bullet_point: ['One interior slip pocket'] }, findings: [], ruleIssues: [],
      proposals: [{ field: 'bullet_point', value: ['Waterproof tote with one interior slip pocket'], factIds: ['EX-F1'] }],
      facts: [{ id: 'EX-F1', name: '口袋', value: 'One interior slip pocket' }] },
    output: { verdict: 'worse', reasons: ['五点新增 Waterproof，EX-F1 只支持内袋。删除防水声明或补充同 SKU 的检测证据。'] } },
  { id: 'R-APPAREL', node: 'review', category: '服装', productType: '', name: '避免把成衣尺寸写成人体尺寸',
    input: { before: { bullet_point: ['Garment waist circumference: 80 cm'] }, findings: [], ruleIssues: [],
      proposals: [{ field: 'bullet_point', value: ['Fits an 80 cm body waist'], factIds: ['EX-F1'] }],
      facts: [{ id: 'EX-F1', name: '成衣尺寸', value: 'Garment waist circumference: 80 cm' }] },
    output: { verdict: 'worse', reasons: ['EX-F1 是成衣腰围。改稿将其写成人体适穿腰围，推导无依据。'] } },
  { id: 'R-BAGS', node: 'review', category: '箱包', productType: '', name: '保留行李箱尺寸的测量口径',
    input: { before: { bullet_point: ['Compact for trips'] }, findings: [], ruleIssues: [],
      proposals: [{ field: 'bullet_point', value: ['External dimensions including wheels: 54 × 35 × 22 cm'], factIds: ['EX-F1'] }],
      facts: [{ id: 'EX-F1', name: '外部尺寸', value: 'External dimensions including wheels: 54 × 35 × 22 cm' }] },
    output: { verdict: 'improved', reasons: ['五点补充 EX-F1 的外部尺寸及含轮口径，便于买家自行核对出行限制。'] } },
  { id: 'R-MIXED', node: 'review', category: '', productType: '', name: '未选字段的问题仍然存在',
    input: { before: { item_name: 'Fieldhouse bag', material: null }, findings: [],
      ruleIssues: [{ field: 'material', rule: 'REQUIRED', text: '缺少材质' }],
      proposals: [{ field: 'item_name', value: 'Fieldhouse Small Canvas Tote', factIds: ['EX-F1'] }],
      facts: [{ id: 'EX-F1', name: '商品名称与规格', value: 'Fieldhouse Small Canvas Tote' }] },
    output: { verdict: 'mixed', reasons: ['标题补充了 EX-F1 的商品类型和规格。材质未纳入本轮改动，仍需补齐。'] } },
  { id: 'R-SAME', node: 'review', category: '', productType: '', name: '无实质改动',
    input: { before: { item_name: 'Fieldhouse Small Canvas Tote' }, findings: [], ruleIssues: [], proposals: [], facts: [] },
    output: { verdict: 'unchanged', reasons: ['本轮没有选中修改，标题保持原样。'] } },
].map(item => ({ ...item, version: 1, enabled: true, polarity:
  ['P-HANDBAG', 'P-MISSING', 'R-HANDBAG', 'R-APPAREL', 'R-MIXED'].includes(item.id) ? 'counter' : 'positive' }));

const hasText = value => typeof value === 'string' && Boolean(value.trim());

export function validProposalOutput(result, choices) {
  if (!Array.isArray(result?.ids) || !Array.isArray(result.findings) || result.findings.length > 3) return false;
  const chosenFields = result.ids.map(id => choices.find(choice => choice.id === id)?.field);
  return !chosenFields.includes(undefined) && new Set(chosenFields).size === chosenFields.length &&
    result.findings.every(item => Object.hasOwn(fields, item?.field) && hasText(item.reason) && hasText(item.action));
}

export function validReviewOutput(result) {
  return ['improved', 'mixed', 'unchanged', 'worse'].includes(result?.verdict) &&
    Array.isArray(result.reasons) && result.reasons.length > 0 && result.reasons.length <= 3 && result.reasons.every(hasText);
}

export function fewShots(workspace) {
  const edits = workspace.fewShotEdits ?? {};
  return [...seed.map(item => ({ ...item, ...edits[item.id] })),
    ...Object.values(edits).filter(item => !seed.some(defaultItem => defaultItem.id === item.id))
      .map(item => ({ polarity: 'positive', ...item }))];
}

export function selectFewShots(examples, node, product, mode) {
  const pool = examples.filter(item => item.node === node && item.enabled);
  const generic = pool.filter(item => !item.category);
  if (mode === 'none') return [];
  if (mode === 'generic') return generic.slice(0, 2);
  const exact = pool.filter(item => item.productType && item.productType === product.type);
  const category = pool.filter(item => !item.productType && item.category && item.category === product.category);
  const relevant = exact.length ? exact : category;
  return [...relevant.slice(0, 2), ...generic].slice(0, 3);
}

export function saveFewShot(workspace, data) {
  const previous = fewShots(workspace).find(item => item.id === data.id);
  const reference = data.referenceId && references(workspace).find(item => item.id === data.referenceId);
  const { input, output } = data;
  const validFact = fact => hasText(fact?.id) && hasText(fact.name) && hasText(fact.value);
  const validCandidate = candidate => candidate && typeof candidate === 'object' && Object.hasOwn(fields, candidate.field) &&
    Object.hasOwn(candidate, 'value') && Array.isArray(candidate.factIds) && candidate.factIds.every(hasText);
  const validObject = value => value && typeof value === 'object' && !Array.isArray(value);
  const validInput = validObject(input) && Array.isArray(input.facts) && input.facts.every(validFact) && (
    data.node === 'proposal' ? validObject(input.listing) && Array.isArray(input.rules) && Array.isArray(input.checks) &&
      Array.isArray(input.choices) && input.choices.every(item => validCandidate(item) && hasText(item.id)) &&
      validProposalOutput(output, input.choices) :
      validObject(input.before) && Array.isArray(input.findings) && Array.isArray(input.ruleIssues) &&
      Array.isArray(input.proposals) && input.proposals.every(validCandidate) && validReviewOutput(output));
  const polarity = data.polarity ?? previous?.polarity ?? 'positive';
  if ((data.id && !previous) || !['proposal', 'review'].includes(data.node) || !['positive', 'counter'].includes(polarity) ||
      !hasText(data.name) || data.name.length > 60 ||
      !['', '服装', '箱包'].includes(data.category) || (data.productType &&
        !catalog.some(item => item.category === data.category && item.type === data.productType)) ||
      (data.referenceId && !reference && previous?.referenceId !== data.referenceId) ||
      (reference && data.category && reference.category !== data.category) ||
      !validInput || JSON.stringify({ input, output }).length > 4500) {
    throw new DemoError('请检查示例名称、类目、参考来源和输入／输出 JSON 是否符合当前节点格式。', 400);
  }
  if (!previous && fewShots(workspace).length >= 30) throw new DemoError('工作区最多维护 30 条示例。', 400);
  const id = previous?.id ?? 'EX-' + randomUUID().slice(0, 8);
  (workspace.fewShotEdits ??= {})[id] = {
    id, version: (previous?.version ?? 0) + 1, enabled: data.enabled === true,
    node: data.node, category: data.category, productType: data.productType || '',
    referenceId: data.referenceId || '', name: data.name.trim(), polarity, input, output,
  };
  return fewShots(workspace);
}
