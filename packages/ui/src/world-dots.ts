/**
 * The dotted world behind the map pattern: 2,475 dots on 64 rows, ported from the
 * secretcity ops app's world map.
 *
 * Stored packed, in tenths of a unit, one row per `|`: `y:x:steps`. `x` is the row's first dot;
 * each step is the distance to the next dot, one character of `ALPHABET` for 30 to 91 tenths (the
 * usual spacing) or `(n)` for a wider gap. `worldDots` unpacks it.
 */
const range = (first: string, length: number) =>
  Array.from({ length }, (_, index) => String.fromCodePoint(first.charCodeAt(0) + index)).join("");
/** The step characters: the ten digits, then a to z, then A to Z. */
const ALPHABET: string = range("0", 10) + range("a", 26) + range("A", 26);
const SHORTEST_STEP = 30;

const PACKED = [
  "2401:1893:e|2368:1855:d|2334:1863:c(1795)|2299:1831:ba|2264:1842:a(3144)9|2227:1854:9(28",
  "84)(350)|2190:1791:898(2905)(344)8|2152:1808:788(3304)|2113:1789:77777(2807)777(369)|207",
  "4:1773:76766(2511)(328)6676|2034:1796:666666(1076)666(1292)66(179)666666|1994:1785:65656",
  "56(1027)65656(1240)565656565565656|1953:1777:65555555(1016)55555(1261)555565555555555|19",
  "12:1772:55455455(1005)545545(1214)4554554554554554|1870:1770:445445454(962)44544544(138)",
  "4(1030)544544544544545|1828:1770:44444444544(885)44444444(171)4(1021)444454444444444|178",
  "6:1773:443444434444(844)44443444(202)4(1082)344443444344|1743:1745:4344343434344(805)434",
  "34344343(135)3(1141)4343443434(503)|1700:53:(1634)433433434334334(800)433434334334(133)4",
  "(1167)43343(100)|1657:1633:33343333433333433(797)333334333343(166)(1195)A3(133)|1613:161",
  "5:333333333333333333(827)33333333333(1454)|1570:1600:3233333333333323333(790)33333333233",
  "3(1251)(428)|1526:1588:23333233333233332333(788)23333323333(1083)32(427)333(197)|1482:15",
  "46:233323332333233323332(786)33233323332(1048)(524)333z3|1438:1572:3233323323323332332(7",
  "85)3233323323323(1014)(163)(196)(99)2332(164)|1394:1569:2332332332332332(850)32332332332",
  "3323(947)3(98)323z(196)|1350:1568:3233323323323(980)323323323323323(882)3(130)332A23|130",
  "6:1603:332332332333(980)3233323323323323(817)33(163)32|1262:1609:23332332333(720)(196)33",
  "233233323332332333(752)(99)(196)3|1218:1617:33233323(755)2333323333233323333233332333(49",
  "2)(688)|1175:1562:333A3323(757)32333333332333333323333333323(428)(329)(98)(198)|1131:147",
  "7:(198)A(825)333333333333333333333333333(99)(429)3(396)3|1088:1461:3(1060)34333333433333",
  "33433333343333(497)3(365)333|1044:1380:3433(1033)3343334334334334333433433(100)343(366)4",
  "3(300)3343(200)|1001:1268:34343(1139)433434343434343434343434B34343(302)3434(201)34343(2",
  "35)|958:449:(775)434(135)(236)4(843)34434443443443444344344(101)434443(270)43444(134)444",
  "34B|916:1216:444(306)(950)4444444444444444444444C44344444(204)4444444(102)44443444|874:1",
  "210:454(1267)445444544454445444544(103)4454445(171)444544454445444544454C|832:1207:4545(",
  "1244)54545454554545455454D545545(103)54554545454554545455454545|791:1135:555555(244)(104",
  "8)4555555555554555555555545E5555555455555555554555555555|750:1171:556555655F5(1095)55565",
  "565565565556556556555655655655565565565556556556|709:1137:66566656665665(1037)656665665(",
  "108)(214)6656656665666566656665665666566656|669:1105:6667666766667666(1051)66667(398)667",
  "666676667666676667666676666766(181)6|630:1110:7677767776777677(1029)(110)776(331)7767776",
  "77767776777677767776777677(110)(147)|591:1117:78778778778778778(933)787(224)JI87787787(1",
  "12)7877877877877877877877(150)|553:1125:88888888888888888(912)888(228)K(114)8888888K8888",
  "8888888888888788888K8(190)|515:1136:899989989998998999(851)9989(116)(116)99(232)9(116)89",
  "998998999899899989989998(155)9|479:1148:9a9a9a9a9a9a9a9a9a9a(869)a9aN9a9a(158)9a(118)a9a",
  "9a9a9a9a9aa9a9a9a9a9a9a9(119)|443:1201:babaababaababaabab(161)(687)baababaababaPabaababa",
  "ababaabababaababaababaaP|407:1176:bbcbcbbcbcbbcbcbbRRb(704)cbcbbcbcbbcbcbbcbcbbcbcbbcbcb",
  "bcbcbbcbcbbcbcb|373:1192:cdcdcdcdcdcdcdcdcdcdd(680)cdcddcdcdcdcdcdcdcdcdcdcdcddcdcdcdcdc",
  "dcdcd|340:1209:deeeedeeeedeWdeeeed(613)WVeeeedeeeedeeedeeeedeeeedeeedeeeedeeedee(175)|30",
  "7:820:(407)fffgffffgff(136)fffg(723)(181)(136)ffffgffffgfffgffffgffffgfffgff(271)f|276:9",
  "18:g(235)hghhhhhghh(234)hhh(703)(234)(94)ghhhhhhghhhhhhghhhhhghhhhhhgh(281)h|246:924:ij(",
  "146)jjjijjjijj(243)j(98)(828)ji(195)jjijjjijjjijjjijjijjjijjjijj|217:928:lllllklllllllll",
  "(254)(306)l(560)ll(101)llllllllllklllllllllllklllllllllll|190:1036:ononononononn(107)o(1",
  "07)n(214)o(267)(321)ononononononnononononononononononon|164:813:r(113)qrqrqrrqrqrqrqr(17",
  "0)(226)qr(226)r(339)qrr(169)rqrqrrqrqrqrqrqrrqrqrqrqrq|139:857:(181)uuuvuuvu(120)(121)uu",
  "(181)(181)uuv(542)uuvu(181)uuuvuuuvuuuvuuuvuuuvuu|116:1094:zzz(129)z(130)z(129)(130)zz(1",
  "94)zzyz(519)z(453)zzzzyzzzzyzzzz|95:1506:EF(141)(141)F(282)EFE(847)(282)FEFFEFE(141)F|75",
  ":1547:(707)FFEF(849)(354)FF|58:1710:(416)EDDEDD(902)(347)D|42:1798:DCC(136)CCCCCC(409)",
].join("");

