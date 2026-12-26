// 使い方: このフォルダで  node rebuild.js  を実行すると、
//   data/jobs.json（＋ data/logos.json） → template.html        → index.html
//   data/jobs.json  → apply-template.html  → apply.html   （求人の見出しだけを差し込む）
// を再生成します。
const fs = require('fs'), path = require('path');
const dir = __dirname;

// <script> 内に安全に埋め込めるようエスケープする
const SEP = new RegExp('[\\u2028\\u2029]', 'g');
function embed(data){
  return JSON.stringify(data)
    .replace(/<\//g, '<\\/')
    .replace(SEP, m => '\\u' + m.charCodeAt(0).toString(16));
}

function build(dataFile, tplFile, outFile, placeholder, fallback, transform){
  const dataPath = path.join(dir, 'data', dataFile);
  const tplPath  = path.join(dir, tplFile);
  if(!fs.existsSync(tplPath)){
    console.log(`${tplFile} が無いのでスキップしました。`);
    return null;
  }
  let data = fallback;
  if(fs.existsSync(dataPath)){
    data = JSON.parse(fs.readFileSync(dataPath, 'utf8'));
  }else if(dataFile === 'jobs.json' && fs.existsSync(path.join(dir, 'data', 'jobs'))){
    /* data/jobs.json は 50MB 超になったのでリポジトリに置かない（.gitignore）。
       無い端末では data/jobs/<求人ID>.json（＝掲載中の中途求人の全項目）から復元する。 */
    const d = path.join(dir, 'data', 'jobs');
    data = fs.readdirSync(d).filter(f => f.endsWith('.json')).map(f => JSON.parse(fs.readFileSync(path.join(d, f), 'utf8')));
    console.log(`data/jobs.json が無いので data/jobs/*.json から復元しました: ${data.length}件（新しい求人を載せるには node fetch-jobs.js）`);
  }else{
    console.log(`data/${dataFile} が無いので空で生成します。`);
  }
  if(transform) data = transform(data);
  const tpl = fs.readFileSync(tplPath, 'utf8');
  const out = tpl.replace(placeholder, () => embed(data));
  fs.writeFileSync(path.join(dir, outFile), out, 'utf8');
  return data;
}

/* このサイトは中途採用（転職）だけを載せる。
   Airtable 側に新卒・インターンが残っていても、ここで必ず落としてから埋め込む。
   ⚠ この関数を外すと、新卒・インターンの求人が「転職サイト」として公開される。 */
function midCareerOnly(jobs){
  /* ⚠ 区分が空の求人はここに落ちてくる（中途が9割なので既定は中途）。
     ただし黙って載せると誤掲載に気づけないので、必ず名指しで警告する。 */
  const noKubun = jobs.filter(j => !j.kubun);
  if(noKubun.length){
    console.log(`⚠ 区分が空の求人が ${noKubun.length}件あります。中途として載せます。Airtableで区分を入れてください:`);
    noKubun.slice(0, 10).forEach(j => console.log(`   - ${j.company || '企業名なし'} / ${j.position || j.title || j.id}`));
    if(noKubun.length > 10) console.log(`   …ほか ${noKubun.length - 10}件`);
  }
  const kept = jobs.filter(j => !j.kubun || j.kubun === '中途');
  const dropped = jobs.length - kept.length;
  if(dropped > 0){
    const by = {};
    jobs.forEach(j => { if(j.kubun && j.kubun !== '中途') by[j.kubun] = (by[j.kubun]||0)+1; });
    const detail = Object.entries(by).map(([k,v]) => `${k} ${v}件`).join(' / ');
    console.log(`中途以外を除外しました: ${dropped}件（${detail}）`);
  }
  return kept;
}

/* ---------- 「※confidential※」の付いた求人を載せない（2026-10-10・松岡さん決定） ----------
   媒体側で社外秘扱いの求人。求人名・職種名・本文のどこかに入っていれば落とす（全角・半角の※、大文字小文字を問わない）。 */
const CONFIDENTIAL = /[※＊*]\s*confidential\s*[※＊*]/i;
function noConfidential(jobs){
  const hit = j => CONFIDENTIAL.test([j.title, j.position, j.jobContent, j.must, j.welcome, j.idealPerson].filter(Boolean).join(' '));
  const dropped = jobs.filter(hit);
  if(dropped.length) console.log(`※confidential※ の求人を除外しました: ${dropped.length}件（${dropped.map(j => j.company).slice(0, 5).join('／')}${dropped.length > 5 ? ' ほか' : ''}）`);
  return dropped.length ? jobs.filter(j => !hit(j)) : jobs;
}
/* ---------- 掲載しない企業（2026-10-16・松岡さん指示） ----------
   企業名が一致した求人は、Airtable に残っていても載せない（新しく入った求人も含めて）。
   振り分け（splitSite）より前で落とすので、skill 側への転送（moved.json）にも入らない。
   企業ページ（company/）は企業DBから作るので、ここでは消えない。 */
const EXCLUDED_COMPANIES = ['株式会社HERP'];
function noExcludedCompanies(jobs){
  const norm = s => String(s || '').replace(/[\s　]+/g, '');
  const ng = new Set(EXCLUDED_COMPANIES.map(norm));
  const dropped = jobs.filter(j => ng.has(norm(j.company)));
  if(dropped.length) console.log(`掲載しない企業の求人を除外しました: ${dropped.length}件（${[...new Set(dropped.map(j => j.company))].join('／')}）`);
  return dropped.length ? jobs.filter(j => !ng.has(norm(j.company))) : jobs;
}
/* ---------- 中身がまったく同じ求人を1件にまとめる（2026-10-12） ----------
   媒体テーブルから本体へ合併したときなど、同じ求人が2行になることがある（10/11の合併で14件）。
   企業名・職種名・年収・勤務地・仕事内容がすべて一致したら同じ求人とみなし、先に登録された方だけ載せる。
   Airtable の行はそのまま（消すかどうかは人が決める）。勤務地や本文が少しでも違えば別求人として残す。 */
function noDuplicates(jobs){
  const norm = v => String(v == null ? '' : v).replace(/\s+/g, '');
  const key = j => [j.company, j.position, j.salaryMin, j.salaryMax, j.location, j.jobContent].map(norm).join('\u0001');
  const older = (a, b) => String(a.createdAt || '') < String(b.createdAt || '') || (String(a.createdAt || '') === String(b.createdAt || '') && a.id < b.id);
  const keep = new Map();
  jobs.forEach(j => { const k = key(j), cur = keep.get(k); if(!cur || older(j, cur)) keep.set(k, j); });
  const kept = new Set(keep.values());
  const dropped = jobs.filter(j => !kept.has(j));
  if(dropped.length){
    console.log(`中身が同じ求人を1件にまとめました: ${dropped.length}件を除外（Airtable の行は残っています。不要なら募集停止に）`);
    dropped.forEach(j => console.log(`   - ${j.id}（残したのは ${keep.get(key(j)).id}） ${j.company || ''} / ${(j.position || '').slice(0, 30)}`));
  }
  return dropped.length ? jobs.filter(j => kept.has(j)) : jobs;
}
/* ---------- jobs／skill の振り分け（2026-10-15・松岡さん決定） ----------
   基準は site-split.js（agentbest/jobsite と agentbest/skill で同じ中身）。このサイトは SITE の側だけを載せる。
   旧 hiClassOnly()（その他・小売飲食・交通運輸で450万円未満）と noExcludedGroups()（施工管理）はこの振り分けに吸収した。
   相手のサイトに出る求人のIDは data/moved.json に書き、404.html がそちらの求人ページへ転送する。 */
const SITE = 'jobs';
const { splitForSite } = require('./site-split');
const { salaryHint } = require('./salary-hint');   /* 年収が空の求人の表示（backlog #26） */
function splitSite(jobs){
  const { kept, moved } = splitForSite(jobs, SITE);
  fs.writeFileSync(path.join(dir, 'data', 'moved.json'), JSON.stringify(moved.map(j => j.id).sort()), 'utf8');
  return kept;
}

/* ---------- 掲載開始日（data/first-seen.json） ----------
   「新着順」と NEW バッジの元になる日付。⚠ Airtable の createdTime をそのまま使わない。
   2026-09-02 に 5,727件を一括投入したため、createdTime だと全件が同じ日＝全件に NEW が付き、
   「新着順」が並び替えとして意味を持たなかった（2026-09-12 に発覚）。
   ここでは「この求人がビルドに初めて現れた日」を data/first-seen.json（求人ID → YYYY-MM-DD）に
   積み上げ、それを createdAt にする。Airtable 側に列を足さなくても、以後は本当の掲載開始日になる。
   - 初回（ファイルが無いとき）は createdTime から種を作る。ただし同じ日に BULK_MIN 件以上ある日は
     一括投入とみなして日付なしにする（NEW を付けない）。
   - 2回目以降は、first-seen.json に無い求人だけ今日（JST）の日付を付ける（null の行＝日付なしのまま）。
   - 掲載が終わった求人の行も消さない。取り下げ→再掲載で NEW が付き直るのを避けるため。
   - Airtable の createdTime は recordCreatedAt に退避する（構造化データの datePosted の保険に使う）。
   ⚠ first-seen.json を消すと全件が「日付なし」からやり直しになる。消さないこと。 */
const BULK_MIN = 500;
function todayJst(){ return new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 10); }
function applyFirstSeen(jobs){
  const fsPath = path.join(dir, 'data', 'first-seen.json');
  let seen = {};
  if(fs.existsSync(fsPath)){
    seen = JSON.parse(fs.readFileSync(fsPath, 'utf8'));
  }else{
    const byDay = {};
    jobs.forEach(j => { const d = String(j.recordCreatedAt || j.createdAt || '').slice(0, 10); if(d) byDay[d] = (byDay[d] || 0) + 1; });
    const bulk = Object.entries(byDay).filter(([, n]) => n >= BULK_MIN).map(([d]) => d);
    /* 一括投入ぶんは null で「日付なし」と記録する（次回に「新しく現れた求人」と誤認しないため） */
    jobs.forEach(j => {
      const d = String(j.recordCreatedAt || j.createdAt || '').slice(0, 10);
      seen[j.id] = (d && !bulk.includes(d)) ? d : null;
    });
    console.log(`data/first-seen.json を新しく作りました（一括投入日 ${bulk.join(', ') || 'なし'} の求人は日付なし）`);
  }
  const today = todayJst();
  let added = 0;
  jobs.forEach(j => {
    if(!j.recordCreatedAt && j.createdAt) j.recordCreatedAt = j.createdAt;
    if(!(j.id in seen)){ seen[j.id] = today; added++; }
    /* 一括投入ぶん（null）も掲載開始日は出す（2026-10-11 松岡さん指示）。日付は Airtable の作成日。
       7日を過ぎているので新着マークは付かず、新着順でも日付ありの求人より後ろに並ぶ */
    if(seen[j.id]) j.createdAt = seen[j.id];
    else if(j.recordCreatedAt) j.createdAt = String(j.recordCreatedAt).slice(0, 10);
    else delete j.createdAt;
  });
  /* 1行1件で書く（git の差分が「増えた求人の行」だけになる） */
  fs.writeFileSync(fsPath, '{\n' + Object.entries(seen).map(([id, d]) => `${JSON.stringify(id)}:${JSON.stringify(d)}`).join(',\n') + '\n}\n', 'utf8');
  const dated = jobs.filter(j => j.createdAt).length;
  const fresh = jobs.filter(j => j.createdAt && (Date.now() - Date.parse(j.createdAt)) < 7 * 864e5).length;
  console.log(`掲載開始日: 日付あり ${dated}件（今日から新たに付けた ${added}件・新着（7日以内） ${fresh}件）`);
  return jobs;
}

