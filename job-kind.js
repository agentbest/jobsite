/* 求人の「区分（新卒・中途・インターン）」と「雇用形態」が、題名・本文と合っているかを見る（2026-12-26 ハチワレさん
   「新卒の求人が中途の媒体に出たり、この辺りを検閲する仕組みがほしい」）。
   取り込み前の検査（profiles/job.js）と、毎週の点検（jobdb-import/weekly.js）が同じこの判定を使う。値は直さない。食い違いを返すだけ。
   ⚠ 正本は airtable-gate/lib/job-kind.js。jobsite・skill の job-kind.js は同じファイルの写し（fetch-jobs.js が使う）。直したら3か所を同じにすること。
   ⚠ 「新卒採用の人事」「新卒紹介の営業」「第二新卒歓迎」は中途の求人。「業務委託営業」「派遣事業の営業」「副業OK」は正社員の求人。ここを取り違えないこと。 */
const s = x => String(x == null ? '' : x).normalize('NFKC');
// 仕事の中身として「新卒」が出てくる書き方（人事・新卒紹介など）
const ROLE = /新卒(?:\s*[・\/&]\s*(?:中途|キャリア|既卒))?\s*(?:者)?\s*(?:採用)?\s*(?:向け|の|・|\/)?\s*(?:[A-Z]{2}(?![a-z])|人事|採用担当|採用(?:チーム|戦略|企画|支援|コンサル|ビジネス|領域|リーダー|マネ|責任|広報|業務|アシスタント|リクルーター)|リクルーター|紹介|領域|事業|学生|研修|キャリア|人材|エージェント|メディア|サービス|支援|営業|就活|ダイレクト|スカウト|市場|マーケ|コンサル|オンボ|育成|教育|担当|RPO|イベント|プロモ)|(?:中途|キャリア)\s*[・\/&]\s*新卒/;
const EXP = /(?:経験|実務)[^\n。]{0,14}\d+\s*年\s*(?:以上|程度)|\d+\s*年\s*以上の?[^\n。]{0,20}経験|職務経験|社会人経験/;

/* 今日の時点でまだ学生の卒業年（4月で切り替わる。2026年12月なら2027年卒から） */
function studentFrom(today) { const [y, m] = String(today).split('-').map(Number); return m >= 4 ? y + 1 : y; }
function gradYears(t) {
  return [...t.matchAll(/(?<!\d)(?:20)?(\d\d)(?:年\s*(?:3月)?)?\s*(?:年?度)?\s*(?:新卒|卒(?!業))|20(\d\d)年(?:度|3月)?[^\n。]{0,24}?卒業(?:予定|見込)|New\s*Grad(?:uate)?\s*20(\d\d)/gi)].map(m => 2000 + Number(m[1] || m[2] || m[3])).filter(y => y >= 2020 && y <= 2040);
}