/** One dot of the world, in the drawing's units: x east, y south. */
export interface WorldDot {
  readonly x: number;
  readonly y: number;
}

/** Unpacks a packed world (see the file comment) into its dots. */
export function unpackWorld(packed: string): WorldDot[] {
  const dots: WorldDot[] = [];
  for (const row of packed.split("|")) {
    const [yText = "0", xText = "0", steps = ""] = row.split(":");
    const y = Number(yText);
    let x = Number(xText);
    dots.push({ x: x / 10, y: y / 10 });
    for (const match of steps.matchAll(/\((\d+)\)|(\w)/g)) {
      const [, wide, short] = match;
      x += wide === undefined ? ALPHABET.indexOf(short ?? "0") + SHORTEST_STEP : Number(wide);
      dots.push({ x: x / 10, y: y / 10 });
    }
  }
  return dots;
}

/** The 2,475 dots of the world map. */
export const WORLD_DOTS: readonly WorldDot[] = unpackWorld(PACKED);

/** The rows of the world, south first: each row's height on the drawing and its dots, west to east. */
export function worldRows(): { readonly y: number; readonly xs: readonly number[] }[] {
  const rows = new Map<number, number[]>();
  for (const { x, y } of WORLD_DOTS) {
    const row = rows.get(y) ?? [];
    row.push(x);
    rows.set(y, row);
  }
  return [...rows]
    .map(([y, xs]) => ({ y, xs: xs.toSorted((a, b) => a - b) }))
    .toSorted((a, b) => b.y - a.y);
}

