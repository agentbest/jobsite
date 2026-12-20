// n1.agent-best.net（日本で働いた経験のある外国籍エンジニア・ITコンサルの転職相談）の転職ガイド /guide/ に出す求人（2026-12-20）
//
// n1 の記事（n1-lp の tools/build.mjs が作る guide/<slug>/）が閲覧時に
// https://jobs.agent-best.net/data/n1-jobs.json を fetch して、本文のあと・相談ボックスの前に求人カードを3〜4枚出す。
// 求人は毎週入れ替わるので、記事側に焼き込まず rebuild.js の最後でここが作り直す。
//
//   入力: data/list.json（rebuild.js が書く・このサイトに載っている求人だけ）・data/jobs/<ID>.json（本文）
//   出力: data/n1-jobs.json = { updated, n:{区分:件数}, c:{ engineer:[card…], consultant:[…], bilingual:[…] } }
//         card = [求人ID, 企業名, 職種名, 年収, 勤務地]（media-jobs.js のカードの前5つと同じ形）
//
// 選び方（求人票の本文の文言だけで判定する。当社が外国籍可・ビザを保証するものではない）
//   A … 外国籍の応募について書いてある：外国籍可・歓迎・活躍／国籍不問／多国籍／ビザ・在留資格のサポート／
//        「日本語を母国語としない方は N1」「外国籍の場合は日本語能力試験 N1 相当」など（N1・JLPT は「日本語」の近くにあるものだけ）
//   B … 日本語の条件がビジネスレベル（「ビジネスレベルの日本語」「日本語：ビジネス」「日本語での業務・会議」）
//   出さない … 日本国籍が条件・外国籍不可・日本語ネイティブ必須・ネイティブレベルの日本語・母国語が日本語／職種名に「現地採用」（海外の現地採用）
//   区分 engineer（職種カテゴリがエンジニア）・consultant（ITコンサル・PM/PMO・PdM）・bilingual（A・B のうち英語も使う求人）
//   並べ方：A → B、それぞれ年収上限の高い順、1社1件。各区分 PER 件まで（記事側が記事ごとに開始位置をずらして4件出す）
//   ⚠ 在留資格・ビザの記事（n1 の cat='visa'）には記事側でカードを出さない（ビザの保証のように読まれないよう、求人一覧へのリンクだけ）
const fs = require('fs'), path = require('path');
const { jobName, fmtSalary, locShort } = require('../static-pages');

const PER = 40;

const ENG = /（エンジニア）|CTO\/VPoE|プリセールスエンジニア/;
const CON = /（ITコンサルタント）|（プロジェクト管理）|業務プロセスコンサル|戦略コンサル|プロダクトマネージャー/;
const FOREIGN = /外国籍(の方|社員|メンバー|人材|エンジニア)?(も|が)?.{0,4}(歓迎|可|OK|ＯＫ|活躍|応募可|在籍|多数|積極採用)|国籍不問|国籍問わず|国籍を問わ|多国籍|外国人(社員|エンジニア|メンバー)?(も|が)?.{0,4}(活躍|在籍|歓迎|可)/;
const VISA = /ビザ(の)?(取得|申請|更新)?(を)?(サポート|支援)|在留資格.{0,10}(サポート|支援)|visa\s*sponsor/i;
const N1 = /(日本語|外国籍|母国語|ネイティブ)[^\n]{0,40}(JLPT|日本語能力試験|N1|Ｎ１|N１)|(JLPT|日本語能力試験|N1|Ｎ１|N１)[^\n]{0,40}(日本語|外国籍|母国語)|母国語としない|母国語でない|非ネイティブ/;
const BIZ = /ビジネスレベルの日本語|日本語(力|能力)?[:：]?\s*ビジネス|日本語(での|による)(業務|コミュニケーション|会議|円滑)/;
const NG = /外国籍.{0,12}(不可|NG|ＮＧ|お断り|ご遠慮|対象外)|日本国籍(の方|のみ|必須|を有|保持|が必要|であること)|日本国籍者|日本語ネイティブ|日本語[:：]?\s*ネイティブ|ネイティブレベルの日本語|ネイティブ(並み|同等)の日本語|母国語が日本語|日本語を母国語とする/;
const EN = /英語(を)?(使|活か|活用)|英語力|TOEIC|ビジネスレベルの英語|英語(での|で)(会議|コミュニケーション|業務|ドキュメント|読み書き)|English/i;
/* 海外での現地採用の求人（n1 は日本在住の方向け） */
const OVERSEAS = /現地(エージェント)?採用|海外在住の方/;
const FIELDS = ['position', 'title', 'jobContent', 'must', 'welcome', 'idealPerson', 'benefits', 'companyInfo'];

function judge(d){
  const t = FIELDS.map(f => d[f] || '').join('\n').normalize('NFKC');
  if(NG.test(t) || OVERSEAS.test(String(d.position || '') + String(d.title || ''))) return null;
  const grade = (FOREIGN.test(t) || VISA.test(t) || N1.test(t)) ? 'A' : BIZ.test(t) ? 'B' : null;
  return grade && { grade, en: EN.test(t) };
}

function build(root){
  const listFile = path.join(root, 'data', 'list.json');
  if(!fs.existsSync(listFile)){ console.log('n1 向けの求人: data/list.json が無いので作りませんでした'); return; }
  const { k, r } = JSON.parse(fs.readFileSync(listFile, 'utf8'));
  const tagNames = JSON.parse(fs.readFileSync(path.join(root, 'data', 'tags.json'), 'utf8')).map(t => t.name);
  const buckets = { engineer: [], consultant: [], bilingual: [] };
  for(const row of r){
    const j = Object.fromEntries(k.map((key, i) => [key, row[i]]));
    const cat = j.jobCategory || '';
    const area = ENG.test(cat) ? 'engineer' : CON.test(cat) ? 'consultant' : null;
    if(!area) continue;
    const f = path.join(root, 'data', 'jobs', j.id + '.json');
    if(!fs.existsSync(f)) continue;
    const v = judge(JSON.parse(fs.readFileSync(f, 'utf8')));
    if(!v) continue;
    j._grade = v.grade;
    buckets[area].push(j);
    if(v.en || (j.t || []).some(i => tagNames[i] === '英語を活かせる')) buckets.bilingual.push(j);
  }
  const out = { updated: new Date().toISOString().slice(0, 10), n: {}, c: {} };
  for(const [key, pool] of Object.entries(buckets)){
    pool.sort((a, b) => a._grade.localeCompare(b._grade) || (b.salaryMax || b.salaryMin || 0) - (a.salaryMax || a.salaryMin || 0) || a.id.localeCompare(b.id));
    const seenCo = new Set(), pick = [];
    for(const j of pool){
      const co = String(j.company || '').replace(/\s/g, '');
      if(seenCo.has(co)) continue;
      seenCo.add(co);
      pick.push([j.id, j.company || '企業非公開', jobName(j), fmtSalary(j), locShort(j)]);
      if(pick.length >= PER) break;
    }
    out.n[key] = pool.length;
    out.c[key] = pick;
  }
  fs.writeFileSync(path.join(root, 'data', 'n1-jobs.json'), JSON.stringify(out), 'utf8');
  console.log('n1 向けの求人: ' + Object.keys(out.c).map(key => key + ' ' + out.n[key] + '件→' + out.c[key].length + '社').join('／') + ' → data/n1-jobs.json');
}

module.exports = { build, judge };
if(require.main === module) build(path.join(__dirname, '..'));
