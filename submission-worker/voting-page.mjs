// Served only to the signed-in reviewer. All names and clip metadata are rendered as text.
export {votingScript} from './voting-script.mjs';

export const votingPage = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Crown voting</title>
<style>
:root {
  color-scheme: light;
  --paper:#f6f7f3; --card:#fff; --ink:#192e28; --muted:#596c65; --line:#dce3dd;
  --soft:#edf1ed; --green:#12654e; --wash:#e3f3eb; --gold:#ffce64; --danger:#ab392e;
}
@media (prefers-color-scheme:dark) {
  :root {
    color-scheme:dark;
    --paper:#131a17; --card:#1c2521; --ink:#f1f4ee; --muted:#b0c0b8; --line:#33463e;
    --soft:#293832; --green:#90dfbc; --wash:#213f34; --danger:#ffad9e;
  }
}
* { box-sizing:border-box }
body { margin:0; background:var(--paper); color:var(--ink); font:15px/1.45 -apple-system,BlinkMacSystemFont,"Segoe UI",system-ui,sans-serif; font-variant-numeric:tabular-nums }
[hidden] { display:none !important }
h1,h2,h3,p { margin:0 }
button,input,select { font:inherit; color:inherit; background:none; border:none; padding:0 }
button,summary,select { cursor:pointer; touch-action:manipulation }
button { text-align:left }
button:disabled { cursor:wait; opacity:.55 }
a { text-decoration:none; color:inherit }
a:hover,.link:hover { text-decoration:underline }
:focus-visible { outline:3px solid var(--green); outline-offset:3px }
svg { width:18px; height:18px; fill:none; stroke:currentColor; stroke-width:1.8; stroke-linejoin:round; stroke-linecap:round; flex:none }
small,time,.muted { color:var(--muted); font-size:13px }
main { max-width:1120px; padding:0 32px 44px; margin:auto }
.flex,.top,.top a,.top span,.nav,nav,nav button,.find,.person,.date,.meta,.split,.metrics,.dialog-head,.audit,.named { display:flex; align-items:center }
.top { justify-content:space-between; gap:16px; padding:22px 0 18px; font-size:13px; font-weight:550; color:var(--muted) }
.top a,.top span,.flex,.named { gap:7px }
.top span { margin-left:auto }
.top span svg { width:14px }
#refresh,.icon-button { border-radius:10px; padding:9px; background:var(--card); border:1px solid var(--line) }
#refresh:hover,.icon-button:hover { color:var(--green); background:var(--wash) }
h1 { display:flex; align-items:center; gap:13px; font-weight:740; font-size:clamp(32px,4vw,42px); line-height:1.16; letter-spacing:-.035em }
.crown { width:1.12em; height:1.12em; transform:rotate(-8deg); stroke:var(--ink); stroke-width:2.6; fill:var(--gold) }
.nav { gap:18px; justify-content:space-between; border-bottom:1px solid var(--line); margin-top:16px }
nav { gap:30px }
nav button { position:relative; gap:8px; padding:18px 0; font-weight:650; color:var(--muted) }
nav button[aria-pressed=true],nav button:hover { color:var(--green) }
nav button[aria-pressed=true]::after { content:""; position:absolute; bottom:-1px; left:0; right:0; height:3px; border-radius:3px; background:var(--green) }
nav span { font-size:12px; background:var(--soft); border-radius:7px; padding:2px 7px }
nav [aria-pressed=true] span { background:var(--wash) }
.find { gap:8px; padding:9px 12px; border:1px solid var(--line); border-radius:11px; color:var(--muted); background:var(--card) }
.find:focus-within { outline:2px solid var(--green) }
.find input { width:212px; min-width:0; font-size:14px; color:var(--ink); outline:none }
.find input::placeholder { color:var(--muted) }
#status:not(:empty) { padding:16px 0; color:var(--green) }
#status.error { color:var(--danger) }
#workspace { padding-top:24px }
#workspace.with-voters { display:grid; align-items:start; grid-template-columns:232px minmax(0,1fr); gap:32px }
aside { position:sticky; top:18px; max-height:calc(100dvh - 36px); overflow:auto; scrollbar-width:thin }
h2 { font-size:19px; letter-spacing:-.032em; line-height:1.32 }
.split,.date,.dialog-head { justify-content:space-between; gap:10px }
aside .split,.date { min-height:32px; margin-bottom:12px }
aside .split { padding:0 10px }
.person { width:100%; min-height:53px; gap:10px; padding:8px 11px; border-radius:12px; font-size:14px; font-weight:600 }
.person:hover { background:var(--soft) }
.person[aria-pressed=true] { background:var(--wash); color:var(--green) }
.person .count { margin-left:auto; font-size:14px; color:var(--muted); font-weight:550 }
.person[aria-pressed=true] .count { color:var(--green); font-weight:720 }
.initial { display:grid; place-items:center; border-radius:50%; width:34px; height:34px; font-size:13px; font-weight:700; flex:none; background:var(--soft); color:var(--green) }
.person[aria-pressed=true] .initial { box-shadow:0 0 0 2px var(--card),0 0 0 3px var(--green) }
.all { background:#175744; color:#fff }
.tone0 { background:#fbe3b4; color:#734400 }
.tone1 { background:#deddf9; color:#4a4085 }
.tone2 { background:#c9e8df; color:#17584d }
.tone3 { background:#f7d8ce; color:#8b382c }
.tone4 { background:#d8e6ff; color:#204b84 }
.person .name,.named b,.who { overflow-wrap:anywhere; min-width:0 }
#inactive { border-top:1px solid var(--line); margin-top:12px; padding-top:8px }
summary { color:var(--muted); font-size:13px; font-weight:550; padding:10px }
#profile-info,.intro { font-size:14px; color:var(--muted); margin-bottom:14px; overflow-wrap:anywhere }
#profile-info b { color:var(--ink) }
.link { color:var(--green); font-weight:650; font-size:14px }
.date { margin-top:24px }
.date:first-child { margin-top:0 }
.date small { font-weight:500 }
.block { border-radius:16px; border:1px solid var(--line); background:var(--card); box-shadow:0 2px 3px #102c1d03 }
.entry { padding:15px 20px 19px; position:relative }
.entry + .entry,.score + .score,.audit + .audit { border-top:1px solid var(--line) }
.meta { gap:8px; font-size:14px; margin-bottom:13px }
.meta .initial,.audit .initial { width:26px; height:26px; font-size:11px }
.meta .named { min-width:0; font-size:14px; font-weight:650 }
.meta time { margin-left:auto; white-space:nowrap }
.meta .open,.score .open { padding:5px; margin:-5px; color:var(--muted) }
.open::after { content:""; position:absolute; inset:0; border-radius:14px }
.open svg { display:block; width:16px }
.named,.preview { position:relative; z-index:1 }
.named:hover,.open:hover { color:var(--green) }
.open:hover::after { background:#33865e08 }
.duel { display:grid; grid-template-columns:minmax(0,1fr) 64px minmax(0,1fr); align-items:center }
.versus { justify-self:center; color:var(--muted); font-size:13px; font-weight:500 }
.clip { display:flex; align-items:center; gap:14px; min-width:0 }
.caption { display:grid; gap:4px; min-width:0; overflow-wrap:anywhere }
.trick { font-weight:680; font-size:16px; letter-spacing:-.02em; line-height:1.28 }
.caption small { line-height:1.4 }
.preview { flex:none; width:74px; height:90px; border-radius:10px; overflow:hidden; background:#26352f; color:#fff; display:grid; place-items:center }
.preview canvas { width:100%; height:100%; position:absolute; inset:0; object-fit:cover; pointer-events:none }
.play { position:absolute; display:grid; place-items:center; width:25px; height:25px; border-radius:50%; background:#091510a6; border:1px solid #ffffff91 }
canvas + .play { bottom:6px; left:6px }
.play svg { width:13px; height:13px; fill:#fff; stroke:none }
.preview:hover .play { background:#10392cea; transform:scale(1.08) }
.unavailable { background:var(--soft); color:var(--muted); text-align:center; font-size:12px }
.choice { display:flex; align-items:center; gap:4px; color:var(--green); font-weight:680; font-size:12px }
.choice svg { width:14px; height:14px; background:var(--green); color:var(--card); border-radius:50%; stroke-width:2.6; padding:1px }
.tally { display:flex; align-items:center; gap:9px; font-size:13px; font-weight:650; color:var(--muted) }
.lead { color:var(--green) }
.meter { width:82px; height:5px; border-radius:3px; overflow:hidden; background:var(--soft) }
.meter i { display:block; height:100%; border-radius:inherit; background:var(--green) }
.intro { gap:16px; min-height:32px }
.intro select { font-size:14px; font-weight:600; color:var(--green); padding:6px 0; max-width:100% }
.score { position:relative; display:grid; grid-template-columns:minmax(0,1fr) 130px 110px 20px; gap:20px; align-items:center; padding:16px 20px }
.score .preview { width:65px; height:78px }
.value { display:grid; gap:4px; justify-items:end; white-space:nowrap }
.value b { font-size:17px; font-weight:700; letter-spacing:-.02em }
.value .meter { width:100%; margin-top:4px }
.empty { padding:48px 20px; color:var(--muted); text-align:center; overflow-wrap:anywhere }
.empty .link { display:block; margin:16px auto 0 }
#more { display:block; padding:12px 16px; margin:20px auto; background:var(--card); border:1px solid var(--line); border-radius:12px }
footer { margin-top:42px; padding-top:10px; border-top:1px solid var(--line); font-size:14px; color:var(--muted) }
footer summary { padding-left:0; width:fit-content }
#reset { color:var(--danger); border:1px solid currentColor; padding:9px 14px; border-radius:10px; margin-top:12px; font-weight:600 }
body:has(dialog[open]) { overflow:hidden }
dialog { background:var(--card); color:var(--ink); width:min(690px,calc(100% - 24px)); max-height:92vh; max-height:92dvh; padding:0; border:0; border-radius:20px; overscroll-behavior:contain }
dialog::backdrop { background:#071811ae; backdrop-filter:blur(4px) }
.dialog-head { position:sticky; top:0; z-index:2; padding:15px 22px; background:var(--card); border-bottom:1px solid var(--line) }
.dialog-head h2 { font-size:20px }
.icon-button { display:grid; place-items:center }
#detail { padding:20px 22px 24px }
.compare { display:grid; grid-template-columns:repeat(2,minmax(0,1fr)); gap:14px }
.player { display:grid; align-content:start; gap:10px; min-width:0 }
.player video { width:100%; height:min(45vh,410px); border-radius:12px; background:#101512; display:block; object-fit:contain }
.compare video { height:min(40vh,360px) }
.player .caption { gap:4px }
.player .tally .meter { flex:1 }
.player .choice { font-size:13px }
.player .retry { justify-self:center; padding:8px; text-align:center; font-size:14px }
.player .retry button { margin-left:8px }
h3 { font-size:16px; letter-spacing:-.02em; margin:24px 0 7px }
.audit { padding:12px 0; gap:9px; font-size:14px; flex-wrap:wrap }
.audit .who { flex:1 }
.audit time { font-size:12px }
.audit.selected { color:var(--green) }
.audit .named { font-size:inherit; font-weight:650; display:inline; margin-right:5px }
.metrics { gap:16px; margin:18px 0 12px; background:var(--soft); border-radius:12px; padding:14px }
.metrics div { flex:1; display:grid; gap:3px }
.metrics b { font-size:17px }
.notes { color:var(--muted); font-size:14px; overflow-wrap:anywhere }
#clip-votes { margin-top:16px; padding:12px 16px; border-radius:10px; background:var(--wash); text-align:center; width:100% }
@media (max-width:920px) {
  main { padding:0 22px 34px }
  #workspace.with-voters { grid-template-columns:196px minmax(0,1fr); gap:18px }
  .entry,.score { padding:14px }
  .clip { gap:10px }
  .duel { grid-template-columns:minmax(0,1fr) 42px minmax(0,1fr) }
  .preview { width:60px; height:80px }
  .trick { font-size:15px }
  .score { grid-template-columns:minmax(0,1fr) 110px 95px 18px; gap:14px }
}
@media (max-width:760px) {
  main { padding:0 16px 32px }
  .top { padding:14px 0; gap:12px }
  .nav { display:grid; grid-template-columns:1fr; margin-top:6px; border:none; gap:15px }
  nav { gap:24px; border-bottom:1px solid var(--line) }
  nav button { padding:15px 0; gap:6px }
  .find input { flex:1; width:0; font-size:16px }
  #workspace,#workspace.with-voters { display:block; padding-top:17px }
  aside { position:static; max-height:none; overflow:visible; margin-bottom:18px }
  aside .split { padding:0; min-height:24px; margin-bottom:8px }
  #profiles { display:flex; overflow-x:auto; gap:8px; padding:4px 0; scrollbar-width:thin }
  .person { flex:none; min-width:60px; width:auto; max-width:110px; display:flex; flex-direction:column; gap:4px; padding:8px 7px; font-size:12px; line-height:1.25 }
  .person .name { max-width:100%; white-space:nowrap; overflow:hidden; text-overflow:ellipsis }
  .person .count { margin:0; font-size:13px }
  #inactive { margin:0; border:0; padding:0 }
  #inactive summary { padding:5px 0; font-size:12px }
  #inactive .person { display:inline-flex; flex-direction:row; max-width:100%; gap:9px; margin-right:8px }
  #inactive .initial { width:26px; height:26px }
  .date { margin-bottom:8px; margin-top:16px }
  h2 { font-size:17px }
  .intro { flex-wrap:wrap; gap:4px }
  .score { grid-template-columns:minmax(0,1fr) auto 14px; gap:8px 10px }
  .score .clip { grid-row:span 2 }
  .score .open { grid-area:1/3/3/4 }
  .score .value { gap:1px; font-size:13px }
  .score .value b { font-size:15px }
  .score .progress { grid-area:2/2; align-self:start }
  .score .points { align-self:end }
}
@media (max-width:560px) {
  nav { justify-content:space-between; gap:4px }
  nav button { font-size:14px }
  nav span { font-size:11px; padding:2px 5px }
  .top { font-size:13px }
  #refresh { font-size:0; gap:0 }
  h1 { gap:10px }
  .meta { gap:6px; margin-bottom:11px }
  .meta time { font-size:12px }
  .entry { padding:14px 13px 16px }
  .duel { grid-template-columns:minmax(0,1fr) 36px minmax(0,1fr); align-items:start }
  .duel .play { width:30px; height:30px }
  .duel .clip { flex-direction:column; align-items:stretch; gap:8px }
  .duel .preview { width:100%; height:auto; aspect-ratio:1.1 }
  .versus { margin-top:calc(20vw - 28px); font-size:11px }
  .caption small,.score small { font-size:12px }
  .caption { gap:3px }
  .tally { font-size:12px; gap:6px }
  .tally .meter { flex:1 }
  .score { padding:13px 10px; gap:6px }
  .score .preview { width:54px; height:76px }
  .score .clip { gap:9px }
  .dialog-head { padding:11px 14px }
  #detail { padding:14px }
  .compare { gap:10px }
  .compare video { height:auto; aspect-ratio:9/16; max-height:42dvh }
  .metrics { gap:8px; padding:12px }
  .metrics b { font-size:15px }
  .audit { display:grid; grid-template-columns:auto 1fr; gap:3px 8px }
  .audit time { grid-column:2 }
}
</style></head>
<body><main>
<header>
  <div class="top">
    <a href="/review"><svg aria-hidden="true" viewBox="0 0 24 24"><path d="M20 12H4m7 7-7-7 7-7"/></svg>Clip review</a>
    <span><svg aria-hidden="true" viewBox="0 0 24 24"><rect x="5" y="10" width="14" height="11" rx="3"/><path d="M8 10V7a4 4 0 0 1 8 0v3m-4 5v1"/></svg>Owner only</span>
    <button class="flex" id="refresh" aria-label="Refresh votes"><svg aria-hidden="true" viewBox="0 0 24 24"><path d="M20 9a8.5 8.5 0 1 0 .2 5M20 4v5h-5"/></svg>Refresh</button>
  </div>
  <h1><svg class="crown" aria-hidden="true" viewBox="0 0 48 48"><path d="m4 13 11 8L24 7l9 14 11-8-5 23H9Z"/><path d="M10 41h28M8 30h32" fill="none"/></svg>Crown voting</h1>
</header>
<p id="status" role="status">Loading votes…</p>
<div id="report" hidden>
  <div class="nav">
    <nav aria-label="Voting views">
      <button data-view="votes" aria-pressed="true">Votes <span id="vote-count"></span></button>
      <button data-view="matchups" aria-pressed="false">Matchups <span id="matchup-count"></span></button>
      <button data-view="clips" aria-pressed="false">Clips <span id="clip-count"></span></button>
    </nav>
    <label class="find"><svg aria-hidden="true" viewBox="0 0 24 24"><circle cx="10" cy="10" r="7"/><path d="m15 15 6 6"/></svg><input type="search" id="search" aria-label="Search votes" autocomplete="off" placeholder="Search votes"></label>
  </div>
  <div id="workspace" class="with-voters">
    <aside id="voters">
      <div class="split"><h2>Voters</h2><small id="active-count"></small></div>
      <div id="profiles"></div>
      <details id="inactive"><summary></summary><div></div></details>
    </aside>
    <section aria-label="Results">
      <div id="profile-info" hidden></div>
      <div id="clip-filter" class="split intro" hidden><b></b><button class="link" id="clear-clip">Clear</button></div>
      <div id="clip-tools" class="split intro" hidden><p id="rules"></p>
        <select id="sort" aria-label="Sort clips"><option value="points">Highest score</option><option value="votes">Most votes</option><option value="fewest">Fewest votes</option></select>
      </div>
      <div id="results"></div>
      <button id="more" class="link" hidden></button>
    </section>
  </div>
  <footer><details><summary>Voting settings</summary>
    <p>Resetting clears all votes and matchups. Clips, profiles and your starting scores stay.</p>
    <button id="reset">Reset all votes</button>
  </details></footer>
</div>
</main>
<dialog id="viewer" aria-labelledby="title">
  <div class="dialog-head"><h2 id="title"></h2><button id="close" class="icon-button" aria-label="Close"><svg aria-hidden="true" viewBox="0 0 24 24"><path d="m6 6 12 12m0-12L6 18"/></svg></button></div>
  <div id="detail"></div>
</dialog>
<script src="/review/voting.js"></script></body></html>`;
