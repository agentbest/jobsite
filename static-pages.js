// 静的ページの生成（rebuild.js から呼ばれる）
//
//   job/<求人ID>/index.html   … 求人1件ずつの本物のページ（JobPosting 構造化データ・求人ごとの title/OGP 付き）
//   jobs/<職種>/index.html    … 職種の求人一覧（例 /jobs/engineer/）
//   jobs/<職種>/<勤務地>/     … 職種×勤務地の求人一覧（例 /jobs/engineer/tokyo/。新規は LP_MIN 件以上、公開中は LP_KEEP 件以上で維持）
//   area/<勤務地>/index.html  … 勤務地の求人一覧（例 /area/osaka/）
//   company/<企業ID>/ ・ company/ … 企業ページ・企業一覧（company-pages.js。求人が0件でも消さない）
//   sitemap.xml / robots.txt
//   assets/site.css           … template.html の <style> をそのまま書き出したもの（静的ページはこれを読む）
//
// なぜ作るか（2026-09-12）: index.html は1枚の HTML で、求人詳細は ?job= を JS で開く作り。
// Google から見ると「一覧1ページ」しか無く、5,700件の求人は検索に載っていなかった。
// 求人ごとに素の HTML を置き、JobPosting の構造化データを付けて Google しごと検索の入口にする。
//
// ⚠ 見た目は template.html の CSS をそのまま使う（assets/site.css）。クラス名は検索画面の求人詳細と同じ。
//    template.html 側でクラス名を変えたら、ここと job-template.html も直すこと。
// 文言（応募CTAの注記・担当者紹介）は template.html の ctaHtml() / author から readFragment() で読む（2026-09-21〜）。
//    ここには持たない。template.html 側を直せば静的ページにも反映される。
// ⚠ 生成物（job/ jobs/ area/ sitemap.xml assets/site.css）は直接編集しない。次の rebuild で消える。
const fs = require('fs'), path = require('path');
const { salHintOf, NONE_TEXT: SAL_NONE_TEXT } = require('./salary-hint');   /* 年収が空の求人の表示（backlog #26） */

const SITE = 'https://jobs.agent-best.net';
const LP_MIN = 10;          /* 職種×勤務地ページを作る最低件数。少ないページを量産しても検索には載らない */
const LP_KEEP = 5;          /* 一度作った一覧ページは、この件数までは残す。10件前後を行き来するたびに
                               ページが消えたり出たりすると、Googleには404→復活が繰り返し見える（2026-10-12、
                               /area/akita/ などがSearch Consoleの404に並んだ）。作る基準と消す基準をずらして止める */
const LP_LIST_MAX = 50;     /* 一覧ページに並べる求人の上限（残りは「すべて見る」で検索画面へ） */
const RELATED_MAX = 6;      /* 求人ページの「同じ職種の求人」の件数 */
/* メインキーワード用のハブページ（feature/<slug>/・2026-10-15）。職種×勤務地の一覧は機械的に増えるが、
   「年収1000万 求人」「スタートアップ 転職」のような主要な検索語は、少数のページに説明文・基準・よくある質問を
   書いて集中させる。記事を量産せず、ここを育てる（松岡さんの方針：量より質）。
   ⚠ slug は URL。変えると評価がリセットされる。フッターの「特集」リンク（4テンプレ）と揃えること。
   allHref は検索画面の入口（?feature= / ?tag=）。件数が HUB_MIN を割ったハブは作らない。 */
const HUB_MIN = 20;
const hasTag = (j, names) => (j.tags || []).some(t => names.includes(t));
const HUBS = [
  { slug: 'salary-1000', kw: '年収1000万円以上', title: '年収1000万円以上の求人', test: j => (j.salaryMin || 0) >= 1000, allHref: '/?tag=salary-1000',
    lead: ['提示年収の<b>下限</b>が1,000万円以上の求人だけを集めています。上限だけが1,000万円を超える求人（「600〜1,200万円」など）は含めていません。上限は経験次第・インセンティブ込みのことが多く、実際の提示が1,000万円に届かないケースが少なくないためです。',
      '年収1,000万円以上のポジションは、コンサルティングファーム、M&A・金融、外資系、事業会社の管理職・専門職に集まります。20代・30代で届かせるには、年次よりも「何を任されてきたか」が問われます。ここに並ぶ求人の必須条件を見比べると、自分の経験がどこで評価されるかの目安になります。'],
    faq: [['ここに載っている求人は、年収1,000万円が確約されていますか？', '確約ではありません。企業が提示している年収レンジの下限が1,000万円以上という意味で、最終的な金額は選考での評価によって決まります。'],
      ['20代でも応募できますか？', '年齢で区切っている求人はほとんどありません。求められるのは年次ではなく経験の中身です。応募の前に、通過の見込みを担当者と確認することもできます。'],
      ['掲載されていない求人もありますか？', 'あります。年収が高いポジションほど非公開で動くことが多く、ここに載っているのは一部です。']] },
  { slug: 'startup', kw: 'スタートアップ・ベンチャー', title: 'スタートアップ・メガベンチャーの求人', test: j => hasTag(j, ['スタートアップ', 'メガベンチャー']), allHref: '/?tag=startup',
    lead: ['スタートアップとメガベンチャーの求人を集めています。年収レンジも求人ごとに載せているので、「ベンチャーに行くと年収が下がる」という前提にとらわれず、条件を見比べて探せます。',
      'スタートアップでは、1人が受け持つ範囲が広く、職種の境目もあいまいです。そのぶん、事業の立ち上げや組織づくりに早い段階から関われます。一方で、仕組みが整っていないことも多いため、求人の「仕事内容」だけでなく、会社の事業フェーズや資金調達の状況もあわせて確認することをおすすめします。'],
    faq: [['スタートアップとメガベンチャーの違いは何ですか？', 'ここでは、創業から間もなく事業や組織をこれから伸ばす段階の会社をスタートアップ、すでに規模が大きくなったベンチャー出身の企業をメガベンチャーとしています。'],
      ['ストックオプションのある求人はありますか？', 'あります。求人ごとのタグに「ストックオプションあり」と出ているものが該当します。条件は会社ごとに異なるため、選考の中で確認してください。'],
      ['大企業からスタートアップへの転職は不利になりますか？', '不利とは限りません。大企業で身につけた業務の型や管理の経験を求めている会社もあります。何を持ち込めるかを整理しておくことが大切です。']] },
  { slug: 'manager', kw: '管理職・マネージャー', title: '管理職・マネージャーの求人', test: j => hasTag(j, ['マネージャー候補', '幹部・経営幹部候補']), allHref: '/?feature=executive-candidate',
    lead: ['チームや組織を任されるマネージャー・管理職候補の求人を集めています。現職でプレイヤーとして成果を出していて、次はマネジメントに進みたい方に向けた特集です。',
      'マネージャー採用では、部下の人数よりも「何をどう変えたか」が問われます。リーダー経験が浅くても、プロジェクトを率いた経験や、後輩の育成に関わった経験が評価されることがあります。求人の「求める人物像」の欄に、その会社が期待するマネージャー像が書かれています。'],
    faq: [['マネジメント経験がなくても応募できますか？', '「マネージャー候補」の求人には、入社後に経験を積んでから任せる前提のものもあります。必須条件の欄で確認してください。'],
      ['年齢の目安はありますか？', '年齢で区切っている求人はほとんどありません。20代後半から30代で管理職候補として採用される例もあります。'],
      ['掲載されていない求人もありますか？', 'あります。組織の要になるポジションほど非公開で募集されることが多く、ここに載っているのは一部です。']] },
  { slug: 'english', kw: '英語を活かせる・外資系', title: '英語を活かせる・外資系企業の求人', test: j => hasTag(j, ['英語を活かせる', '外資系企業']), allHref: '/?tag=english-skill',
    lead: ['英語を業務で使う求人と、外資系企業の求人を集めています。海外拠点とのやりとり、英文の資料作成、海外顧客の担当など、使う場面は求人によって異なります。',
      '「英語力」として求められる水準は、TOEICの点数よりも、実務で何をしてきたかで判断されることが多くなっています。会議に出る、交渉する、文書を読むなど、自分が英語で何をできるかを具体的に言えるようにしておくと、選考で伝わりやすくなります。'],
    faq: [['TOEICの点数はどのくらい必要ですか？', '求人によって異なります。点数の目安が書かれている求人もありますが、多くは実務での使用経験を重視しています。必須条件の欄で確認してください。'],
      ['外資系企業の面接は英語で行われますか？', '一部の選考が英語で行われることがあります。選考の流れは求人の「選考プロセス」の欄で確認できます。'],
      ['英語に自信がなくても応募できますか？', '「英語を活かせる」の求人には、読み書きが中心で会話はあまり使わないものもあります。どの程度使うかは担当者から確認することもできます。']] },
  { slug: 'full-remote', kw: 'フルリモート', title: 'フルリモート可の求人', test: j => hasTag(j, ['フルリモート可']), allHref: '/?feature=full-remote',
    lead: ['出社を前提とせず、原則リモートで働ける求人を集めています。住む場所に縛られずに仕事を選びたい方、首都圏以外から首都圏の企業に転職したい方に向けた特集です。',
      'フルリモートと書かれていても、入社直後の研修期間や月に数回の出社日が設けられていることがあります。また、居住地に条件がある求人もあります。勤務地と勤務時間の欄をあわせて確認してください。'],
    faq: [['完全に出社なしで働けますか？', '求人によって異なります。研修期間だけ出社する、月に数回集まる日があるなどの条件がある場合があります。'],
      ['地方に住んだまま応募できますか？', 'できる求人が多くあります。ただし、居住地を限定している求人もあるため、勤務地の欄を確認してください。'],
      ['リモート勤務でも評価は変わりませんか？', '評価の仕組みは会社ごとに異なります。選考の中で、成果の見られ方や上司とのやりとりの頻度を確認しておくと安心です。']] },
  /* 2026-11-11 追加（トップの特集とページ下のリンクを揃えたとき） */
  { slug: 'generative-ai', kw: '生成AI・LLM', title: '生成AI・LLMに携わる求人', test: j => hasTag(j, ['生成AI・LLM']), allHref: '/?feature=generative-ai',
    lead: ['生成AI・大規模言語モデル（LLM）に関わる求人を集めています。AIを組み込んだプロダクトの開発だけでなく、生成AIを使った業務改革の推進、AIサービスの営業・導入支援、AI領域のコンサルティングなど、職種は幅広くあります。',
      '生成AIの求人では、AIそのものの研究経験よりも、「AIを使って何を良くしたか」が問われることが多くなっています。エンジニアであればAPIを使った実装や評価の経験、ビジネス職であれば業務への導入や効果の検証に関わった経験が評価されやすい傾向があります。'],
    faq: [['AIの研究や開発の経験がなくても応募できますか？', '応募できる求人があります。営業・企画・導入支援などのビジネス職では、AIの専門知識よりも、顧客の業務を理解して導入を進めた経験が重視されることがあります。必須条件の欄で確認してください。'],
      ['どのような会社が募集していますか？', 'AIを自社サービスの中心に置くスタートアップのほか、SaaS企業、コンサルティングファーム、大手企業のDX部門などが募集しています。'],
      ['掲載されていない求人もありますか？', 'あります。立ち上げ段階のポジションは非公開で募集されることも多く、ここに載っているのは一部です。']] },
];

/* 職種の大分類 → URL のスラッグ。⚠ 変えると URL が変わる（検索エンジンの評価がリセットされる）。
   ここに無い大分類はページを作らず、ビルド時に名指しで警告する。 */
const GROUP_SLUG = {
  'エンジニア':'engineer', '営業':'sales', 'プロジェクト管理':'project-management', '電気・電子':'electrical',
  'その他':'other', '管理':'corporate', '機械':'mechanical', 'マーケティング':'marketing', '小売・飲食':'retail-food',
  'コンサルタント':'consultant', '事業企画':'business-planning', 'ITコンサルタント':'it-consultant', '人事':'hr',
  '施工管理':'construction-management', '経営企画':'corporate-planning', '制作・クリエイティブ':'creative',
  '建築・土木':'architecture-civil', 'インターネットサービス':'internet-service', '不動産':'real-estate', '金融':'finance',
  '広告':'advertising', '教師・講師・インストラクター':'instructor', '物流・購買・貿易':'logistics', 'デザイン':'design',
  '経営':'executive', '交通・運輸':'transport', '半導体':'semiconductor', '士業':'professional', '食品':'food',
  '旅行・ホテル':'travel-hotel', '医療・看護・薬剤':'medical',
  /* 2026-10-11 ジョブミル・CBの合併で増えた大分類 */
  '管理・人事・経理':'back-office', 'ゲーム':'game', '保育':'childcare', '日用品':'daily-goods',
};
/* 職種の大分類 → コーポレートの転職メディア（www.agent-best.net/media/hub/<hub>/）。
   求人サイトから転職ノウハウ記事への導線が0本だったので足した（2026-10-01）。
   逆向き（記事→求人一覧）の対応表は agentbest-lp の src/lib/jobsLink.ts。片方を変えたらもう片方も見る。 */
