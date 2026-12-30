import fs from "fs";
import path from "path";
import { INTRO_ANIMATIONS, introHtml } from "@/lib/introAnimations";
import { listParts, loosen, placeAt, showPatch, together } from "@/lib/nowPlayingEdit";
import { partsOf } from "@/lib/nowPlayingParts";
import { bundleFlow, bundleName, movedElements, placeFor } from "@/lib/nowNext";
import { ENGINE_VERSION, GUIDE_PRESETS, comingShows, NEXT_PRESETS, PRESETS, presenterStart, previewShow, sampleShow } from "@/lib/nowPlaying";
import { awayFrom, chosenName, showsIn, toggleShow, toggleTime } from "@/lib/showChoice";

const file = path.resolve(__dirname, "../../public/engine/now-playing.js");
// eslint-disable-next-line no-new-func
new Function(fs.readFileSync(file, "utf8"))();
const engine = window.ClaraNowPlaying;

test("the editor, the vMix page and the engine name the same version", () => {
  const server = fs.readFileSync(path.resolve(__dirname, "../../../backend/server.py"), "utf8");
  expect(engine.VERSION).toBe(ENGINE_VERSION);
  expect(server).toContain(`/engine/now-playing.js?v=${engine.VERSION}"`);
});

test("the rings move like on grk.fm", () => {
  const s = engine.settings({});
  expect([s.pulse, s.speed, s.delay, s.ringCount]).toEqual([4, 5.5, 0.45, 10]);
  // HeroBackdrop.jsx of the GRK site
  const grk = (t, i) => (1 - Math.cos(((t - i * 0.45) / 5.5) * Math.PI * 2)) / 2;
  [0, 1.3, 9.9].forEach((t) => [0, 4, 9].forEach((i) => expect(engine.pulseAt(t, i, s)).toBeCloseTo(grk(t, i), 10)));
});

test("presets only use settings that exist, within their limits", () => {
  PRESETS.forEach(({ style }) => {
    const s = engine.settings(style);
    Object.entries(style).forEach(([k, v]) => { if (typeof v === "object") expect(s[k]).toMatchObject(v); else expect([k, s[k]]).toEqual([k, v]); });
  });
});

test("odd settings fall back", () => {
  const s = engine.settings({ coverSize: "x", ringCount: 99, pulse: -5, shape: 3, title: "no", speed: 0 });
  expect([s.coverSize, s.ringCount, s.pulse, s.shape, s.title.size, s.speed]).toEqual([50, 10, 0, "rings", 72, 0.5]);
});

test("a song comes from the source and fields of the design", () => {
  const values = { "a:title": "T", "a:artist": "A", "a:artwork": "C", "b:track": "X" };
  expect(engine.songOf({ source_id: "a" }, values)).toEqual({ title: "T", artist: "A", artwork: "C" });
  expect(engine.songOf({ source_id: "b", fields: { title: "track" } }, values).title).toBe("X");
});

test("the ball shrinks to nothing and shoots out past its size when the cover changes", () => {
  const at = Array.from({ length: 201 }, (_, i) => engine.bounce(i / 200));
  expect([at[0], at[200]]).toEqual([1, 1]);
  expect(Math.min(...at)).toBeLessThan(0.02);
  expect(Math.max(...at.slice(100))).toBeGreaterThan(1.08);
  at.slice(1).forEach((v, i) => expect(Math.abs(v - at[i])).toBeLessThan(0.12)); // no jump, also not at the end
  expect(engine.settings({}).transition).toBe("bounce");
});

test("the presenter comes on when the song has had its time, and leaves with the show", () => {
  const onAir = { presenter: "P", show: "S", startAt: 0, endAt: 7200000 };
  const phase = (style, state) => engine.phaseOf(engine.settings(style), { hasSong: true, songFor: 5, onAir, now: 3600, ...state });
  expect(phase({}, { songFor: 999 })).toBe("song");
  const both = { content: "both", songSec: 20 };
  expect(phase(both)).toBe("song");
  expect(phase(both, { songFor: 20 })).toBe("presenter");
  expect(phase(both, { hasSong: false })).toBe("presenter");
  expect(phase(both, { songFor: 99, onAir: null })).toBe("song");
  expect(phase(both, { songFor: 99, now: 7300 })).toBe("song"); // the show is over
  const nobody = { ...onAir, presenter: "" };
  expect(phase(both, { songFor: 99, onAir: nobody })).toBe("presenter");
  expect(phase({ ...both, noPresenter: "song" }, { songFor: 99, onAir: nobody })).toBe("song");
  expect(phase({ content: "presenter" })).toBe("presenter");
  expect(phase({ content: "presenter" }, { onAir: nobody })).toBe("none");
});

