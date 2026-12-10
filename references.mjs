import { randomUUID } from 'node:crypto';

// Curated public product pages. Notes describe editorial techniques, not seller facts or rankings.
const seed = [
  ['服装', 'T 恤', 'UNIQLO', 'Crew Neck T-Shirt', 'https://www.uniqlo.com/us/en/products/E424873-000/00?colorDisplayCode=31', '商品名先说领型，再用面料与版型解释日常穿着体验。'],
  ['服装', 'T 恤', 'UNIQLO', 'AIRism Cotton Oversized T-Shirt', 'https://www.uniqlo.com/us/en/products/E465185-000/00?colorDisplayCode=69&sizeDisplayCode=007', '将宽松版型与袖长分开写，帮助买家判断轮廓。'],
  ['服装', 'T 恤', 'Gap', 'Modern Crewneck T-Shirt', 'https://www.gap.com/browse/product.do?pid=6791720920005&vid=1', '标题用简短的领型和商品类型，让不同颜色仍可按统一结构呈现。'],
  ['服装', '长裤', 'UNIQLO', 'Wide Cargo Pants', 'https://www.uniqlo.com/us/en/products/E482883-000/00?colorDisplayCode=09&sizeDisplayCode=005', '将宽腿版型和工装裤属性直接写入标题。'],
  ['服装', '长裤', 'UNIQLO', 'Wide Chino Pants', 'https://www.uniqlo.com/us/en/products/E470549-000/01', '先说裤型和品类，再用详情帮助买家理解外观。'],
  ['服装', '长裤', 'UNIQLO', 'Wide Cargo Pants Denim', 'https://www.uniqlo.com/us/en/products/E471600-000/00?colorDisplayCode=66&sizeDisplayCode=007', '类目词与面料名组合，便于快速分辨同版型的不同面料。'],
  ['服装', '长裤', 'UNIQLO', 'Cargo Pants', 'https://www.uniqlo.com/us/en/products/E482936-000/00?colorDisplayCode=56&sizeDisplayCode=004', '标题简明，颜色与尺码通过独立变体呈现。'],
  ['服装', '连衣裙', 'UNIQLO', 'Half-Zip Sleeveless Dress', 'https://www.uniqlo.com/us/en/products/E479683-000/00', '用半拉链和无袖描述款式差异，避免标题只写笼统的连衣裙。'],
  ['服装', '连衣裙', 'UNIQLO', 'Ultra Stretch AIRism Sleeveless Dress', 'https://www.uniqlo.com/us/en/products/E462587-000/00?colorDisplayCode=01', '把面料系列、款式和版型信息分层呈现，功能声称需自家依据。'],
  ['服装', '连衣裙', 'AUSELILY', 'Wrap Midi Dress', 'https://us.amazon.com/dp/B0G3875JRG/ref=emc_bcc_2_i', '页面将领型、袖型和使用场景写得具体；可以学习信息选择，标题仍可删去重复描述。'],
  ['箱包', '登机箱', 'Travelpro', 'Platinum Elite Carry-On Spinner', 'https://travelpro.com/collections/softside-luggage/products/platinum%C2%AE-elite-21-expandable-carry-on-spinner?variant=19629281706082', '用尺寸与出行用途说明选型，并给登机尺寸条件。'],
  ['箱包', '登机箱', 'Travelpro', 'Platinum Elite International Carry-On Spinner', 'https://travelpro.com/collections/shop-all-luggage/products/platinum%C2%AE-elite-international-expandable-carry-on-spinner', '区分不同出行场景和装载需求，避免对所有航司作承诺。'],
  ['箱包', '登机箱', 'Travelpro', 'Platinum Elite Carry-On Hardside Spinner', 'https://travelpro.com/products/platinum-elite-hardside-carry-on-expandable-luggage-hardside-spinner-suitcase?variant=32062755209314', '分开写外部尺寸、箱体尺寸和容量，减少买家误读。'],
  ['箱包', '登机箱', 'Travelpro', 'Maxlite 5 Carry-On Spinner', 'https://travelpro.com/collections/maxlite%C2%AE-softside-luggage/products/maxlite%C2%AE-5-21-expandable-carry-on-spinner', '突出使用时的轮组和扩容方式，用量化规格支撑卖点。'],
  ['箱包', '托运行李箱', 'Travelpro', 'Crew Classic Medium Check-In Spinner', 'https://travelpro.com/collections/softside-luggage/products/crew%E2%84%A2-classic-medium-check-in-expandable-spinner', '将中型、托运和可扩展写清，再解释适用出行场景。'],
  ['箱包', '登机箱', 'Samsonite', 'Freeform Carry-On Spinner', 'https://shop.samsonite.com/luggage-carry-on-luggage/freeform-carry-on-spinner/78255XXXX.html?cgidmaster=fall-travel-favorites&dwvar_78255XXXX_color=78255B170', '按登机规格、硬壳和轮组组织信息，品牌系列与功能点分开阅读。'],
  ['箱包', '托特包', 'BAGGU', 'Cloud Bag Leopard', 'https://baggu.com/products/cloud-bag-leopard', '将图案做颜色变体，具体容量和日常用途可放在商品详情。'],
  ['箱包', '托特包', 'BAGGU', 'Standard Baggu Black', 'https://baggu.com/products/standard-baggu-black', '以常见携带用途帮助买家理解袋型；尺寸和收纳方式适合结构化呈现。'],
  ['箱包', '斜挎包', 'BAGGU', 'Medium Nylon Crescent Bag Fig', 'https://baggu.com/products/medium-nylon-crescent-bag-fig-3', '标题一次说明尺寸、面料和形状，变体信息独立列出。'],
  ['箱包', '登机箱', 'Amazon Essentials', '21-inch Hardside Carry-On', 'https://www.amazon.com/dp/B0711DPSXT', '先写尺寸与硬壳箱型，再用扩展前后的容量说明功能。'],
];

export function references(workspace) {
  const edits = workspace.referenceEdits ?? {};
  const defaults = seed.map(([category, type, brand, name, url, note], index) =>
    ({ id: 'R' + (index + 1), category, type, brand, name, url, note,
      origin: new URL(url).hostname.endsWith('.amazon.com') ? 'Amazon 商品页' : '品牌官网' }));
  const ids = new Set(defaults.map(item => item.id));
  return [...defaults.map(item => ({ ...item, ...edits[item.id] })), ...Object.values(edits).filter(item => !ids.has(item.id))]
    .filter(item => !item.deleted);
}

export function saveReference(workspace, input) {
  const previous = references(workspace).find(item => item.id === input.id);
  if (input.id && !previous) return false;
  const edits = workspace.referenceEdits ??= {};
  if (input.action === 'delete' && previous) { edits[previous.id] = { ...previous, deleted: true }; return true; }
  if (input.action !== 'save' || !['服装', '箱包'].includes(input.category)) return false;
  const limits = { type: 24, brand: 60, name: 140, url: 500, note: 700 };
  if (!Object.entries(limits).every(([key, max]) => typeof input[key] === 'string' && input[key].trim() && input[key].length <= max)) return false;
  let url;
  try { url = new URL(input.url); } catch { return false; }
  if (url.protocol !== 'https:' || url.username || url.password) return false;
  const id = previous?.id ?? randomUUID();
  edits[id] = { id, category: input.category, origin: previous?.url === url.href ? previous.origin : '用户维护',
    ...Object.fromEntries(Object.keys(limits).map(key => [key, input[key].trim()])), url: url.href };
  return true;
}