const MEDIA = 'https://www.agent-best.net/media/';
const MEDIA_HUBS = {
  'engineer': [['バックエンドエンジニア','backend-engineer'],['インフラエンジニア','infra-engineer'],['データエンジニア','data-engineer'],['テックリード','tech-lead']],
  'project-management': [['プロジェクトマネージャー','project-manager'],['PMO','pmo'],['スクラムマスター','scrum-master']],
  'business-planning': [['事業企画','business-planning'],['プロダクトマネージャー','product-manager'],['事業開発','bizdev']],
  'design': [['UI/UXデザイナー','uiux-designer'],['プロダクトデザイナー','product-designer']],
  'it-consultant': [['ITコンサルタント','it-consultant'],['DXコンサルタント','dx-consultant'],['SAPコンサルタント','sap-consultant']],
  'consultant': [['戦略コンサルタント','strategy-consultant'],['総合コンサルタント','big4-consultant'],['M&Aアドバイザー','ma-advisor']],
  'finance': [['投資銀行','ib-analyst'],['PEファンド','pe-investor'],['ベンチャーキャピタル','venture-capitalist']],
  'sales': [['SaaS営業','saas-sales'],['エンタープライズ営業','enterprise-sales'],['カスタマーサクセス','customer-success']],
  'marketing': [['Webマーケター','web-marketer'],['マーケティングマネージャー','marketing-manager'],['広報・PR','pr']],
  'corporate-planning': [['経営企画','corporate-planning']],
  'executive': [['CxO','cxo']],
  'hr': [['人事・HRBP','hrbp'],['採用担当','recruiter']],
  'corporate': [['法務','legal']],
  'back-office': [['人事・HRBP','hrbp'],['法務','legal']],
  'internet-service': [['SaaS業界','saas-industry'],['生成AI・AI業界','ai-industry'],['メガベンチャー','megaventure-industry']],
};
const mediaUtm = (medium) => `utm_source=jobs&utm_medium=${medium}`;
/* 一覧ページ・求人ページの下に置く「転職ノウハウ」ブロック。対応が無い職種は記事トップと事例集だけ */
function mediaBlock(gslug, label, medium){
  const hubs = MEDIA_HUBS[gslug] || [];
  const links = hubs.map(([nm, h]) => `<a href="${MEDIA}hub/${h}/?${mediaUtm(medium)}">${esc(nm)}の転職ガイド</a>`);
  links.push(`<a href="https://www.agent-best.net/cases/?${mediaUtm(medium)}">「どこから、どこへ」転職事例集</a>`);
  if(!hubs.length) links.push(`<a href="${MEDIA}?${mediaUtm(medium)}">転職メディア（転職ノウハウ記事）</a>`);
  return `<nav class="lp__nav" aria-label="転職ノウハウ"><p>${esc(label)}の転職ノウハウ</p><div class="lp__pills">${links.join('')}</div></nav>`;
}
/* 求人の職種（jobCategory の「（」より前）→ 転職メディアの職種ハブ。求人ページの「応募前に読む」に使う。
   はっきり対応する職種だけを書く（個人営業・機械設計など、メディアに該当ハブが無い職種は何も出さない）。2026-10-01 時点で求人の約7割をカバー */
const JOBCAT_HUB = {
  '法人営業': 'enterprise-sales', 'プロジェクトマネージャー': 'project-manager', 'SE': 'backend-engineer',
  'インフラエンジニア': 'infra-engineer', 'デジタルマーケティング': 'digital-marketer', 'システムコンサルタント': 'it-consultant',
  '事業企画・事業統括': 'business-planning', '経理': 'finance', '財務': 'finance', '経営企画・経営戦略': 'corporate-planning',
  'バックエンドエンジニア': 'backend-engineer', 'フロントエンドエンジニア': 'frontend-engineer', '戦略コンサルタント': 'strategy-consultant',
  '新規事業企画・事業開発': 'bizdev', '情報システムエンジニア': 'corporate-it', 'データサイエンティスト': 'data-scientist',
  '採用': 'recruiter', 'インサイドセールス・内勤営業': 'inside-sales', 'QA/テスター': 'qa-engineer', '法務・コンプライアンス': 'legal',
  '機械学習エンジニア': 'ml-engineer', 'カスタマーサクセス': 'customer-success', '広報・PR・広告宣伝': 'pr',
  '業務プロセスコンサルタント': 'business-consultant', 'プロダクトマネージャー': 'product-manager', '組織・人事コンサルタント': 'hr-consultant',
  '制度企画・組織開発': 'hrbp', 'プリセールスエンジニア': 'presales', 'プリセールス・技術営業': 'presales',
  '代理店営業・アライアンス': 'partner-sales', 'M&A': 'ma-advisor', '組み込みエンジニア': 'embedded-engineer',
  '財務・会計コンサルタント': 'fas-consultant', 'セキュリティコンサルタント': 'security-consultant', 'UI/UXデザイナー': 'uiux-designer',
  'CTO/VPoE': 'cto-vpoe', 'パッケージ導入コンサルタント': 'erp-consultant', 'スマートフォンエンジニア': 'mobile-engineer', 'CFO': 'cxo',
};
function jobHubOf(cat){
  const s = String(cat || '');
  if(/^SE（制御・組み込み系）/.test(s)) return 'embedded-engineer';
  return JOBCAT_HUB[s.split('（')[0].trim()] || null;
}
/* 求人の掲載期限＝ビルド日の翌月末（JST）。JobPosting.validThrough に入れる */
const VALID_THROUGH = (() => { const d = new Date(Date.now() + 9 * 3600e3); const e = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 2, 0)); return e.toISOString().slice(0, 10) + 'T23:59:59+09:00'; })();
const PREF_SLUG = {
  '北海道':'hokkaido','青森県':'aomori','岩手県':'iwate','宮城県':'miyagi','秋田県':'akita','山形県':'yamagata','福島県':'fukushima',
  '茨城県':'ibaraki','栃木県':'tochigi','群馬県':'gunma','埼玉県':'saitama','千葉県':'chiba','東京都':'tokyo','神奈川県':'kanagawa',
  '新潟県':'niigata','富山県':'toyama','石川県':'ishikawa','福井県':'fukui','山梨県':'yamanashi','長野県':'nagano','岐阜県':'gifu',
  '静岡県':'shizuoka','愛知県':'aichi','三重県':'mie','滋賀県':'shiga','京都府':'kyoto','大阪府':'osaka','兵庫県':'hyogo','奈良県':'nara',
  '和歌山県':'wakayama','鳥取県':'tottori','島根県':'shimane','岡山県':'okayama','広島県':'hiroshima','山口県':'yamaguchi',
  '徳島県':'tokushima','香川県':'kagawa','愛媛県':'ehime','高知県':'kochi','福岡県':'fukuoka','佐賀県':'saga','長崎県':'nagasaki',
  '熊本県':'kumamoto','大分県':'oita','宮崎県':'miyazaki','鹿児島県':'kagoshima','沖縄県':'okinawa',
};
/* 地域ブロック。template.html の AREA_BLOCKS と同じ並び・同じ名前（検索画面の ?area= に渡すため）。
   北海道はブロック名と県名が同じなので、ブロックとしては作らず県のページだけにする。 */
const BLOCKS = [
  ['関東', 'kanto', ['東京都','神奈川県','埼玉県','千葉県','茨城県','栃木県','群馬県']],
  ['関西', 'kansai', ['大阪府','京都府','兵庫県','滋賀県','奈良県','和歌山県']],
  ['東海', 'tokai', ['愛知県','静岡県','岐阜県','三重県']],
  ['九州・沖縄', 'kyushu-okinawa', ['福岡県','熊本県','長崎県','鹿児島県','大分県','宮崎県','佐賀県','沖縄県']],
  ['東北', 'tohoku', ['宮城県','福島県','岩手県','青森県','山形県','秋田県']],
  ['中国', 'chugoku', ['広島県','岡山県','山口県','鳥取県','島根県']],
  ['北陸・甲信越', 'hokuriku-koshinetsu', ['石川県','長野県','新潟県','福井県','富山県','山梨県']],
  ['四国', 'shikoku', ['愛媛県','香川県','高知県','徳島県']],
];