test("the bar and its times follow the show", () => {
  const show = { start: "23:30", end: "01:00", startAt: 0, endAt: 5400000 };
  expect([-5, 0, 2700, 5400, 9999].map((t) => engine.progressAt(t, show))).toEqual([0, 0, 0.5, 1, 1]);
  expect(engine.progressAt(5, { startAt: 0, endAt: 0 })).toBe(0);
  expect([engine.clockAt(60, show), engine.clockAt(1860, show)]).toEqual(["23:31", "00:01"]);
  expect([engine.span(3909), engine.span(309), engine.span(-4)]).toEqual(["1:05:09", "5:09", "0:00"]);
});

test("who is live comes from the second source, only when the design shows it", () => {
  const values = { "a:title": "T", "s:presenter": "P", "s:show": "S", "s:photo": "https://x.test/1.png", "s:start": "16:00", "s:end": "18:00", "s:start_at": "2026-12-24T16:00:00+01:00", "s:end_at": "2026-12-24T18:00:00+01:00" };
  expect(engine.songOf({ source_id: "a", show_source_id: "s", style: {} }, values).onAir).toBeUndefined();
  const { onAir } = engine.songOf({ source_id: "a", show_source_id: "s", style: { content: "both" } }, values);
  expect(onAir).toMatchObject({ presenter: "P", show: "S", photos: ["https://x.test/1.png"], start: "16:00" });
  expect(onAir.endAt - onAir.startAt).toBe(7200000);
});

test("a design that gets a presenter keeps its places and stays within the limits", () => {
  PRESETS.forEach(({ style, height }) => {
    const start = presenterStart(engine.settings(style), height), s = engine.settings({ ...style, ...start });
    Object.entries(start).forEach(([k, v]) => { if (typeof v !== "object") expect([k, s[k]]).toEqual([k, v]); });
    expect(s.barY).toBeLessThanOrEqual(97);
  });
});

test("the next presenter gets the first place when nobody is live", () => {
  const now = { presenter: "A", show: "X" }, next = { presenter: "", show: "Y" };
  expect(engine.placesOf({ ...now, next })).toEqual([now, next]);
  expect(engine.placesOf({ presenter: "", show: "", next })).toEqual([{ ...next, later: true }, null]);
  expect(engine.placesOf({ ...now, next: { presenter: "", show: "" } })).toEqual([now, null]);
  expect(engine.placesOf(null)).toEqual([null, null]);
  const values = { "s:show": "X", "s:next_show": "Y", "s:next_photo": "p" };
  expect(engine.songOf({ show_source_id: "s", style: { content: "next" } }, values).onAir).toMatchObject({ show: "X", next: { show: "Y", photos: ["p"] } });
  expect(engine.songOf({ show_source_id: "s", style: { content: "presenter" } }, values).onAir.next).toBeUndefined();
  expect(engine.phaseOf(engine.settings({ content: "next" }), { onAir: { show: "X", endAt: 0 }, now: 1 })).toBe("presenter");
});

test("the times have the day when a show is only tomorrow", () => {
  const at = (iso) => Date.parse(iso) / 1000, show = { start: "08:00", end: "09:00", startAt: Date.parse("2026-12-29T08:00:00+01:00") };
  expect(engine.timesOf(show, at("2026-12-28T22:30:00+01:00"))).toBe("Dinsdag 08:00 - 09:00");
  expect(engine.timesOf(show, at("2026-12-29T00:10:00+01:00"))).toBe("08:00 - 09:00");
  const night = { start: "00:00", end: "02:00", startAt: Date.parse("2026-12-29T00:00:00+01:00") };
  expect(engine.timesOf(night, at("2026-12-28T22:30:00+01:00"))).toBe("00:00 - 02:00");
});

