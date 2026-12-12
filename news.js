/* 転職市場の統計レポート（/news/）— 毎週月曜に1本（2026-12-12〜）
   ハチワレさん「公的な転職倍率や賃金のレポートを出すとかが良い」「第1週は転職倍率、第2週は平均賃金」。

   tools/stats-news/run.js（毎週月曜 06:00 の update-jobs.yml）
     → data/stats/kyujin/<YYYY-MM>.json（一般職業紹介状況）・data/stats/chingin/<YYYY-MM>.json（毎月勤労統計 速報）
     → _news/published.json（どの回・どの月を・いつ出したか）
   rebuild.js → static-pages.js の 5d で build()
     → news/index.html・news/<slug>/index.html → sitemap-guide.xml に入る

   ⚠ 書いてよいのは公表資料の数字と、そこから機械的に言えること（前月差・前年差・順位）だけ。
     原因の推測（「景気が◯◯のため」）や将来の予想は書かない。発表文の文章は写さない（型の文で組み立てる）。
   ⚠ ハローワークの統計なので、民間の転職サイト・エージェントの求人は含まれない。各記事にその旨を書く。
   ⚠ 記事の本文はファイルに保存していない。この型を直すと過去の記事も全部変わる（数字は data/stats/ のまま）。 */
const fs = require('fs'), path = require('path');

const THEME_LABEL = { kyujin: '求人倍率', chingin: '平均賃金', shokushu: '職業別の求人倍率', todofuken: '都道府県別の求人倍率' };

/* 統計の職業・産業 → 当サイトの職種の一覧（/jobs/<slug>/）。意味がはっきり重なるものだけ。ページが無ければ出さない */
const OCC_JOBS = {
  '情報処理・通信技術者': ['engineer'], '営業職業従事者': ['sales'], '一般事務従事者': ['back-office'], '会計事務従事者': ['back-office'],
  '製造技術者(開発)': ['mechanical', 'electrical'], '製造技術者(開発を除く)': ['mechanical', 'electrical'],
  '建築・土木・測量技術者': ['architecture-civil', 'construction-management'], '美術家,デザイナー,写真家,映像撮影者': ['design', 'creative'],
  '管理的職業従事者': ['executive'], '医師,歯科医師,獣医師,薬剤師': ['medical'], '保健師,助産師,看護師': ['medical'], '医療技術者': ['medical'],
  '自動車運転従事者': ['transport'], '商品販売従事者': ['retail-food'], '飲食物調理従事者': ['retail-food'], '接客・給仕職業従事者': ['retail-food'],
};
const IND_JOBS = {
  '情報通信業': ['engineer', 'internet-service'], '金融業,保険業': ['finance'], '建設業': ['construction-management', 'architecture-civil'],
  '製造業': ['mechanical', 'electrical'], '不動産・物品賃貸業': ['real-estate'], '不動産業,物品賃貸業': ['real-estate'], '運輸業,郵便業': ['logistics', 'transport'],
  '医療,福祉': ['medical'], '教育,学習支援業': ['instructor'], '学術研究等': ['consultant'], '学術研究,専門・技術サービス業': ['consultant'],
  '卸売業,小売業': ['retail-food'], '飲食サービス業等': ['retail-food'],
};
const keyOf = s => String(s).replace(/[\s　]/g, '').replace(/，/g, ',').replace(/（/g, '(').replace(/）/g, ')');
const disp = s => String(s).replace(/,/g, '，').replace(/\(/g, '（').replace(/\)/g, '）');

