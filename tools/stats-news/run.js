// tools/stats-news/run.js … 統計レポート（/news/）の週次の入口（2026-12-12）
//
//   node tools/stats-news/run.js                 … 新しい発表を取り込み、今週の回を決めて _news/published.json に足す
//   node tools/stats-news/run.js --dry           … 書き込まずに、何をするかだけ表示
//   node tools/stats-news/run.js --date 2026-12-14  … その日に回したことにする（試すとき）
//   node tools/stats-news/run.js --theme kyujin  … 週に関係なくその回を出す（初回・やり直し用）
//   node tools/stats-news/run.js --fetch-only    … 取り込みだけ（記事は足さない）
//
// 週ごとの回（ハチワレさん 12/12「第1週は転職倍率、第2週は平均賃金」→ 3・4週も公的統計で揃えた）
//   その月の第1月曜 … kyujin    求人倍率（一般職業紹介状況）
//   第2月曜         … chingin   平均賃金（毎月勤労統計 速報）
//   第3月曜         … shokushu  職業別の求人倍率（一般職業紹介状況の参考統計表6）
//   第4月曜         … todofuken 都道府県別の求人倍率（一般職業紹介状況の第6表）
//   第5月曜         … 決まった回なし。まだ出していない回があればそれを出す
// その週の回の新しい数字がまだ無い（発表が月曜より後だった等）ときは、出していない回を順に探して1本だけ出す。
// 職業別・都道府県別は、同じ月の求人倍率の回を出した後でだけ出す（月がずれて話がつながらなくなるため）。
//
// ⚠ 毎週月曜 06:00 の update-jobs.yml から呼ぶ。失敗しても求人の更新は止めない（ワークフロー側で || echo）。
// ⚠ 記事の本文は保存しない。_news/published.json に「どの回・どの月を・いつ出したか」だけ残し、
//    中身は rebuild のたびに data/stats/ の数字から news.js が組み立てる（型を直せば全記事に効く）。
const fs = require('fs'), path = require('path');
const L = require('./lib');

const ROOT = path.join(__dirname, '..', '..');
const STATS = path.join(ROOT, 'data', 'stats');
const PUB = path.join(ROOT, '_news', 'published.json');
const THEMES = ['kyujin', 'chingin', 'shokushu', 'todofuken'];
const SLUG = { kyujin: 'kyujin-bairitsu', chingin: 'chingin', shokushu: 'shokushu-bairitsu', todofuken: 'todofuken-bairitsu' };

const args = process.argv.slice(2);
const opt = k => { const i = args.indexOf(k); return i < 0 ? null : (args[i + 1] && !args[i + 1].startsWith('--') ? args[i + 1] : true); };
const DRY = !!opt('--dry');
const today = typeof opt('--date') === 'string' ? opt('--date') : new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 10);

const readJson = (f, d) => fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, 'utf8')) : d;
const writeJson = (f, v) => { if(DRY) return; fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, JSON.stringify(v, null, 1) + '\n', 'utf8'); };
const months = kind => { const d = path.join(STATS, kind); return fs.existsSync(d) ? fs.readdirSync(d).filter(f => /^\d{4}-\d\d\.json$/.test(f)).map(f => f.slice(0, 7)).sort() : []; };
const addMonth = (m, n) => { const [y, mo] = m.split('-').map(Number); const t = y * 12 + mo - 1 + n; return `${Math.floor(t / 12)}-${String(t % 12 + 1).padStart(2, '0')}`; };

async function fetchNew(){
  const log = [];
  /* 求人倍率：RSS（2週間分）に出ている発表のうち、まだ持っていない月 */
  try {
    const have = new Set(months('kyujin'));
    for(const r of await L.findKyujinReleases()){
      if(have.has(r.month)) continue;
      try { const k = await L.parseKyujin(r.url); writeJson(path.join(STATS, 'kyujin', `${k.month}.json`), k); log.push(`求人倍率 ${k.month} を取り込みました`); }
      catch(e){ log.push(`⚠ 求人倍率 ${r.month} は取り込みませんでした（${e.message}）`); }
    }
  } catch(e){ log.push(`⚠ 厚労省の新着情報を読めませんでした（${e.message}）`); }
  /* 賃金：URLが月で決まるので、持っている最新の翌月から先月まで順に試す */
  {
    const have = months('chingin');
    const cur = today.slice(0, 7);
    let m = have.length ? addMonth(have[have.length - 1], 1) : addMonth(cur, -3);
    for(; m < cur; m = addMonth(m, 1)){
      try { const c = await L.parseChingin(m); writeJson(path.join(STATS, 'chingin', `${m}.json`), c); log.push(`賃金 ${m} を取り込みました`); }
      catch(e){ if(e.status === 404) break; log.push(`⚠ 賃金 ${m} は取り込みませんでした（${e.message}）`); break; }
    }
  }
  return log;
}

/** その回で今出せる月（無ければ null） */
function eligible(theme, pub){
  const done = new Set(pub.map(p => `${p.theme}:${p.month}`));
  let m = null;
  if(theme === 'kyujin') m = months('kyujin').pop() || null;
  else if(theme === 'chingin') m = months('chingin').pop() || null;
  else {
    /* 職業別・都道府県別は、求人倍率の回を出した月のうち最新 */
    const k = pub.filter(p => p.theme === 'kyujin').map(p => p.month).sort().pop();
    m = k && fs.existsSync(path.join(STATS, 'kyujin', `${k}.json`)) ? k : null;
  }
  return m && !done.has(`${theme}:${m}`) ? m : null;
}

(async () => {
  const log = opt('--no-fetch') ? [] : await fetchNew();
  log.forEach(s => console.log(s));
  if(opt('--fetch-only')) return;
  const pub = readJson(PUB, []);
  if(pub.some(p => p.date === today) && !opt('--theme')){ console.log(`${today} は出し済みです`); return; }
  const forced = typeof opt('--theme') === 'string' ? opt('--theme') : null;
  if(forced && !THEMES.includes(forced)) throw new Error(`--theme は ${THEMES.join(' / ')} のどれか`);
  const week = Math.ceil(Number(today.slice(8, 10)) / 7);
  const order = forced ? [forced] : (week <= 4 ? [THEMES[week - 1], ...THEMES.filter((_, i) => i !== week - 1)] : THEMES);
  for(const theme of order){
    const m = eligible(theme, pub);
    if(!m) continue;
    const entry = { slug: `${SLUG[theme]}-${m}`, theme, month: m, date: today };
    pub.push(entry);
    writeJson(PUB, pub);
    console.log(`${DRY ? '（試し）' : ''}${today}（第${week}月曜）: ${entry.slug} を出します${theme !== order[0] || forced ? '' : ''}`);
    return;
  }
  console.log(`${today}（第${week}週）: 出せる新しい回がありません（数字の発表待ち）`);
})().catch(e => { console.error(e); process.exit(1); });