test("another template moves along in the overlay, unless somebody moved it", () => {
  const [full, , bar] = NEXT_PRESETS, el = (box) => ({ type: "now_playing", props: { designId: "d" }, ...box });
  expect(movedElements([el(placeFor(full))], "d", full, bar)).toEqual([el(placeFor(bar))]);
  expect(movedElements([el(placeFor(bar))], "other", bar, full)).toBeNull();
  expect(movedElements([el({ x: 5, y: 5, w: 100, h: 100 })], "d", full, bar)).toBeNull();
  NEXT_PRESETS.forEach((p) => { const b = placeFor(p); expect(b.x >= 0 && b.y >= 0 && b.x + b.w <= 1920 && b.y + b.h <= 1080).toBe(true); });
});

test("a preview fills in who is missing", () => {
  const next = { style: { content: "next" } }, live = { presenter: "A", show: "X", next: { show: "Y" } };
  expect(previewShow(next, live)).toBe(live);
  expect(previewShow(next, { ...live, next: { show: "" } })).toMatchObject({ presenter: "A", next: sampleShow().next });
  expect(previewShow(next, null).presenter).toBe(sampleShow().presenter);
});

test("the programme goes in pages, a day never shares one", () => {
  const show = (day, start, end) => ({ day, show: start, startAt: Date.parse(`${day}T${start}:00Z`), endAt: Date.parse(`${day}T${end}:00Z`) });
  const shows = [show("2026-12-28", "08:00", "09:00"), show("2026-12-28", "10:00", "12:00"), show("2026-12-28", "12:00", "14:00"), show("2026-12-29", "09:00", "10:00"), show("2026-12-31", "09:00", "10:00")];
  const at = (iso) => Date.parse(iso) / 1000, noon = at("2026-12-28T11:00:00Z");
  const pages = (style, t = noon) => engine.pagesOf(engine.settings({ content: "schedule", ...style }), { today: "2026-12-28", shows }, t).map((p) => [p.days.length > 1 ? "all" : p.days[0].slice(8), p.shows.length]);
  expect(pages({})).toEqual([["28", 2]]); // the first is over
  expect(pages({ gPast: true, gRows: 2 })).toEqual([["28", 2], ["28", 1]]);
  expect(pages({}, at("2026-12-28T20:00:00Z"))).toEqual([["29", 1]]); // nothing left today
  expect(pages({ gSpan: "tomorrow" })).toEqual([["29", 1]]);
  expect(pages({ gSpan: "week" })).toEqual([["28", 2], ["29", 1], ["31", 1]]);
  expect(pages({ gSpan: "week", gLook: "week" })).toEqual([["all", 4]]);
  expect(engine.pagesOf(engine.settings({}), null, noon)).toEqual([]);
  const words = (day) => Object.values(engine.dayWords(day));
  expect([words("2026-12-31"), words("2027-01-01"), words("2027-01-02")]).toEqual([["Donderdag", "31 december"], ["Vrijdag", "1 januari"], ["Zaterdag", "2 januari"]]);
});

test("the templates for the programme have something to show", () => {
  GUIDE_PRESETS.forEach((p) => {
    const { onAir } = engine.songOf({ ...p, show_source_id: "s" }, { "s:programme": previewShow(p).guide }), guide = JSON.parse(onAir.guide);
    expect(engine.pagesOf(engine.settings(p.style), guide, Date.now() / 1000).length).toBeGreaterThan(0);
    const b = placeFor(p); expect(b.y >= 0 && b.y + b.h <= 1080).toBe(true);
  });
});

test("a text of your own fills in its words, and hides when none is known", () => {
  expect(engine.fillIn("Straks: {next show}", { "next show": "X" })).toBe("Straks: X");
  expect(engine.fillIn("Straks: {next show}", { "next show": "" })).toBe("");
  expect(engine.fillIn("{show} {odd}", { show: "" })).toBe("");
  expect(engine.fillIn("Welkom {odd}", {})).toBe("Welkom {odd}");
});