/* data/companies.json を読んで { byId, isDupName } を返す。
   ロゴ・従業員数は社名で引くが、同じ社名の別会社（グリッド・シンカ・MRT など。2026-10-29 から別ページ）は社名では決まらないので、
   その求人だけは会社リンク（companyId）で企業レコードを引く。 */
function loadCompanies(){
  const coPath = path.join(dir, 'data', 'companies.json');
  const byId = new Map(), nameCount = new Map();
  if(fs.existsSync(coPath)) JSON.parse(fs.readFileSync(coPath, 'utf8')).forEach(c => { byId.set(c.id, c); nameCount.set(c.name, (nameCount.get(c.name) || 0) + 1); });
  return { byId, isDupName: name => nameCount.get(name) > 1 };
}

/* 企業ロゴ。Airtable「求人DB（企業）」の ロゴ 列から取り込んだ画像を、
   data/logos.json（企業名 → リポジトリ内のパス）経由で求人1件ずつに差し込む。
   ⚠ ロゴを jobs.json 側に書かないのは、jobs.json が Airtable からの
     「取り直すたび丸ごと入れ替わるスナップショット」だから。書くと毎回消える。
   ⚠ Airtable の添付URLは数時間で失効するので、URLを直接持たせてはいけない。
     画像は assets/logos/ に置いて、そのパスを logos.json に書く（node fetch-logos.js）。
   企業名の完全一致で引く。Airtable 側で社名を変えたら logos.json も直すこと。 */
