/*
 * Ready-made intros as small HTML pages. The engine puts one in a frame as large as the design and fills in {text},
 * {letters} (every letter in a span with its number in --i) and the words of a song or show. It also gives these CSS variables:
 * --w and --h (size of the design), --size (letters that fit), --accent, --deep (a darker accent), --color, --font, --weight and --sec (how long it is on).
 * The end of an animation counts back from --sec, so it follows the time that somebody chooses.
 */
const center = "display:flex;align-items:center;justify-content:center";
const LETTERS = `.t{font-size:var(--size);white-space:nowrap;line-height:1.1}
.t span{display:inline-block;white-space:pre;animation:pop .55s calc(var(--late,.35s) + var(--i)*.04s) cubic-bezier(.2,1.5,.4,1) backwards}
@keyframes pop{from{opacity:0;transform:translateY(80%) scale(.3) rotate(-12deg)}}`;

export const INTRO_ANIMATIONS = [
  { id: "rings", name: "GRK rings", hint: "The rings shoot out from the middle, and you fly through them", html: (rings) => `<style>
.a{position:absolute;inset:0;${center};animation:through .5s calc(var(--sec) - .5s) cubic-bezier(.6,0,.9,.4) forwards}
@keyframes through{to{transform:scale(5);opacity:0}}
svg{position:absolute;left:50%;top:50%;width:calc(var(--h)*.62);height:calc(var(--h)*.62);margin:calc(var(--h)*-.31);overflow:visible}
path{fill:none;stroke:var(--color);stroke-width:9;opacity:.4;animation:out .9s calc(var(--n)*.07s) cubic-bezier(.2,1.4,.4,1) backwards,beat 1.4s calc(1s + var(--n)*.12s) ease-in-out infinite alternate}
path:first-child{fill:var(--deep);stroke:none;opacity:1}
@keyframes out{from{transform:scale(0) rotate(-60deg);opacity:0}}
@keyframes beat{to{transform:scale(1.06)}}
.t{position:relative;--late:.35s}
${LETTERS}
</style>
<div class="a"><svg viewBox="-400 -400 800 800">${rings.slice(0, 6).map(([, d], i) => `<path d="${d}" style="--n:${i}"/>`).join("")}</svg><div class="t">{letters}</div></div>` },
  { id: "ball", name: "Bouncing ball", hint: "A ball drops, bursts open with the words, and shrinks to where the cover comes", html: () => `<style>
.a{position:absolute;inset:0;overflow:hidden;${center};animation:shut .5s calc(var(--sec) - .5s) cubic-bezier(.7,0,.9,.5) both}
@keyframes shut{from{clip-path:circle(75% at 50% 50%)}to{clip-path:circle(0 at 50% 50%)}}
.b{position:absolute;left:50%;top:50%;width:calc(var(--h)*.16);height:calc(var(--h)*.16);margin:calc(var(--h)*-.08);border-radius:50%;background:var(--deep);animation:drop .8s linear both,burst .45s .8s cubic-bezier(.7,0,.3,1) forwards}
@keyframes drop{0%{transform:translateY(calc(var(--h)*-.65));animation-timing-function:cubic-bezier(.5,0,.9,.6)}42%{transform:translateY(calc(var(--h)*.32)) scale(1.25,.72);animation-timing-function:cubic-bezier(.1,.5,.5,1)}78%{transform:translateY(calc(var(--h)*-.12));animation-timing-function:ease-in}100%{transform:none}}
@keyframes burst{to{transform:scale(calc(var(--wide)*15))}}
.t{position:relative;--late:1s}
${LETTERS}
</style>
<div class="a"><div class="b" style="--wide:var(--ratio)"></div><div class="t">{letters}</div></div>` },
  { id: "bands", name: "Colour bands", hint: "Slanted bands sweep over the picture, with the words between them", html: () => `<style>
.a{position:absolute;inset:0;overflow:hidden}
i{position:absolute;top:-10%;height:120%;left:-30%;width:160%;transform:translateX(-115%) skewX(-18deg);animation:in .55s calc(var(--n)*.09s) cubic-bezier(.3,0,.1,1) forwards,go .5s calc(var(--sec) - .85s + var(--m)*.09s) cubic-bezier(.7,0,.8,.4) forwards}
@keyframes in{to{transform:skewX(-18deg)}}
@keyframes go{to{transform:translateX(115%) skewX(-18deg)}}
.w{position:absolute;inset:0;${center};animation:leave .35s calc(var(--sec) - .95s) ease-in forwards}
@keyframes leave{to{transform:translateX(60%);opacity:0}}
.t{--late:.5s}
${LETTERS}
</style>
<div class="a"><i style="--n:0;--m:3;background:#ffffff"></i><i style="--n:1;--m:2;background:var(--accent)"></i><i style="--n:2;--m:1;background:#0a3a6b"></i><i style="--n:3;--m:0;background:var(--deep)"></i><div class="w"><div class="t">{letters}</div></div></div>` },
  { id: "echo", name: "Words that repeat", hint: "Rows of the same words roll by, one of them lights up", html: () => `<style>
.a{position:absolute;inset:0;overflow:hidden;${center};flex-direction:column;font-size:calc(var(--size)*.8);line-height:1.12;text-align:center;animation:leave .4s calc(var(--sec) - .4s) ease-in forwards}
@keyframes leave{to{transform:scale(1.35);opacity:0}}
p{margin:0;white-space:nowrap;flex:none;animation:row .7s calc(var(--n)*.06s) cubic-bezier(.2,.8,.2,1) backwards}
p:nth-child(odd){--from:-60%}p:nth-child(even){--from:60%}
@keyframes row{from{transform:translateX(var(--from));opacity:0}}
p:not(.on){color:transparent;-webkit-text-stroke:max(1.5px,.018em) var(--color);opacity:.45}
.on{color:var(--color);background:var(--deep);padding:0 .35em;border-radius:.2em;animation:hit .5s .55s cubic-bezier(.2,1.7,.4,1) backwards}
@keyframes hit{from{transform:scale(0) rotate(-8deg)}}
</style>
<div class="a">${[0, 1, 2, 3, 4, 5, 6].map((i) => `<p${i === 3 ? ' class="on"' : ""} style="--n:${Math.abs(i - 3)}">{text}</p>`).join("")}</div>` },
  { id: "bars", name: "Sound bars", hint: "Bars jump up like music until they fill the picture", html: () => `<style>
.a{position:absolute;inset:0;overflow:hidden;display:flex}
i{flex:1;margin-right:-1px;background:var(--deep);transform-origin:bottom;animation:up 1s calc(var(--r)*.18s) cubic-bezier(.3,0,.2,1) both,down .45s calc(var(--sec) - .65s + var(--r)*.18s) cubic-bezier(.7,0,.8,.3) forwards}
i:nth-child(3n){background:#1d5fa8}i:nth-child(3n+1){background:#0a3a6b}
@keyframes up{0%{transform:scaleY(0)}30%{transform:scaleY(calc(.25 + var(--r)*.45))}50%{transform:scaleY(calc(.1 + var(--r)*.2))}100%{transform:scaleY(1)}}
@keyframes down{to{transform:scaleY(0)}}
.w{position:absolute;inset:0;${center};animation:leave .3s calc(var(--sec) - .75s) ease-in forwards}
@keyframes leave{to{transform:translateY(40%);opacity:0}}
.t{--late:.75s}
${LETTERS}
</style>
<div class="a">${Array.from({ length: 24 }, (_, i) => `<i style="--r:${(((i * 7 + 3) % 11) / 10).toFixed(1)}"></i>`).join("")}<div class="w"><div class="t">{letters}</div></div></div>` },
  { id: "sticker", name: "Sticker", hint: "A label slams on the picture and swings, the rest stays visible", html: () => `<style>
.a{position:absolute;inset:0;${center};animation:off .4s calc(var(--sec) - .4s) cubic-bezier(.6,-.4,.9,.5) forwards}
@keyframes off{to{transform:translateY(calc(var(--h)*-1)) rotate(14deg)}}
.s{font-size:calc(var(--size)*.8);line-height:1.15;white-space:nowrap;padding:.22em .5em;border-radius:.24em;background:var(--deep);box-shadow:0 .1em .5em rgba(0,0,0,.35);animation:slam .45s cubic-bezier(.3,0,.3,1.4) backwards,swing 1.1s .45s ease-in-out infinite alternate;transform:rotate(-4deg)}
@keyframes slam{from{transform:scale(4) rotate(20deg);opacity:0}}
@keyframes swing{from{transform:rotate(-4deg)}to{transform:rotate(3deg)}}
</style>
<div class="a"><div class="s">{text}</div></div>` },
];
export const introHtml = (id) => INTRO_ANIMATIONS.find((x) => x.id === id).html(window.ClaraNowPlaying.RINGS);
