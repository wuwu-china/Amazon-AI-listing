const common = {
  seller: 'MOCK-NORTHWAY', marketplace: 'ATVPDKIKX0DER', store: 'Amazon US',
  schemaSource: 'https://developer-docs.amazon/sp-api/docs/manage-product-listings-guide',
};

export const catalog = [
  { sku: 'NW-CARRY-20', asin: 'B0DEMO0201', name: 'Northway Transit 20', category: '箱包', type: 'LUGGAGE',
    variant: '20 英寸 / 海军蓝', color: 'Matte navy', dimensions: '55 × 36 × 23 cm', weightGrams: 2750, stock: 38,
    priceUsd: 69.9, material: 'Polycarbonate', title: 'Northway Transit 20-Inch Carry-On Suitcase',
    currentTitle: 'Northway Travel Case', subject: 'Adult travelers', use: 'Short trips and carry-on travel',
    feature: 'Four spinner wheels', identityFact: '20-inch carry-on suitcase', pack: 'One suitcase per carton' },
  { sku: 'NW-CARRY-24', asin: 'B0DEMO0202', name: 'Northway Transit 24', category: '箱包', type: 'LUGGAGE',
    variant: '24 英寸 / 黑色', color: 'Black', dimensions: '64 × 44 × 26 cm', weightGrams: 3200, stock: 24,
    priceUsd: 79.9, material: 'ABS', title: 'Northway Transit 24-Inch Checked Suitcase',
    currentTitle: 'Northway Medium Travel Case', subject: 'Adult travelers', use: 'Checked luggage for extended trips',
    feature: 'Recessed telescopic handle', identityFact: '24-inch checked suitcase', pack: 'One suitcase per carton' },
  { sku: 'NW-TOTE-SAND', asin: 'B0DEMO0203', name: 'Northway City Tote', category: '箱包', type: 'HANDBAG',
    variant: '均码 / 沙米色', color: 'Sand beige', dimensions: '37 × 31 × 12 cm', weightGrams: 340, stock: 62,
    priceUsd: 29.9, material: 'Cotton', title: 'Northway City Cotton Tote',
    currentTitle: 'Northway Bag', subject: 'Adults', use: 'Daily errands and commuting',
    feature: 'Interior slip pocket', identityFact: '37 cm wide tote bag', pack: 'One tote bag' },
  { sku: 'NW-TEE-M', asin: 'B0DEMO0204', name: 'Northway Everyday Tee', category: '服装', type: 'SHIRT',
    variant: 'M / 白色', color: 'White', dimensions: '衣长 67 cm / 胸围 100 cm', weightGrams: 190, stock: 143,
    fitNote: 'Garment measurements for size M: 67 cm body length, 100 cm garment chest circumference',
    priceUsd: 19.9, material: 'Cotton', title: 'Northway Everyday Crewneck T-Shirt, Size M',
    currentTitle: 'Northway White Top', subject: 'Adults', use: 'Casual daily wear',
    feature: 'Ribbed crew neckline', identityFact: 'Size M crewneck T-shirt', pack: 'One T-shirt' },
  { sku: 'NW-CARGO-L', asin: 'B0DEMO0205', name: 'Northway City Cargo', category: '服装', type: 'PANTS',
    variant: 'L / 橄榄绿', color: 'Olive', dimensions: '腰围 86 cm / 内长 76 cm', weightGrams: 440, stock: 55,
    priceUsd: 39.9, material: 'Polyester', title: 'Northway City Cargo Pants, Size L',
    currentTitle: 'Northway Cargo', subject: 'Adults', use: 'Casual travel and everyday wear',
    feature: 'Two flap cargo pockets', identityFact: 'Size L cargo pants', pack: 'One pair of pants' },
  { sku: 'NW-DRESS-S', asin: 'B0DEMO0206', name: 'Northway Day Dress', category: '服装', type: 'DRESS',
    variant: 'S / 海军蓝', color: 'Navy', dimensions: '裙长 93 cm / 胸围 86 cm', weightGrams: 260, stock: 46,
    priceUsd: 34.9, material: 'Viscose', title: 'Northway Sleeveless Day Dress, Size S',
    currentTitle: 'Northway Navy Dress', subject: 'Adult women', use: 'Daywear and casual outings',
    feature: 'Adjustable waist tie', identityFact: 'Size S sleeveless dress', pack: 'One dress' },
].map(product => ({ ...common, ...product }));