type Span = readonly [number, number];

/**
 * A row's land, as spans: its dots joined where they stand a usual step apart (a single missing
 * dot is still land; a wider gap is sea), each span reaching half a step past its end dots.
 */
function landSpans(xs: readonly number[]): Span[] {
  const usual = Math.min(8, ...xs.slice(1).map((x, index) => x - (xs[index] ?? x)));
  const spans: [number, number][] = [];
  for (const x of xs) {
    const last = spans.at(-1);
    if (last !== undefined && x - (last[1] - usual / 2) <= usual * 2.5) last[1] = x + usual / 2;
    else spans.push([x - usual / 2, x + usual / 2]);
  }
  return spans;
}

/** Where exactly one of two rows has land: the pieces of the line between them that are coast. */
function coastBetween(a: readonly Span[], b: readonly Span[]): Span[] {
  const edges = [...a, ...b].flatMap(([from, to]) => [from, to]).toSorted((x, y) => x - y);
  const inside = (spans: readonly Span[], x: number) =>
    spans.some(([from, to]) => x > from && x < to);
  const pieces: [number, number][] = [];
  for (let index = 0; index < edges.length - 1; index += 1) {
    const from = edges[index] ?? 0;
    const to = edges[index + 1] ?? from;
    if (to - from < 0.05) continue;
    const middle = (from + to) / 2;
    if (inside(a, middle) === inside(b, middle)) continue;
    const last = pieces.at(-1);
    if (last !== undefined && Math.abs(last[1] - from) < 0.05) last[1] = to;
    else pieces.push([from, to]);
  }
  return pieces;
}

const fixed = (value: number) => Number(value.toFixed(1));

/**
 * The outline of the dotted land: one path of thin strokes round every land mass, following the
 * dots' own grid, so the coast runs in small steps between the dots and the sea. Ported from the
 * ops app's world map (world-dots.ts, `worldOutlinePath`).
 */
export function worldOutlinePath(): string {
  const rows = worldRows();
  const bands = rows.map((row, index) => {
    const south = rows[index - 1];
    const north = rows[index + 1];
    const down = south === undefined ? (row.y - (north?.y ?? row.y)) / 2 : (south.y - row.y) / 2;
    const up =
      north === undefined ? ((rows[index - 1]?.y ?? row.y) - row.y) / 2 : (row.y - north.y) / 2;
    return { top: row.y - up, bottom: row.y + down, spans: landSpans(row.xs) };
  });
  const parts: string[] = [];
  bands.forEach((band, index) => {
    for (const [from, to] of band.spans) {
      parts.push(`M${fixed(from)} ${fixed(band.top)}V${fixed(band.bottom)}`);
      parts.push(`M${fixed(to)} ${fixed(band.top)}V${fixed(band.bottom)}`);
    }
    for (const [from, to] of coastBetween(band.spans, bands[index - 1]?.spans ?? [])) {
      parts.push(`M${fixed(from)} ${fixed(band.bottom)}H${fixed(to)}`);
    }
    if (index === bands.length - 1) {
      for (const [from, to] of band.spans) {
        parts.push(`M${fixed(from)} ${fixed(band.top)}H${fixed(to)}`);
      }
    }
  });
  return parts.join("");
}

/** The dots as one path of zero-length strokes, which round caps draw as dots. */
export const WORLD_DOTS_PATH: string = WORLD_DOTS.map(({ x, y }) => `M${x} ${y}h0`).join("");