const CSS = `<style>
.nw{max-width:860px;margin:0 auto}.nw h1{font-size:1.5rem;line-height:1.45;margin:.2em 0 .5em}
.nw .nw-meta{color:var(--muted,#667);font-size:.85rem;margin:0 0 1em}.nw .nw-lead{font-size:1.02rem;line-height:1.9}
.nw h2{font-size:1.15rem;margin:2em 0 .7em;padding-left:.6em;border-left:4px solid var(--accent,#1f3a68)}
.nw p,.nw li{line-height:1.85}.nw-tiles{display:grid;grid-template-columns:repeat(auto-fit,minmax(170px,1fr));gap:10px;margin:1em 0}
.nw-tile{border:1px solid var(--line,#dde);border-radius:10px;padding:12px 14px;background:var(--card,#fff)}
.nw-tile span{display:block;font-size:.8rem;color:var(--muted,#667)}.nw-tile b{display:block;font-size:1.45rem;margin:.15em 0}
.nw-tile em{font-style:normal;font-size:.82rem}.nw-up{color:#b3261e}.nw-down{color:#1a5fb4}
.nw table{width:100%;border-collapse:collapse;font-size:.9rem;margin:.6em 0 1em}.nw th,.nw td{border-bottom:1px solid var(--line,#e3e3ea);padding:7px 8px;text-align:right}
.nw th:first-child,.nw td:first-child{text-align:left}.nw thead th{background:var(--soft,#f4f5f9);font-weight:600}
.nw tr.nw-sub td:first-child{padding-left:1.6em;color:var(--muted,#556)}.nw-chart{width:100%;height:auto;margin:.5em 0}
.nw-note{font-size:.85rem;color:var(--muted,#667);background:var(--soft,#f4f5f9);border-radius:8px;padding:10px 14px}
.nw-src{font-size:.85rem}.nw-src a{word-break:break-all}.nw-links{display:flex;flex-wrap:wrap;gap:8px;margin:.6em 0}
.nw-links a{border:1px solid var(--line,#dde);border-radius:999px;padding:5px 12px;font-size:.88rem;text-decoration:none}
.nw-list{list-style:none;padding:0}.nw-list li{border-bottom:1px solid var(--line,#e3e3ea);padding:12px 0}
.nw-list a{font-weight:600}.nw-list small{display:block;color:var(--muted,#667)}
.nw-cal{font-size:.9rem}.nw-cal td,.nw-cal th{text-align:left}
</style>`;