test("the words in an intro never become HTML", () => {
  const page = engine.introPage("<b>{text}</b><i>{letters}</i>{title}", "<img src=x>", { title: "</style><script>" }, { accent: "red;}</style><script>" });
  expect(page).not.toMatch(/<img|<script/);
  INTRO_ANIMATIONS.forEach((x) => expect(engine.introPage(introHtml(x.id), "Nu op GRK", {}, {})).toMatch(x.id === "echo" || x.id === "sticker" ? /Nu op GRK/ : /--i:8/));
});

test("a line that moves gets a place of its own, and the others stay where they are", () => {
  const p = PRESETS.find((x) => x.id === "presenter"), s = engine.settings(p.style);
  const measured = [["pLabel", 380, 40], ["pName", 428, 122], ["pShow", 558, 70]].map(([key, y, h]) => ({ key, x: 979, y, w: 826, h, turn: 0, size: 0 }));
  const first = loosen(p, s, "pName", measured), now = { ...s, ...first };
  measured.forEach((m) => { const { item } = partsOf(p, now, "presenter").find((x) => x.keys[0] === m.key); expect(Math.abs(item.y + item.h / 2 - m.y - m.h / 2)).toBeLessThan(0.2); expect(item.x).toBeCloseTo(m.x, 0); });
  expect(first.pTime).toMatchObject({ free: true });
  const moved = placeAt(p, now, "presenter", "pName", { x: 100, y: 100, w: 826, h: 122 }, { scale: 1.5 });
  expect(Object.keys(moved)).toEqual(["pName"]);
  expect(moved.pName).toMatchObject({ x: 5.21, size: 150 });
  expect(loosen(p, now, "pName", measured)).toEqual({});
  expect(together(p, now, "pName").pShow.free).toBe(false);
});

test("parts can be added and hidden, and odd ones are left out", () => {
  const p = PRESETS.find((x) => x.id === "rings-text");
  const s = engine.settings({ ...p.style, extras: [null, { type: "text" }, { id: "a", type: "text", size: 9999, x: "?" }] });
  expect(s.extras).toHaveLength(1);
  expect(s.extras[0]).toMatchObject({ size: 600, x: 10, on: "always" });
  expect(showPatch(s, "x:a", false).extras[0].hidden).toBe(true);
  expect(listParts({ ...s, ...showPatch(s, "title", false) }, "song").find((x) => x.key === "title").shown).toBe(false);
});

describe("the shows that somebody chooses", () => {
  const show = (day, start, end, name, presenter = "") => ({ day, show: name, presenter, start, end, start_at: `${day}T${start}:00Z`, startAt: Date.parse(`${day}T${start}:00Z`), endAt: Date.parse(`${day}T${end}:00Z`) });
  const shows = [show("2026-12-28", "08:00", "09:00", "News"), show("2026-12-28", "18:00", "19:00", "News"), show("2026-12-29", "08:00", "09:00", "News"), show("2026-12-31", "20:00", "22:00", "Party", "Ann"), show("2027-01-04", "20:00", "22:00", "Late")];
  const guide = { today: "2026-12-28", shows }, noon = Date.parse("2026-12-28T12:00:00Z") / 1000;
  const pages = (style) => engine.pagesOf(engine.settings({ content: "schedule", ...style }), guide, noon).map((p) => [p.days.map((d) => d.slice(8)).join(), ...p.shows.map((x) => `${x.show} ${x.day.slice(8)} ${x.start}`)]);

  test("only they are on it", () => {
    expect(pages({ gSpan: "week", gShows: ["Party"] })).toEqual([["31", "Party 31 20:00"]]);
    expect(pages({ gShows: ["Party"] })).toEqual([["31", "Party 31 20:00"]]); // the first day that has one
    expect(pages({ gSpan: "week", gShows: ["News@1 18:00"] })).toEqual([["28", "News 28 18:00"]]);
    expect(pages({ gShows: ["Gone"] })).toEqual([]);
    expect(engine.settings({ gShows: "x" }).gShows).toEqual([]);
  });
  test("together, each show comes once, at its next time", () => {
    expect(pages({ gSpan: "mixed", gPast: true })).toEqual([["", "News 28 18:00", "Party 31 20:00"]]);
    expect(pages({ gSpan: "mixed", gRows: 1, gShows: ["Party", "News@2 08:00"] })).toEqual([["", "News 29 08:00"], ["", "Party 31 20:00"]]);
    expect(pages({ gSpan: "mixed", gLook: "week" })[0][0]).toBe("28,29,30,31,01,02,03");
  });
  test("ticking a show and its times", () => {
    const list = showsIn(engine, JSON.stringify(guide)), news = list.find((s) => s.name === "News");
    expect(list.map((s) => s.name)).toEqual(["Late", "News", "Party"]);
    expect(news.times.map((t) => t.label)).toEqual(["Mon 08:00", "Mon 18:00", "Tue 08:00"]);
    expect(toggleShow([], news)).toEqual(["News"]);
    const two = toggleTime(["News", "Party"], news, news.times[0]);
    expect(two).toEqual(["Party", "News@1 18:00", "News@2 08:00"]);
    expect(toggleTime(two, news, news.times[0])).toEqual(["Party", "News"]);
    expect(toggleShow(two, news)).toEqual(["Party"]);
    expect(awayFrom(["News", "Old", "News@5 08:00"], list)).toEqual(["Old", "News@5 08:00"]);
    expect(showsIn(engine, "")).toEqual([]);
  });
});