function attachLogos(jobs){
  const logoPath = path.join(dir, 'data', 'logos.json');
  if(!fs.existsSync(logoPath)){
    console.log('data/logos.json が無いので、ロゴは頭文字タイルのままにします。');
    return jobs;
  }
  const logos = JSON.parse(fs.readFileSync(logoPath, 'utf8'));
  /* ⚠ ファイルが実在しないパスを埋め込むと、カードに壊れた画像が出る。
     頭文字タイルの方がまだきれいなので、無いものは名指しで警告して落とす。 */
  const usable = {};
  for(const [company, rel] of Object.entries(logos)){
    if(fs.existsSync(path.join(dir, rel))) usable[company] = rel;
    else console.log(`⚠ ロゴ画像が見つかりません（頭文字タイルにします）: ${company} → ${rel}`);
  }
  /* 同名の会社は、logos.json のレコードIDのキー（"rec..."）を先に見る（2026-10-29。社名のキーは1つしか持てないため）。
     社名のキーは、ロゴのファイル名（fetch-logos.js が企業IDで付ける）と求人の会社の企業IDが一致するときだけ付ける */
  const { byId, isDupName } = loadCompanies();
  const stem = rel => path.basename(rel).replace(/\.[^.]*$/, '');
  let hit = 0;
  const missing = new Set();
  jobs.forEach(j => {
    let rel = (j.companyId && usable[j.companyId]) || usable[j.company];
    if(rel && isDupName(j.company) && !(j.companyId && usable[j.companyId])){ const c = j.companyId && byId.get(j.companyId); if(!c || stem(rel) !== (c.cid || '').toLowerCase()) rel = null; }
    if(rel){ j.logo = rel; hit++; }
    else{
      delete j.logo;   /* data/jobs/*.json から復元したときに前回のロゴが残らないように */
      if(j.company) missing.add(j.company);
    }
  });
  console.log(`企業ロゴ: ${hit}件の求人に表示（${Object.keys(usable).length}社）`);
  if(missing.size){
    console.log(`ロゴ未登録の企業 ${missing.size}社（頭文字タイルで表示）:`);
    [...missing].forEach(c => console.log(`   - ${c}`));
  }
  return jobs;
}

/* 従業員数。Airtable「求人DB（企業）」の 従業員数 列を、data/employees.json（企業名 → 原文）
   経由で求人1件ずつに差し込む（node fetch-employees.js で取得）。
   ⚠ ロゴと同じで jobs.json 側には書かない。jobs.json は Airtable からの
     「取り直すたび丸ごと入れ替わるスナップショット」なので、書くと毎回消える。
   ⚠ 人数（employeeCount）は Airtable の「従業員数（数値）」列が正。原文から推測しない。
     人数が空の会社は「企業規模」の段に入らない（＝絞り込みで出ない）。埋めるときは Airtable の列を埋める。
   ⚠ 原文（employees）は原文のまま渡す。求人詳細にはこちらをそのまま出す。
     段の切り方（EMP_BANDS）だけは template.html 側にあり、人数から計算している。
   企業名の完全一致で引く。Airtable 側で社名を変えたら employees.json も直すこと。 */
