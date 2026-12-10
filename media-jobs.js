// 転職メディア（www.agent-best.net/media/）の記事ごとに「この記事を読んだ人向けの求人」を選び、
// 記事1本につき1ファイル data/media-jobs/<記事slug>.json に書く（2026-10-15）。
//
// 記事から自社サイトへの直接エントリーが0件に近く、記事末尾が求人一覧への文字リンク1本だけだったため、
// 記事の中に実際の求人カードを出す。記事側（agentbest-lp の src/components/ArticleJobs.astro）が
// 閲覧時にこのファイルを fetch して描画する。求人は毎朝入れ替わるので、記事側に焼き込まずここで毎朝作り直す。
//
//   入力: data/list.json（rebuild.js が書く・このサイトに載っている求人だけ）・data/skill-list.json・data/media-tags.json・data/common-tags-jobs.json
//         data/media-index.json（fetch-media-companies.js が書く・[[slug, カテゴリ, ハブslug, 企業名, ハブ名, タイトル], ...]）
//         data/companies.json・data/industry-master.json（企業記事の業界）
//   出力: data/media-jobs/<slug>.json = { k, l: 見出し用の名前, t?: 見出しの全文, j: [[求人ID, 企業名, 職種名, 年収, 勤務地, ロゴ, 's'=skill], ...] }
//         合う求人が1件も無い記事はファイルを作らない（記事側は404なら何も出さない＝従来の文字リンクだけ残る）。
//         記事側（ArticleJobs.astro）の見出しは k='co' → 社名、k='hub' → ハブ名、それ以外 → 「l＋の募集中の求人」。
//
// 選び方（記事1本に最大 PER 件）— 2026-12-11 に見直し（記事と求人のずれの点検）
//   企業記事 … 1. その会社の求人（jobs＋skill・年収上限の高い順）→ k='co'
//              2. 足りなければ／無ければ その会社と同じ業界の求人 → 無ければ k='ind'（l＝「〇〇と同じ業界」、t＝「〇〇と同じ業界（業界名）で募集中の求人」）
//                 業界は 企業DB → ハブ（M&A・コンサル・スタートアップ）→ 社名の語 の順。決まらなければ従業員1,000名以上の会社（l＝「大手企業」）
//              ⚠ 記事タグ（企業ハブの初期タグ＝PM・PMO など）では埋めない（銀行・製薬の記事に PM 求人が並んでいた）
//   それ以外 … 1. 記事タグ（共通タグ）に合う求人 → k='tag'（l＝タグ名）
//                 共通タグが付いた強い一致（職種名・職種カテゴリにキーワード／求人タグ）→ 強い一致 → 共通タグだけ →（業界の記事だけ）業界だけの一致
//                 求人タイトルだけの一致は使わない
//              2. 足りなければ 記事のハブと同じ職種（JOBCAT_HUB）→ ハブ名の語が職種名・職種カテゴリに入る求人 → k='hub'
//              3. ハブが属する職種の大分類（GROUP_BY_HUB）→ k='group'
//              読者層：タイトル・slug が未経験・第二新卒系なら年収下限800万円以上を外して skill・未経験歓迎を先に、
//                      ハイクラス・年収1,000万円系なら年収上限800万円未満を外す（audOf / fitAud）
//   ずらし：同じタグ・同じハブ・企業記事どうしで開始位置をずらす（全記事が同じ求人を出すと露出が偏るため）。
//   jobs と skill の両方に載っている求人は1件にまとめる。
//
// ⚠ GROUP_BY_HUB は agentbest-lp の src/lib/jobsLink.ts の写し。ハブを足したら両方直す。
const fs = require('fs'), path = require('path');
const { jobHubOf, jobGroupOf, jobName, fmtSalary, locShort, GROUP_SLUG } = require('./static-pages');

const PER = 6;   // 2026-11-18 4→6：記事の末尾に1〜4件目、本文の途中に5〜6件目（agentbest-lp ArticleJobs.astro）