test("a preview has what is on now, and never the next show by itself", () => {
  const station = { presenter: "", show: "the feelgood station", start: "22:00", end: "08:00", next: { presenter: "B", show: "First" } };
  ["presenter", "both", "next"].forEach((content) => expect(previewShow({ style: { content } }, station)).toBe(station));
  expect(engine.isStation(station)).toBe(true);
  expect(engine.isStation({ ...station, presenter: "A" })).toBe(false);
  expect(engine.phaseOf(engine.settings({ content: "presenter", noPresenter: "show" }), { onAir: station, now: 1 })).toBe("presenter");
  const after = (style, songFor) => engine.phaseOf(engine.settings({ content: "both", ...style }), { onAir: station, now: 1, hasSong: true, songFor });
  expect([after({}, 5), after({}, 999), after({ noPresenter: "song" }, 999)]).toEqual(["song", "presenter", "song"]);
  // Only when somebody asks for it
  const now = Date.now(), at = (h) => new Date(now + h * 36e5).toISOString();
  const coming = comingShows(JSON.stringify({ shows: [["Over", "A", -3], ["Nobody", "", 1], ["Later", "C", 5], ["First", "B", 2]].map(([show, presenter, h]) => ({ show, presenter, start_at: at(h), end_at: at(h + 1) })) }));
  expect(coming.map((x) => x.show)).toEqual(["First", "Later"]);
  const tried = previewShow({ style: { content: "presenter" } }, station, coming[0]);
  expect(tried).toMatchObject({ show: "First", presenter: "B" });
  expect(tried.startAt < now && now < tried.endAt).toBe(true);
});

test("a design of one show has that show, on now or at its next time", () => {
  const now = Date.now(), at = (h) => new Date(now + h * 36e5).toISOString(), today = at(0).slice(0, 10), day = (n) => at(24 * n).slice(0, 10);
  const row = (show, presenter, h, d) => ({ show, presenter, photos: presenter ? ["p.png"] : [], day: d, start: "10:00", end: "12:00", start_at: at(h), end_at: at(h + 2) });
  const programme = JSON.stringify({ today, logo: "logo.png", shows: [row("Morning", "A", -1, today), row("Morning", "A", 23, day(1)), row("Week", "B", 168, day(7)), row("Soon", "B", 24, day(1)), row("Night", "", 48, day(2)), row("Over", "C", -5, today)] });
  const of = (ofShow) => engine.songOf({ show_source_id: "s", style: { content: "presenter", ofShow } }, { "s:programme": programme, "s:presenter": "Other", "s:show": "Now" }).onAir;
  expect(of("")).toMatchObject({ presenter: "Other" });
  expect(of("Morning")).toMatchObject({ presenter: "A", later: false, when: "" });
  expect(of("Soon")).toMatchObject({ later: true, when: engine.dayWords(day(1)).name, photos: ["p.png"] });
  expect(engine.timesOf(of("Soon"), now / 1000)).toBe(`${engine.dayWords(day(1)).name} 10:00 - 12:00`);
  expect(of("Night").photos).toEqual(["logo.png"]);
  expect(of("Week").when).toMatch(/dag \d+ \w+$/); // the same day of next week needs a date
  expect([of("Over"), of("Gone")]).toEqual([null, null]);
  const s = engine.settings({ content: "presenter", ofShow: "Night" });
  expect(engine.phaseOf(s, { onAir: of("Night"), now: now / 1000 })).toBe("presenter");
  expect(engine.phaseOf(s, { onAir: null, now: now / 1000 })).toBe("none");
  // The preview never has somebody else.
  expect(previewShow({ style: s }, null)).toBe(null);
  expect(chosenName("Morning@1 10:00")).toBe("Morning, Mon 10:00");
});