/* v = { title, position, must, body, salaryRaw, kubun, employment:[…] } → [{ col, msg, is, want }] */
function kindIssues(v, today) {
  const out = [], add = (col, msg, is, want) => out.push({ col, msg, is, want });
  const head = s(v.title) + '\n' + s(v.position), t = head.replace(/第[二2]新卒/g, '〓'), must = s(v.must).replace(/第[二2]新卒/g, '〓'), body = s(v.body);
  const kubun = s(v.kubun), emp = v.employment || [], from = studentFrom(today);
  // --- 区分
  const second = /〓|既卒|中途|キャリア採用|経験者/.test(t);
  const role = ROLE.test(t);
  const yTitle = gradYears(t).some(y => y >= from), yMust = gradYears(must).some(y => y >= from);
  const mark = /[【\[(<＜《]\s*新卒(?:採用|求人|募集|向け|限定)?\s*[】\])>＞》]|新卒採用\s*[】\])]|^\s*新卒[_|｜\s]|新卒(?:求人|募集|限定)/m.test(t);
  const isNew = (yTitle || (mark && !second)) && !(role && !mark && !yTitle) || (yMust && !second && !EXP.test(must));
  const isIntern = /インターン(?:シップ)?(?!.{0,8}(?:企画|運営|設計|担当|採用|生の))/.test(t);
  if ((kubun === '中途' || !kubun) && isNew) add('区分', '新卒の求人なのに区分が「' + (kubun || '空') + '」', kubun, '新卒');
  else if ((kubun === '中途' || !kubun) && isIntern) add('区分', 'インターンの求人なのに区分が「' + (kubun || '空') + '」', kubun, 'インターン');
  else if (kubun === '新卒' && !isNew && !mark && !gradYears(t + '\n' + must).length && (role || /〓/.test(t))) add('区分', '中途の求人なのに区分が「新卒」（求人サイトに出ない）', kubun, '中途');
  // --- 雇用形態（題名に書いてある形と比べる）
  const reg = /正社員(?!登用|登有|への?登用|雇用の?可能)|正規雇用|無期雇用/.test(t);
  const says = [];
  if (/アルバイト|パートタイム|(?<![ァ-ヶー])パート(?=\s*(?:募集|スタッフ|社員|[】\])>＞》\/・、_|｜]|$))/m.test(t)) says.push('アルバイト・パート');
  if (/業務委託(?!契約|先|の?営業|管理|事業|案件|エージェント|人材|の?活用)|[【\[(]\s*(?:副業|フリーランス)\s*[・\/】\])]/.test(t)) says.push('業務委託');
  if (/派遣社員|[【\[(]\s*派遣\s*[】\])]/.test(t) && !/無期/.test(t)) says.push('派遣社員');
  if (/契約社員|嘱託|有期雇用/.test(t) && !/(?:嘱託|契約社員?)[^\n】\])]{0,6}(?:も可|可能|でも可|相談)/.test(t)) says.push('契約社員');
  if (/非常勤|スポット勤務|[(（]スポット/.test(t)) says.push('非常勤');
  if (!emp.length && says.length && !reg) add('雇用形態', '雇用形態が空欄で、題名は「' + says.join('・') + '」（正社員にしない）', '', says.join(','));
  const miss = says.filter(x => !emp.includes(x) && !(x === '非常勤' && emp.some(e => e === 'アルバイト・パート' || e === '業務委託')));   // 選択肢に非常勤は無いので、この2つなら合っているとみなす
  if (miss.length && !reg && emp.includes('正社員') && emp.length === 1) add('雇用形態', '題名は「' + says.join('・') + '」なのに雇用形態が「正社員」', emp.join(','), says.join(','));
  else if (!miss.length && says.length && !reg && emp.includes('正社員')) add('雇用形態', '題名に正社員の記載がないのに「正社員」も入っている', emp.join(','), says.join(','));
  else if (!says.length && emp.length === 1 && emp[0] === '正社員' && /^\s*(?:【?給与】?\s*)?時給/.test(s(v.salaryRaw)) && !/年収|年俸|月給|月収|正社員/.test(s(v.salaryRaw) + head)) add('雇用形態', '給与が時給だけなのに雇用形態が「正社員」', emp.join(','), '');
  // --- 年収の原文の中の食い違い（リバスタ 営業企画：「650万〜8,000万円」と「想定年収650万〜800万円」）
  const raw = s(v.salaryRaw).replace(/,/g, ''), tops = [];
  for (const m of raw.matchAll(/(?<!基本給|固定給|ベース)年収[^\n\d]{0,8}(\d+)\s*(万)?\s*円?\s*[-~〜～ー–]\s*(\d+)\s*(万)?\s*円/g)) { const n = Number(m[3]) / (m[4] ? 1 : 10000); if (n >= 200) tops.push(n); }
  if (tops.length > 1 && Math.max(...tops) >= Math.min(...tops) * 3) add('給与（原文）', '原文の中で年収の上限が食い違っている（桁の誤りの疑い）', tops.join('万円 と ') + '万円', '');
  return out;
}
/* 求人サイト（中途の jobs・skill）に載せない理由。新卒の求人と、題名がアルバイト・業務委託・派遣の求人だけを返す（2026-12-26 ハチワレさん）。
   契約社員・非常勤や年収の食い違いは、ここでは落とさない（土曜の点検で知らせる）。 */
function siteBlockReason(v, today) {
  // 雇用形態の欄が正しく「アルバイト」でも載せないので、欄の値に関係なく題名だけで見る
  const hit = kindIssues({ ...v, employment: ['正社員'] }, today).find(i => (i.col === '区分' && i.want === '新卒') || (i.col === '雇用形態' && /アルバイト・パート|業務委託|派遣/.test(i.want) && !/契約社員/.test(i.want) && !/[【\[(\/]\s*(?:社員|契約)\s*[】\])\/]/.test(s(v.title) + '\n' + s(v.position))));   // 「契約社員・アルバイト」のような併記は、契約社員で応募できるので残す
  return !hit ? null : hit.col === '区分' ? hit.msg : '題名が「' + hit.want + '」の求人';
}
module.exports = { kindIssues, siteBlockReason };