const GROUP_BY_HUB = {};
const put = (group, hubs) => hubs.forEach(h => { GROUP_BY_HUB[h] = group; });
put('エンジニア', [
  'backend-engineer', 'frontend-engineer', 'fullstack-engineer', 'mobile-engineer', 'game-engineer',
  'embedded-engineer', 'bridge-se', 'qa-engineer', 'tech-lead', 'db-engineer', 'forward-deployed-engineer',
  'infra-engineer', 'cloud-engineer', 'network-engineer', 'sre', 'devops-engineer', 'platform-engineer',
  'security-engineer', 'corporate-it', 'ai-engineer', 'ml-engineer', 'mlops-engineer', 'data-engineer',
  'data-analyst', 'data-scientist', 'it-architect', 'solution-architect', 'cto-vpoe', 'engineering-manager',
  'dev-director', 'sier-industry', 'manufacturing-it-industry', 'telecom-industry', 'product-dev-industry',
]);
put('プロジェクト管理', ['project-manager', 'pmo', 'scrum-master', 'pm']);
put('事業企画', ['product-manager', 'business-planning', 'bizdev']);
put('デザイン', ['product-designer', 'uiux-designer']);
put('ITコンサルタント', [
  'it-consultant', 'dx-consultant', 'data-consultant', 'erp-consultant', 'sap-consultant',
  'salesforce-consultant', 'security-consultant', 'pmo-consultant', 'it-consulting-industry', 'dx-consulting-industry',
]);
put('コンサルタント', [
  'strategy-consultant', 'big4-consultant', 'business-consultant', 'hr-consultant', 'scm-consultant',
  'risk-consultant', 'sustainability-consultant', 'thinktank', 'freelance-consultant', 'post-consultant',
  'fas-consultant', 'turnaround-consultant', 'ma-advisor', 'consulting-industry', 'big4-industry',
  'hr-consulting-industry', 'smb-consulting-industry', 'boutique-consulting-industry', 'thinktank-industry',
  'fas-industry', 'turnaround-industry', 'ma-industry', 'succession-industry', 'consul',
]);
put('金融', ['ib-analyst', 'pe-investor', 'venture-capitalist', 'finance', 'ibd-industry', 'pe-industry', 'vc-industry', 'ma']);
put('営業', ['saas-sales', 'inside-sales', 'enterprise-sales', 'partner-sales', 'presales', 'customer-success', 'revenue-officer']);
put('マーケティング', ['web-marketer', 'digital-marketer', 'marketing-manager', 'pr']);
put('経営企画', ['corporate-planning']);
put('経営', ['cxo']);
put('人事', ['hrbp', 'recruiter']);
put('管理', ['legal']);
put('インターネットサービス', [
  'saas-industry', 'ai-industry', 'fintech-industry', 'hrtech-industry', 'healthtech-industry', 'edtech-industry',
  'legaltech-industry', 'proptech-industry', 'logitech-industry', 'adtech-industry', 'govtech-industry',
  'ec-industry', 'web3-industry', 'mobility-industry', 'iot-industry', 'game-industry', 'security-industry',
  'cloud-industry', 'megaventure-industry', 'startup',
]);

/* ハブ名から求人のタイトル・業界に当てる語を取り出す。「AIエンジニア」→AI、「SaaS営業（フィールドセールス）」→SaaS、
   「生成AI・AI」→生成AI／AI。職種そのものを表す一般語は外す（残すと「エンジニア」で全エンジニア求人に当たる）。 */
const GENERIC = /^(エンジニア|コンサルタント|コンサルティング|コンサル|営業|担当|候補|業界|企業|ファーム|職|系|専門|スタートアップ|IT|DX推進|マネージャー|リーダー)$/;
function keywordsOf(label){
  const words = String(label || '').replace(/（[^）]*）|\([^)]*\)/g, '')
    .split(/[・／\/、\s]+/)
    .map(w => w.replace(/(エンジニア|コンサルタント|コンサルティング|担当|候補|業界|ファーム|営業|研究員|アナリスト|投資担当)$/, '').trim())
    .filter(w => w.length >= 2 && !GENERIC.test(w));
  return [...new Set(words)];
}
function kwRegex(words){
  if(!words.length) return null;
  const esc = w => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  /* 英字の語は前後が英字でないときだけ当てる（AI が MAIL・PAID に当たらないように） */
  return new RegExp(words.map(w => /^[A-Za-z0-9]+$/.test(w) ? `(?<![A-Za-z])${esc(w)}(?![A-Za-z])` : esc(w)).join('|'), 'i');
}

