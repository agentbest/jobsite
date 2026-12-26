/* 勤務地の文章から「本社所在地：…」の行を除いたもの（2026-12-26）。
   Airtable「勤務地」には、実際の勤務地の下に「本社所在地：〒…」を書き添える運用がある
   （勤務地が分からない求人は「本社所在地：…」の行だけ）。本社は働く場所とは限らないので、
   都道府県・市区町村の判定、カードの短い勤務地、JobPosting の jobLocation には使わない。
   ただし残りの文に「本社」「最寄」とあるとき（「本社またはリモート」「勤務地最寄駅：淀屋橋駅」など）は、
   本社が働く場所なので原文のまま使う。
   求人ページの「勤務地」欄には原文のまま出す。
   ⚠ template.html・tools/prefs/fill-prefs.js にも同じ関数がある。片方だけ直さないこと。 */
function workLoc(loc){
  const raw = String(loc || '');
  const rest = raw.split(/\r?\n/).filter(s => !/^\s*本社所在地\s*[:：]/.test(s)).join('\n').trim();
  return /本社|最寄/.test(rest) ? raw : rest;
}
module.exports = { workLoc };