function attachEmployees(jobs){
  const empPath = path.join(dir, 'data', 'employees.json');
  if(!fs.existsSync(empPath)){
    console.log('data/employees.json が無いので、従業員数と「企業規模」の絞り込みは出しません。');
    return jobs;
  }
  const emp = JSON.parse(fs.readFileSync(empPath, 'utf8'));
  const { byId, isDupName } = loadCompanies();
  let hit = 0, withNum = 0;
  const missing = new Set(), noNum = new Set();
  jobs.forEach(j => {
    /* 値は {raw, n}。昔の「企業名 → 原文の文字列」だけの形も読めるようにしてある。
       同名の別会社は社名で引くと他社の人数になるので、会社リンクの企業レコードの値を使う */
    const co = isDupName(j.company) && j.companyId && byId.get(j.companyId);
    const v = isDupName(j.company) ? (co && (co.employees || co.employeeCount != null) ? { raw: co.employees, n: co.employeeCount } : null) : emp[j.company];
    if(!v){ if(j.company) missing.add(j.company); return; }
    const o = (typeof v === 'string') ? { raw: v } : v;
    if(o.raw){ j.employees = o.raw; hit++; }
    if(typeof o.n === 'number'){ j.employeeCount = o.n; withNum++; }
    else if(j.company) noNum.add(j.company);
  });
  console.log(`従業員数: ${hit}件の求人に表示（うち人数あり ${withNum}件・${Object.keys(emp).length}社）`);
  if(missing.size){
    console.log(`従業員数が未登録の企業 ${missing.size}社（「企業規模」で絞ると出ません）:`);
    [...missing].forEach(c => console.log(`   - ${c}`));
  }
  if(noNum.size){
    console.log(`人数が読めない企業 ${noNum.size}社（原文は出るが「企業規模」では絞り込めません）:`);
    [...noNum].forEach(c => console.log(`   - ${c}`));
  }
  return jobs;
}

/* ---------- 求人の業界は企業DBの業界で上書きする（2026-09-22） ----------
   求人票テーブルの「業界カテゴリ」リンクは、取り込んだ時点の企業の業界を写したもので、企業DB側で業界を直しても
   追随しない（2026-09-22 の全社点検のあと 2,050件がずれていた）。サイトでは data/companies.json の業界を正として
   求人1件ずつに差し込む。⚠ 企業DBに無い会社・企業側の業界が空の会社は、求人側の値をそのまま使う。 */
function attachIndustry(jobs){
  const coPath = path.join(dir, 'data', 'companies.json');
  if(!fs.existsSync(coPath)) return jobs;
  const byId = new Map();
  JSON.parse(fs.readFileSync(coPath, 'utf8')).forEach(c => byId.set(c.id, c));
  let changed = 0;
  jobs.forEach(j => {
    const c = j.companyId && byId.get(j.companyId);
    if(!c || !(c.industry || []).length) return;
    const a = (j.industry || []).slice().sort().join('/'), b = c.industry.slice().sort().join('/');
    if(a !== b){ j.industry = c.industry.slice(); changed++; }
  });
  if(changed) console.log(`業界: 企業DBの業界に合わせて ${changed}件の求人の業界を差し替えました（Airtable の求人票側は古いまま）`);
  return jobs;
}

/* ---------- 一覧用の軽い項目だけを index.html に埋め、本文は data/jobs/<求人ID>.json に分ける ----------
   2026-09-06 に掲載を422件→5,700件超に広げた。全項目を埋め込むと index.html が 20MB を超えるので、
   一覧・検索・絞り込みに要る項目（下の LIGHT_KEYS）だけを埋め、仕事内容・条件・企業情報などの長文は
   求人を開いたときにブラウザが data/jobs/<求人ID>.json を読む（template.html の loadDetail）。
   ⚠ 検索の対象は一覧側の項目＋タグ＋リード文（lead）。本文の全文検索はしない。 */
const PREFS = ["北海道","青森県","岩手県","宮城県","秋田県","山形県","福島県","茨城県","栃木県","群馬県","埼玉県","千葉県","東京都","神奈川県","新潟県","富山県","石川県","福井県","山梨県","長野県","岐阜県","静岡県","愛知県","三重県","滋賀県","京都府","大阪府","兵庫県","奈良県","和歌山県","鳥取県","島根県","岡山県","広島県","山口県","徳島県","香川県","愛媛県","高知県","福岡県","佐賀県","長崎県","熊本県","大分県","宮崎県","鹿児島県","沖縄県"];
/* 勤務地の都道府県。**Airtable の「勤務地（都道府県）」列（j.prefs）が正**（2026-09-22新設）。
   列が空の求人だけ、勤務地の原文から推測する（areasOf）。「全国」「海外」は絞り込みの値としてそのまま使う。
   ⚠ template.html にも同じ関数がある。片方だけ直さないこと（勤務地の絞り込みが食い違う）。 */
const { workLoc } = require('./work-location');   /* 「本社所在地：」の行は勤務地の判定に使わない */
function prefsOfJob(j){
  const pf = (j.prefs || []).filter(Boolean);
  return pf.length ? pf : areasOf(workLoc(j.location));
}
/* template.html の areasOf() と同じ。**片方だけ直さないこと**（勤務地の絞り込みが食い違う） */
/* 都道府県が書かれていない求人（「取引先構内」「大阪市北区…」「東京」など）のための手掛かり。
   ⚠ 使うのは**都道府県名が1つも見つからなかったときだけ**。見つかったらそちらが正。
   ⚠ 他県にも同じ地名があるものは入れない（福島＝大阪市福島区、長崎＝豊島区長崎、
     北区・中央区・港区・西区＝政令市に同名の区がある）。誤検知は「別の県で探している人に
     関係ない求人を出す」ことになるので、拾える件数より正しさを優先する。 */
