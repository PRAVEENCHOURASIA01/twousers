/** The colours, shared by the report and the site. Blue is only ever A's data, orange only ever B's. */
export const TOKENS = `:root{--page:#FAFBFC;--ink:#14171C;--grey:#5B6370;--line:#D9DDE3;--paper:#FFFFFF;--a:#1D56C9;--a-soft:#E3ECFD;--b:#A8480A;--b-soft:#FCEBDD;--text:"Schibsted Grotesk",system-ui,sans-serif;--mono:"JetBrains Mono",ui-monospace,monospace}`;

/** The two columns and the marks for whose data it is. */
export const COLUMNS_STYLE = `
mark{color:var(--a);background:var(--a-soft);border-radius:3px;padding:1px 4px 1px 0;font-weight:600;-webkit-box-decoration-break:clone;box-decoration-break:clone}
mark.b{color:var(--b);background:var(--b-soft)}
.tag{display:inline-block;font:700 .72em/1.5 var(--text);color:var(--paper);background:var(--a);border-radius:3px 0 0 3px;padding:0 .42em;margin-right:.45em}
mark.b .tag{background:var(--b)}
.together{white-space:nowrap}
.who{display:inline-grid;place-items:center;width:1.5em;height:1.5em;font:700 .84em/1 var(--text);border-radius:4px;color:var(--paper);background:var(--a)}
.who.b{background:var(--b)}
.columns{display:grid;grid-template-columns:1fr 1fr;border:1px solid var(--line);border-radius:6px;background:var(--paper);overflow:hidden}
.columns figure{margin:0;min-width:0}
.columns figure+figure{border-left:1px solid var(--line)}
.columns figcaption{display:flex;align-items:center;gap:.5em;padding:12px 18px 0;font-weight:600}
.columns pre{margin:0;padding:10px 18px 18px;font:400 .84rem/1.75 var(--mono);white-space:pre-wrap;overflow-wrap:anywhere}
@media (max-width:719px){.columns{grid-template-columns:1fr}.columns .side-b{order:-1}.columns figure+figure{border-left:0;border-bottom:1px solid var(--line)}}
`;

export const REPORT_STYLE = `${TOKENS}
*{box-sizing:border-box}
html{-webkit-text-size-adjust:100%}
body{margin:0;background:var(--page);color:var(--ink);font:400 1.0625rem/1.55 var(--text)}
main,footer{max-width:1060px;margin:0 auto;padding:0 32px}
code{font-family:var(--mono);font-size:.88em;overflow-wrap:anywhere}
a{color:inherit}
:focus-visible{outline:3px solid var(--ink);outline-offset:3px;border-radius:2px}
.skip{position:absolute;left:-9999px}
.skip:focus{left:16px;top:16px;background:var(--paper);padding:8px 14px;z-index:1}
.unseen{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap}
.top{padding:40px 0 8px}
.brand{margin:0 0 28px;color:var(--grey);font-size:.95rem}
.brand strong{color:var(--ink);font-weight:800}
h1{margin:0 0 18px;max-width:20ch;font-weight:800;font-size:clamp(2rem,5.4vw,3.5rem);line-height:1.2;letter-spacing:-.025em;text-wrap:balance}
.name{display:inline-block;line-height:1.02;border-radius:.14em;padding:.02em .13em .06em;margin:0 -.03em;white-space:nowrap}
.name.a{color:var(--a);background:var(--a-soft)}
.name.b{color:var(--b);background:var(--b-soft)}
.facts,.people{list-style:none;display:flex;flex-wrap:wrap;gap:4px 26px;margin:0;padding:0}
.facts{margin-bottom:22px;color:var(--grey)}
.facts b{color:var(--ink);font-weight:700}
.people{border-top:1px solid var(--line);padding-top:14px;font-size:.95rem}
.people .key{color:var(--grey);margin-left:auto}
.notice{margin:18px 0 0;padding:12px 18px;background:var(--paper);border:1px solid var(--line);border-left:4px solid var(--ink);border-radius:0 6px 6px 0;max-width:80ch}
section{padding-top:48px}
h2{margin:0 0 8px;font-weight:800;font-size:1.65rem;letter-spacing:-.015em;line-height:1.2}
.intro{margin:0;color:var(--grey)}
.finding{position:relative;padding:28px 0 36px;border-bottom:1px solid var(--line)}
.finding:last-child{border-bottom:0}
.finding h3{margin:0;font-weight:700;font-size:1.32rem;line-height:1.3;text-wrap:balance}
.number{position:absolute;left:-46px;top:29px;width:30px;text-align:right;font-weight:700;font-size:1.32rem;line-height:1.3;color:var(--grey)}
.route{margin:6px 0 16px;color:var(--grey)}
.route b{color:var(--ink);font-weight:600}
.label{display:inline-block;margin-left:10px;padding:1px 9px;border:1.5px solid var(--ink);border-radius:99px;color:var(--ink);font-size:.82rem;font-weight:700;white-space:nowrap}
.advice{display:grid;grid-template-columns:1fr 1.25fr auto;gap:18px 36px;margin:18px 0 0}
dt{font-weight:700}
dd{margin:2px 0 0}
.command{display:inline-block;margin-top:4px;padding:5px 11px;background:var(--ink);color:var(--page);border-radius:5px;user-select:all}
.doubt{margin:16px 0 0;max-width:80ch}
.examples,.terms{margin:14px 0 0;color:var(--grey);font-size:.88rem}
.terms{margin-top:6px}
.not-tested{margin:18px 0 0}
.not-tested>div{display:grid;grid-template-columns:270px 1fr;gap:4px 36px;padding:13px 0;border-top:1px solid var(--line)}
summary{cursor:pointer;font-weight:600;text-decoration:underline;text-underline-offset:3px;text-decoration-thickness:1px;width:fit-content}
details ul{margin:8px 0 4px;padding-left:20px}
details li{margin:3px 0}
.rest{margin-top:14px}
.rest ul{columns:2;column-gap:40px;list-style:none;padding:0}
.rest li{break-inside:avoid;margin:0 0 14px;color:var(--grey)}
.rest li code{color:var(--ink)}
footer{padding-top:44px;padding-bottom:52px;color:var(--grey);font-size:.9rem}
@media (max-width:1180px){.finding header{display:grid;grid-template-columns:auto 1fr;column-gap:.5em}.number{position:static;width:auto}.finding h3:first-child,.route{grid-column:1/-1}}
@media (max-width:860px){.advice{grid-template-columns:1fr;gap:14px}.people .key{margin-left:0;flex-basis:100%}.rest ul{columns:1}}
${COLUMNS_STYLE}
@media (max-width:719px){main,footer{padding:0 18px}.top{padding-top:26px}.brand{margin-bottom:20px}.not-tested>div{grid-template-columns:1fr}.finding{padding:22px 0 28px}}
@media print{@page{margin:14mm}body{background:none;font-size:10.5pt}main,footer{max-width:none;padding:0}.skip{display:none}h1{font-size:26pt}section{padding-top:20pt}.finding,.not-tested>div{break-inside:avoid}.columns{overflow:visible}mark,.tag,.who,.name,.command{-webkit-print-color-adjust:exact;print-color-adjust:exact}details::details-content{content-visibility:visible;height:auto}summary{display:none}}
`;