/* ---------- template.html から定数を読む（応募先・Calendly・LINE などを二重に持たないため） ---------- */
/* 求人票の細かい項目の組み立て（detailParts）は template.html の DETAIL_ROWS の範囲をそのまま使う（2026-12-26） */
function readDetailParts(tpl){
  const m = tpl.match(/\/\* DETAIL_ROWS:start[\s\S]*?DETAIL_ROWS:end \*\//);
  if(!m) throw new Error('template.html に DETAIL_ROWS の範囲が見つかりません');
  return new Function(m[0] + '\nreturn detailParts;')();
}
function readConst(tpl, name){
  const m = tpl.match(new RegExp(`const ${name}\\s*=\\s*("([^"\\\\]|\\\\.)*"|'([^'\\\\]|\\\\.)*')`));
  if(!m) throw new Error(`template.html に const ${name} が見つかりません`);
  return new Function(`return ${m[1]}`)();
}
/* template.html の HTML 断片をそのまま使う（CTA の注記・担当者紹介の文章を2か所に持たないため）。
   <p class="クラス名">…</p> を1つだけ取る。中に ${…} が無い断片にだけ使うこと。 */
function readFragment(tpl, cls){
  const m = tpl.match(new RegExp(`<p class="${cls}">[\\s\\S]*?</p>`));
  if(!m) throw new Error(`template.html に <p class="${cls}"> が見つかりません`);
  if(/\$\{/.test(m[0])) throw new Error(`template.html の <p class="${cls}"> に \${…} が含まれています（静的ページでは展開できません）`);
  return m[0];
}
function readObject(tpl, name){
  const m = tpl.match(new RegExp(`const ${name}\\s*=\\s*\\{([\\s\\S]*?)\\n\\};`));
  if(!m) throw new Error(`template.html に const ${name} が見つかりません`);
  return new Function(`return {${m[1]}}`)();
}

/* ---------- template.html と同じ整形（表示が食い違わないように、同じ規則で書いてある） ---------- */
const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const MD_ESC = /\\([!-\/:-@\[-\x60{-~])/g;
const MD_ESC_HTML = /\\(&amp;|&quot;|&#39;|&lt;|&gt;|[!-\/:-@\[-\x60{-~])/g;
const YEN = /\\(?=[0-9])/g;
const mdUnesc = s => String(s == null ? '' : s).replace(YEN, '￥').replace(MD_ESC, '$1');
function rich(src){
  if(!src) return '';
  const t = String(src).replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  const lines = t.split('\n');
  let html = '', listBuf = [], para = [];
  const inline = s => {
    s = esc(s);
    s = s.replace(/&lt;(https?:\/\/[^\s&>]+)&gt;/g, '<a href="$1" target="_blank" rel="noopener">$1</a>');
    s = s.replace(/(^|[^"=\/])(https?:\/\/[^\s<)）"]+)/g, (m, p, u) => p + '<a href="' + u + '" target="_blank" rel="noopener">' + u + '</a>');
    s = s.replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>');
    s = s.replace(/(^|[^*])\*([^*\n]+)\*(?!\*)/g, '$1<strong>$2</strong>');
    s = s.replace(YEN, '￥').replace(MD_ESC_HTML, '$1');
    return s;
  };
  const flushList = () => { if(listBuf.length){ html += '<ul>' + listBuf.map(x => '<li>' + inline(x) + '</li>').join('') + '</ul>'; listBuf = []; } };
  const flushPara = () => { if(para.length){ html += '<p>' + para.map(inline).join('<br>') + '</p>'; para = []; } };
  for(const raw of lines){
    const line = raw.replace(/\s+$/, '').replace(/\\+$/, '').trim();
    if(!line){ flushList(); flushPara(); continue; }
    const hm = line.match(/^(#{2,4})\s+(.*)$/);
    if(hm){ flushList(); flushPara(); const tag = hm[1].length >= 4 ? 'h5' : 'h4'; html += '<' + tag + '>' + inline(hm[2]) + '</' + tag + '>'; continue; }
    const bm = line.match(/^(?:[-*＊]|・|●|◦|‣)\s*(.*)$/);
    if(bm){ flushPara(); listBuf.push(bm[1]); continue; }
    flushList(); para.push(line);
  }
  flushList(); flushPara();
  return html;
}
/* 構造化データ・meta description 用の素の文（Markdown を落として1行にする） */
function plain(src, max){
  const t = String(src || '').replace(/\r/g, '')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '').replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/^#{1,6}\s*/gm, '').replace(/^\s*[-*・–—]\s*/gm, '').replace(/[*_`>|\\]/g, '')
    .replace(/([。！？」』）])\s+/g, '$1')   /* 会社概要の段落の改行が「。 」の空白にならないように（2026-11-19） */
    .replace(/\s+/g, ' ').trim();
  return max && t.length > max ? t.slice(0, max) + '…' : t;
}
/* JobPosting の jobLocation。都道府県は areas（Airtable の列が正）、市区町村は勤務地の原文に「都道府県＋市区町村」と並んで書かれているものだけ拾う。
   勤務地の原文は住所になっていないことが多い（「東京都内（詳細は面談時に）」「在宅勤務あり」など）ので、原文をそのまま streetAddress には入れない。
   ただし「〒220-8509 神奈川県横浜市西区みなとみらい…」のように郵便番号つきで住所が書かれていれば、それを postalCode・streetAddress に使う（2026-11-24・Search Console の推奨項目の警告への対応）。
   都道府県が1つも決まらず、勤務地に「本社」と書かれている求人だけ、企業DBの本社住所を使う（「本社（飯田橋オフィス）」「本社またはリモート」など）。
   ⚠ 「本社」の語が無い求人に本社住所を当てない（取引先構内・全国の求人が本社の県で出てしまうため。勤務地の絞り込みと同じ方針）。
   勤務地が複数なら Place を並べる（最大10）。 */
const LOC_RE = /(北海道|東京都|大阪府|京都府|[一-龥]{2,3}県)\s*([一-龥々ぁ-んァ-ヶー]{1,8}?(?:区|町|市(?!市)|村(?!市)))/g;  /* 市・村の後ろの否定先読みは「四日市市」「羽村市」を途中で切らないため */
const LOC_NG = new Set(['地', '全', '各', '同', '近隣', '周辺', '他', '都', '府', '県', '首都', '都心', '内', '内の']);
/* 郵便番号つきの住所。〒の直後（改行・空白・「/」をはさんでもよい）に都道府県から始まる住所が続くものだけ */
const ZIP_RE = /〒\s*(\d{3})\s*[-ー－‐―]\s*(\d{4})[\s\/／]*(北海道|東京都|大阪府|京都府|[一-龥]{2,3}県)([^\n]*)/g;
const CITY_HEAD = /^((?:[一-龥々ぁ-んァ-ヶー]{1,5}郡)?[一-龥々ぁ-んァ-ヶー]{1,6}?(?:市(?!市)(?:[一-龥々ぁ-んァ-ヶー]{1,4}?区)?|区|町|村))(.+)$/;
function postalPlaces(text){
  const out = [];
  const norm = String(text || '').replace(/\r/g, '').replace(/[０-９]/g, c => String.fromCharCode(c.charCodeAt(0) - 0xFEE0)).replace(/　/g, ' ').replace(/[​-‍﻿]/g, '');
  for(const m of norm.matchAll(ZIP_RE)){
    const pref = m[3];
    /* 住所の続きは「／」「（」「・アクセス」などで切る */
    const rest = m[4].split(/[\/／（(【▍◆■※<"＂]|\s{2,}|アクセス/)[0].replace(/^[\s:：]+/, '').replace(/[)）\]】」]+\s*$/, '').trim();
    const c = rest.match(CITY_HEAD);
    if(!PREF_SLUG[pref] || !c) continue;
    const street = c[2].trim().slice(0, 80);
    if(!/\d|丁目|番地/.test(street)) continue;   /* 番地の無いものは住所として不完全なので使わない */
    out.push({ pref, city: c[1], zip: `${m[1]}-${m[2]}`, street });
  }
  return out;
}
const { workLoc } = require('./work-location');
function jobPlaces(j, co){
  const prefs = (j.areas || []).filter(p => PREF_SLUG[p]);
  const place = (pref, city, zip, street) => ({ '@type': 'Place', address: Object.assign({ '@type': 'PostalAddress', addressCountry: 'JP' },
    pref ? { addressRegion: pref } : {}, city ? { addressLocality: city } : {}, street ? { streetAddress: street } : {}, zip ? { postalCode: zip } : {}) });
  const seen = new Set(), out = [];
  /* Airtable の 勤務地_〜 の4列（2026-11-24〜）が正。入っていれば最初の Place にする（勤務地（都道府県）での絞り込みはかけない） */
  const ad = j.addr;
  if(ad && PREF_SLUG[ad.pref]){
    seen.add(ad.pref + (ad.city || '') + (ad.street || ''));
    out.push(place(ad.pref, ad.city, /^\d{3}-\d{4}$/.test(ad.zip || '') ? ad.zip : '', ad.street));
  }
  const work = workLoc(j.location);   /* 「本社所在地：」の行は働く場所として扱わない */
  for(const a of postalPlaces(work)){
    if(prefs.length && !prefs.includes(a.pref)) continue;
    const key = a.pref + a.city + a.street;
    if([...seen].some(k => k.startsWith(a.pref + a.city))) continue;
    seen.add(key); out.push(place(a.pref, a.city, a.zip, a.street));
  }
  for(const m of plain(work).matchAll(LOC_RE)){
    /* 「勤務地：静岡県静岡県袋井市」のように県名が重なると市区町村側に県名が入るので、頭の県名を外して付け替える */
    let pref = m[1], city = m[2];
    for(let dup; (dup = Object.keys(PREF_SLUG).find(p => city.startsWith(p))); ){ pref = dup; city = city.slice(dup.length); }
    /* 町・村は「〇〇郡〇〇町」と書かれたものだけ（「東京都永田町」「大阪府本町」のような町名を市区町村と取り違えないため） */
    if(/[町村]$/.test(city) && !city.includes('郡')) continue;
    /* 東京都以外の「〇〇区」は政令市の区。市の名前が無いと所在地として不完全なので拾わない */
    if(/区$/.test(city) && pref !== '東京都') continue;
    if(!/^[一-龥々ぁ-んァ-ヶー]+[市区町村]$/.test(city) || /[都道府県]$/.test(city.slice(0, -1)) || /メトロ|駅|線/.test(city)) continue;
    if(!PREF_SLUG[pref] || (prefs.length && !prefs.includes(pref)) || LOC_NG.has(city.slice(0, -1))) continue;
    if([...seen].some(k => k.startsWith(pref + city))) continue;
    seen.add(pref + city); out.push(place(pref, city));
  }
  /* 市区町村が拾えなかった都道府県も Place として残す */
  prefs.forEach(p => { if(![...seen].some(k => k.startsWith(p))) out.push(place(p)); });
  /* 都道府県が決まらず「本社」勤務と書かれていれば、企業DBの本社住所 */
  if(!out.length && co && /本社/.test(work)){
    const a = postalPlaces(co.addr)[0];
    if(a) out.push(place(a.pref, a.city, a.zip, a.street));
    else if(co.pref && PREF_SLUG[co.pref]) out.push(place(co.pref));
  }
  if(!out.length) out.push(place());
  return out.slice(0, 10);
}
/* 市区町村の一覧ページ・検索画面の「市区町村」の単位（2026-11-24・ハチワレさん「都道府県単位や市区町村で検索できるように」）。
   政令市は区をまとめて市にする（「大阪市北区」→「大阪市」）。東京23区・郡部の町村はそのまま。値は「東京都港区」のように都道府県から書く */
function cityUnit(locality){ const m = String(locality || '').match(/^(.+?市)(.+区)$/); return m ? m[1] : String(locality || ''); }
function jobCities(j, co){
  return [...new Set(jobPlaces(j, co).map(p => p.address).filter(a => a.addressRegion && a.addressLocality).map(a => a.addressRegion + cityUnit(a.addressLocality)))];
}
/* 市区町村の一覧ページの URL（/area/<都道府県>/<市区町村>/）。⚠ スラッグを変えると URL が変わる（検索の評価がリセットされる）。
   ここに無い市区町村はページを作らない（件数が LP_MIN を超えたらビルドログに名指しされるので、足す） */
const CITY_SLUG = {
  '東京都千代田区': 'chiyoda', '東京都中央区': 'chuo', '東京都港区': 'minato', '東京都新宿区': 'shinjuku', '東京都文京区': 'bunkyo', '東京都台東区': 'taito',
  '東京都墨田区': 'sumida', '東京都江東区': 'koto', '東京都品川区': 'shinagawa', '東京都目黒区': 'meguro', '東京都大田区': 'ota', '東京都世田谷区': 'setagaya',
  '東京都渋谷区': 'shibuya', '東京都中野区': 'nakano', '東京都杉並区': 'suginami', '東京都豊島区': 'toshima', '東京都北区': 'kita', '東京都荒川区': 'arakawa',
  '東京都板橋区': 'itabashi', '東京都練馬区': 'nerima', '東京都足立区': 'adachi', '東京都葛飾区': 'katsushika', '東京都江戸川区': 'edogawa',
  '東京都武蔵野市': 'musashino', '東京都立川市': 'tachikawa',
  '北海道札幌市': 'sapporo', '北海道千歳市': 'chitose', '北海道広尾郡大樹町': 'taiki', '宮城県仙台市': 'sendai', '岩手県盛岡市': 'morioka', '福島県郡山市': 'koriyama', '福島県双葉郡大熊町': 'okuma',
  '茨城県つくば市': 'tsukuba', '茨城県日立市': 'hitachi', '茨城県ひたちなか市': 'hitachinaka', '栃木県宇都宮市': 'utsunomiya', '栃木県小山市': 'oyama',
  '群馬県高崎市': 'takasaki', '群馬県太田市': 'ota', '埼玉県さいたま市': 'saitama-shi', '埼玉県所沢市': 'tokorozawa', '埼玉県蓮田市': 'hasuda', '埼玉県比企郡滑川町': 'namegawa',
  '千葉県千葉市': 'chiba-shi', '千葉県船橋市': 'funabashi', '千葉県柏市': 'kashiwa',
  '神奈川県横浜市': 'yokohama', '神奈川県川崎市': 'kawasaki', '神奈川県藤沢市': 'fujisawa', '神奈川県厚木市': 'atsugi', '神奈川県大和市': 'yamato', '神奈川県鎌倉市': 'kamakura',
  '新潟県新潟市': 'niigata-shi', '富山県富山市': 'toyama-shi', '石川県金沢市': 'kanazawa', '石川県白山市': 'hakusan', '岐阜県岐阜市': 'gifu-shi',
  '静岡県静岡市': 'shizuoka-shi', '静岡県浜松市': 'hamamatsu', '静岡県沼津市': 'numazu', '静岡県磐田市': 'iwata',
  '愛知県名古屋市': 'nagoya', '愛知県岡崎市': 'okazaki', '愛知県刈谷市': 'kariya', '愛知県豊田市': 'toyota', '愛知県春日井市': 'kasugai', '愛知県小牧市': 'komaki',
  '三重県四日市市': 'yokkaichi', '三重県津市': 'tsu', '滋賀県草津市': 'kusatsu', '京都府京都市': 'kyoto-shi',
  '大阪府大阪市': 'osaka-shi', '大阪府高槻市': 'takatsuki', '大阪府門真市': 'kadoma', '大阪府守口市': 'moriguchi', '大阪府吹田市': 'suita', '大阪府堺市': 'sakai', '大阪府豊中市': 'toyonaka',
  '兵庫県神戸市': 'kobe', '兵庫県加古川市': 'kakogawa', '鳥取県倉吉市': 'kurayoshi', '岡山県岡山市': 'okayama-shi', '岡山県玉野市': 'tamano', '広島県広島市': 'hiroshima-shi',
  '香川県高松市': 'takamatsu', '愛媛県松山市': 'matsuyama', '福岡県福岡市': 'fukuoka-shi', '福岡県大牟田市': 'omuta', '福岡県宮若市': 'miyawaka',
  '長崎県諫早市': 'isahaya', '熊本県熊本市': 'kumamoto-shi', '宮崎県宮崎市': 'miyazaki-shi', '鹿児島県鹿児島市': 'kagoshima-shi', '沖縄県那覇市': 'naha',
};
const cityRel = c => { const p = Object.keys(PREF_SLUG).find(x => c.startsWith(x)); return p && CITY_SLUG[c] ? `area/${PREF_SLUG[p]}/${CITY_SLUG[c]}` : ''; };
/* 画面に出す住所（勤務地・本社所在地）。郵便番号つきで、都道府県・市区町村は一覧ページがあればリンクにする。
   Google 向けの住所（JobPosting）と画面の住所を一致させるため（2026-11-24） */
function addrHtml(ctx, a){
  const pref = a.addressRegion, city = a.addressLocality ? cityUnit(a.addressLocality) : '';
  const prefRel = PREF_SLUG[pref] ? `area/${PREF_SLUG[pref]}` : '', cRel = city ? cityRel(pref + city) : '';
  const link = (rel, text) => rel && ctx.lpExists(rel) ? `<a href="/${rel}/">${esc(text)}</a>` : esc(text);
  const rest = a.addressLocality && city !== a.addressLocality ? a.addressLocality.slice(city.length) : '';
  return `${a.postalCode ? `〒${esc(a.postalCode)} ` : ''}${link(prefRel, pref)}${city ? link(cRel, city) : ''}${esc(rest)}${a.streetAddress ? esc(a.streetAddress) : ''}`;
}
function fmtSalary(j){
  const mn = j.salaryMin, mx = j.salaryMax;
  if(mn != null && mx != null) return mn === mx ? `${mn}万円` : `${mn}〜${mx}万円`;
  if(mx != null) return `〜${mx}万円`;
  if(mn != null) return `${mn}万円〜`;
  /* 年収が空の求人は原文の月給・時給をそのまま（換算しない）か「年収は面談時にご案内」（backlog #26）。template.html の fmtSalary と同じ */
  return salHintOf(j) || SAL_NONE_TEXT;
}
/* 年収の数値が無い求人は見出しを「想定年収」ではなく「給与」にする（backlog #26） */
const salaryHead = j => (j.salaryMin != null || j.salaryMax != null) ? '想定年収' : '給与';
/* meta description 用の一文 */
/* <title>・og:title の括弧。年収の数値か原文の月給・時給があるときだけ（無ければ括弧ごと省く） */
const titleSal = j => (j.salaryMin != null || j.salaryMax != null || salHintOf(j)) ? `（${fmtSalary(j)}）` : '';
const salaryDesc = j => (j.salaryMin != null || j.salaryMax != null) ? `想定年収${fmtSalary(j)}` : (salHintOf(j) ? `${fmtSalary(j)}（年収は面談時にご案内）` : SAL_NONE_TEXT);
/* template.html の salaryNote() と同じ。幅が 1,500万円以上の求人だけ「インセンティブ含む」を添える（backlog #5） */
const SAL_WIDE = 1500;
const salaryNote = j => (j.salaryMin != null && j.salaryMax != null && (j.salaryMax - j.salaryMin) >= SAL_WIDE) ? '<small class="sal-note" title="上限はインセンティブ・歩合を含む想定です">インセンティブ含む</small>'
  : (j.salaryMin == null && j.salaryMax == null && salHintOf(j)) ? '<small class="sal-note" title="求人票に年額の記載が無いため、原文の給与をそのまま載せています">年収は面談時にご案内</small>' : '';   /* 月給・時給だけの求人（backlog #26） */
const EMP_TYPES = ['正社員','契約社員','業務委託','無期雇用派遣','派遣社員','アルバイト・パート','インターン'];
function empList(j){
  const s = (j && j.employment) ? String(j.employment).trim() : '';
  if(!s) return [];
  const hit = EMP_TYPES.filter(t => s.includes(t));
  return hit.length ? hit : [s];
}
/* schema.org の employmentType。契約社員・業務委託は CONTRACTOR、派遣は TEMPORARY */
const EMP_SCHEMA = {'正社員':'FULL_TIME','契約社員':'CONTRACTOR','業務委託':'CONTRACTOR','無期雇用派遣':'TEMPORARY','派遣社員':'TEMPORARY','アルバイト・パート':'PART_TIME','インターン':'INTERN'};
function jobName(j){ return j.position || j.jobCategory || j.title || '求人'; }
/* JobPosting.title 用の求人名（2026-10-25）。Google のしごと検索のガイドラインは title に「職種名だけ」を求め、
   勤務地・給与・会社名・求人コード・過剰な記号（【東京】◆★！など）を入れないよう求めている（守らないと求人の掲載対象から外れることがある）。
   求人票の原文は媒体向けの装飾が多いので、構造化データの title だけ機械的に整える。h1・<title> は原文のまま。
   - 括弧の中を区切り（／・、｜）で分け、勤務地・条件だけの短い部分（PT_ATTR に当たる14文字以下）を落とす。職種名が括弧に入っている求人（【経理】など）は括弧だけ外す
   - 「　※リモート可」のような空白の後ろの注記、先頭の求人コード（25021【…】）、飾り記号を落とす
   - 削りすぎて2文字未満になったら原文に戻す */
const PT_ATTR = /北海道|青森|岩手|宮城|秋田|山形|福島|茨城|栃木|群馬|埼玉|千葉|東京|神奈川|新潟|富山|石川|福井|山梨|長野|岐阜|静岡|愛知|三重|滋賀|京都|大阪|兵庫|奈良|和歌山|鳥取|島根|岡山|広島|山口|徳島|香川|愛媛|高知|福岡|佐賀|長崎|熊本|大分|宮崎|鹿児島|沖縄|札幌|仙台|横浜|川崎|名古屋|神戸|博多|渋谷|新宿|品川|丸の内|大手町|関東|関西|東海|九州|東北|中国・四国|四国|北陸|甲信越|首都圏|全国|勤務|リモート|在宅|テレワーク|上場|プライム|グロース|スタンダード|未経験|経験者|歓迎|急募|募集|中途|新卒|第二新卒|正社員|契約社員|派遣|年収|万円|土日|休日|残業|フレックス|転勤|限定|確約|シニア向け|OK|ＯＫ|可能?$/;
function postingTitle(j){
  const raw = String(jobName(j)).replace(/\s+/g, ' ').trim();
  const s = raw
    .replace(/\s※.*$/, '')
    .replace(/^\d{3,}\s*(?=[【\[［<＜])/, '')
    .replace(/([【\[［〔≪《<＜])([^【\[［〔≪《<＜】\]］〕≫》>＞]{0,80})([】\]］〕≫》>＞])/g, (m, a, body) => {
      const keep = body.split(/[\/／|｜、,]/).map(x => x.trim()).filter(x => x && !(PT_ATTR.test(x) && [...x].length <= 14));
      return keep.length ? ` ${keep.join('／')} ` : ' ';
    })
    .replace(/[【】\[\]［］〔〕≪≫《》＜＞]/g, ' ')
    .replace(/[◆◇■□★☆●○◎♪♦！!※]+/g, ' ')
    .replace(/\s*[\/／|｜_]\s*(?=[\/／|｜]|$)/g, '')
    .replace(/^[\s\/／|｜・、,_＿-]+|[\s\/／|｜・、,_＿-]+$/g, '')
    .replace(/\s{2,}/g, ' ').trim();
  return [...s].length >= 2 ? s : raw;
}
/* meta description の頭（2026-10-25）。求人票の本文は同じ会社の求人で冒頭の会社紹介が同じことが多く、
   本文の頭だけだと description が重複していた（jobs 2,102ページ・skill 1,044ページ）。会社名・求人名・年収・勤務地を先に置いて求人ごとに変える */
function jobDesc(j, co){
  const nm = postingTitle(j), loc = locShort(j);
  const head = `${co}の求人「${[...nm].length > 40 ? [...nm].slice(0, 40).join('') + '…' : nm}」。${salaryDesc(j)}${loc ? `・勤務地${loc}` : ''}。`;
  const body = plain(j.jobContent || j.must || j.companyInfo, Math.max(30, 120 - [...head].length));
  return head + body;
}
function jobGroupOf(v){ const m = String(v || '').match(/（([^（）]+)）\s*$/); return m ? m[1] : 'その他'; }
const CO_TRIM = /^(株式会社|有限会社|合同会社|一般社団法人|特定非営利活動法人)\s*|\s*(株式会社|有限会社|合同会社)$/g;
function coInitial(name){
  const s = (name || '').replace(CO_TRIM, '').trim();
  if(!s) return '?';
  const m = s.match(/[A-Za-z0-9]{1,2}|[^\s]/);
  return m ? m[0].toUpperCase() : '?';
}
/* 掲載開始日と新着マーク（7日以内）。毎朝のビルド時点で判定する（一覧側 template.html の NEW_DAYS と同じ日数） */
const NEW_DAYS = 7;
function postedHtml(d){
  const m = String(d || '').match(/^(\d{4})-(\d{2})-(\d{2})/);
  if(!m) return '';
  const isNew = (Date.now() - Date.parse(`${m[1]}-${m[2]}-${m[3]}T00:00:00+09:00`)) < NEW_DAYS * 864e5;
  return `${isNew ? '<span class="jrow__new">新着</span>' : ''}掲載開始日 ${m[1]}年${+m[2]}月${+m[3]}日`;
}
function logoHtml(j, extra){
  const cls = 'jrow__logo' + (extra ? ' ' + extra : '');
  if(j.logo) return `<span class="${cls} jrow__logo--img"><img src="/${esc(j.logo)}" alt="" loading="lazy" decoding="async"></span>`;
  return `<span class="${cls}" aria-hidden="true">${esc(coInitial(j.company))}</span>`;
}
/* 勤務地の短い表記（カード用）。template.html の locLabel() を簡略化したもの */
const PREFS = Object.keys(PREF_SLUG);
function locShort(j){
  const loc = workLoc(j.location);
  const areas = j.areas || [];
  const lines = loc.split(/\n/).map(s => s.trim()).filter(Boolean);
  let base = '';
  for(const s of lines){
    const p = PREFS.find(x => s.includes(x)); if(!p) continue;
    const rest = s.slice(s.indexOf(p) + p.length);
    const m = rest.match(/^\s*([^\s0-9０-９]{1,8}?[市区町村郡][市町村]?)/);
    base = m ? p + m[1] : p; break;
  }
  if(!base && areas.length) base = areas[0];
  if(!base) base = (lines[0] || '').slice(0, 20);
  if(base && areas.length > 1) base += ' 他' + (areas.length - 1);
  return base;
}
/* 特化サイト（site-assign.js の割り当て）を持つ求人は、そのサイトの求人ページを正規にする（2026-12-26・ハチワレさん「各ドメインでちゃんと独立してほしい」）。
   jobs にもページは残すが、canonical は特化サイトを向け、sitemap には入れない。skill に出る求人は今までどおり jobs が正規 */
const SPECIALTY_HOME = { ma: 'https://www.matenshoku.com', embedded: 'https://www.kumikomitenshoku.com', pm: 'https://www.pmtenshoku.com', consult: 'https://www.consultenshoku.com', sales: 'https://www.eigyotenshoku.com', engineersite: 'https://www.engineertenshoku.com', marketingsite: 'https://www.marketingtenshoku.com' };
const jobPath = j => `/job/${encodeURIComponent(j.id)}/`;
const applyHref = (APPLY_PAGE, j) => `/${APPLY_PAGE}?job=${encodeURIComponent(j.id)}`;

/* ---------- 求人1件のページ ---------- */
function jobPage(ctx, j, related){
  const { C, jobTpl: tpl, tagCat, tagSlug, tagDesc, tagCatsAll } = ctx;
  const name = jobName(j);
  const co = j.company || '企業非公開';
  const canon = (SPECIALTY_HOME[ctx.owner[j.id]] || SITE) + jobPath(j);
  const idx = ctx.indexable ? ctx.indexable(j) : true;   /* Google に載せる求人か（build() の INDEX 基準） */
  const apply = applyHref(C.APPLY_PAGE, j);

  /* 見出しのタグ（検索画面の renderDetail と同じ順） */
  const tags = [];
  if(j.jobCategory) tags.push(`<span class="tag tag--cat">${esc(j.jobCategory)}</span>`);
  empList(j).forEach(t => tags.push(`<span class="tag">${esc(t)}</span>`));
  (j.industry || []).forEach(i => tags.push(`<span class="tag">${esc(i)}</span>`));
  if(j.remote) tags.push('<span class="tag tag--remote">リモート可</span>');

  const sec = (title, body, isRich) => body ? `<div class="pd-sec"><h3>${esc(title)}</h3>${isRich ? `<div class="rich">${rich(body)}</div>` : body}</div>` : '';
  const metaRow = (k, v) => v ? `<dt>${esc(k)}</dt><dd>${esc(mdUnesc(v))}</dd>` : '';
  const url = (typeof j.url === 'string' && /^https?:\/\//.test(j.url)) ? j.url : null;
  const siteRow = url ? `<dt>企業サイト</dt><dd><a href="${esc(url)}" target="_blank" rel="noopener nofollow">${esc(url.replace(/^https?:\/\//, '').replace(/\/$/, ''))}</a></dd>` : '';
  const coRec = ctx.coOf ? ctx.coOf(j) : null;
  /* 企業情報は求人票の値を優先し、空なら企業DB（data/companies.json）で補う。設立・資本金・業界は企業DBにしか無い */
  const cr = coRec || {};
  /* 本社所在地は郵便番号つきの住所が読めれば都道府県・市区町村を一覧ページへのリンクにする（読めなければ原文のまま） */
  const hqText = j.companyAddress || cr.addr;
  const hqPlace = postalPlaces(hqText)[0];
  const hqRow = hqPlace ? `<dt>本社所在地</dt><dd>${addrHtml(ctx, { postalCode: hqPlace.zip, addressRegion: hqPlace.pref, addressLocality: hqPlace.city, streetAddress: hqPlace.street })}</dd>` : metaRow('本社所在地', hqText);
  const coMeta = [hqRow,metaRow('設立', cr.founded), metaRow('資本金', cr.capital), metaRow('従業員数', j.employees || cr.employees),
    metaRow('上場区分', j.listedStatus || cr.market), metaRow('業界', (cr.industry || []).join('・')), siteRow].join('');
  /* 会社概要は企業DBの要約を先に出し、求人票の企業紹介（他媒体と同じ原文）は折りたたむ */
  const coBody = cr.overview
    ? `<p style="margin:0 0 10px;line-height:1.8">${esc(cr.overview)}</p>${j.companyInfo ? `<details style="margin:0 0 10px"><summary style="cursor:pointer;font-size:13px;color:var(--accent)">求人票の企業紹介を読む</summary><div class="rich">${rich(j.companyInfo)}</div></details>` : ''}`
    : (j.companyInfo ? `<div class="rich">${rich(j.companyInfo)}</div>` : '');
  const coLink = coRec ? `<div class="pd-more"><a href="${esc(ctx.coPath(coRec))}">${esc(co)}の会社概要・募集中の求人（${coRec.jobs.length}件）を見る</a></div>` : '';
  /* 転職メディアにこの会社の記事があれば（評判・年収・選考対策） */
  const coArt = coRec && ctx.mediaOf ? ctx.mediaOf(coRec) : null;
  const coArtLink = coArt ? `<div class="pd-more"><a href="${esc(ctx.mediaHref(coArt, 'job'))}">${esc(co)}への転職ガイド：${esc(coArt[1])}（転職メディア）</a></div>` : '';
  /* この求人のポイント：掲載データから機械的に言えることだけを並べる（推測・誇張はしない） */
  const pts = [];
  const rk = ctx.salRank ? ctx.salRank(j) : null;
  if(rk) pts.push(`提示年収の下限<b>${j.salaryMin.toLocaleString()}万円</b>は、当サイトに掲載中の${esc(rk.group)}の求人${rk.n.toLocaleString()}件のうち<b>上位${rk.pct}%</b>に入ります。`);
  if(j.salaryMin && j.salaryMax && j.salaryMax - j.salaryMin >= 400) pts.push(`年収の幅が${j.salaryMin.toLocaleString()}〜${j.salaryMax.toLocaleString()}万円と広く、これまでの経験によって提示額が大きく変わる求人です。`);
  const band = ctx.empBandOf(j.employeeCount || cr.employeeCount);
  const mkt = j.listedStatus || cr.market || '';
  if(band || mkt) pts.push(`${band ? `従業員${esc(band)}` : ''}${band && mkt ? 'の' : ''}${mkt === '上場' ? '上場企業' : mkt && mkt !== '非上場' ? esc(mkt) + '上場の企業' : mkt === '非上場' ? '非上場企業' : '企業'}です。`);
  const has = t => (j.tags || []).includes(t);
  if(has('フルリモート可')) pts.push('原則リモートで働ける求人です（出社日や居住地の条件は募集要項で確認してください）。');
  else if(j.remote) pts.push('リモート勤務ができる求人です。');
  if(has('幹部・経営幹部候補')) pts.push('経営幹部の候補としての採用です。');
  else if(has('マネージャー候補')) pts.push('マネージャー・管理職の候補としての採用です。');
  if(has('新規事業に携われる')) pts.push('新規事業に携われるポジションです。');
  if(has('ストックオプションあり')) pts.push('ストックオプションの制度があります。');
  if(coRec && coRec.jobs.length > 1) pts.push(`${esc(co)}は、この求人のほかに${(coRec.jobs.length - 1).toLocaleString()}件を募集しています。`);
  const ptSec = pts.length >= 2 ? `<div class="pd-sec"><h3>この求人のポイント</h3><ul style="margin:0;padding-left:1.2em;line-height:1.9">${pts.map(x => `<li>${x}</li>`).join('')}</ul><p style="margin:8px 0 0;font-size:12px;color:var(--ink-3)">掲載データをもとに当社が整理したものです。選考の通りやすさや社風は、担当にお尋ねください。</p></div>` : '';
  const coSec = (coBody || coMeta || coLink) ? `<div class="pd-sec"><h3>企業情報</h3>${coBody}${coMeta ? `<dl class="pd-meta">${coMeta}</dl>` : ''}${coLink}${coArtLink}</div>` : '';
  /* 勤務地の住所（Google 向けの JobPosting と同じもの）。市区町村まで分かる勤務地だけ1行ずつ出す */
  const workAddrs = jobPlaces(j, coRec).map(p => p.address).filter(a => a.addressLocality);
  const workRow = workAddrs.length ? `<dt>勤務地の住所</dt><dd>${workAddrs.map(a => addrHtml(ctx, a)).join('<br>')}</dd>` : '';
  const dv = C.detailParts(j);
  const rows = list => list.map(([k, v]) => metaRow(k, v)).join('');
  const quick = dv.quick.length ? `<dl class="pd-quick">${dv.quick.map(([k, v]) => `<div><dt>${esc(k)}</dt><dd>${esc(v)}</dd></div>`).join('')}</dl>` : '';
  const reqMeta = [metaRow('給与（原文）', j.salaryRaw), workRow, metaRow('勤務地', dv.location), rows(dv.place),metaRow('勤務時間', dv.workHours), metaRow('休日・休暇', dv.holidays), metaRow('福利厚生', dv.benefits), rows(dv.terms)].join('');

  /* この求人のタグ。押すと検索画面でそのタグに絞り込む（?tag=スラッグ） */
  const tagSec = (() => {
    const list = (j.tags || []).filter(t => tagCat[t] !== undefined && tagCat[t] !== '業界（中分類）');
    if(!list.length) return '';
    let b = '';
    const cats = tagCatsAll.concat('その他');
    cats.forEach(c => {
      const vals = c === 'その他' ? list.filter(t => !tagCatsAll.includes(tagCat[t])) : list.filter(t => tagCat[t] === c);
      if(!vals.length) return;
      b += `<div class="pd-tagcat"><p class="pd-tagcat__h">${esc(c)}</p><div class="pd-tagcat__row">`
        + vals.map(t => tagSlug[t] ? `<a class="tag tag--jt tag--link" href="/?tag=${encodeURIComponent(tagSlug[t])}"${tagDesc[t] ? ` title="${esc(tagDesc[t])}"` : ''}>${esc(t)}</a>` : `<span class="tag tag--jt">${esc(t)}</span>`).join('')
        + '</div></div>';
    });
    return `<div class="pd-sec"><h3>この求人のタグ</h3>${b}</div>`;
  })();

  const consult = (() => {
    const p = new URLSearchParams(); p.set('a1', `求人サイトを見て相談したいこと：${co}${co && name ? ' / ' : ''}${name}`);
    return C.CONSULT_URL + (C.CONSULT_URL.includes('?') ? '&' : '?') + p.toString();
  })();
  const inquiry = way => {
    const p = new URLSearchParams();
    p.set('prefill_ご希望の連絡方法', way); p.set('prefill_対象求人', name); p.set('prefill_企業名', j.company || '');
    p.set('prefill_求人レコードID', j.id); p.set('hide_求人レコードID', 'true');
    return C.INQUIRY_FORM_URL + (C.INQUIRY_FORM_URL.includes('?') ? '&' : '?') + p.toString();
  };
  const lineMsg = (() => {
    const msg = `求人サイトを見てご連絡しました。下記の求人について相談したいです。\n■求人：${name}\n■企業：${j.company || ''}\n■ページ：${canon}\n`;
    return `https://line.me/R/oaMessage/${encodeURIComponent(C.LINE_OA_ID)}/?${encodeURIComponent(msg)}`;
  })();
  const ARROW = '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4"><path d="M5 12h14M13 6l6 6-6 6"/></svg>';
  const cta = `<div class="pd-cta">
      <a class="btn-apply" href="${esc(apply)}" data-apply="${esc(j.id)}">この求人に応募する ${ARROW}</a>
      <a class="btn-ghost" href="${esc(consult)}" target="_blank" rel="noopener">まず話だけ聞いてみる</a>
      <a class="btn-ghost" href="${esc(inquiry(C.WAY_TEL))}" target="_blank" rel="noopener">電話で軽く話を聞きたい</a>
      <a class="btn-ghost" href="${esc(inquiry(C.WAY_MAIL))}" target="_blank" rel="noopener">メールで質問する</a>
    </div>
    <div class="pd-line">
      <p class="pd-line__ttl">${C.LINE_ICON}LINEで相談する・応募する</p>
      <p class="pd-line__lead">フォーム入力も経歴書も不要です。<b>「${esc(name)}」について聞きたい</b>とLINEで送っていただければ、担当（松岡）が直接お返事します。<b>質問だけ・情報収集だけでもかまいません。</b></p>
      <div class="pd-line__btns">
        <a class="pd-line__btn" href="${esc(C.LINE_ADD_URL)}" target="_blank" rel="noopener noreferrer" data-line-cta="static-detail-add">${C.LINE_ICON}① 友だち追加する</a>
        <a class="pd-line__btn pd-line__btn--sub" href="${esc(lineMsg)}" target="_blank" rel="noopener noreferrer" data-line-cta="static-detail-msg">② この求人について送る</a>
      </div>
      <ol class="pd-line__steps"><li>友だち追加</li><li>この求人について送信</li><li>担当から返信</li><li>そのままLINEでやり取り</li></ol>
      <p class="pd-line__note">すでに友だちの方は②だけでかまいません（求人名が入った状態でLINEが開きます）。うまく開かないときは、LINEで ID <b>${esc(C.LINE_OA_ID)}</b> を検索してください。</p>
    </div>
    ${C.CTA_NOTE}
    <p class="pd-ctamail">「電話で軽く話を聞きたい」は<b>日程を決めずに、こちらから折り返す</b>形です。ご希望の時間帯だけ伺います。</p>`;

  const u = encodeURIComponent(canon), t = encodeURIComponent(`${name}｜${co}`);
  const shareBtn = (key, label, href) => `<a class="jshare__btn jshare__btn--${key}" href="${esc(href)}" target="_blank" rel="noopener noreferrer" aria-label="${esc(label)}" title="${esc(label)}">${C.SHARE_ICONS[key] || ''}</a>`;
  const share = `<div class="jshare"><span class="jshare__lbl">この求人をシェア</span><div class="jshare__list">
      ${shareBtn('x', 'Xでシェア', `https://x.com/intent/post?url=${u}&text=${t}`)}
      ${shareBtn('facebook', 'Facebookでシェア', `https://www.facebook.com/sharer/sharer.php?u=${u}`)}
      ${shareBtn('linkedin', 'LinkedInでシェア', `https://www.linkedin.com/sharing/share-offsite/?url=${u}`)}
      <a class="jshare__btn jshare__btn--hatena" href="${esc(`https://b.hatena.ne.jp/entry/panel/?url=${u}&btitle=${t}`)}" target="_blank" rel="noopener noreferrer" aria-label="はてなブックマークに追加" title="はてなブックマークに追加"><span class="jshare__b">B!</span></a>
    </div></div>`;

  /* 同じ職種の求人（内部リンク。検索エンジンが求人から求人へ辿れるように） */
  const group = jobGroupOf(j.jobCategory);
  const gslug = GROUP_SLUG[group];
  const pref = (j.areas || [])[0];
  const more = [];
  if(gslug && pref && PREF_SLUG[pref] && ctx.lpExists(`jobs/${gslug}/${PREF_SLUG[pref]}`)) more.push(`<a href="/jobs/${gslug}/${PREF_SLUG[pref]}/">${esc(pref)}の${esc(group)}の求人一覧</a>`);
  if(gslug) more.push(`<a href="/jobs/${gslug}/">${esc(group)}の求人一覧</a>`);
  if(gslug && MEDIA_HUBS[gslug]) more.push(`<a href="${MEDIA}hub/${MEDIA_HUBS[gslug][0][1]}/?${mediaUtm('job')}">${esc(MEDIA_HUBS[gslug][0][0])}の転職ガイド</a>`);
  HUBS.forEach(h => { if(ctx.lpExists(`feature/${h.slug}`) && h.test(j)) more.push(`<a href="/feature/${h.slug}/">${esc(h.title)}特集</a>`); });
  if(pref && PREF_SLUG[pref] && ctx.lpExists(`area/${PREF_SLUG[pref]}`)) more.push(`<a href="/area/${PREF_SLUG[pref]}/">${esc(pref)}の求人一覧</a>`);
  const relSec = related.length ? `<div class="pd-sec"><h3>同じ職種の他の求人</h3><ul class="rel">${related.map(r => `<li><span class="co">${esc(r.company || '企業非公開')}</span><a href="${esc(jobPath(r))}">${esc(jobName(r))}</a><div class="m"><b>${esc(fmtSalary(r))}</b>${locShort(r) ? ' ・ ' + esc(locShort(r)) : ''}</div></li>`).join('')}</ul>
      ${more.length ? `<div class="pd-more">${more.join('')}</div>` : ''}</div>` : '';

  const author = `<div class="pd-author">
      <p class="lbl">この求人を担当するエージェント</p>
      <p class="name"><a href="${esc(C.PROFILE_URL)}" target="_blank" rel="noopener">松岡 良次</a></p>
      ${C.AUTHOR_BIO}
    </div>`;

  /* 応募前に読む：この職種の職務経歴書・志望動機・面接対策・年収相場（転職メディア）。data/media-guides.json は fetch-media-companies.js が作る */
  const gHub = jobHubOf(j.jobCategory);
  const guides = (gHub && ctx.mediaGuides && ctx.mediaGuides[gHub]) || [];
  const guideSec = guides.length ? `<div class="pd-sec"><h3>応募前に読む</h3><div class="pd-more">${guides.map(([slug, title]) =>
      `<a href="https://www.agent-best.net/media/${esc(slug)}/?utm_source=jobs&utm_medium=job-guide">${esc(title)}</a>`).join('')}</div></div>` : '';
  /* 転職ガイド（jobs の /guide/）の記事 3本。guide.js の jobLinks（2026-12-12） */
  const gdLinks = ctx.guideFor ? ctx.guideFor(j) : [];
  const gdSec = gdLinks.length ? `<div class="pd-sec"><h3>この職種の転職ガイド</h3><div class="pd-more">${gdLinks.map(([slug, title]) =>
      `<a href="/guide/${esc(slug)}/">${esc(title)}</a>`).join('')}<a href="/guide/">転職ガイドの記事一覧</a></div></div>` : '';

  const main = `<div class="dt-head">
      <div class="dt-co-row">${logoHtml(j, 'jrow__logo--lg')}<p class="dt-co">${coRec ? `<a href="${esc(ctx.coPath(coRec))}" style="color:inherit">${esc(co)}</a>` : esc(co)}</p></div>
      <h1 class="dt-title">${esc(name)}</h1>
      ${j.createdAt ? `<p class="dt-posted">${postedHtml(j.createdAt)}</p>` : ''}
      <div class="pd-tags">${tags.join('')}</div>
    </div>${ctx.insightOf && ctx.insightOf(j) ? ctx.insightHtml(ctx.insightOf(j), { jobId: j.id }) : ''}
    ${ptSec}
    ${coSec}
    ${tagSec}
    ${sec('仕事内容', dv.jobContent, true)}
    ${dv.secs.map(([k, v]) => sec(k, v, true)).join('')}
    ${sec('必須条件', j.must, true)}
    ${sec('歓迎条件', j.welcome, true)}
    ${sec('求める人物像', j.idealPerson, true)}
    ${reqMeta || quick ? `<div class="pd-sec"><h3>募集要項</h3>${quick}<dl class="pd-meta">${reqMeta}</dl></div>` : ''}
    ${sec('選考プロセス', j.selectionProcess, true)}
    ${guideSec}
    ${gdSec}
    <div class="pd-sec"><h3>この求人に応募する</h3>${cta}</div>
    ${share}
    ${relSec}
    ${author}`;

  const side = `<div class="dt-card">
    <span class="k">${salaryHead(j)}</span><span class="v">${esc(fmtSalary(j))}${salaryNote(j)}</span>
    <a class="btn-apply" href="${esc(apply)}" data-apply="${esc(j.id)}">この求人に応募する</a>
    <a class="btn-detail" href="${esc(consult)}" target="_blank" rel="noopener">まず話だけ聞いてみる</a>
    <a class="line-btn" href="${esc(C.LINE_ADD_URL)}" target="_blank" rel="noopener noreferrer" data-line-cta="static-side">${C.LINE_ICON}<span>LINEで相談する</span></a>
    <p class="dt-card__note">押した先は<b>転職支援サービスの申し込み</b>です。企業へは<b>当社から推薦する形</b>で選考が進みます。<b>ご利用は無料</b>。</p>
    <span class="dt-open"><a href="/?job=${encodeURIComponent(j.id)}">検索画面で開く</a>（気になる求人に保存・条件を変えて探す）</span>
  </div>`;
  const bar = `<span class="sal"><small>${salaryHead(j)}</small>${esc(fmtSalary(j))}</span>
    <a class="line-btn" href="${esc(C.LINE_ADD_URL)}" target="_blank" rel="noopener noreferrer" data-line-cta="static-bar" aria-label="LINEで相談する">${C.LINE_ICON}<span>LINE</span></a>
    <a class="btn-apply" href="${esc(apply)}" data-apply="${esc(j.id)}">この求人に応募する</a>`;

  /* JobPosting 構造化データ（Google しごと検索）。
     datePosted は掲載開始日（first-seen.json）。無ければ Airtable の作成日時（recordCreatedAt）。
     validThrough は分からないので入れない（Google の指針: 期限が不明なら省く）。
     directApply は false（企業へ直接応募ではなく、当社経由で推薦する形のため）。 */
  const descHtml = [j.jobContent && `<h4>仕事内容</h4>${rich(j.jobContent)}`, j.must && `<h4>必須条件</h4>${rich(j.must)}`, j.welcome && `<h4>歓迎条件</h4>${rich(j.welcome)}`].filter(Boolean).join('');
  const datePosted = j.createdAt || (j.recordCreatedAt || '').slice(0, 10) || null;
  const ld = {
    '@context': 'https://schema.org', '@type': 'JobPosting',
    title: postingTitle(j),
    description: descHtml || plain(j.companyInfo, 500) || name,
    identifier: { '@type': 'PropertyValue', name: '株式会社エージェントベスト', value: j.id },
    hiringOrganization: Object.assign({ '@type': 'Organization', name: co }, url ? { sameAs: url } : {}),
    jobLocation: (pl => pl.length === 1 ? pl[0] : pl)(jobPlaces(j, coRec)),
    employmentType: [...new Set(empList(j).map(e => EMP_SCHEMA[e] || 'OTHER'))],
    directApply: false,
    url: canon,
  };
  if(datePosted) ld.datePosted = datePosted;
  /* 掲載期限（Google のしごと検索の推奨項目）。ビルド日の「翌月末」にする：毎日延ばすと 5,000件超のページが毎朝書き換わるので月1回の更新に抑える。
     掲載が終わった求人はページごと消える（syncDir）ので、期限より先に消えるぶんには問題ない */
  ld.validThrough = VALID_THROUGH;
  /* フルリモート可の求人は Google の指定どおり jobLocationType=TELECOMMUTE と応募できる国を足す（2026-10-25）。
     出社日・居住地の条件がある求人もあるので jobLocation（勤務地）は残す（Google は勤務地と併記してよいとしている） */
  if((j.tags || []).includes('フルリモート可')){
    ld.jobLocationType = 'TELECOMMUTE';
    ld.applicantLocationRequirements = { '@type': 'Country', name: 'JP' };
  }
  if(j.logo) ld.hiringOrganization.logo = `${SITE}/${j.logo}`;
  if(j.salaryMin != null || j.salaryMax != null){
    /* 下限だけの求人（「600万円〜」）は value だけにする。minValue だけ出すと Search Console が「maxValue がありません」と警告するため（2026-11-24） */
    const v = { '@type': 'QuantitativeValue', unitText: 'YEAR' };
    if(j.salaryMin != null && j.salaryMax == null) v.value = j.salaryMin * 10000;
    else {
      if(j.salaryMin != null) v.minValue = j.salaryMin * 10000;
      if(j.salaryMax != null) v.maxValue = j.salaryMax * 10000;
    }
    ld.baseSalary = { '@type': 'MonetaryAmount', currency: 'JPY', value: v };
  }
  const crumbLd = { '@context': 'https://schema.org', '@type': 'BreadcrumbList', itemListElement: [
    { '@type': 'ListItem', position: 1, name: 'ホーム', item: SITE + '/' },
    ...(gslug ? [{ '@type': 'ListItem', position: 2, name: `${group}の求人`, item: `${SITE}/jobs/${gslug}/` }] : []),
    { '@type': 'ListItem', position: gslug ? 3 : 2, name, item: canon },
  ]};

  const title = `${name}｜${co}${titleSal(j)} - エージェントベストジョブ転職`;
  const desc = jobDesc(j, co);
  const crumb = `<a href="/">ホーム</a><span class="sep">›</span>${gslug ? `<a href="/jobs/${gslug}/">${esc(group)}の求人</a><span class="sep">›</span>` : ''}<span class="cur">${esc(name)}</span>`;
  const back = gslug ? `/jobs/${gslug}/` : '/';
  return tpl
    .replace('__TITLE__', () => esc(title.length > 70 ? `${name}｜${co} - エージェントベストジョブ転職` : title))
    .replace(/__OGTITLE__/g, () => esc(`${name}｜${co}${titleSal(j)}`))
    .replace(/__DESC__/g, () => esc(desc))
    .replace(/__CANON__/g, () => esc(canon))
    .replace('<meta name="robots" content="index,follow">', () => `<meta name="robots" content="${idx ? 'index' : 'noindex'},follow">`)
    .replace('__JSONLD__', () => JSON.stringify(idx ? [ld, crumbLd] : [crumbLd]).replace(/<\//g, '<\\/'))   /* noindex の求人には JobPosting を出さない */
    .replace(/__APPLY__/g, () => esc(apply))
    .replace(/__ID__/g, () => esc(j.id))
    .replace('__BACK__', () => esc(back))
    .replace('__CRUMB__', () => crumb)
    .replace('__MAIN__', () => main)
    .replace('__SIDE__', () => side)
    .replace('__BAR__', () => bar);
}

/* ---------- 職種・勤務地の一覧ページ ---------- */
function cardHtml(ctx, j){
  const name = jobName(j);
  const tags = [];
  empList(j).forEach(t => tags.push(`<span class="tag">${esc(t)}</span>`));
  if(j.jobCategory) tags.push(`<span class="tag tag--cat">${esc(j.jobCategory)}</span>`);
  if(j.remote) tags.push('<span class="tag tag--remote">リモート可</span>');
  const ind = (j.industry && j.industry[0]) ? `<span class="jrow__ind">${esc(j.industry[0])}</span>` : '';
  const loc = locShort(j);
  const band = ctx.empBandOf(j.employeeCount);
  const lead = plain(j.jobContent || j.must || j.companyInfo, 72);
  return `<article class="jrow">
    <div class="jrow__top">${logoHtml(j)}<span class="jrow__co">${(ctx.coOf && ctx.coOf(j)) ? `<a href="${esc(ctx.coPath(ctx.coOf(j)))}" style="color:inherit;text-decoration:none">${esc(j.company)}</a>` : esc(j.company || '企業非公開')}</span>${ind}</div>
    <h3 class="jrow__title"><a href="${esc(jobPath(j))}">${esc(name)}</a></h3>
    <div class="card__tags">${tags.join('')}</div>
    ${lead ? `<p class="jrow__desc">${esc(lead)}</p>` : ''}
    <dl class="jrow__meta">
      <dt>${salaryHead(j)}</dt><dd><span class="jrow__sal">${esc(fmtSalary(j))}</span>${salaryNote(j)}</dd>
      ${loc ? `<dt>勤務地</dt><dd>${esc(loc)}</dd>` : ''}
      ${band ? `<dt>従業員数</dt><dd>${esc(band)}</dd>` : ''}
    </dl>
    <div class="jrow__act">
      <a class="btn-detail" href="${esc(jobPath(j))}">詳細を見る</a>
      <a class="btn-apply" href="${esc(applyHref(ctx.C.APPLY_PAGE, j))}" data-apply="${esc(j.id)}">応募する</a>
    </div>
  </article>`;
}
/* 一覧の並び: 掲載開始日が新しい順 → 年収の高い順（検索画面の「新着順」＋「おすすめ順」に近い） */
/* 上位固定の注目企業（pickup-src/_pinned.json・2026-11-26）。一覧ページでもこの会社の求人を先頭に（会社を交互に・各社は年収順） */
const PINS = (() => { try { return JSON.parse(fs.readFileSync(path.join(__dirname, 'pickup-src', '_pinned.json'), 'utf8')).companies || []; } catch(e){ return []; } })();
const PIN_IDS = PINS.map(c => c.companyId);
function sortForList(arr){
  const base = sortForListPlain(arr);
  if(!PIN_IDS.length) return base;
  /* limit がある会社はその件数だけ上に出し、残りは元の位置のまま */
  const per = PINS.map(c => { const a = base.filter(j => j.companyId === c.companyId).sort((a, b) => (b.salaryMax || b.salaryMin || 0) - (a.salaryMax || a.salaryMin || 0)); return c.limit ? a.slice(0, c.limit) : a; });
  const top = [];
  while(per.some(x => x.length)) per.forEach(x => { if(x.length) top.push(x.shift()); });
  const topSet = new Set(top);
  return top.concat(base.filter(j => !topSet.has(j)));
}
function sortForListPlain(arr){
  return arr.slice().sort((a, b) => (Date.parse(b.createdAt || 0) || 0) - (Date.parse(a.createdAt || 0) || 0) || (b.salaryMax || b.salaryMin || 0) - (a.salaryMax || a.salaryMin || 0));
}
function landingPage(ctx, p){
  /* p: { rel:'jobs/engineer/tokyo', title:'東京都のエンジニア求人', h1, jobs:[…], crumbs:[[name,href]…], pills:[{label,href,n}…], pillsTitle, allHref } */
  const jobs = sortForList(p.jobs);
  const n = jobs.length;
  const nSal800 = jobs.filter(j => (j.salaryMax || 0) >= 800).length;
  const nRemote = jobs.filter(j => j.remote).length;
  const nListed = jobs.filter(j => j.listedStatus === '上場').length;
  const cos = new Set(jobs.map(j => j.company).filter(Boolean)).size;
  const canon = `${SITE}/${p.rel}/`;
  /* 一覧ページの冒頭の説明文は掲載データから作る（2026-11-03）。それまでは「◯◯の転職・求人を掲載しています」だけで本文が無く、
     地域ページ（/area/niigata/ 80表示・34位 など）は求人カードの羅列として扱われていた。
     職種が固定のページ（jobs/<職種>/…）は職種の内訳（中分類）、それ以外は職種の大分類。年収は提示額の中央値（下限・上限）。 */
  const cnt = f => { const m = new Map(); jobs.forEach(j => (f(j) || []).forEach(v => { if(v) m.set(v, (m.get(v) || 0) + 1); })); return [...m.entries()].sort((a, b) => b[1] - a[1]); };
  const med = arr => { const a = arr.filter(v => v != null).sort((x, y) => x - y); return a.length ? a[Math.floor(a.length / 2)] : null; };
  const groupFixed = p.rel.startsWith('jobs/');
  const topG = (groupFixed ? cnt(j => [String(j.jobCategory || '').replace(/（[^（）]*）\s*$/, '')]) : cnt(j => [jobGroupOf(j.jobCategory)])).filter(([g]) => g && g !== 'その他').slice(0, 3);
  const topP = cnt(j => j.areas || []).slice(0, 3);
  const medMin = med(jobs.map(j => j.salaryMin)), medMax = med(jobs.map(j => j.salaryMax));
  const facts = [];
  if(topG.length) facts.push(`多い職種は${topG.map(([g, k]) => `${g}（${k}件）`).join('・')}`);
  if(!p.rel.startsWith('area/') && !/^jobs\/[^/]+\/[^/]+$/.test(p.rel) && topP.length) facts.push(`勤務地は${topP.map(([g, k]) => `${g}（${k}件）`).join('・')}が中心`);
  if(medMin || medMax) facts.push(`提示年収の中央値は${medMin ? `下限${medMin.toLocaleString()}万円` : ''}${medMin && medMax ? '・' : ''}${medMax ? `上限${medMax.toLocaleString()}万円` : ''}`);
  if(nRemote) facts.push(`リモート可が${nRemote.toLocaleString()}件`);
  const factsText = facts.length ? facts.join('、') + '。' : '';
  const desc = p.hub
    ? `${p.title}を${n.toLocaleString()}件（${cos.toLocaleString()}社）掲載。${plain(p.hub.lead[0].replace(/<[^>]+>/g, ''), 60)} 20代・30代の若手ハイクラス転職の求人検索。ご利用は無料です。`
    : `${p.title}を${n.toLocaleString()}件（${cos.toLocaleString()}社）掲載。${factsText}年収800万円以上 ${nSal800}件。20代・30代の若手ハイクラス転職の求人検索。ご利用は無料です。`;
  /* 件数が LP_MIN を割った一覧（公開中のページは LP_KEEP 件まで残す）は noindex にして sitemap から外す。
     薄いページが索引に残ると一覧全体の評価が下がるため。件数が戻れば index に戻る（404→復活の繰り返しは避ける） */
  const thin = !p.hub && n < LP_MIN;
  /* ハブページだけ：説明文・職種の内訳・よくある質問（FAQPage 構造化データ付き） */
  const hubLead = p.hub ? p.hub.lead.map(t => `<p class="lp__lead">${t}</p>`).join('') : '';
  const hubMix = p.hub ? (() => {
    const c = new Map(); jobs.forEach(j => { const g = jobGroupOf(j.jobCategory); c.set(g, (c.get(g) || 0) + 1); });
    const top = [...c.entries()].sort((a, b) => b[1] - a[1]).slice(0, 8);
    return `<nav class="lp__nav" aria-label="職種の内訳"><p>職種の内訳</p><div class="lp__pills">${top.map(([g, k]) => GROUP_SLUG[g] ? `<a href="/jobs/${GROUP_SLUG[g]}/">${esc(g)}<b>${k.toLocaleString()}</b></a>` : `<span style="font-size:12.5px;padding:5px 11px;border:1px solid var(--line);border-radius:999px">${esc(g)}<b style="font-family:var(--mono);color:var(--ink-3);margin-left:4px">${k.toLocaleString()}</b></span>`).join('')}</div></nav>`;
  })() : '';
  const hubFaq = p.hub ? `<section class="lp__faq" style="margin:28px 0"><h2 style="font-size:18px;margin:0 0 12px">よくある質問</h2>${p.hub.faq.map(([q, a]) => `<details style="border:1px solid var(--line);border-radius:10px;background:var(--surface);padding:12px 14px;margin:0 0 8px"><summary style="font-weight:700;cursor:pointer">${esc(q)}</summary><p style="margin:8px 0 0;color:var(--ink-2);font-size:14px">${esc(a)}</p></details>`).join('')}</section>` : '';
  const main = `<h1>${esc(p.h1)}<small style="font-size:.7em;color:var(--ink-3);font-weight:700;margin-left:8px">${n.toLocaleString()}件</small></h1>
    ${hubLead || `<p class="lp__lead">${esc(p.title)}を${n.toLocaleString()}件（${cos.toLocaleString()}社）掲載しています。${esc(factsText)}企業へ直接応募するのではなく、当社から推薦する形で選考が進みます。ご利用は無料です。</p>`}
    <ul class="lp__stats"><li><b>${n.toLocaleString()}</b>件</li><li><b>${cos.toLocaleString()}</b>社</li><li><b>${nSal800.toLocaleString()}</b>件が年収800万円以上</li><li><b>${nRemote.toLocaleString()}</b>件がリモート可</li><li><b>${nListed.toLocaleString()}</b>件が上場企業</li></ul>
    ${hubMix}
    ${p.marketHref ? `<p class="lp__lead" style="margin-top:-6px"><a href="${esc(p.marketHref)}">${esc(p.mediaLabel)}の求人・年収動向（職種別の年収中央値・勤務地・推移）を見る →</a></p>` : ''}
    ${p.pills && p.pills.length ? `<nav class="lp__nav" aria-label="${esc(p.pillsTitle)}"><p>${esc(p.pillsTitle)}</p><div class="lp__pills">${p.pills.map(x => `<a href="${esc(x.href)}">${esc(x.label)}<b>${x.n.toLocaleString()}</b></a>`).join('')}</div></nav>` : ''}
    ${p.pills3 && p.pills3.length ? `<nav class="lp__nav" aria-label="${esc(p.pills3Title)}"><p>${esc(p.pills3Title)}</p><div class="lp__pills">${p.pills3.map(x => `<a href="${esc(x.href)}">${esc(x.label)}<b>${x.n.toLocaleString()}</b></a>`).join('')}</div></nav>` : ''}
    ${p.pills2 && p.pills2.length ? `<nav class="lp__nav" aria-label="${esc(p.pills2Title)}"><p>${esc(p.pills2Title)}</p><div class="lp__pills">${p.pills2.map(x => `<a href="${esc(x.href)}">${esc(x.label)}<b>${x.n.toLocaleString()}</b></a>`).join('')}</div></nav>` : ''}
    ${mediaBlock((p.rel.match(/^jobs\/([^/]+)/) || [])[1], p.mediaLabel || '転職', 'lp')}
    <div class="joblist">${jobs.slice(0, LP_LIST_MAX).map(j => cardHtml(ctx, j)).join('')}</div>
    <div class="lp__all"><a href="${esc(p.allHref)}">${n > LP_LIST_MAX ? `残り${(n - LP_LIST_MAX).toLocaleString()}件を含むすべての求人を絞り込んで見る` : 'この条件で絞り込んで検索する'} →</a></div>
    ${hubFaq}
    <div class="lp__cta"><h2>掲載していない非公開求人もあります</h2><p>重要なポジションほど公開されず、非公開で動いています。希望を送っていただければ、掲載外の求人も含めて個別にお探しします。まだ転職を決めていない段階でもかまいません。</p>
      <div class="pd-cta"><a class="btn-apply" href="/${esc(ctx.C.APPLY_PAGE)}" data-apply="">転職支援に申し込む（無料）</a><a class="btn-ghost" href="${esc(ctx.C.CONSULT_URL)}" target="_blank" rel="noopener">まず話だけ聞いてみる</a><a class="line-btn" href="${esc(ctx.C.LINE_ADD_URL)}" target="_blank" rel="noopener noreferrer" data-line-cta="static-lp">${ctx.C.LINE_ICON}<span>LINEで相談する</span></a></div></div>`;
  const crumb = [['ホーム', '/'], ...p.crumbs].map(([nm, href], i, a) => i === a.length - 1 ? `<span class="cur">${esc(nm)}</span>` : `<a href="${esc(href)}">${esc(nm)}</a><span class="sep">›</span>`).join('');
  const ld = p.hub
    ? [{ '@context': 'https://schema.org', '@type': 'CollectionPage', name: p.title, url: canon, description: desc },
       { '@context': 'https://schema.org', '@type': 'FAQPage', mainEntity: p.hub.faq.map(([q, a]) => ({ '@type': 'Question', name: q, acceptedAnswer: { '@type': 'Answer', text: a } })) }]
    : { '@context': 'https://schema.org', '@type': 'CollectionPage', name: p.title, url: canon, description: desc };
  const html = ctx.lpTpl
    .replace('<meta name="robots" content="index,follow">', () => `<meta name="robots" content="${thin ? 'noindex' : 'index'},follow">`)
    .replace('__TITLE__', () => esc(`${p.title}（${n.toLocaleString()}件） - エージェントベストジョブ転職`))
    .replace(/__OGTITLE__/g, () => esc(`${p.title}（${n.toLocaleString()}件）`))
    .replace(/__DESC__/g, () => esc(desc))
    .replace(/__CANON__/g, () => esc(canon))
    .replace('__CRUMB__', () => crumb)
    .replace('__MAIN__', () => main + `<script type="application/ld+json">${JSON.stringify(ld).replace(/<\//g, '<\\/')}</script>`);
  return html;
}

/* ---------- 掲載終了した求人の控え（data/closed-jobs.json） ----------
   求人ページは掲載終了と同時に消える（Googleの求人の扱いとしては404で正しい）。ただ、検索結果・共有リンク・
   ブックマークから来た人には「何の求人だったか」が分からない素の404になる。そこで消す直前のページから
   職種名と企業を控え、404.html が「この求人の掲載は終了しました」と企業ページへの導線を出せるようにする。
   形式: { 求人ID: [職種名, 企業名, 企業ID, 掲載終了日] }。CLOSED_KEEP_DAYS を過ぎたものは落とす。 */
const CLOSED_KEEP_DAYS = 180;
function recordClosedJobs(root, jobRoot, keep){
  const file = path.join(root, 'data', 'closed-jobs.json');
  const closed = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : {};
  const today = new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 10);
  let added = 0;
  if(fs.existsSync(jobRoot)) fs.readdirSync(jobRoot).forEach(id => {
    const f = path.join(jobRoot, id, 'index.html');
    if(keep.has(id) || !fs.existsSync(f)) return;
    const info = closedInfoFromHtml(fs.readFileSync(f, 'utf8'));
    if(info){ closed[id] = [...info, today]; added++; }
  });
  keep.forEach(id => { delete closed[id]; });   /* 募集再開した求人は控えから外す */
  /* 企業ページが無い（概要も求人も無い会社は作らない）ときはリンク先を空にする＝404.html が検索へ回す */
  Object.values(closed).forEach(v => { if(v[2] && !fs.existsSync(path.join(root, 'company', v[2], 'index.html'))) v[2] = ''; });
  const limit = new Date(Date.now() + 9 * 3600e3 - CLOSED_KEEP_DAYS * 864e5).toISOString().slice(0, 10);
  Object.keys(closed).forEach(id => { if(closed[id][3] < limit) delete closed[id]; });
  const sorted = Object.fromEntries(Object.keys(closed).sort().map(k => [k, closed[k]]));
  fs.writeFileSync(file, JSON.stringify(sorted), 'utf8');
  return added;
}
function closedInfoFromHtml(html){
  const unesc = t => t.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&').trim();
  const t = html.match(/<h1 class="dt-title">([^<]*)<\/h1>/);
  const c = html.match(/href="\/company\/([^/"]+)\/" style="color:inherit">([^<]*)/);
  if(!t) return null;
  return [unesc(t[1]), c ? unesc(c[2]) : '', c ? c[1] : ''];
}

/* ---------- 生成物の掃除（掲載終了の求人ページ・件数が減って消える一覧ページ） ---------- */
function syncDir(dir, keep, label){
  fs.mkdirSync(dir, { recursive: true });
  let removed = 0;
  fs.readdirSync(dir).forEach(f => {
    const p = path.join(dir, f);
    if(!keep.has(f) && fs.statSync(p).isDirectory()){ fs.rmSync(p, { recursive: true, force: true }); removed++; }
  });
  return removed;
}
function writePage(root, rel, html){
  const d = path.join(root, rel);
  fs.mkdirSync(d, { recursive: true });
  fs.writeFileSync(path.join(d, 'index.html'), html, 'utf8');
}

/* ---------- 入口 ---------- */
function readArray(tpl, name){
  const m = tpl.match(new RegExp(`const ${name}\\s*=\\s*\\[([\\s\\S]*?)\\n\\];`));
  if(!m) throw new Error(`template.html に const ${name} が見つかりません`);
  return new Function(`return [${m[1]}]`)();
}
/* Google に載せる（index・sitemap・JobPosting）求人の基準
   2026-11-15〜12-08 は「直接取引＋年収下限600万円以上」だけ index にし、それ以外を noindex にしていた。
   12/8 に Search Console で確認したら、しごと検索の有効求人は 1件（11/15）→ 7件（12/6）で回復せず効果なし
   → ハチワレさん「noindex はやめよう」で全件 index・JobPosting・sitemap に戻した（ctx.indexable は常に true）。
   DIRECT と INDEX_SALARY_MIN はビルドログの件数表示のために残している。 */
const INDEX_SALARY_MIN = 600;
function directJobIds(root){
  const dir = path.join(root, 'pickup-src'), ids = new Set();
  if(!fs.existsSync(dir)) return ids;
  fs.readdirSync(dir).filter(f => f.endsWith('.json')).forEach(f => {
    const txt = fs.readFileSync(path.join(dir, f), 'utf8');
    for(const m of txt.matchAll(/\/job\/(rec[A-Za-z0-9]{14})\//g)) ids.add(m[1]);
  });
  return ids;
}

function build(root, full){
  const tpl = fs.readFileSync(path.join(root, 'template.html'), 'utf8');
  const jobTpl = fs.readFileSync(path.join(root, 'job-template.html'), 'utf8');
  const lpTpl = fs.readFileSync(path.join(root, 'landing-template.html'), 'utf8');

  /* 1. CSS を書き出す（検索画面と同じ見た目にする） */
  const style = tpl.match(/<style>\n?([\s\S]*?)<\/style>/);
  if(!style) throw new Error('template.html に <style> が見つかりません');
  fs.writeFileSync(path.join(root, 'assets', 'site.css'), `/* rebuild.js が template.html の <style> から書き出したもの。直接編集しない */\n${style[1]}`, 'utf8');

  /* 2. template.html から定数を読む（応募先・Calendly・LINE・シェアのアイコン・従業員数の段） */
  const C = {};
  ['APPLY_PAGE','INQUIRY_FORM_URL','WAY_TEL','WAY_MAIL','CONSULT_URL','PROFILE_URL','LINE_ADD_URL','LINE_OA_ID','LINE_ICON'].forEach(k => { C[k] = readConst(tpl, k); });
  C.SHARE_ICONS = readObject(tpl, 'SHARE_ICONS');
  C.detailParts = readDetailParts(tpl);
  C.CTA_NOTE = readFragment(tpl, 'pd-ctanote'); C.AUTHOR_BIO = readFragment(tpl, 'bio');
  const EMP_BANDS = readArray(tpl, 'EMP_BANDS');
  const empBandOf = n => (typeof n === 'number' && n > 0) ? EMP_BANDS.find(b => n <= b.max).label : '';
  const tagPath = path.join(root, 'data', 'tags.json');
  const TAGS = fs.existsSync(tagPath) ? JSON.parse(fs.readFileSync(tagPath, 'utf8')) : [];
  const lpSet = new Set();
  const ctx = {
    C, empBandOf, jobTpl, lpTpl,
    tagCat: Object.fromEntries(TAGS.map(t => [t.name, t.cat || ''])),
    tagSlug: Object.fromEntries(TAGS.map(t => [t.name, t.slug])),
    tagDesc: Object.fromEntries(TAGS.map(t => [t.name, t.desc || ''])),
    tagCatsAll: [...new Set(TAGS.map(t => t.cat).filter(Boolean))],
    lpExists: rel => lpSet.has(rel),
  };
  const DIRECT = directJobIds(root);
  ctx.owner = require('./site-assign').assign(full).out;
  ctx.indexable = () => true;   /* 2026-12-08 絞り込みをやめた（上のコメント） */
  /* 当社だけの一次情報（insights/<slug>.json・approved のものだけ。insights.js の先頭） */
  const INS = require('./insights').load(root);
  ctx.insightOf = j => INS.byJob.get(j.id) || null;
  ctx.insightHtml = (ins, o) => require('./insights').html(ins, esc, o);
  if(INS.list.length) console.log(`一次情報（insights）: ${INS.list.length}社・${INS.byJob.size}求人`);

  /* 3. 一覧ページの組み合わせを先に決める（求人ページから「◯◯の求人一覧」へリンクするため） */
  const byGroup = new Map();   // 大分類 → 求人
  const byPref = new Map();    // 都道府県 → 求人
  const unknownGroups = new Set();
  full.forEach(j => {
    const g = jobGroupOf(j.jobCategory);
    if(!GROUP_SLUG[g]) unknownGroups.add(g);
    if(!byGroup.has(g)) byGroup.set(g, []);
    byGroup.get(g).push(j);
    (j.areas || []).forEach(p => { if(!byPref.has(p)) byPref.set(p, []); byPref.get(p).push(j); });
  });
  if(unknownGroups.size) console.log(`⚠ static-pages.js の GROUP_SLUG に無い職種の大分類（一覧ページを作りません）: ${[...unknownGroups].join(', ')}`);
  const prefsOf = a => a.isBlock ? BLOCKS.find(x => x[0] === a.name)[2] : [a.name];
  const inArea = (a, j) => (j.areas || []).some(p => prefsOf(a).includes(p));
  /* その一覧ページを出すか。新しく作るのは LP_MIN 件以上、すでに公開中なら LP_KEEP 件以上 */
  const lpKeep = (rel, n) => n >= LP_MIN || (n >= LP_KEEP && fs.existsSync(path.join(root, rel, 'index.html')));
  /* 勤務地の単位: ブロック（関東…）と都道府県。ページを作るかは lpKeep で決める */
  const areaUnits = [];
  BLOCKS.forEach(([name, slug]) => { const a = { name, slug, isBlock: true }; a.jobs = full.filter(j => inArea(a, j)); if(lpKeep(`area/${slug}`, a.jobs.length)) areaUnits.push(a); });
  Object.entries(PREF_SLUG).forEach(([name, slug]) => { const jobs = byPref.get(name) || []; if(lpKeep(`area/${slug}`, jobs.length)) areaUnits.push({ name, slug, jobs, isBlock: false }); });
  /* 市区町村（/area/<都道府県>/<市区町村>/・2026-11-24）。勤務地の住所（jobPlaces＝Airtable の勤務地_〜4列 or 原文の住所）の市区町村で数える。
     都道府県のページがあるものだけ・CITY_SLUG にあるものだけ作る */
  const coById = new Map((fs.existsSync(path.join(root, 'data', 'companies.json')) ? JSON.parse(fs.readFileSync(path.join(root, 'data', 'companies.json'), 'utf8')) : []).map(c => [c.id, c]));
  const byCity = new Map();
  full.forEach(j => jobCities(j, coById.get(j.companyId)).forEach(c => { if(!byCity.has(c)) byCity.set(c, []); byCity.get(c).push(j); }));
  const cityUnits = [], noSlug = [];
  byCity.forEach((jobs, c) => {
    const pref = Object.keys(PREF_SLUG).find(x => c.startsWith(x));
    const rel = cityRel(c);
    if(!rel){ if(jobs.length >= LP_MIN) noSlug.push(`${c}（${jobs.length}件）`); return; }
    if(areaUnits.some(a => !a.isBlock && a.name === pref) && lpKeep(rel, jobs.length)) cityUnits.push({ name: c.slice(pref.length), full: c, pref, rel, jobs });
  });
  cityUnits.sort((a, b) => b.jobs.length - a.jobs.length);
  if(noSlug.length) console.log(`⚠ static-pages.js の CITY_SLUG に無い市区町村（一覧ページを作りません）: ${noSlug.join(', ')}`);
  const groups = [...byGroup.entries()].filter(([g]) => GROUP_SLUG[g]).sort((a, b) => b[1].length - a[1].length);
  const pages = [];
  groups.forEach(([g, jobs]) => {
    const gslug = GROUP_SLUG[g];
    const combos = areaUnits.map(a => ({ a, jobs: jobs.filter(j => inArea(a, j)) })).filter(x => lpKeep(`jobs/${gslug}/${x.a.slug}`, x.jobs.length));
    pages.push({ rel: `jobs/${gslug}`, mediaLabel: g, marketHref: jobs.length >= 30 ? `/jobs/${gslug}/market/` : '', title: `${g}の転職・求人`, h1: `${g}の求人`, jobs, crumbs: [[`${g}の求人`, `/jobs/${gslug}/`]],
      pillsTitle: '勤務地で絞る', pills: combos.map(x => ({ label: x.a.name, href: `/jobs/${gslug}/${x.a.slug}/`, n: x.jobs.length })),
      pills2Title: '他の職種', pills2: groups.filter(([g2]) => g2 !== g).map(([g2, js]) => ({ label: g2, href: `/jobs/${GROUP_SLUG[g2]}/`, n: js.length })),
      allHref: `/?cat=${encodeURIComponent(g)}` });
    combos.forEach(x => {
      const others = groups.filter(([g2]) => g2 !== g).map(([g2, js]) => ({ g2, n: js.filter(j => inArea(x.a, j)).length })).filter(o => lpKeep(`jobs/${GROUP_SLUG[o.g2]}/${x.a.slug}`, o.n));
      pages.push({ rel: `jobs/${gslug}/${x.a.slug}`, mediaLabel: g, title: `${x.a.name}の${g}の転職・求人`, h1: `${x.a.name}の${g}の求人`, jobs: x.jobs,
        crumbs: [[`${g}の求人`, `/jobs/${gslug}/`], [x.a.name, `/jobs/${gslug}/${x.a.slug}/`]],
        pillsTitle: `${g}の他の勤務地`, pills: combos.filter(y => y !== x).map(y => ({ label: y.a.name, href: `/jobs/${gslug}/${y.a.slug}/`, n: y.jobs.length })),
        pills2Title: `${x.a.name}の他の職種`, pills2: others.map(o => ({ label: o.g2, href: `/jobs/${GROUP_SLUG[o.g2]}/${x.a.slug}/`, n: o.n })),
        allHref: `/?cat=${encodeURIComponent(g)}&area=${encodeURIComponent(x.a.name)}` });
    });
  });
  areaUnits.forEach(a => {
    pages.push({ rel: `area/${a.slug}`, title: `${a.name}の転職・求人`, h1: `${a.name}の求人`, jobs: a.jobs, crumbs: [[`${a.name}の求人`, `/area/${a.slug}/`]],
      pillsTitle: '職種で絞る', pills: groups.map(([g, js]) => ({ g, n: js.filter(j => inArea(a, j)).length })).filter(x => lpKeep(`jobs/${GROUP_SLUG[x.g]}/${a.slug}`, x.n)).map(x => ({ label: x.g, href: `/jobs/${GROUP_SLUG[x.g]}/${a.slug}/`, n: x.n })),
      pills2Title: '他の勤務地', pills2: areaUnits.filter(b => b !== a).map(b => ({ label: b.name, href: `/area/${b.slug}/`, n: b.jobs.length })),
      pills3Title: '市区町村で絞る', pills3: a.isBlock ? [] : cityUnits.filter(c => c.pref === a.name).map(c => ({ label: c.name, href: `/${c.rel}/`, n: c.jobs.length })),
      allHref: `/?area=${encodeURIComponent(a.name)}` });
  });
  cityUnits.forEach(c => {
    const pslug = PREF_SLUG[c.pref];
    const pg = groups.map(([g, js]) => ({ g, n: js.filter(j => c.jobs.includes(j)).length })).filter(x => x.n);
    pages.push({ rel: c.rel, title: `${c.pref}${c.name}の転職・求人`, h1: `${c.pref}${c.name}の求人`, jobs: c.jobs,
      crumbs: [[`${c.pref}の求人`, `/area/${pslug}/`], [c.name, `/${c.rel}/`]],
      pillsTitle: `${c.pref}の他の市区町村`, pills: cityUnits.filter(x => x !== c && x.pref === c.pref).map(x => ({ label: x.name, href: `/${x.rel}/`, n: x.jobs.length })),
      pills2Title: `${c.name}の求人を職種で絞る`, pills2: pg.map(x => ({ label: x.g, href: `/?cat=${encodeURIComponent(x.g)}&city=${encodeURIComponent(c.full)}`, n: x.n })),
      allHref: `/?city=${encodeURIComponent(c.full)}` });
  });
  /* メインキーワード用のハブ（feature/<slug>/） */
  const hubs = HUBS.map(h => ({ h, jobs: full.filter(h.test) })).filter(x => x.jobs.length >= HUB_MIN);
  hubs.forEach(x => {
    pages.push({ rel: `feature/${x.h.slug}`, hub: x.h, mediaLabel: x.h.kw, title: `${x.h.kw}の転職・求人`, h1: x.h.title, jobs: x.jobs,
      crumbs: [[x.h.title, `/feature/${x.h.slug}/`]],
      pillsTitle: '他の特集', pills: hubs.filter(y => y !== x).map(y => ({ label: y.h.title.replace(/の求人$/, ''), href: `/feature/${y.h.slug}/`, n: y.jobs.length })),
      allHref: x.h.allHref });
  });
  pages.forEach(p => lpSet.add(p.rel));

  /* 3.5 企業ページ（company/<企業ID>/・company/）。求人ページから企業ページへリンクするので先に作る。
     中身と理由は company-pages.js の先頭にある。 */
  const co = require('./company-pages').build(root, ctx, full, { esc, plain, fmtSalary, cardHtml, logoHtml, sortForList, writePage, syncDir, PREF_SLUG, SITE, jobPath, jobGroupOf });
  ctx.coOf = co.coOf; ctx.coPath = co.coPath; ctx.mediaOf = co.mediaOf; ctx.mediaHref = co.mediaHref;
  { const g = path.join(root, 'data', 'media-guides.json'); ctx.mediaGuides = fs.existsSync(g) ? JSON.parse(fs.readFileSync(g, 'utf8')) : {}; }

  /* 求人ページの「この求人のポイント」用：職種の大分類ごとの年収下限の分布（10件以上の大分類だけ） */
  { const sal = new Map();
    full.forEach(j => { if(j.salaryMin){ const g = jobGroupOf(j.jobCategory); if(!sal.has(g)) sal.set(g, []); sal.get(g).push(j.salaryMin); } });
    ctx.salRank = j => {
      const g = jobGroupOf(j.jobCategory), a = sal.get(g);
      if(!j.salaryMin || !a || a.length < 10) return null;
      const pct = Math.max(1, Math.ceil(a.filter(v => v > j.salaryMin).length / a.length * 100));
      return pct <= 30 ? { group: g, n: a.length, pct } : null;   /* 上位30%以内のときだけ言う */
    };
  }

  ctx.guideFor = require('./guide').jobLinks(root, jobGroupOf);

  /* 4. 求人ページ */
  const jobRoot = path.join(root, 'job');
  const closedAdded = recordClosedJobs(root, jobRoot, new Set(full.map(j => j.id)));
  const removedJobs = syncDir(jobRoot, new Set(full.map(j => j.id)));
  full.forEach(j => {
    const g = jobGroupOf(j.jobCategory);
    const pref = (j.areas || [])[0];
    const pool = (byGroup.get(g) || []).filter(x => x !== j);
    const related = sortForList(pref ? pool.filter(x => (x.areas || []).includes(pref)) : []).slice(0, RELATED_MAX);
    if(related.length < RELATED_MAX) sortForList(pool.filter(x => !related.includes(x))).slice(0, RELATED_MAX - related.length).forEach(x => related.push(x));
    writePage(jobRoot, j.id, jobPage(ctx, j, related));
  });
  console.log(`job/<求人ID>/index.html を書き出しました: ${full.length}件${removedJobs ? `（掲載終了 ${removedJobs}件のページを削除・控え ${closedAdded}件）` : ''}`);

  /* 5. 一覧ページ（件数が減って LP_KEEP を割ったページは消す） */
  ['jobs', 'area', 'feature'].forEach(top => syncDir(path.join(root, top), new Set(pages.filter(p => p.rel.startsWith(top + '/')).map(p => p.rel.split('/')[1]))));
  groups.forEach(([g]) => syncDir(path.join(root, 'jobs', GROUP_SLUG[g]), new Set(pages.filter(p => p.rel.startsWith(`jobs/${GROUP_SLUG[g]}/`)).map(p => p.rel.split('/')[2]).concat(['market']))));   /* market＝求人・年収動向（market.js） */
  /* 市区町村ページ（area/<都道府県>/<市区町村>/）も件数が減ったら消す */
  areaUnits.filter(a => !a.isBlock).forEach(a => syncDir(path.join(root, 'area', a.slug), new Set(cityUnits.filter(c => c.pref === a.name).map(c => c.rel.split('/')[2]))));
  pages.forEach(p => writePage(root, p.rel, landingPage(ctx, p)));
  console.log(`市区町村の一覧ページを書き出しました: ${cityUnits.length}件（${cityUnits.slice(0, 8).map(c => `${c.name} ${c.jobs.length}`).join('・')}…）`);
  const nCombo = pages.filter(p => p.rel.startsWith('jobs/') && p.rel.split('/').length === 3).length;
  console.log(`特集ハブを書き出しました: ${hubs.map(x => `${x.h.slug} ${x.jobs.length}件`).join('・')}`);
  console.log(`一覧ページを書き出しました: 職種 ${groups.length}・職種×勤務地 ${nCombo}・勤務地 ${areaUnits.length}（新規は ${LP_MIN}件以上・公開中は ${LP_KEEP}件以上で維持）`);

  /* 5a. 職種ごとの求人・年収動向（jobs/<職種>/market/）と記事用の数字（data/market-index.json）。中身は market.js の先頭 */
  const mk = require('./market').build(root, ctx, groups, { esc, jobGroupOf, jobHubOf, GROUP_SLUG, SITE, writePage });
  groups.forEach(([g]) => { if(!mk.made.has(GROUP_SLUG[g])) fs.rmSync(path.join(root, 'jobs', GROUP_SLUG[g], 'market'), { recursive: true, force: true }); });

  /* 5b. 厳選特集（pickup/・直接取引の企業LP）。掲載中の求人にだけリンクする。中身は pickup-pages.js の先頭 */
  const pk = require('./pickup-pages').build(root, new Set(full.map(j => j.id)));

  /* 5c. 転職ガイド（guide/・記事）。記事が0本なら何も作らない。中身は guide.js の先頭 */
  const gd = require('./guide').build(root, ctx, full, { esc, cardHtml, sortForList, writePage, jobGroupOf, GROUP_SLUG, SITE });
  /* 5d. 転職市場の統計レポート（news/・毎週月曜）。中身は news.js の先頭。記事と同じ sitemap-guide.xml に入れる */
  const nw = require('./news').build(root, ctx, { esc, writePage, SITE, GROUP_SLUG, PREF_SLUG });
  gd.urls = gd.urls.concat(nw.urls);

  /* 6. sitemap.xml / robots.txt */
  const today = new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 10);
  const urls = [{ loc: `${SITE}/`, lastmod: today, pri: '1.0' }]
    .concat(pk.urls)
    .concat(mk.urls)
    .concat(pages.filter(p => p.hub || p.jobs.length >= LP_MIN).map(p => ({ loc: `${SITE}/${p.rel}/`, lastmod: today, pri: '0.8' })))   /* LP_MIN 未満は noindex（landingPage） */
    .concat(co.urls.map(u => ({ loc: u.loc, lastmod: u.lastmod || today, pri: u.pri })))
    .concat(full.filter(j => ctx.indexable(j) && !SPECIALTY_HOME[ctx.owner[j.id]]).map(j => ({ loc: SITE + jobPath(j), lastmod: j.createdAt || (j.recordCreatedAt || today).slice(0, 10), pri: '0.6' })));
  const xml = '<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n'
    + urls.map(u => `<url><loc>${esc(u.loc)}</loc><lastmod>${u.lastmod}</lastmod><priority>${u.pri}</priority></url>`).join('\n') + '\n</urlset>\n';
  fs.writeFileSync(path.join(root, 'sitemap.xml'), xml, 'utf8');
  /* 転職ガイドは別のサイトマップに分ける（2026-12-12）。Search Console で記事の登録数を求人と分けて追うため。両方を robots.txt に書く */
  const gdPath = path.join(root, 'sitemap-guide.xml');
  if(gd.urls.length) fs.writeFileSync(gdPath, '<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n'
    + gd.urls.map(u => `<url><loc>${esc(u.loc)}</loc><lastmod>${u.lastmod}</lastmod><priority>${u.pri}</priority></url>`).join('\n') + '\n</urlset>\n', 'utf8');
  else fs.rmSync(gdPath, { force: true });
  /* data/（求人JSON）と assets/ は検索結果に出しても意味が無いので除外する */
  /* data/list.json だけは検索画面（index.html）の描画に要るので Googlebot に許可する（2026-09-21〜） */
  /* 応募フォーム（apply.html?job=…）と検索画面の ?job= / ?cat= 付きURLは、どれも canonical で apply.html・トップに
     まとめられるだけのURL。求人数だけ増えてクロールを食うので巡回させない（2026-10-29、GSCの代替ページ約2,000件）。
     「/?」はクエリ付きのトップだけに当たり、トップ自体（/）と /data/list.json は対象外 */
  fs.writeFileSync(path.join(root, 'robots.txt'), `User-agent: *\nAllow: /\nAllow: /data/list.json\nAllow: /data/companies-list.json\nDisallow: /data/\nDisallow: /_guide/\nDisallow: /apply.html\nDisallow: /?\n\nSitemap: ${SITE}/sitemap.xml\n${gd.urls.length ? `Sitemap: ${SITE}/sitemap-guide.xml\n` : ''}`, 'utf8');
  console.log(`sitemap.xml を書き出しました: ${urls.length} URL・sitemap-guide.xml ${gd.urls.length} URL（求人は jobs が正規 ${full.filter(j => !SPECIALTY_HOME[ctx.owner[j.id]]).length}件・特化サイトが正規 ${full.filter(j => SPECIALTY_HOME[ctx.owner[j.id]]).length}件／掲載 ${full.length}件・直接取引の求人 ${DIRECT.size}件）`);
}

module.exports = { build, jobHubOf, jobGroupOf, jobName, fmtSalary, locShort, GROUP_SLUG, jobCities, jobPlaces, cityUnit, cityRel, CITY_SLUG };