const AREA_HINT={};
{
  const BARE_NG=new Set(["福島県","長崎県","大分県","宮崎県","山口県"]);   /* 略称が他の地名と衝突する */
  PREFS.forEach(p=>{ if(p!=="北海道" && !BARE_NG.has(p)) AREA_HINT[p.replace(/[都府県]$/,"")]=p; });
  Object.assign(AREA_HINT,{
    "札幌":"北海道","仙台":"宮城県","盛岡":"岩手県","秋田市":"秋田県","山形市":"山形県",
    "郡山市":"福島県","いわき市":"福島県","福島市":"福島県","水戸":"茨城県","つくば":"茨城県",
    "宇都宮":"栃木県","前橋":"群馬県","高崎":"群馬県","さいたま":"埼玉県","川口市":"埼玉県",
    "船橋":"千葉県","柏市":"千葉県","横浜":"神奈川県","川崎市":"神奈川県","相模原":"神奈川県",
    "甲府":"山梨県","松本市":"長野県","金沢":"石川県","四日市":"三重県","浜松":"静岡県",
    "名古屋":"愛知県","豊田市":"愛知県","岡崎市":"愛知県","大津市":"滋賀県","堺市":"大阪府",
    "神戸":"兵庫県","西宮":"兵庫県","姫路":"兵庫県","下関":"山口県","山口市":"山口県",
    "高松":"香川県","松山市":"愛媛県","北九州":"福岡県","博多":"福岡県","天神":"福岡県",
    "長崎市":"長崎県","佐世保":"長崎県","大分市":"大分県","宮崎市":"宮崎県","那覇":"沖縄県",
  });
}
/* 東京23区のうち、他の政令市に同名の区が無いものだけ */
const TOKYO_WARDS=["千代田区","新宿区","文京区","台東区","墨田区","江東区","品川区","目黒区","大田区",
  "世田谷区","渋谷区","中野区","杉並区","豊島区","荒川区","板橋区","練馬区","足立区","葛飾区","江戸川区"];