test("a show with several hours or presenters is there every time", () => {
  const at = (h) => Date.parse("2026-12-31T19:00:00Z") + h * 36e5, iso = (h) => new Date(at(h + 1)).toISOString().replace("Z", "+01:00");
  const row = (h, start, presenter, name = "Countdown") => ({ show: name, presenter, day: h > 3 ? "2027-01-01" : "2026-12-31", start, end: "", start_at: iso(h), end_at: iso(h + 1), startAt: at(h), endAt: at(h + 1) });
  const shows = [row(-2, "18:00", "M", "News"), row(0, "20:00", "H"), row(1, "21:00", "J"), row(4, "00:00", ""), row(5, "01:00", ""), row(15, "11:00", "M", "News")];
  const list = showsIn(engine, JSON.stringify({ shows })), [h, j, nobody] = list;
  expect(list.map((s) => [s.name, s.who, s.times.length, s.split])).toEqual([["Countdown", "H", 1, true], ["Countdown", "J", 1, true], ["Countdown", "", 2, true], ["News", "M", 2, false]]);
  expect(toggleShow([], h, true)).toEqual([h.times[0].key]);
  expect(toggleShow([], nobody, true)).toHaveLength(2); // an overlay for each hour
  expect(toggleShow(["Countdown"], h)).toEqual([j, nobody].flatMap((s) => s.times.map((t) => t.key)));
  // With an overlay for each choice, a show and one time of it can both be on.
  const news = list[3], one = toggleTime(["News"], news, news.times[0], true);
  expect(one).toEqual(["News", news.times[0].key]);
  expect(toggleShow(one, news, true)).toEqual([news.times[0].key]);
  const on = (style) => engine.pagesOf(engine.settings({ content: "schedule", gSpan: "mixed", gRows: 9, ...style }), { today: "2026-12-31", shows }, at(-3) / 1000)[0].shows.map((x) => `${x.show} ${x.start}`);
  expect(on({})).toEqual(["News 18:00", "Countdown 20:00", "Countdown 21:00", "Countdown 00:00", "Countdown 01:00"]);
  expect(on({ gShows: news.times.map((t) => t.key) })).toEqual(["News 18:00", "News 11:00"]);
});

test("a bundle becomes one flow, with when it comes on screen", () => {
  expect(bundleName(["The Final Countdown, Thu 20:00", "The Final Countdown, Fri 00:00"])).toBe("The Final Countdown");
  expect(bundleName(["A", "B"])).toBe("Bundle of 2 overlays");
  const items = [{ id: "a", seconds: 10 }, { id: "b", seconds: 8, toEnd: true }], during = { sourceId: "s", shows: ["X"] };
  expect(bundleFlow({ items, trigger: { id: "1", type: "times", times: ["20:00", "2"] } })).toMatchObject({ pancarte_ids: ["a", "b"], durations: [10, 8], playouts: [false, true], triggers: [{ times: ["20:00"] }], rounds: 1, after: "stop" });
  expect(bundleFlow({ items, trigger: { id: "1", type: "always" }, during })).toMatchObject({ durations: [10, 8], rounds: 100, after: "loop", during });
  expect(bundleFlow({ items: items.slice(0, 1), trigger: { id: "1", type: "always" }, during })).toMatchObject({ durations: [86400], rounds: 1, after: "loop" });
  expect(bundleFlow({ items, trigger: null })).toMatchObject({ triggers: [], after: "stop" });
});