/* 社名の正規化。fetch-media-companies.js / agentbest-lp の tools/jobsite-companies/fetch.mjs と同じ */
function norm(s){
  return String(s || '').normalize('NFKC').toLowerCase()
    .replace(/(株式会社|有限会社|合同会社|合資会社|一般社団法人|一般財団法人|公益財団法人|\(株\)|co\.,? ?ltd\.?|inc\.?|corporation|corp\.?|k\.k\.)/g, '')
    .replace(/[\s・.,\-‐－&＆'’]/g, '');
}

function build(root){
  const idxFile = path.join(root, 'data', 'media-index.json');
  const listFile = path.join(root, 'data', 'list.json');
  if(!fs.existsSync(idxFile) || !fs.existsSync(listFile)){
    console.log('記事向けの求人: data/media-index.json か data/list.json が無いので作りませんでした（node fetch-media-companies.js を先に）');
    return;
  }
  const articles = JSON.parse(fs.readFileSync(idxFile, 'utf8'));
  const { k, r } = JSON.parse(fs.readFileSync(listFile, 'utf8'));
  const jobs = r.map(row => Object.fromEntries(k.map((key, i) => [key, row[i]])));

  /* 新しい順（同日なら年収上限の高い順）に並べた求人を、会社・ハブ・大分類ごとに引けるようにする */
  jobs.sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')) || (b.salaryMax || 0) - (a.salaryMax || 0) || a.id.localeCompare(b.id));
  const byCo = new Map(), byHub = new Map(), byGroup = new Map();
  const push = (m, key, j) => { if(!key) return; if(!m.has(key)) m.set(key, []); m.get(key).push(j); };
  jobs.forEach(j => {
    push(byCo, norm(j.company), j);
    push(byHub, jobHubOf(j.jobCategory), j);
    push(byGroup, jobGroupOf(j.jobCategory), j);
  });
  byCo.forEach(a => a.sort((x, y) => (y.salaryMax || 0) - (x.salaryMax || 0)));

  /* ---------- 記事タグ（Airtable「記事タグ」→ tools/media/sync-articles.js → data/media-tags.json）----------
     記事タグが付いた記事は、タグの条件（職種キーワード OR 求人タグ）に合う求人を、タグの「出すサイト」から選ぶ（k='tag'）。
     skill の求人は data/skill-list.json（同じく sync-articles.js が取る）。カードの7番目に 's' を付け、記事側がリンク先を skill にする */
  const tagFile = path.join(root, 'data', 'media-tags.json');
  const mt = fs.existsSync(tagFile) ? JSON.parse(fs.readFileSync(tagFile, 'utf8')) : { t: {}, a: {} };
  const tagNames = JSON.parse(fs.readFileSync(path.join(root, 'data', 'tags.json'), 'utf8')).map(t => t.name);
  jobs.forEach(j => { j._site = 'jobs'; j._tags = (j.t || []).map(i => tagNames[i]); });
  let skillJobs = [];
  const skillFile = path.join(root, 'data', 'skill-list.json');
  if(fs.existsSync(skillFile)){
    const s = JSON.parse(fs.readFileSync(skillFile, 'utf8'));
    skillJobs = s.r.map(row => Object.fromEntries(s.k.map((key, i) => [key, row[i]])));
    skillJobs.forEach(j => { j._site = 'skill'; j._tags = (j.t || []).map(i => s.tags[i]); });
    skillJobs.sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')) || (b.salaryMax || 0) - (a.salaryMax || 0) || a.id.localeCompare(b.id));
  } else console.log('記事向けの求人: data/skill-list.json が無いので、記事タグの求人は jobs の求人だけから選びます（node tools/media/sync-articles.js）');
  const ctFile = path.join(root, 'data', 'common-tags-jobs.json');
  const commonTags = fs.existsSync(ctFile) ? JSON.parse(fs.readFileSync(ctFile, 'utf8')) : {};   // tools/media/assign-common-tags.js
  /* ---------- 記事の読者層（2026-12-11）----------
     未経験・第二新卒向けの記事に年収下限800万円以上の求人、ハイクラス・年収1,000万円向けの記事に年収上限800万円未満の求人が
     並んでいたため、記事のタイトル（media-index.json の6番目）と slug で読者層を見分けて求人を絞る。
       inexp … 年収下限 AUD_HI(800万)以上を外す。skill の求人・未経験歓迎のタグが付いた求人を先に並べる（記事タグの「出すサイト」が jobs でも skill から拾う）
       high  … 年収上限が AUD_LO(800万)未満の求人を外す（年収が空の求人は残す）。年収上限1,000万円以上を先に並べる
     両方に当たる記事（「未経験から年収1000万」など）は両方の条件をかける。 */
  const AUD_HI = 800, AUD_LO = 800;
  const INEXP_RE = /未経験|第二新卒|ポテンシャル|異業種|キャリアチェンジ|文系|新卒/;
  const INEXP_SLUG = /mikeiken|from-scratch|daini-?shinsotsu|second-new-grad|career-change|inexperienced|no-experience|beginner|potential|bunkei|shinsotsu/;
  const HIGH_RE = /ハイクラス|年収1[,，]?[05]00万|1[,，]?000万|CxO|CXO|役員|部長|管理職|エグゼクティブ|経営幹部/;
  const HIGH_SLUG = /high-?class|1000-?man|1500-?man|executive|cxo|yakuin|bucho|kanrishoku/;
  const INEXP_TAGS = new Set(['未経験歓迎', '職種未経験歓迎', '業界未経験歓迎', '第二新卒歓迎', '未経験から年収400万円以上']);
  const audOf = (slug, title) => ({
    inexp: INEXP_RE.test(title || '') || INEXP_SLUG.test(slug),
    high: HIGH_RE.test(title || '') || HIGH_SLUG.test(slug),
  });
  const audKey = a => (a.inexp ? 'i' : '') + (a.high ? 'h' : '');
  const fitAud = (pool, a) => {
    if(!a.inexp && !a.high) return pool;
    let p = pool;
    if(a.inexp) p = p.filter(j => !((j.salaryMin || 0) >= AUD_HI));
    if(a.high) p = p.filter(j => !(j.salaryMax && j.salaryMax < AUD_LO));
    const first = a.inexp ? (j => j._site === 'skill' || j._tags.some(t => INEXP_TAGS.has(t)))
      : (j => (j.salaryMax || 0) >= 1000);
    return p.filter(first).concat(p.filter(j => !first(j)));   // 並びは元の順（新しい順）のまま、合う求人を前へ
  };

  const jobIds = new Set(jobs.map(j => j.id)), skillIds = new Set(skillJobs.map(j => j.id));
  const order = (a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')) || (b.salaryMax || 0) - (a.salaryMax || 0) || a.id.localeCompare(b.id);
  const tagPoolCache = new Map();
  const tagPoolOf = (id, aud, isIndustryArticle) => {
    const ck = `${id}|${audKey(aud)}|${isIndustryArticle ? 1 : 0}`;
    if(tagPoolCache.has(ck)) return tagPoolCache.get(ck);
    const d = mt.t[id];
    const re = d && kwRegex(String(d.kw || '').split('/').map(s => s.trim()).filter(s => s.length >= 2));
    const jt = new Set((d && d.jt) || []);
    /* 未経験向けの記事は、タグの「出すサイト」が jobs でも skill（未経験・第二新卒のキャリアチェンジ）の求人を混ぜる。
       jobs と skill の両方に載っている求人は1件にまとめる（未経験向けの記事では skill 側、それ以外は jobs 側を残す） */
    const src = !d ? [] : d.site === 'skill' ? skillJobs : (d.site === 'jobs' && !aud.inexp) ? jobs
      : aud.inexp ? skillJobs.concat(jobs.filter(j => !skillIds.has(j.id))) : jobs.concat(skillJobs.filter(j => !jobIds.has(j.id)));
    /* 強い一致＝職種名・職種カテゴリにキーワード、または求人タグ。
       業界だけの一致（例：広告業界の会社の経理 →「マーケティング・広報」）は、業界の記事（カテゴリ「業界」）のときだけ最後に使う。
       求人タイトルだけの一致（「◆AI」と書いてある営業職など）は使わない（2026-12-11〜） */
    const isStrong = j => (re && re.test(`${j.position || ''} ${j.jobCategory || ''}`)) || j._tags.some(t => jt.has(t));
    const strong = [], weak = [];
    if(re || jt.size) src.forEach(j => {
      if(isStrong(j)) strong.push(j);
      else if(isIndustryArticle && re && re.test((j.industry || []).join(' '))) weak.push(j);
    });
    strong.sort(order); weak.sort(order);
    /* 求人側にも同じ共通タグが付いていれば（Airtable 求人票の 自動∪手動で追加−外す ＝ data/common-tags-jobs.json）それを最優先。
       その中でも強い一致を先に（共通タグの自動付与が前日のルールのままでも、業界だけで付いた求人を後ろに回す） */
    const tagged = src.filter(j => (commonTags[j.id] || []).includes(id)).sort(order);
    /* 段ごとに読者層で絞って並べ替える（未経験向けの並べ替えで業界だけの一致が強い一致より前に来ないように）。
       共通タグが付いているのに強い一致でない求人（手動で追加したもの・前日のルールで業界だけで付いたもの）は強い一致の後ろ。
       業界だけの一致は、それより前の段が PER 件に満たないときだけ足す（ずらしの開始位置が業界だけの一致に来ないように） */
    const main = [...new Set([tagged.filter(isStrong), strong, tagged.filter(j => !isStrong(j))].flatMap(t => fitAud(t, aud)))];
    const out = main.length >= PER ? main : [...new Set(main.concat(fitAud(weak, aud)))];
    tagPoolCache.set(ck, out);
    return out;
  };
  const tagSeen = new Map();   // 記事タグの組み合わせごとの通し番号（ずらし用）
  const coAll = new Map();     // 企業記事用：jobs と skill の両方からその会社の求人
  jobs.concat(skillJobs).forEach(j => push(coAll, norm(j.company), j));
  coAll.forEach(a => a.sort((x, y) => (y.salaryMax || 0) - (x.salaryMax || 0)));

  /* ---------- 企業記事でその会社の求人が無い・足りないとき：同じ業界の求人（2026-12-11）----------
     以前は記事タグ（企業ハブの初期タグ＝PM・PMO など）の求人で埋めていたため、銀行や製薬会社の記事に無関係な PM 求人が並んでいた。
     会社の業界は ①data/companies.json（企業DB）→ ②ハブ（M&A・投資／コンサル／スタートアップ）→ ③社名の語（NAME_IND）の順に決める。
     どれでも決まらない会社（事業会社・SIer のハブの大企業）は従業員1,000名以上の会社の求人（＝大手企業）。
     求人は 同じ業界の中分類 → 同じ大分類 → skill の同じ中分類 の順。1社1件ずつ拾ってから残りで埋める（同じ会社が並ばないように）。 */
  const master = (() => { try{ return JSON.parse(fs.readFileSync(path.join(root, 'data', 'industry-master.json'), 'utf8')); }catch(e){ return []; } })();
  const bigOfMid = new Map(master.map(m => [m.name, m.big]));
  const coInd = new Map();
  try{
    JSON.parse(fs.readFileSync(path.join(root, 'data', 'companies.json'), 'utf8')).forEach(c => {
      const n = norm(c.name);
      if(c.industry && c.industry.length && !coInd.has(n)) coInd.set(n, c.industry);
    });
  }catch(e){ console.log('記事向けの求人: data/companies.json が読めないので、企業記事の業界はハブと社名から決めます'); }
  const HUB_IND = {
    ma: ['M&Aアドバイザリーファーム', '資産運用（PE・アセマネ・ファンド）', '外資系投資銀行', '銀行・証券', '金融コンサル（財務・会計）'],
    consul: ['戦略コンサル', '総合・ITコンサル', 'その他コンサル', 'シンクタンク', '金融コンサル（財務・会計）'],
    startup: ['インターネット・Webサービス'],
  };
  const NAME_IND = [
    [/証券|銀行|バンク|モルガン|ゴールドマン|UBS|BNP|シティ|バークレイズ|クレディ/i, ['銀行・証券', '外資系投資銀行', '外資系金融機関']],
    [/キャピタル|ベンチャーズ|Ventures|ファンド|インベストメント|カーライル|KKR/i, ['資産運用（PE・アセマネ・ファンド）', 'M&Aアドバイザリーファーム']],
    [/生命|損害保険|損保|保険|アフラック/, ['保険（生保・損保）']],
    [/カード|アメリカン・エキスプレス|JCB|オリエントコーポレーション|信販|リース|PayPay|決済/, ['カード・リース・信販', 'その他金融']],
    [/製薬|ファーマ|アステラス|エーザイ|アストラゼネカ|中外|第一三共|武田薬品|オリンパス|テルモ|メディカル/, ['医療機器・医薬品']],
    [/^JR|鉄道|航空|ANA|JAL/, ['交通（鉄道・航空）']],
    [/NTT|KDDI|ソフトバンク|通信/, ['情報通信', 'システム・ソリューション']],
    [/トヨタ|ホンダ|本田技研|日産|SUBARU|スバル|いすゞ|マツダ|スズキ|アイシン|デンソー|自動車/, ['自動車']],
    [/テレビ|TBS|放送|ラジオ/, ['テレビ・ラジオ', '芸能・エンタメ（映像・音楽他）']],
    [/ADK|電通|博報堂|広告/, ['広告']],
    [/システム|データ|NEC|日本電気|富士通|日立|TIS|SAP|ServiceNow|Workday|Adobe|アドビ|ウェブサービス|オラクル|IBM|マイクロソフト|Microsoft|Salesforce|セールスフォース|コムウェア|SCSK|ソリューション/i, ['システム・ソリューション']],
    [/TDK|オムロン|キーエンス|HORIBA|堀場|アドバンテスト|SCREEN|村田製作所|京セラ|パナソニック|ソニー|電機|電子|東芝|キヤノン|リコー|富士フイルム/, ['電機', '電子部品', '精密機械']],
    [/カルビー|キユーピー|アサヒ|キリン|サントリー|味の素|明治|日清|食品|飲料|ビール/, ['食品・飲料']],
    [/P&G|ユニリーバ|花王|資生堂|ライオン|ユニ・チャーム|コーセー/, ['消費財']],
    [/イオン|イトーヨーカ堂|セブン|ローソン|ファミリーマート|百貨店|高島屋|三越/, ['百貨店・スーパー・コンビニ']],
    [/アマゾン|Amazon|アスクル|楽天|メルカリ|LINE|ヤフー|Google|グーグル/, ['インターネット・Webサービス']],
    [/重工|IHI|造船/, ['重工']],
    [/AGC|化学|旭化成|東レ|信越/, ['化学', '素材']],
    [/不動産|地所|ハウス|住宅/, ['総合不動産・デベロッパー', '住宅・インテリア']],
    [/建設|ゼネコン|大林組|鹿島|清水建設|大成建設|竹中/, ['建設']],
    [/商事|物産|丸紅|伊藤忠|双日|豊田通商/, ['総合商社', '専門商社']],
    [/SGホールディングス|ヤマト|日本郵船|商船三井|物流|運輸|ロジ/, ['運輸・物流（陸運・海運・倉庫）']],
    [/Z会|ベネッセ|学研|教育/, ['教育']],
    [/オリエンタルランド|サンリオ/, ['アミューズメント']],
    [/電力|ガス|エネルギー|ENEOS|出光/, ['電力・ガス・エネルギー']],
    [/ホテル|リゾート/, ['ホテル']],
    [/コンサル|アドバイザリー|総研/, ['総合・ITコンサル', 'その他コンサル']],
    [/リクルート|パーソル|マイナビ|人材|エン・ジャパン|ビズリーチ/, ['人材（派遣・紹介）']],
  ];
  const industryOf = (companyName, hub) => {
    const fromDb = coInd.get(norm(companyName));
    if(fromDb) return fromDb;
    if(HUB_IND[hub]) return HUB_IND[hub];
    const hit = NAME_IND.find(([re]) => re.test(companyName));
    return hit ? hit[1] : null;
  };
  const spread = pool => {   // 1社1件ずつ拾ってから残りで埋める
    const seenCo = new Set(), first = [], rest = [];
    pool.forEach(j => { const c = norm(j.company); (seenCo.has(c) ? rest : first).push(j); seenCo.add(c); });
    return first.concat(rest);
  };
  const indPoolCache = new Map();
  const indPoolOf = mids => {
    const key = mids ? mids.join('|') : '*big';
    if(indPoolCache.has(key)) return indPoolCache.get(key);
    let pool;
    if(mids){
      const ms = new Set(mids), bs = new Set(mids.map(m => bigOfMid.get(m)).filter(Boolean));
      const inMid = j => (j.industry || []).some(x => ms.has(x));
      const inBig = j => (j.industry || []).some(x => bs.has(bigOfMid.get(x)));
      pool = [...new Set(spread(jobs.filter(inMid)).concat(spread(jobs.filter(j => !inMid(j) && inBig(j))), spread(skillJobs.filter(inMid))))];
    } else pool = spread(jobs.filter(j => (j.employeeCount || 0) >= 1000));
    indPoolCache.set(key, pool);
    return pool;
  };
  let indSeen = 0;   // 同じ業界の求人を出した企業記事の通し番号（ずらし用）

  const card = j => [j.id, j.company || '企業非公開', jobName(j), fmtSalary(j), locShort(j), j.logo || '', j._site === 'skill' ? 's' : ''];
  /* pool の offset 番目から巡回して、まだ選んでいない求人を足す（skip の会社の求人は除く） */
  const takeFrom = (pool, offset, picked, skipCo) => {
    for(let i = 0; i < pool.length && picked.length < PER; i++){
      const j = pool[(offset + i) % pool.length];
      if(skipCo && norm(j.company) === skipCo) continue;
      if(!picked.some(p => p.id === j.id)) picked.push(j);   // jobs と skill の両方に同じ求人があるので ID で重複を除く
    }
  };

  const outDir = path.join(root, 'data', 'media-jobs');
  fs.rmSync(outDir, { recursive: true, force: true });   // 消えた記事・合う求人が無くなった記事のファイルを残さない
  fs.mkdirSync(outDir, { recursive: true });

  const seen = new Map();   // ハブごとの記事の通し番号（ずらし用）
  const stat = { co: 0, ind: 0, tag: 0, hub: 0, group: 0, none: 0 };
  const kwCache = new Map();   // ハブ名 → 語で当たった求人（新しい順）
  const kwPoolOf = label => {
    if(kwCache.has(label)) return kwCache.get(label);
    /* 職種名・職種カテゴリだけに当てる（タイトルの飾り・業界だけの一致を拾わない） */
    const re = kwRegex(keywordsOf(label));
    const pool = re ? jobs.filter(j => re.test(`${j.position || ''} ${j.jobCategory || ''}`)) : [];
    kwCache.set(label, pool);
    return pool;
  };
  const write = (slug, kind, label, picked, title) => {
    stat[kind] = (stat[kind] || 0) + 1;
    const o = { k: kind, l: label, j: picked.map(card) };
    if(title) o.t = title;
    fs.writeFileSync(path.join(outDir, `${slug}.json`), JSON.stringify(o), 'utf8');
  };
  articles.forEach(([slug, cat, hub, companyName, hubLabel, title]) => {
    const n = seen.get(hub) || 0; seen.set(hub, n + 1);
    const picked = [];

    /* 企業記事：その会社の求人 → 同じ業界の求人（記事タグの職種では埋めない） */
    if(cat === '企業' && companyName){
      takeFrom(coAll.get(norm(companyName)) || [], 0, picked);
      let kind = picked.length ? 'co' : '', label = picked.length ? picked[0].company : '', head = '';
      if(picked.length < PER){
        const mids = industryOf(companyName, hub);
        const pool = indPoolOf(mids);
        /* ずらしの番号は企業記事の通し番号（業界の組み合わせごとに数えると、組み合わせが少し違うだけの会社が同じ先頭の求人を出すため） */
        const k2 = indSeen++;
        if(pool.length){
          takeFrom(pool, (k2 * PER) % pool.length, picked, norm(companyName));
          if(!kind){
            kind = 'ind';
            /* 記事側（ArticleJobs.astro）は k が co/hub 以外なら「l＋の募集中の求人」を見出しにする。t は見出しの全文（記事側が対応したら使う） */
            if(mids){ label = `${companyName}と同じ業界`; head = `${companyName}と同じ業界（${mids[0]}${mids.length > 1 ? 'など' : ''}）で募集中の求人`; }
            else { label = '大手企業'; head = `${companyName}と同じく大手企業（従業員1,000名以上）で募集中の求人`; }
          }
        }
      }
      if(!picked.length){ stat.none++; return; }
      write(slug, kind, label, picked, head);
      return;
    }

    const aud = audOf(slug, title);
    let kind = '', label = '';
    const tagIds = (mt.a[slug] || []).filter(id => mt.t[id]);
    if(tagIds.length){
      const key = tagIds.join(',') + '|' + audKey(aud);
      const tn = tagSeen.get(key) || 0; tagSeen.set(key, tn + 1);
      for(const id of tagIds){
        const pool = tagPoolOf(id, aud, cat === '業界');
        if(picked.length < PER && pool.length){
          takeFrom(pool, (tn * PER) % pool.length, picked);
          if(!kind){ kind = 'tag'; label = mt.t[id].n; }
        }
      }
      /* タグの求人で足りなければ、下の従来の選び方（同じ職種 → ハブ名の語 → 大分類）で埋める */
    }
    const hubPool = fitAud(byHub.get(hub) || [], aud);
    const group = GROUP_BY_HUB[hub];
    const groupPool = fitAud((group && GROUP_SLUG[group] && byGroup.get(group)) || [], aud);
    if(picked.length < PER && hubPool.length){
      takeFrom(hubPool, (n * PER) % hubPool.length, picked);
      if(!kind) kind = 'hub';
    }
    const kwPool = picked.length < PER ? fitAud(kwPoolOf(hubLabel), aud) : [];
    if(picked.length < PER && kwPool.length){
      takeFrom(kwPool, (n * PER) % kwPool.length, picked);
      if(!kind) kind = 'hub';
    }
    if(picked.length < PER && groupPool.length){
      takeFrom(groupPool, (n * PER) % groupPool.length, picked);
      if(!kind){ kind = 'group'; label = group; }
    }
    if(!picked.length){ stat.none++; return; }
    write(slug, kind, label, picked);
  });
  console.log(`記事向けの求人: ${articles.length}本中 記事タグ${stat.tag}・自社の求人${stat.co}・同じ業界${stat.ind}・同じ職種${stat.hub}・同じ大分類${stat.group}・該当なし${stat.none} → data/media-jobs/`);

  /* ---------- 転職事例（www.agent-best.net/cases/）向け：職種の大分類ごとの求人（2026-11-18） ----------
     事例ページは「転職先の職種の大分類」（agentbest-lp の jobsGroupOfCaseArea）しか分からないので、大分類ごとに1ファイル。
     data/group-jobs/<大分類slug>.json = { l: 大分類名, n: 掲載件数, j: [カード, ...最大 GROUP_PER 件] }
     事例ページ側が事例IDでずらして4件出す（全事例が同じ4件にならないように）。 */
  const GROUP_PER = 24;
  const gDir = path.join(root, 'data', 'group-jobs');
  fs.rmSync(gDir, { recursive: true, force: true });
  fs.mkdirSync(gDir, { recursive: true });
  let gn = 0;
  byGroup.forEach((pool, group) => {
    const slug = GROUP_SLUG[group];
    if(!slug || !pool.length) return;
    /* 新しい順のまま、同じ会社が続かないように1社1件ずつ拾ってから残りで埋める */
    const seenCo = new Set(), first = [], rest = [];
    /* 年収が書いてある求人を先に（カードに「年収は面談時にご案内」が並ぶと比べようがないため） */
    const withSal = pool.filter(j => j.salaryMax || j.salaryMin), noSal = pool.filter(j => !(j.salaryMax || j.salaryMin));
    withSal.concat(noSal).forEach(j => { const c = norm(j.company); (seenCo.has(c) ? rest : first).push(j); seenCo.add(c); });
    const pick = first.concat(rest).slice(0, GROUP_PER);
    fs.writeFileSync(path.join(gDir, `${slug}.json`), JSON.stringify({ l: group, n: pool.length, j: pick.map(card) }), 'utf8');
    gn++;
  });
  console.log(`事例向けの求人: 大分類${gn}本 → data/group-jobs/`);
}

module.exports = { build };
if(require.main === module) build(__dirname);