function areasOf(loc){
  loc=String(loc||"");
  const hit=PREFS.filter(p=>loc.includes(p));
  if(hit.length) return hit;
  const out=new Set();
  if(TOKYO_WARDS.some(w=>loc.includes(w))) out.add("東京都");
  for(const k in AREA_HINT) if(loc.includes(k)) out.add(AREA_HINT[k]);
  return [...out];
}
/* template.html の plainLead() と同じ。カードの2行目に出すリード文（120字） */
function plainLead(src){
  if(!src) return '';
  const t = String(src).replace(/\r/g, '')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/^#{1,6}\s*/gm, '')
    .replace(/^\s*[-*・–—]\s*/gm, '')
    .replace(/[*_`>|\\]/g, '')
    .replace(/\s+/g, ' ').trim();
  return t.length > 120 ? t.slice(0, 120) + '…' : t;
}
/* 一覧用の項目。キーを行ごとに繰り返さず {k:[キー], r:[[値…]]} の表形式で埋める（5,700件で約1MB節約）。
   タグは名前ではなく data/tags.json の並び順の番号（t）で持つ（1件あたり平均27タグ。名前だと4MB超になる）。
   template.html 側で展開する（JOBS の定義と JOBS.forEach の中）。 */
const LIGHT_KEYS = ['id','company','position','title','employment','kubun','salaryMin','salaryMax','location',
  'jobCategory','industry','url','listedStatus','createdAt','gradYear','t','logo','employees','employeeCount','areas','remote','lead','companyId','salHint','cities'];
function lighten(full){
  /* 市区町村（検索画面の「市区町村」の絞り込み・?city=）。static-pages.js の jobCities と同じ規則（2026-11-24） */
  const { jobCities } = require('./static-pages');
  const coById = loadCompanies().byId;
  const tagPath = path.join(dir, 'data', 'tags.json');
  const tagIdx = new Map();
  if(fs.existsSync(tagPath)) JSON.parse(fs.readFileSync(tagPath, 'utf8')).forEach((t, i) => tagIdx.set(t.name, i));
  const hint = { month: 0, hour: 0, none: 0 };
  const rows = full.map(j => {
    const o = {};
    LIGHT_KEYS.forEach(k => { if(j[k] !== undefined && j[k] !== null && j[k] !== '') o[k] = j[k]; });
    /* 年収が空の求人だけ、原文の月給・時給を短く持つ（salHint）。換算はしない。金額が読めない求人は列を持たず「年収は面談時にご案内」になる（backlog #26） */
    if(j.salaryMin == null && j.salaryMax == null){ const h = salaryHint(j.salaryRaw); hint[h.kind]++; if(h.kind !== 'none') o.salHint = h.text; }
    /* 求人タイトル(表示)は「会社名＋ポジション」なので、ポジションがあれば持たない（検索は会社名・ポジションで引ける） */
    if(o.position) delete o.title;
    /* 勤務地はカードでは県＋市区町村に整形されるだけなので長い原文は切る（詳細では原文が出る） */
    if(typeof o.location === 'string') o.location = workLoc(o.location);
    if(typeof o.location === 'string' && o.location.length > 70) o.location = o.location.slice(0, 70);
    if(typeof o.createdAt === 'string') o.createdAt = o.createdAt.slice(0, 10);
    o.t = (j.tags || []).map(n => tagIdx.get(n)).filter(i => i !== undefined);
    const loc = j.location || '';
    o.areas = prefsOfJob(j);
    { const cs = jobCities(j, coById.get(j.companyId)); if(cs.length) o.cities = cs; }
    o.remote = /在宅|リモート|テレワーク|フルリモート/.test(loc + ' ' + (j.jobContent || '') + ' ' + (j.benefits || ''));
    const lead = plainLead(j.jobContent || j.must || j.companyInfo || '');
    o.lead = lead.length > 72 ? lead.slice(0, 72) + '…' : lead;
    return LIGHT_KEYS.map(k => (o[k] === undefined ? null : o[k]));
  });
  /* 行末の null は落として短くする（展開側は足りない列を空として扱う） */
  rows.forEach(r => { while(r.length && r[r.length - 1] === null) r.pop(); });
  const nNone = hint.month + hint.hour + hint.none;
  if(nNone) console.log(`年収が空の求人 ${nNone}件の表示: 月給など原文のまま ${hint.month}件 ／ 時給・日給など原文のまま ${hint.hour}件 ／「年収は面談時にご案内」${hint.none}件（backlog #26）`);
  return { k: LIGHT_KEYS, r: rows };
}
function writeDetails(full){
  const d = path.join(dir, 'data', 'jobs');
  fs.mkdirSync(d, { recursive: true });
  const keep = new Set(full.map(j => `${j.id}.json`));
  let removed = 0;
  fs.readdirSync(d).forEach(f => { if(f.endsWith('.json') && !keep.has(f)){ fs.unlinkSync(path.join(d, f)); removed++; } });
  /* キーの並びを固定して書く（Airtable から取り直した回と復元した回で差分が出ないように） */
  const canon = j => JSON.stringify(Object.fromEntries(Object.keys(j).sort().map(k => [k, j[k]])));
  full.forEach(j => fs.writeFileSync(path.join(d, `${j.id}.json`), canon(j), 'utf8'));
  console.log(`data/jobs/ に求人の詳細を書き出しました: ${full.length}件${removed ? `（掲載終了 ${removed}件を削除）` : ''}`);
}

/* 年収の数値が明らかにおかしい求人を名指しで出す（2026-09-21）。
   「想定単価2,900円」を 2,900万円、「月給27.5万円」を 2,000〜3,000万円と読んだ行が公開されていた。
   サイト側では直さない（正は Airtable の 年収下限/上限 列）。ここで名指しして Airtable を直してもらう。 */
function salarySanity(jobs){
  const bad = jobs.filter(j => {
    const mn = j.salaryMin, mx = j.salaryMax, raw = String(j.salaryRaw || '');
    if(mn != null && mx != null && mn > mx) return true;                       /* 下限 > 上限 */
    if(mx != null && mx < 200) return true;                                    /* 上限200万未満（桁落ち） */
    if(mn != null && mn >= 2000 && /時給|単価|月給|円\s*[-〜~～]/.test(raw) && !/年俸|年収/.test(raw)) return true;   /* 時給・月給を年収に読んだ疑い */
    if(mn != null && mn >= 3000 && /上限なし/.test(raw)) return true;          /* 「550〜上限なし」を3000と読んだ */
    return false;
  });
  if(bad.length){
    console.log(`⚠ 年収の数値が原文と合っていない疑いの求人 ${bad.length}件（Airtable の 年収下限/上限 を直してください。サイトにはそのまま出ます）:`);
    bad.forEach(j => console.log(`   - ${j.id} ${j.company || ''} / ${(j.position || '').slice(0, 30)} … ${j.salaryMin}〜${j.salaryMax} ← ${String(j.salaryRaw || '').replace(/\s+/g, ' ').slice(0, 50)}`));
  }
  return jobs;
}

/* 求人名の頭に付いた媒体・企業の管理コードと、中途しか載せないサイトでは意味のない接頭辞を外す（2026-09-25）。
   「H_879_」「E_371-2_」「Biz07_」「04021_」「0262 」や「【中途】」「【正社員】」「中途採用｜」が約230件そのまま出ていた。
   Airtable は直さない（原文のまま）。何度通しても同じ結果になる＝data/jobs/*.json から作り直しても崩れない。
   ⚠ 【東京】などの勤務地の接頭辞は情報なので残す。 */
const NAME_CODE  = /^(?:[A-Za-z]{1,4}_?\d{2,}(?:-\d+)?|\d{3,}(?:-\d+)?)[_\s　]+(?=\S)/;
const NAME_NOISE = /^(?:[【［\[]\s*(?:中途|中途採用|正社員|キャリア採用|経験者採用)\s*[】］\]]|(?:中途採用|キャリア採用)\s*[｜|:：])\s*/;
const NAME_SEQ   = /^\d{1,2}[._](?=[^\d\s])/;   /* 「13.COO候補」「1_営業経験者歓迎」の連番。「3.5次元」のような数字続きは外さない */
function cleanName(s){
  let t = String(s || '').trim(), prev;
  do { prev = t; t = t.replace(NAME_CODE, '').replace(NAME_NOISE, '').replace(NAME_SEQ, '').trim(); } while(t !== prev && t);
  return t || String(s || '').trim();
}
function cleanNames(jobs){
  let n = 0;
  jobs.forEach(j => { if(!j.position) return; const c = cleanName(j.position); if(c !== j.position){ j.position = c; n++; } });
  if(n) console.log(`求人名の管理コード・接頭辞を外しました: ${n}件`);
  return jobs;
}

let fullJobs = [];   /* 掲載する求人の全項目（静的ページの生成に使う） */
const jobs = build('jobs.json', 'template.html', 'index.html', '__JOBS_DATA__', [],
  data => {
    /* ⚠ 求人IDで並べてから生成する。data/jobs.json（Airtable の並び）から作っても data/jobs/*.json（ファイル名順）から
       作っても同じ生成物になるようにするため。並びが違うと、手元と GitHub Actions で毎回 9,000ファイルが書き換わる。 */
    const full = cleanNames(salarySanity(attachIndustry(attachEmployees(attachLogos(applyFirstSeen(splitSite(noDuplicates(noExcludedCompanies(noConfidential(midCareerOnly(data))))))))))).sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
    writeDetails(full); fullJobs = full; return lighten(full); });
/* 一覧用のデータは index.html に埋め込まず data/list.json に書く（template.html 冒頭の説明を参照）。
   __LIST_VER__ は中身のハッシュ。GitHub Pages のキャッシュ（10分）を跨いでも、データが変わった回だけ取り直される。 */
if(jobs){
  const listJson = embed(jobs);
  fs.writeFileSync(path.join(dir, 'data', 'list.json'), listJson, 'utf8');
  const ver = require('crypto').createHash('sha1').update(listJson).digest('hex').slice(0, 10);
  const indexPath = path.join(dir, 'index.html');
  fs.writeFileSync(indexPath, fs.readFileSync(indexPath, 'utf8').replace('__LIST_VER__', ver), 'utf8');
  console.log(`data/list.json を書き出しました: ${(listJson.length/1024/1024).toFixed(1)}MB（v=${ver}）`);
}
const jobRows = jobs ? jobs.r.map(r => { const o = {}; jobs.k.forEach((k, i) => { if(r[i] != null) o[k] = r[i]; }); return o; }) : [];
if(jobs) console.log('index.html を再生成しました:', jobRows.length, '件（中途のみ・一覧用の項目だけ内蔵）');

/* タグの目録（data/tags.json ＝ node fetch-tags.js で取得）。
   絞り込みをカテゴリごとの箱に分けるための「名前・スラッグ・カテゴリ」だけを持つ。
   ⚠ 件数はここに入れない。中途だけに絞ったあとの件数はブラウザ側で数える。
   ⚠ 求人1件ずつのタグは data/jobs.json の tags 側にある。突き合わせは**タグ名の完全一致**。
     Airtableでタグ名を変えたら、求人側のタグも付け直す（node fetch-jobs.js からやり直す）。 */
/* 業界の中分類→大分類（data/industry-master.json ＝ node fetch-companies.js が書く）。template.html の __IND_GROUP__ に埋める */
function attachIndustryGroups(){
  const indexPath = path.join(dir, 'index.html');
  if(!fs.existsSync(indexPath)) return;
  const mPath = path.join(dir, 'data', 'industry-master.json');
  const map = {};
  if(fs.existsSync(mPath)) JSON.parse(fs.readFileSync(mPath, 'utf8')).forEach(x => { if(x.name && x.big) map[x.name] = x.big; });
  else console.log('data/industry-master.json が無いので、業界ツリーの大分類は「その他」になります（node fetch-companies.js）。');
  fs.writeFileSync(indexPath, fs.readFileSync(indexPath, 'utf8').replace('__IND_GROUP__', () => embed(map)), 'utf8');
}
attachIndustryGroups();

/* 上位固定の注目企業（pickup-src/_pinned.json）を template.html の __PINNED__ に埋める（2026-11-26）。
   一覧ページ（static-pages.js の sortForList）も同じファイルを読む。企業LPがある会社だけ「特設ページ」へのリンクを出す。 */
function attachPinned(){
  const indexPath = path.join(dir, 'index.html');
  if(!fs.existsSync(indexPath)) return;
  const p = path.join(dir, 'pickup-src', '_pinned.json');
  const list = fs.existsSync(p) ? (JSON.parse(fs.readFileSync(p, 'utf8')).companies || []) : [];
  const out = list.map(c => ({ id: c.companyId, name: c.company, short: c.short || c.company, limit: c.limit || 0,
    lp: c.slug && fs.existsSync(path.join(dir, 'pickup-src', c.slug + '.json')) ? `/pickup/company/${c.slug}/` : '' }));
  fs.writeFileSync(indexPath, fs.readFileSync(indexPath, 'utf8').replace('__PINNED__', () => embed(out)), 'utf8');
  if(out.length) console.log('上位固定の注目企業:', out.map(c => c.short).join('・'));
}
attachPinned();

/* ヒーローの「タグで探す」と「リモート可」を HTML に最初から書いておく（2026-10-25・表示速度）。
   以前はブラウザが求人データ（data/list.json）を読み終えてから差し込んでいたため、
   その瞬間にヒーローが1段伸びて下の段落が押し下げられていた（CLS 0.12）。
   中身・件数は template.html の HERO_TAGS ブロックと同じ規則で作る（JS 側は書いてあれば差し込まない）。
   ⚠ 決め打ちのタグ名リストは template.html の HERO_TAGS が正。ここでは index.html から読み取るだけ。
   目印の HTML が見つからなければ何もしない（従来どおり JS が差し込む）。 */
function prerenderHeroTags(html, tags){
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const slugOf = Object.fromEntries(tags.map(t => [t.name, t.slug]));
  const count = {};
  jobRows.forEach(j => (j.t || []).forEach(i => { const n = tags[i] && tags[i].name; if(n) count[n] = (count[n] || 0) + 1; }));
  /* リモート可（template.html の JOBS.forEach と同じ判定：本文の判定 or リモート系タグ） */
  const REMOTE_TAGS = new Set(['リモート・在宅勤務可', 'フルリモート可', 'ハイブリッド勤務', 'リモート応相談']);
  const remote = jobRows.some(j => j.remote === true || (j.t || []).some(i => tags[i] && REMOTE_TAGS.has(tags[i].name)));
  if(remote) html = html.replace('<button type="button" data-hq="remote" id="hqRemote" hidden>', '<button type="button" data-hq="remote" id="hqRemote">');
  const m = html.match(/const HERO_TAGS=\[([^\]]*)\]/);
  const MARK = /(<div class="hero__quick" id="heroTags") hidden>(\s*<span class="hero__quick-lbl">タグで探す<\/span>)/;
  if(!m || !MARK.test(html)) return html;
  const names = (m[1].match(/"[^"]*"/g) || []).map(x => JSON.parse(x));
  const use = names.filter(t => slugOf[t] && (count[t] || 0) > 0).slice(0, 6);
  if(!use.length) return html;
  const btns = use.map(t => `<button type="button" data-hq-tag="${esc(slugOf[t])}">${esc(t)} <span class="mono" style="opacity:.7;font-size:11px">${count[t]}</span></button>`).join('');
  return html.replace(MARK, (_, open, label) => open + '>' + label + btns);
}

function attachTags(){
  const indexPath = path.join(dir, 'index.html');
  if(!fs.existsSync(indexPath)) return;
  const tagPath = path.join(dir, 'data', 'tags.json');
  let tags = [];
  if(fs.existsSync(tagPath)) tags = JSON.parse(fs.readFileSync(tagPath, 'utf8'));
  else console.log('data/tags.json が無いので、タグの絞り込みは出しません（node fetch-tags.js）。');
  let html = fs.readFileSync(indexPath, 'utf8').replace('__TAGS_DATA__', () => embed(tags));
  html = prerenderHeroTags(html, tags);
  fs.writeFileSync(indexPath, html, 'utf8');
  if(!tags.length) return;
  /* 目録にあるのに、どの求人にも付いていないタグを名指しで出す。
     絞り込みには0件として出るので、消したいときは Airtable の「サイト掲載」を落とす。 */
  const used = new Set();
  jobRows.forEach(j => (j.t || []).forEach(i => { if(tags[i]) used.add(tags[i].name); }));
  const unused = tags.filter(t => !used.has(t.name));
  const cats = new Set(tags.map(t => t.cat).filter(Boolean));
  console.log(`タグ: ${tags.length}件 / ${cats.size}カテゴリを絞り込みに出します`
    + `（掲載中の求人に付いているのは ${tags.length - unused.length}件）`);
  if(unused.length) console.log(`  0件のタグ ${unused.length}件（絞り込みには出ます）: ${unused.map(t => t.name).join(', ')}`);
  const noTag = jobRows.filter(j => !j.t || !j.t.length).length;
  if(noTag) console.log(`  ⚠ タグが1つも付いていない求人が ${noTag}件あります（node fetch-jobs.js からやり直してください）`);
}
attachTags();

/* 申し込みフォームは求人データを埋め込まない（2026-12-15〜）。開いたときに data/jobs/<求人ID>.json を1件だけ読む。
   以前は全求人の見出し（約1.8MB）を埋めていて、Vercel の転送量が膨らんだ。⚠ 埋め戻さない。 */
if(jobs){
  const tplPath = path.join(dir, 'apply-template.html');
  if(fs.existsSync(tplPath)){
    const out = fs.readFileSync(tplPath, 'utf8');
    if(out.includes('__JOBS_MINI__')) throw new Error('apply-template.html に __JOBS_MINI__ が残っています（求人一覧を埋め込まない作りに変えました）');
    fs.writeFileSync(path.join(dir, 'apply.html'), out, 'utf8');
    console.log('apply.html を再生成しました（求人データは埋め込まず、開いたときに1件だけ読む）');
  }else{
    console.log('apply-template.html が無いのでスキップしました。');
  }
}


/* ---------- 静的ページ（job/<求人ID>/・jobs/<職種>/・area/<勤務地>/・sitemap.xml） ----------
   検索エンジン向け。中身と理由は static-pages.js の先頭にある。
   areas / remote は一覧側（lighten）と同じ規則で付ける（data/jobs/*.json には書かない）。 */
if(jobs){
  fullJobs.forEach(j => {
    const loc = j.location || '';
    j.areas = prefsOfJob(j);
    j.remote = /在宅|リモート|テレワーク|フルリモート/.test(loc + ' ' + (j.jobContent || '') + ' ' + (j.benefits || ''));
  });
  require('./static-pages').build(dir, fullJobs);
  /* 1求人は最大2サイト（jobs＋skill か jobs＋特化サイト1つ）。data/site-assign.json を jobs-front が読む。中身は site-assign.js の先頭 */
  require('./site-assign').build(dir, fullJobs);
}

/* ---------- 転職メディアの記事ごとの求人（data/media-jobs/<記事slug>.json） ----------
   コーポレートの記事の転職ボックスが閲覧時に読む。中身と理由は media-jobs.js の先頭にある。
   data/list.json（上で書いたもの）と data/media-index.json（fetch-media-companies.js）から作る。 */
require('./media-jobs').build(dir);

/* ---------- n1.agent-best.net の転職ガイドに出す求人（data/n1-jobs.json・2026-12-20） ----------
   求人票の本文に外国籍の応募・ビジネスレベルの日本語の記載がある求人。中身と理由は tools/n1-jobs.js の先頭にある。 */
require('./tools/n1-jobs').build(dir);
