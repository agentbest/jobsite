// tools/stats-news/lib.js … 公的統計の発表を取ってきて、数字だけを取り出す（2026-12-12）
//
// ハチワレさん「公的な転職倍率や賃金のレポートを出すとかが良い」「第1週は転職倍率、第2週は平均賃金」。
// 使う発表（どちらも厚生労働省・出典を書けば使ってよい政府統計）：
//   一般職業紹介状況（求人倍率）… 毎月末〜月初。発表ページのURLは毎回変わるので、厚労省の新着情報RSS（2週間分）から探す
//   毎月勤労統計調査 速報（賃金）… 毎月上旬。URLが月で決まる（/toukei/itiran/roudou/monthly/r08/2610p/…）
//
// ⚠ PDFは pdftotext -raw で読む。-layout だと都道府県の表で名前と数字の行がずれる（12/12 に確認）。
// ⚠ 取り出した数字は必ず「表どうしの検算」を通す。1つでも合わなければその月は保存しない（＝記事にしない）。
//    自動で公開されるので、桁や行の取り違えをそのまま出さないため。推測で埋めることはしない。
const fs = require('fs'), path = require('path'), os = require('os');
const { execFileSync } = require('child_process');

const UA = 'Mozilla/5.0 (compatible; jobsite-stats-news/1.0)';
const MHLW = 'https://www.mhlw.go.jp';

/* 全角数字・記号を半角に。PDFの「調 査 産 業 計」のような字間の空白も詰める用 */
const z2h = s => String(s).replace(/[０-９．，－（）％]/g, c => String.fromCharCode(c.charCodeAt(0) - 0xFEE0));
const num = s => { if(s == null) return null; const t = z2h(s).replace(/,/g, '').trim(); if(t === '-' || t === '') return null; const v = Number(t); return Number.isFinite(v) ? v : null; };
const near = (a, b, tol = 0.0051) => Math.abs(a - b) <= tol;
const reiwa2y = r => 2018 + Number(z2h(r));

async function get(url, as = 'text'){
  const res = await fetch(url, { headers: { 'User-Agent': UA } });
  if(!res.ok) { const e = new Error(`${res.status} ${url}`); e.status = res.status; throw e; }
  return as === 'buf' ? Buffer.from(await res.arrayBuffer()) : await res.text();
}

/* PDF → テキスト（-raw）。pdftotext は Git for Windows／Ubuntu の poppler-utils に入っている */
async function pdfText(url){
  const buf = await get(url, 'buf');
  const tmp = path.join(os.tmpdir(), `stats-${process.pid}-${Date.now()}.pdf`);
  fs.writeFileSync(tmp, buf);
  try { return execFileSync('pdftotext', ['-enc', 'UTF-8', '-raw', tmp, '-'], { maxBuffer: 64 << 20 }).toString('utf8'); }
  finally { fs.rmSync(tmp, { force: true }); }
}
const htmlText = html => html.replace(/<script[\s\S]*?<\/script>/g, '').replace(/<style[\s\S]*?<\/style>/g, '')
  .replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/\s+/g, ' ');

/* ---------- 一般職業紹介状況 ---------- */

/** 厚労省の新着情報RSSから「一般職業紹介状況(令和8年10月分)について」を探す → [{ month:'2026-10', url }] */
async function findKyujinReleases(){
  const x = await get(`${MHLW}/stf/news.rdf`);
  const out = [];
  for(const m of x.matchAll(/<item[^>]*>([\s\S]*?)<\/item>/g)){
    const t = (m[1].match(/<title>(?:<!\[CDATA\[)?([\s\S]*?)(?:\]\]>)?<\/title>/) || [])[1] || '';
    const l = (m[1].match(/<link>([\s\S]*?)<\/link>/) || [])[1] || '';
    const k = z2h(t).match(/^一般職業紹介状況\s*[(（]令和(\d+)年(\d+)月分[)）]について/);
    if(k) out.push({ month: `${reiwa2y(k[1])}-${String(k[2]).padStart(2, '0')}`, url: l.trim() });
  }
  return out;
}