function build(root, ctx, h){
  const { esc, SITE } = h;
  /* skill は jobs と同じ記事を載せ、canonical を jobs に向ける（h.canonSite）。⚠ このファイルは agentbest/skill に同じものがある（鏡写し） */
  const CANON = h.canonSite || SITE;
  const out = path.join(root, 'news');
  fs.rmSync(out, { recursive: true, force: true });
  const pubFile = path.join(root, '_news', 'published.json');
  const pub = fs.existsSync(pubFile) ? JSON.parse(fs.readFileSync(pubFile, 'utf8')) : [];
  const data = (kind, m) => { const f = path.join(root, 'data', 'stats', kind, `${m}.json`); return fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, 'utf8')) : null; };
  const list = pub.filter(p => data(p.theme === 'chingin' ? 'chingin' : 'kyujin', p.month)).sort((a, b) => b.date.localeCompare(a.date) || b.slug.localeCompare(a.slug));
  if(!list.length) return { urls: [] };

  const urls = [];
  const jm = m => { const [y, mo] = m.split('-'); return `${y}年${Number(mo)}月`; };
  const jd = d => d ? `${d.slice(0, 4)}年${Number(d.slice(5, 7))}月${Number(d.slice(8, 10))}日` : '';
  const ago = (hist, m, n) => { const i = hist.findIndex(x => x.m === m); return i - n >= 0 ? hist[i - n].v : null; };
  const f2 = v => v.toFixed(2), yen = v => `${v.toLocaleString()}円`;
  const sign = (v, unit = 'ポイント', digits = 2) => v === 0 ? '前と同じ' : `${v > 0 ? '+' : '−'}${Math.abs(v).toFixed(digits)}${unit}`;
  const cls = v => v > 0 ? 'nw-up' : v < 0 ? 'nw-down' : '';
  const pctTxt = v => `${v > 0 ? '+' : v < 0 ? '−' : '±'}${Math.abs(v).toFixed(1)}%`;
  const jobsLinks = slugs => [...new Set(slugs)].filter(s => fs.existsSync(path.join(root, 'jobs', s, 'index.html')))
    .map(s => { const name = Object.keys(h.GROUP_SLUG).find(k => h.GROUP_SLUG[k] === s); return `<a href="/jobs/${esc(s)}/">${esc(name)}の求人</a>`; });
  const articleOf = (theme, m) => pub.find(p => p.theme === theme && p.month === m);
  const url = p => `/news/${p.slug}/`;

  const crumbHtml = list => [['ホーム', '/'], ...list].map(([nm, href], i, a) => i === a.length - 1 ? `<span class="cur">${esc(nm)}</span>` : `<a href="${esc(href)}">${esc(nm)}</a><span class="sep">›</span>`).join('');
  const page = ({ title, desc, canon, crumb, main, ld }) => ctx.lpTpl
    .replace('__TITLE__', () => esc(`${title} - エージェントベストジョブ転職`))
    .replace(/__OGTITLE__/g, () => esc(title))
    .replace(/__DESC__/g, () => esc(desc))
    .replace(/__CANON__/g, () => esc(CANON + canon))
    .replace('__CRUMB__', () => crumbHtml(crumb))
    .replace('__MAIN__', () => CSS + main + (ld ? `<script type="application/ld+json">${JSON.stringify(ld).replace(/<\//g, '<\\/')}</script>` : ''));
  const cta = `<div class="lp__cta"><h2>数字の先にある、個別の求人の話を</h2><p>統計は市場全体の平均です。同じ職種でも、企業ごとに求める経験や条件は違います。希望を送っていただければ、掲載外の求人も含めて個別にお探しします。ご利用は無料です。</p>
    <div class="pd-cta"><a class="btn-apply" href="/${esc(ctx.C.APPLY_PAGE)}" data-apply="news">転職支援に申し込む（無料）</a><a class="btn-ghost" href="${esc(ctx.C.CONSULT_URL)}" target="_blank" rel="noopener">まず話だけ聞いてみる</a></div></div>`;
  const hwNote = `<p class="nw-note">この数字は全国のハローワーク（公共職業安定所）に出された求人と求職の集計です。民間の転職サイトや人材紹介会社の求人は含まれないため、IT・コンサルなど民間経由の採用が多い職種や、年収の高い求人の動きとは違うことがあります。</p>`;
  const tile = (label, value, sub) => `<div class="nw-tile"><span>${esc(label)}</span><b>${esc(value)}</b>${sub ? `<em>${sub}</em>` : ''}</div>`;

  /* 折れ線グラフ（SVG）。series = [{name, color, pts:[{m,v}]}] */
  function chart(series, unit){
    const W = 760, H = 260, L = 44, R = 12, T = 16, B = 34;
    const all = series.flatMap(s => s.pts.map(p => p.v));
    let lo = Math.min(...all), hi = Math.max(...all); const pad = (hi - lo) * 0.15 || 0.1; lo -= pad; hi += pad;
    const n = series[0].pts.length;
    const x = i => L + (W - L - R) * i / Math.max(1, n - 1), y = v => T + (H - T - B) * (1 - (v - lo) / (hi - lo));
    const ticks = 4, grid = Array.from({ length: ticks + 1 }, (_, k) => lo + (hi - lo) * k / ticks);
    const lines = series.map(s => `<polyline fill="none" stroke="${s.color}" stroke-width="2.4" points="${s.pts.map((p, i) => `${x(i).toFixed(1)},${y(p.v).toFixed(1)}`).join(' ')}"/>
      <circle cx="${x(n - 1).toFixed(1)}" cy="${y(s.pts[n - 1].v).toFixed(1)}" r="4" fill="${s.color}"/>
      <text x="${(x(n - 1) - 6).toFixed(1)}" y="${(y(s.pts[n - 1].v) - 9).toFixed(1)}" font-size="12" text-anchor="end" fill="${s.color}">${s.name} ${f2(s.pts[n - 1].v)}${unit}</text>`).join('');
    const labels = series[0].pts.map((p, i) => (i % 6 === 0 || i === n - 1) ? `<text x="${x(i).toFixed(1)}" y="${H - 12}" font-size="11" text-anchor="middle" fill="#667">${p.m.slice(2, 4)}/${Number(p.m.slice(5))}</text>` : '').join('');
    return `<svg class="nw-chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(series.map(s => s.name).join('・'))}の推移">
      ${grid.map(v => `<line x1="${L}" x2="${W - R}" y1="${y(v).toFixed(1)}" y2="${y(v).toFixed(1)}" stroke="#e3e3ea"/><text x="${L - 6}" y="${(y(v) + 4).toFixed(1)}" font-size="11" text-anchor="end" fill="#667">${v.toFixed(2)}</text>`).join('')}
      ${lines}${labels}</svg>`;
  }

  const srcKyujin = k => `<h2>出典</h2><p class="nw-src">厚生労働省「一般職業紹介状況（${esc(jm(k.month))}分）」${k.released ? `（${esc(jd(k.released))}公表）` : ''}<br><a href="${esc(k.source.page)}" rel="noopener" target="_blank">${esc(k.source.page)}</a><br>公表資料の数値をもとに、エージェントベストが表とグラフにまとめました。数値は季節調整値の改定などで後から変わることがあります。</p>`;
  const srcChingin = c => `<h2>出典</h2><p class="nw-src">厚生労働省「毎月勤労統計調査 ${esc(jm(c.month))}分結果速報」${c.released ? `（${esc(jd(c.released))}公表）` : ''}<br><a href="${esc(c.source.page)}" rel="noopener" target="_blank">${esc(c.source.page)}</a><br>公表資料の数値をもとに、エージェントベストが表にまとめました。速報値は確報で改訂されることがあります。</p>`;
  const others = self => { const rest = list.filter(p => p.slug !== self.slug).slice(0, 6); return rest.length ? `<h2>ほかのレポート</h2><ul class="nw-list">${rest.map(p => `<li><a href="${url(p)}">${esc(titleOf(p))}</a><small>${esc(jd(p.date))}・${esc(THEME_LABEL[p.theme])}</small></li>`).join('')}</ul><p><a href="/news/">転職市場の統計レポートの一覧 →</a></p>` : ''; };

  /* ---------- 各回のタイトル・本文 ---------- */
  function titleOf(p){
    if(p.theme === 'chingin'){ const c = data('chingin', p.month); return `平均賃金【${jm(p.month)}分】現金給与総額は${yen(c.total.v)}・前年比${pctTxt(c.total.pct)}`; }
    const k = data('kyujin', p.month);
    if(p.theme === 'kyujin') return `有効求人倍率【${jm(p.month)}分】${f2(k.yuko.v)}倍・${k.yuko.diff === 0 ? '前月と同じ' : `前月から${sign(k.yuko.diff)}`}`;
    if(p.theme === 'shokushu'){ const top = majorSubs(k).filter(g => g.jobs >= 5000).sort((a, b) => b.ratio - a.ratio)[0]; return `職業別の有効求人倍率【${jm(p.month)}分】最も高いのは${disp(top.name)}の${f2(top.ratio)}倍`; }
    const mx = [...k.pref.prefs].sort((a, b) => b.v - a.v)[0], mn = [...k.pref.prefs].sort((a, b) => a.v - b.v)[0];
    return `都道府県別の有効求人倍率【${jm(p.month)}分】最高は${mx.name}の${f2(mx.v)}倍・最低は${mn.name}の${f2(mn.v)}倍`;
  }
  const majorSubs = k => k.occ.groups.filter(g => g.sub && g.jobs != null && g.seekers);

  function bodyKyujin(p, k){
    const y1 = ago(k.history.yuko, k.month, 12), s1 = ago(k.history.shinki, k.month, 12);
    const hist = n => k.history.yuko.slice(-n), histS = n => k.history.shinki.slice(-n);
    const mx = [...k.pref.prefs].sort((a, b) => b.v - a.v)[0], mn = [...k.pref.prefs].sort((a, b) => a.v - b.v)[0];
    const indRow = (x, up) => `<tr><td>${esc(disp(x.name))}</td><td class="${up ? 'nw-up' : 'nw-down'}">${pctTxt(x.pct)}</td><td>${jobsLinks(IND_JOBS[keyOf(x.name)] || []).join(' ')}</td></tr>`;
    const nextTodo = articleOf('todofuken', k.month), nextOcc = articleOf('shokushu', k.month);
    return `<p class="nw-lead">厚生労働省が${esc(jd(k.released))}に公表した一般職業紹介状況によると、${esc(jm(k.month))}の有効求人倍率（季節調整値）は<b>${f2(k.yuko.v)}倍</b>で、${k.yuko.diff === 0 ? '前月と同じでした' : `前月から${sign(k.yuko.diff)}でした`}。求職者1人に対して、${f2(k.yuko.v)}件の求人がある計算です。</p>
      <div class="nw-tiles">
        ${tile('有効求人倍率', `${f2(k.yuko.v)}倍`, `<span class="${cls(k.yuko.diff)}">前月比 ${sign(k.yuko.diff)}</span>`)}
        ${tile('新規求人倍率', `${f2(k.shinki.v)}倍`, `<span class="${cls(k.shinki.diff)}">前月比 ${sign(k.shinki.diff)}</span>`)}
        ${tile('正社員の有効求人倍率', `${f2(k.seishain.v)}倍`, `<span class="${cls(k.seishain.diff)}">前月比 ${sign(k.seishain.diff)}</span>`)}
      </div>
      <h2>1年前との比較</h2>
      <table><thead><tr><th></th><th>${esc(jm(k.month))}</th><th>1年前</th><th>差</th></tr></thead><tbody>
        ${y1 != null ? `<tr><td>有効求人倍率</td><td>${f2(k.yuko.v)}倍</td><td>${f2(y1)}倍</td><td class="${cls(k.yuko.v - y1)}">${sign(Math.round((k.yuko.v - y1) * 100) / 100)}</td></tr>` : ''}
        ${s1 != null ? `<tr><td>新規求人倍率</td><td>${f2(k.shinki.v)}倍</td><td>${f2(s1)}倍</td><td class="${cls(k.shinki.v - s1)}">${sign(Math.round((k.shinki.v - s1) * 100) / 100)}</td></tr>` : ''}
      </tbody></table>
      <h2>直近2年の推移</h2>
      ${chart([{ name: '新規求人倍率', color: '#c98a1b', pts: histS(24) }, { name: '有効求人倍率', color: '#1f3a68', pts: hist(24) }], '倍')}
      <p>有効求人倍率は前月から繰り越された求人・求職も含めた数字、新規求人倍率はその月に新しく出た求人・求職だけの数字です。新規求人倍率は、これからの求人の動きを早めに映すと言われます。</p>
      ${k.industry.up.length || k.industry.down.length ? `<h2>産業別の新規求人（前年同月比）</h2>
      <p>${esc(jm(k.month))}の新規求人（原数値）を産業別にみると、増えた産業・減った産業は次のとおりです（公表資料で挙げられたもの）。</p>
      <table><thead><tr><th>産業</th><th>前年同月比</th><th>当サイトの求人</th></tr></thead><tbody>${k.industry.up.map(x => indRow(x, true)).join('')}${k.industry.down.map(x => indRow(x, false)).join('')}</tbody></table>` : ''}
      <h2>都道府県別</h2>
      <p>就業地別の有効求人倍率（季節調整値）は、最も高いのが${esc(mx.name)}の${f2(mx.v)}倍、最も低いのが${esc(mn.name)}の${f2(mn.v)}倍でした。${nextTodo ? `47都道府県の一覧は<a href="${url(nextTodo)}">都道府県別のレポート</a>にまとめています。` : '47都道府県の一覧は、この月の第4週のレポートでまとめます。'}</p>
      ${nextOcc ? `<p>職業ごとの数字は<a href="${url(nextOcc)}">職業別のレポート</a>をご覧ください。</p>` : ''}
      ${hwNote}`;
  }

  function bodyChingin(p, c){
    const inds = [...c.industries].sort((a, b) => b.total - a.total);
    return `<p class="nw-lead">厚生労働省が${esc(jd(c.released))}に公表した毎月勤労統計調査（速報）によると、${esc(jm(c.month))}の現金給与総額（従業員5人以上の事業所・就業形態計の1人平均）は<b>${yen(c.total.v)}</b>で、前年同月より${pctTxt(c.total.pct)}でした。物価の動きを除いた実質賃金は前年同月比${pctTxt(c.real.pct)}です。</p>
      <div class="nw-tiles">
        ${tile('現金給与総額', yen(c.total.v), `<span class="${cls(c.total.pct)}">前年比 ${pctTxt(c.total.pct)}</span>`)}
        ${tile('所定内給与（基本給など）', yen(c.shoteinai.v), `<span class="${cls(c.shoteinai.pct)}">前年比 ${pctTxt(c.shoteinai.pct)}</span>`)}
        ${tile('一般労働者の現金給与総額', yen(c.ippan.v), `<span class="${cls(c.ippan.pct)}">前年比 ${pctTxt(c.ippan.pct)}</span>`)}
        ${tile('パートタイムの時間当たり給与', yen(c.part.v), `<span class="${cls(c.part.pct)}">前年比 ${pctTxt(c.part.pct)}</span>`)}
        ${tile('実質賃金（前年比）', pctTxt(c.real.pct), c.cpi != null ? `消費者物価 ${pctTxt(c.cpi)}` : '')}
      </div>
      <h2>言葉の意味</h2>
      <ul><li><b>現金給与総額</b>：税金や社会保険料を引く前の、その月に支払われた給与の合計。「きまって支給する給与（${yen(c.kimatte.v)}）」と、賞与などの「特別に支払われた給与（${yen(c.tokubetsu.v)}）」を足したものです。</li>
        <li><b>所定内給与</b>：残業代などを除いた、基本給や手当の部分です。</li>
        <li><b>一般労働者</b>：パートタイム以外の働き方の人。正社員の給与感に近いのはこちらの数字です。</li>
        <li><b>実質賃金</b>：給与の伸びから物価の上がり分を差し引いたもの。プラスなら、物価の上昇より給与の伸びが大きかったことを表します。</li></ul>
      <h2>産業別の現金給与総額</h2>
      <p>就業形態計（パートタイムを含む）の1人平均です。パートタイムの割合が高い産業は低めに出ます。</p>
      <table><thead><tr><th>産業</th><th>現金給与総額</th><th>前年比</th><th>当サイトの求人</th></tr></thead><tbody>
        ${inds.map(r => `<tr><td>${esc(disp(r.name))}</td><td>${yen(r.total)}</td><td class="${cls(r.pct)}">${pctTxt(r.pct)}</td><td>${jobsLinks(IND_JOBS[keyOf(r.name)] || []).join(' ')}</td></tr>`).join('')}
      </tbody></table>
      <p class="nw-note">毎月勤労統計は、事業所が実際に支払った給与の平均です。求人票に書かれる提示年収とは別のもので、残業や賞与の時期によって月ごとに上下します。年収の目安として見るときは、同じ月の前年比で比べるのが確かです。</p>`;
  }

  function bodyShokushu(p, k){
    const subs = majorSubs(k).filter(g => g.jobs >= 5000);
    const hi = [...subs].sort((a, b) => b.ratio - a.ratio).slice(0, 10), lo = [...subs].sort((a, b) => a.ratio - b.ratio).slice(0, 5);
    const t = k.occ.total;
    const row = g => `<tr${g.sub ? ' class="nw-sub"' : ''}><td>${esc(disp(g.name))}</td><td>${f2(g.ratio)}倍</td><td class="${cls(g.ratioDiff)}">${g.ratioDiff == null ? '' : sign(g.ratioDiff)}</td><td>${g.jobs.toLocaleString()}</td><td>${jobsLinks(OCC_JOBS[keyOf(g.name)] || []).join(' ')}</td></tr>`;
    const head = `<thead><tr><th>職業</th><th>有効求人倍率</th><th>前年同月差</th><th>有効求人数</th><th>当サイトの求人</th></tr></thead>`;
    const kyu = articleOf('kyujin', k.month);
    return `<p class="nw-lead">厚生労働省の一般職業紹介状況（${esc(jm(k.month))}分）から、職業ごとの有効求人倍率をまとめました。倍率が高いほど、求職者1人あたりの求人が多い＝人手が足りていない職業です。有効求人が5,000人以上の職業のうち、最も高いのは<b>${esc(disp(hi[0].name))}の${f2(hi[0].ratio)}倍</b>でした。</p>
      <div class="nw-tiles">${tile('全体（職業計）', `${f2(t.ratio)}倍`, `<span class="${cls(t.ratioDiff)}">前年同月差 ${sign(t.ratioDiff)}</span>`)}${tile('有効求人数', `${t.jobs.toLocaleString()}人`, `前年同月比 ${pctTxt(t.yoyJobs)}`)}${tile('有効求職者数', `${t.seekers.toLocaleString()}人`, '')}</div>
      <p class="nw-note">ここでの数字は常用（パートタイムを含む）の原数値です。季節調整をしていないため、${kyu ? `<a href="${url(kyu)}">求人倍率のレポート</a>` : '求人倍率のレポート'}の季節調整値（${f2(k.yuko.v)}倍）とは一致しません。季節で動く職業もあるので、比べるときは前年同月差を見てください。</p>
      <h2>有効求人倍率が高い職業（有効求人5,000人以上）</h2>
      <table>${head}<tbody>${hi.map(row).join('')}</tbody></table>
      <h2>有効求人倍率が低い職業（有効求人5,000人以上）</h2>
      <table>${head}<tbody>${lo.map(row).join('')}</tbody></table>
      <p>倍率が1倍を下回る職業は、求人より求職者のほうが多い職業です。応募が集まりやすいぶん、経験や条件の比較が厳しくなりやすいと言えます。</p>
      <h2>大分類ごとの一覧</h2>
      <table>${head}<tbody>${k.occ.groups.filter(g => g.jobs != null && g.seekers).map(row).join('')}</tbody></table>
      ${hwNote}`;
  }

  function bodyTodofuken(p, k){
    const prefs = k.pref.prefs, sorted = [...prefs].sort((a, b) => b.v - a.v);
    const top = sorted.slice(0, 5), bot = sorted.slice(-5).reverse();
    const above = prefs.filter(x => x.v >= 1).length;
    const areaLink = n => { const s = h.PREF_SLUG && h.PREF_SLUG[n]; return s && fs.existsSync(path.join(root, 'area', s, 'index.html')) ? `<a href="/area/${esc(s)}/">${esc(n)}の求人</a>` : ''; };
    const row = x => `<tr><td>${esc(x.name)}</td><td>${f2(x.v)}倍</td><td class="${cls(x.diff)}">${sign(x.diff)}</td><td class="${cls(x.yoy)}">${sign(x.yoy)}</td><td>${areaLink(x.name)}</td></tr>`;
    const head = `<thead><tr><th>都道府県</th><th>有効求人倍率</th><th>前月差</th><th>前年同月差</th><th>当サイトの求人</th></tr></thead>`;
    return `<p class="nw-lead">厚生労働省の一般職業紹介状況（${esc(jm(k.month))}分）から、就業地別の有効求人倍率（季節調整値）を47都道府県でまとめました。最も高いのは<b>${esc(sorted[0].name)}の${f2(sorted[0].v)}倍</b>、最も低いのは<b>${esc(sorted[sorted.length - 1].name)}の${f2(sorted[sorted.length - 1].v)}倍</b>で、全国は${f2(k.pref.national.v)}倍でした。1倍以上の都道府県は${above}あります。</p>
      <h2>有効求人倍率が高い5都道府県</h2><table>${head}<tbody>${top.map(row).join('')}</tbody></table>
      <h2>有効求人倍率が低い5都道府県</h2><table>${head}<tbody>${bot.map(row).join('')}</tbody></table>
      <p class="nw-note">「就業地別」は、求人を実際に働く場所の都道府県で数えた数字です。本社が東京にあって勤務地が地方の求人は、勤務地の県に入ります。</p>
      <h2>47都道府県の一覧</h2><table>${head}<tbody>${prefs.map(row).join('')}</tbody></table>
      ${hwNote}`;
  }

  /* ---------- 記事 ---------- */
  for(const p of list){
    const isC = p.theme === 'chingin';
    const d = data(isC ? 'chingin' : 'kyujin', p.month);
    const title = titleOf(p);
    const body = isC ? bodyChingin(p, d) : p.theme === 'kyujin' ? bodyKyujin(p, d) : p.theme === 'shokushu' ? bodyShokushu(p, d) : bodyTodofuken(p, d);
    const src = isC ? srcChingin(d) : srcKyujin(d);
    const desc = `${title}。厚生労働省の公表資料（${jm(p.month)}分）をもとに、${THEME_LABEL[p.theme]}を表とグラフでまとめた転職市場の統計レポートです。`;
    const main = `<article class="nw"><p class="nw-meta">転職市場の統計レポート｜${esc(THEME_LABEL[p.theme])}｜${esc(jd(p.date))}</p><h1>${esc(title)}</h1>${body}${src}${cta}${others(p)}</article>`;
    h.writePage(root, `news/${p.slug}`, page({ title, desc: desc.slice(0, 160), canon: url(p), crumb: [['統計レポート', '/news/'], [title, url(p)]], main,
      ld: { '@context': 'https://schema.org', '@type': 'Article', headline: title.slice(0, 110), datePublished: p.date, dateModified: p.date, inLanguage: 'ja',
        author: { '@type': 'Organization', name: '株式会社エージェントベスト' }, publisher: { '@type': 'Organization', name: '株式会社エージェントベスト' },
        mainEntityOfPage: CANON + url(p), isBasedOn: d.source.page } }));
    urls.push({ loc: SITE + url(p), lastmod: p.date, pri: '0.6' });
  }

  /* ---------- 一覧 ---------- */
  {
    const title = '転職市場の統計レポート（毎週月曜更新）';
    const desc = '有効求人倍率・平均賃金・職業別・都道府県別の求人倍率を、厚生労働省の公表資料から毎週月曜にまとめています。';
    const main = `<article class="nw"><h1>${esc(title)}</h1><p class="nw-lead">${esc(desc)} 数字は公表資料のとおりに載せ、出典を記事ごとに書いています。</p>
      <table class="nw-cal"><thead><tr><th>その月の</th><th>テーマ</th><th>元の統計</th></tr></thead><tbody>
        <tr><td>第1月曜</td><td>求人倍率（有効・新規・正社員）</td><td>厚生労働省「一般職業紹介状況」</td></tr>
        <tr><td>第2月曜</td><td>平均賃金（現金給与総額・実質賃金・産業別）</td><td>厚生労働省「毎月勤労統計調査」速報</td></tr>
        <tr><td>第3月曜</td><td>職業別の求人倍率</td><td>厚生労働省「一般職業紹介状況」</td></tr>
        <tr><td>第4月曜</td><td>都道府県別の求人倍率</td><td>厚生労働省「一般職業紹介状況」</td></tr>
      </tbody></table>
      <p class="nw-note">統計の公表日によって、テーマの順番が前後する週があります。</p>
      <h2>新しいレポート</h2><ul class="nw-list">${list.map(p => `<li><a href="${url(p)}">${esc(titleOf(p))}</a><small>${esc(jd(p.date))}・${esc(THEME_LABEL[p.theme])}</small></li>`).join('')}</ul>${cta}</article>`;
    h.writePage(root, 'news', page({ title, desc, canon: '/news/', crumb: [['統計レポート', '/news/']], main }));
    urls.unshift({ loc: `${SITE}/news/`, lastmod: list[0].date, pri: '0.7' });
  }
  return { urls, latest: list.slice(0, 3).map(p => ({ href: url(p), title: titleOf(p) })) };
}

module.exports = { build };
