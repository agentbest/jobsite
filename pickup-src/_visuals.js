/* 特集画像のアートディレクション。2026-12-04: 全ページの画像刷新依頼。
   AI生成の架空の空間。企業の実際の施設・オフィスを示すものではない。 */
const companies = {
  '3-shake':'technology', architex:'architecture', beyondwell:'consulting',
  bpio:'consulting', bridgeone:'sales', eforce:'engineer', channel:'technology', datax:'technology',
  estie:'architecture', feriest:'sales', finatext:'pm', frogwell:'consulting',
  globalway:'pm', hal:'engineer', 'keis-software':'engineer', levacari:'sales',
  loglass:'executive', lts:'consulting', macp:'ma', ninae:'fde', nohara:'architecture',
  northsand:'consulting', plex:'sales', upsider:'technology', vantage:'sales',
  varietas:'technology', willgate:'ma', wisevine:'public-finance',
};
const themes = {pm:'pm', consulting:'consulting', 'it-consulting':'technology',
  ma:'ma', fde:'fde', executive:'executive', engineer:'engineer', 'engineer-career':'technology', sales:'sales', zaiseika:'public-finance', embedded:'technology'};
const descriptions = {
  architecture:'ガラス建築と朝の光', pm:'プロジェクトを構想するスタジオ',
  consulting:'都市を望むボードルーム', technology:'精密に並ぶサーバーラック',
  ma:'建築をつなぐガラスのブリッジ', fde:'現場の技術を支えるワークスペース',
  executive:'都市を見渡すワークスペース', engineer:'開発に向き合うデスク',
  sales:'対話のためのビジネスラウンジ', 'public-finance':'光が差し込む公共建築の階段',
};
function applyVisuals(d, type) {
  const key = (type === 'company' ? companies : themes)[d.slug] || 'architecture';
  const alt = k => `${descriptions[k]}（AI生成のイメージ・実際の企業施設ではありません）`;
  const result = {...d, hero:{...d.hero, img:`visual:${key}`}, closingImg:'visual:architecture', credits:''};
  if (d.about) {
    const aboutKey = ['architecture','ma','public-finance'].includes(key) ? 'executive' : 'architecture';
    result.about = {...d.about, img:`visual:${aboutKey}`, alt:alt(aboutKey)};
  } else if (type === 'feature') result.about = {img:'visual:architecture', alt:alt('architecture')};
  if (d.work) result.work = {...d.work, img:`visual:${key}`, alt:alt(key)};
  if (d.fit) result.fit = {...d.fit, img:'visual:sales', alt:alt('sales')};
  if (d.selection) result.selection = {...d.selection, img:'visual:consulting'};
  return result;
}
module.exports = {applyVisuals};