/** 発表ページ1件 → 数字の構造体。検算に通らなければ throw */
async function parseKyujin(pageUrl){
  const html = await get(pageUrl);
  const body = z2h(htmlText(html));
  const head = body.match(/一般職業紹介状況\s*\(令和(\d+)年(\d+)月分\)について/);
  if(!head) throw new Error('見出し（令和◯年◯月分）が読めない');
  const month = `${reiwa2y(head[1])}-${head[2].padStart(2, '0')}`;
  const rel = body.match(/令和(\d+)年(\d+)月(\d+)日\s*\([月火水木金土日]\)/);
  const released = rel ? `${reiwa2y(rel[1])}-${rel[2].padStart(2, '0')}-${rel[3].padStart(2, '0')}` : null;

  /* 本文の文から：季節調整値の3つの倍率と前月との比較 */
  const ratioSentence = (label) => {
    const m = body.match(new RegExp(`(?<!正社員)${label}\\(季節調整値\\)は([\\d.]+)倍となり、前月(と同水準|を([\\d.]+)ポイント(上回|下回))`));
    if(!m) return null;
    return { v: Number(m[1]), diff: m[2] === 'と同水準' ? 0 : (m[4] === '上回' ? 1 : -1) * Number(m[3]) };
  };
  const yuko = ratioSentence('有効求人倍率'), shinki = ratioSentence('新規求人倍率'), seishain = ratioSentence('正社員有効求人倍率');
  if(!yuko || !shinki || !seishain) throw new Error('本文から倍率（有効・新規・正社員）が読めない');

  /* 産業別の新規求人（前年同月比）：「情報通信業（15.5％増）、製造業（7.7％増）…などで増加となり、…などで減少」 */
  const ind = body.match(/産業別にみると、(.+?)などで増加となり、(.+?)などで減少/);
  /* 産業名に括弧が入る（「サービス業(他に分類されないもの)(2.8%増)」）ので、「%増)」「%減)」の後ろの読点で区切る */
  const items = s => s.split(/(?<=%[増減]\))、/).map(part => part.match(/^(.+)\(([\d.]+)%(増|減)\)$/)).filter(Boolean)
    .map(m => ({ name: m[1].trim(), pct: (m[3] === '増' ? 1 : -1) * Number(m[2]) }));
  const industry = ind ? { up: items(ind[1]), down: items(ind[2]) } : { up: [], down: [] };

  /* 添付PDF（本体・参考統計表）。どちらがどちらかは中身で見分ける */
  const pdfs = [...new Set([...html.matchAll(/href="([^"]+\.pdf)"/g)].map(m => new URL(m[1], pageUrl).href))];
  let main = null, ref = null;
  for(const u of pdfs){
    const t = await pdfText(u);
    if(/第5表\s*-\s*2/.test(t) && /第6表\s*-\s*1/.test(t)) main = { url: u, t };
    else if(/参考統計表\s*[６6](?![0-9０-９\-])/.test(t)) ref = { url: u, t };
  }
  if(!main) throw new Error('第5表・第6表のPDFが見つからない');
  if(!ref) throw new Error('参考統計表（職業別）のPDFが見つからない');

  const history = { yuko: yearTable(main.t, /第5表\s*-\s*2/), shinki: yearTable(main.t, /第5表\s*-\s*1/) };
  /* 検算1：本文の倍率＝推移表の最新月。前月差も推移表から出したものと一致 */
  for(const [k, s] of [['yuko', yuko], ['shinki', shinki]]){
    const h = history[k]; const last = h[h.length - 1];
    if(last.m !== month) throw new Error(`推移表(${k})の最新月 ${last.m} が ${month} と違う`);
    if(!near(last.v, s.v)) throw new Error(`推移表(${k})の最新値 ${last.v} と本文 ${s.v} が違う`);
    if(!near(last.v - h[h.length - 2].v, s.diff)) throw new Error(`推移表(${k})の前月差が本文と合わない`);
  }
  const pref = prefTable(main.t);
  /* 検算2：都道府県表の「全国計」の最新値＝本文の有効求人倍率 */
  if(!near(pref.national.v, yuko.v)) throw new Error(`都道府県表の全国計 ${pref.national.v} と本文 ${yuko.v} が違う`);
  const occ = occTable(ref.t);
  return { kind: 'kyujin', month, released, source: { page: pageUrl, pdfMain: main.url, pdfRef: ref.url },
    yuko, shinki, seishain, industry, history, pref, occ };
}

/** 第5表（年×月の推移表）→ [{ m:'2026-10', v }]。行は「26年 ８年 1.18 1.19 …」 */
function yearTable(t, startRe){
  const i = t.search(startRe); if(i < 0) throw new Error(`表が見つからない ${startRe}`);
  const seg = t.slice(i, i + 20000).split(/\n/).slice(1);
  const out = [];
  for(const line of seg){
    if(/^第\d表/.test(line)) break;
    const m = z2h(line).match(/^\s*(\d{2})年\s+\S+年\s+([\d.\s]+)$/);
    if(!m) continue;
    const yy = Number(m[1]), y = yy < 50 ? 2000 + yy : 1900 + yy;
    if(out.length && y < Number(out[out.length - 1].m.slice(0, 4))) break;   /* 次の表に入った */
    const vs = m[2].trim().split(/\s+/).map(Number);
    vs.slice(0, 12).forEach((v, k) => out.push({ m: `${y}-${String(k + 1).padStart(2, '0')}`, v }));
  }
  if(out.length < 36) throw new Error(`推移表の行が少なすぎる（${out.length}）`);
  for(let k = 1; k < out.length; k++){
    const [a, b] = [out[k - 1].m, out[k].m].map(s => s.split('-').map(Number));
    if((b[0] * 12 + b[1]) - (a[0] * 12 + a[1]) !== 1) throw new Error(`推移表の月が飛んでいる ${out[k - 1].m}→${out[k].m}`);
  }
  return out.slice(-36);  /* 記事で使うのは直近3年まで */
}

/** 第6表-1（就業地別・季節調整値）→ { national:{v,diff}, prefs:[{name,v,diff,series}], blocks:[…] }
 *  -raw では「名前（行）→ 13か月の値＋前月差（行）」の並び。前月差＝最新−前月 を全行で検算する */
const PREFS = '北海道 青森県 岩手県 宮城県 秋田県 山形県 福島県 茨城県 栃木県 群馬県 埼玉県 千葉県 東京都 神奈川県 新潟県 富山県 石川県 福井県 山梨県 長野県 岐阜県 静岡県 愛知県 三重県 滋賀県 京都府 大阪府 兵庫県 奈良県 和歌山県 鳥取県 島根県 岡山県 広島県 山口県 徳島県 香川県 愛媛県 高知県 福岡県 佐賀県 長崎県 熊本県 大分県 宮崎県 鹿児島県 沖縄県'.split(' ');
function prefTable(t){
  const i = t.search(/第6表\s*-\s*1/), j = t.search(/第6表\s*-\s*2/);
  if(i < 0 || j < i) throw new Error('第6表-1 が見つからない');
  const lines = t.slice(i, j).split('\n').map(s => z2h(s).replace(/[　]/g, ' ').trim()).filter(Boolean);
  const rows = []; let pending = null;
  for(const line of lines){
    const m = line.match(/^([^\d\-\s][^\d\-]*?)?\s*((?:-?\d+\.\d\d\s*){14})$/);
    if(m){
      const name = (m[1] || '').replace(/\s+/g, '') || pending;
      const vs = m[2].trim().split(/\s+/).map(Number);
      rows.push({ name, vs }); pending = null; continue;
    }
    if(/^[^\d]+$/.test(line) && line.length <= 12) pending = line.replace(/\s+/g, '');
  }
  if(!rows.length) throw new Error('第6表-1 の値の行が読めない');
  rows[0].name = rows[0].name && PREFS.includes(rows[0].name) ? rows[0].name : '全国計';
  for(const r of rows){
    const latest = r.vs[12], prev = r.vs[11], diff = r.vs[13];
    if(!near(latest - prev, diff)) throw new Error(`第6表-1 ${r.name}: 最新${latest}−前月${prev} が前月差${diff}と合わない`);
  }
  const byName = new Map(rows.map(r => [r.name, r]));
  const prefs = PREFS.map(n => { const r = byName.get(n); if(!r) throw new Error(`第6表-1 に ${n} が無い`); return { name: n, v: r.vs[12], diff: r.vs[13], yoy: Math.round((r.vs[12] - r.vs[0]) * 100) / 100 }; });
  const nat = rows[0];
  return { national: { v: nat.vs[12], diff: nat.vs[13] }, prefs };
}

/** 参考統計表6（職業別・常用（パート含む））→ { total, groups:[{name, sub:boolean, newJobs, jobs, newSeekers, seekers, ratio, newRatio, yoyJobs, ratioDiff}] }
 *  1つ目の表＝実数、2つ目の表＝前年同月比。倍率は表の値を使い、件数から計算した値と照らす */
function occTable(t){
  const i6 = t.search(/参考統計表\s*[６6](?![0-9０-９\-])/), i71 = t.search(/参考統計表\s*7\s*-\s*1/), i72 = t.search(/参考統計表\s*7\s*-\s*2/);
  if(i6 < 0 || i71 < i6 || i72 < i71) throw new Error('参考統計表6・7-1 が見つからない');
  const blocks = [t.slice(i6, i71), t.slice(i71, i72)];   /* 6＝実数、7-1＝前年同月比・差 */
  const rowsOf = b => {
    const out = [];
    for(const line of b.split('\n')){
      const m = z2h(line).match(/^([　 ]*)([^\d\-\s][^\d]*?)\s+((?:-?[\d,.]+|-)(?:\s+(?:-?[\d,.]+|-)){7})\s*$/);
      if(!m) continue;
      out.push({ sub: m[1].length > 0, name: m[2].trim(), c: m[3].split(/\s+/).map(num) });
      if(m[2].trim() === '分類不能の職業') break;
    }
    return out;
  };
  const a = rowsOf(blocks[0]), b = rowsOf(blocks[1]);
  if(a[0]?.name !== '職業計' || a.length < 40) throw new Error(`参考統計表6 の実数が読めない（${a.length}行）`);
  const yoy = new Map(b.map(r => [r.name, r.c]));
  const groups = a.map(r => {
    const [newJobs, jobs, newSeekers, seekers] = r.c;
    const ratio = r.c[7], newRatio = r.c[6];
    if(jobs != null && seekers){
      if(!near(jobs / seekers, ratio, 0.0051)) throw new Error(`参考統計表6 ${r.name}: 有効求人${jobs}/有効求職${seekers} が倍率${ratio}と合わない`);
    }
    const y = yoy.get(r.name);
    return { name: r.name, sub: r.sub, newJobs, jobs, newSeekers, seekers, ratio, newRatio, yoyJobs: y ? y[1] : null, ratioDiff: y ? y[7] : null };
  });
  /* 検算：大分類の有効求人の合計＝職業計 */
  const total = groups[0];
  const sumMajor = groups.slice(1).filter(g => !g.sub && g.jobs != null).reduce((s, g) => s + g.jobs, 0);
  if(sumMajor !== total.jobs) throw new Error(`参考統計表6 大分類の有効求人の合計 ${sumMajor} が職業計 ${total.jobs} と合わない`);
  return { total, groups: groups.slice(1).filter(g => g.name !== '分類不能の職業') };
}

/* ---------- 毎月勤労統計（速報） ---------- */

const chinginUrls = month => {
  const [y, m] = month.split('-').map(Number);
  const yymm = `${String(y).slice(2)}${String(m).padStart(2, '0')}`;
  const base = `${MHLW}/toukei/itiran/roudou/monthly/r${String(y - 2018).padStart(2, '0')}/${yymm}p/`;
  return { page: `${base}${yymm}p.html`, houdou: `${base}dl/houdou${yymm}p.pdf`, gaikyo: `${base}dl/pdf${yymm}p.pdf` };
};

async function parseChingin(month){
  const u = chinginUrls(month);
  const h = z2h(await pdfText(u.houdou)).replace(/[　]/g, ' ');
  const g = z2h(await pdfText(u.gaikyo)).replace(/[　]/g, ' ');
  const head = h.match(/(\d{4})\(令和\d+\)年(\d+)月分結果速報/);
  if(!head || `${head[1]}-${head[2].padStart(2, '0')}` !== month) throw new Error(`速報の見出しの月が ${month} でない`);
  const rel = h.match(/(\d{4})\(令和\d+\)年\s*(\d+)\s*月\s*(\d+)\s*日/);
  const released = rel ? `${rel[1]}-${rel[2].padStart(2, '0')}-${rel[3].padStart(2, '0')}` : null;
  const yen = (re) => { const m = h.match(re); if(!m) return null; return { v: num(m[1]), pct: (m[3] === '増' ? 1 : -1) * Number(m[2]) }; };
  const total = yen(/現金給与総額〔規模\s*5\s*人以上〕\s*([\d,]+)\s*円\(([\d.]+)%(増|減)\)/);
  const kimatte = yen(/きまって支給する給与\s*([\d,]+)\s*円\(([\d.]+)%(増|減)\)/);
  const shoteinai = yen(/・所定内給与\s*([\d,]+)\s*円\(([\d.]+)%(増|減)\)/);
  const tokubetsu = yen(/特別に支払われた給与\s*([\d,]+)\s*円\(([\d.]+)%(増|減)\)/);
  const ippan = (() => { const s = h.slice(h.indexOf('一般労働者')); const m = s.match(/現金給与総額\s*([\d,]+)\s*円\(([\d.]+)%(増|減)\)/); return m ? { v: num(m[1]), pct: (m[3] === '増' ? 1 : -1) * Number(m[2]) } : null; })();
  const part = yen(/時間当たり給与\(所定内給与\)\s*([\d,]+)\s*円\(([\d.]+)%(増|減)\)/);
  const real = (() => { const m = h.match(/持家の帰属家賃を除く総合\)で実質化したもの\s*・現金給与総額\s*([\d.]+)\(([\d.]+)%(増|減)\)/); return m ? { v: Number(m[1]), pct: (m[3] === '増' ? 1 : -1) * Number(m[2]) } : null; })();
  const cpi = (() => { const m = h.match(/持家の帰属家賃を除く総合\)の前年同月比\s*([\d.]+)%(上昇|下落)/); return m ? (m[2] === '上昇' ? 1 : -1) * Number(m[1]) : null; })();
  if(!total || !kimatte || !shoteinai || !tokubetsu || !ippan || !part || !real) throw new Error('速報の「調査結果のポイント」が読めない');
  if(total.v !== kimatte.v + tokubetsu.v) throw new Error(`現金給与総額 ${total.v} ≠ きまって ${kimatte.v}＋特別 ${tokubetsu.v}`);

  /* 第1表（就業形態計）の産業別。行＝産業名＋5組（金額・前年比）。総額＝きまって＋特別 を全行で検算 */
  const i = g.search(/第1表 月間現金給与額/); if(i < 0) throw new Error('第1表が見つからない');
  const seg = g.slice(i).split('\n');
  const inds = []; let started = false;
  for(const line of seg){
    if(/^就業形態計/.test(line)){ started = true; continue; }
    if(!started) continue;
    if(/^一般労働者/.test(line)) break;
    const m = line.match(/^(.+?)\s+([\d,]+)\s+(-?[\d.]+)\s+([\d,]+)\s+(-?[\d.]+)\s+([\d,]+)\s+(-?[\d.]+)\s+([\d,]+)\s+(-?[\d.]+)\s+([\d,]+)\s+(-?[\d.]+)\s*$/);
    if(!m) continue;
    const name = m[1].replace(/\s+/g, '').replace(/・/g, '・');
    const r = { name, total: num(m[2]), pct: Number(m[3]), kimatte: num(m[4]), shoteinai: num(m[6]), tokubetsu: num(m[10]) };
    if(r.total !== r.kimatte + r.tokubetsu) throw new Error(`第1表 ${name}: 総額 ${r.total} ≠ きまって＋特別`);
    inds.push(r);
  }
  if(inds.length < 15 || inds[0].name !== '調査産業計') throw new Error(`第1表の産業が読めない（${inds.length}行）`);
  if(inds[0].total !== total.v) throw new Error('第1表の調査産業計がポイントの現金給与総額と違う');
  return { kind: 'chingin', month, released, source: { page: u.page, pdf: u.houdou, gaikyo: u.gaikyo },
    total, kimatte, shoteinai, tokubetsu, ippan, part, real, cpi, industries: inds.slice(1) };
}

module.exports = { findKyujinReleases, parseKyujin, parseChingin, chinginUrls, z2h, PREFS };