export const product = catalog.find(item => item.sku === 'NW-CARRY-20');
export const defaultProduct = catalog.find(item => item.sku === 'NW-TEE-M');
export const displayCatalog = [...catalog].sort((a, b) => Number(b.category === '服装') - Number(a.category === '服装'));
export const findProduct = (id, kind = 'sku') => catalog.find(item => item[kind] === id);

export const competitorCatalog = [
  ['B0REF00001', 'LUGGAGE', 'Harbor & Finch Spinner Suitcase, 20 Inch', 'Dual spinner wheels', 'Weekend and cabin travel', 'Waterproof shell'],
  ['B0REF00002', 'HANDBAG', 'Harbor & Finch Everyday Canvas Tote', 'Zippered interior compartment', 'Commuting and errands', 'Certified organic canvas'],
  ['B0REF00003', 'SHIRT', 'Morrow Lane Crewneck Tee, Regular Fit', 'Reinforced neckline', 'Everyday layering', 'UPF 50+ sun protection'],
  ['B0REF00004', 'PANTS', 'Morrow Lane Utility Cargo Trousers', 'Six utility pockets', 'Everyday casual wear', 'Water-repellent finish'],
  ['B0REF00005', 'DRESS', 'Morrow Lane Sleeveless Midi Dress', 'Elastic waist', 'Casual daytime outings', 'Wrinkle-free finish'],
].map(([asin, type, title, ...bullets]) => ({ asin, type, title, bullets }));

export const scenarioPresets = [
  { id: 'normal', sku: 'NW-TEE-M', label: 'T 恤必填补齐', detail: '核对面料和成衣尺码，补齐材质并回读', group: '常用' },
  { id: 'content', sku: 'NW-TEE-M', label: 'T 恤竞品对标', detail: '材质已有值，对照竞品优化标题和五点', group: '常用', analysisMode: 'compare' },
  { id: 'diagnose-only', sku: 'NW-CARRY-20', label: '登机箱仅诊断', detail: '检查类目规则和缺证声明，复制问题清单', group: '常用', objective: 'diagnose' },
  { id: 'missing', sku: 'NW-DRESS-S', label: '证据缺失', detail: '连衣裙先出有据建议，再补供应商面料单', group: '异常' },
  { id: 'wrong-variant', sku: 'NW-TEE-M', label: '错 SKU 证据', detail: '误选工装裤面料单，查看拦截后换回', group: '异常' },
  { id: 'unknown', sku: 'NW-CARGO-L', label: '提交结果未知', detail: '工装裤首次写入无响应，暂停其他字段', group: '异常' },
  { id: 'partial', sku: 'NW-TOTE-SAND', label: '部分成功', detail: '托特包五点被拒绝，回读保存已生效字段', group: '异常' },
  { id: 'conflict', sku: 'NW-CARRY-24', label: '提交前原值变化', detail: '大号箱确认后原值变化，检查阻断和重审', group: '异常' },
];

export function catalogEvidence(item) {
  const index = catalog.indexOf(item);
  const specId = index === 0 ? 'E-01' : item.sku + '-SPEC';
  const materialId = index === 0 ? 'E-02' : index === 1 ? 'E-04' : item.sku + '-MAT';
  return [
    { id: specId, sku: item.sku, kind: '商品规格', name: item.name + ' · 商品规格',
      locator: 'ERP 合成规格 / ' + item.variant,
      excerpt: [item.title, item.identityFact, item.color, item.feature, item.use, item.subject, item.pack, item.fitNote].filter(Boolean).join('. ') + '.' },
    { id: materialId, sku: item.sku, kind: '供应商材质', name: item.name + ' · 供应商材质单',
      locator: '合成采购资料 / ' + item.sku + ' / 材质',
      excerpt: 'Material: ' + item.material + '.' },
  ];
}

export function initialListingFor(item, scenario) {
  return {
    item_name: item.currentTitle,
    bullet_point: [item.type === 'LUGGAGE' ? 'Waterproof for every trip' : 'Waterproof for any occasion'],
    material: scenario === 'content' ? item.material : null,
    ...(item.type === 'LUGGAGE' ? { batteries_required: false, batteries_included: null } : {}),
    color: item.color,
  };
}
