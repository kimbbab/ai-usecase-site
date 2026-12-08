// AX 뉴스 모음: 네이버 뉴스에서 모으고, Claude Haiku 5.5로 관련 없는 기사를 거르고 분류해 Supabase에 저장.
// 매일 아침 Vercel 예약 실행(vercel.json crons)이 /api/news-refresh 를 부릅니다.
// AI 소식 > 공식 발표: OpenAI·Google RSS, Anthropic 소식 페이지를 읽어 한국어로 정리.
// 필요한 환경변수: NAVER_CLIENT_ID, NAVER_CLIENT_SECRET (네이버 검색 API, 주소가 바뀌면 NAVER_NEWS_URL)
import Anthropic from "@anthropic-ai/sdk";

const URL_ = (process.env.SUPABASE_URL || "").replace(/\/$/, "");
const KEY = process.env.SUPABASE_KEY || "";
const client = process.env.ANTHROPIC_API_KEY ? new Anthropic() : null;
const QUERIES = ["AX 전환", "AI 전환 기업", "생성형 AI 도입 업무", "AI 에이전트 도입", "AI 업무 자동화", "출판 AI", "AI 교과서", "에듀테크 AI"];
export const CATS = ["기업 AX", "교육·출판", "정책·제도", "기술·도구"];
export const PORTALS = ["naver"];
const MIN_GAP_H = 6; // 같은 포털을 이 시간 안에 다시 모으지 않음(남용·비용 방지)
const DAYS = 3; // 최근 며칠 기사만

async function rest(path, opts = {}) {
  const r = await fetch(`${URL_}/rest/v1/${path}`, { ...opts, headers: { apikey: KEY, "content-type": "application/json", ...(opts.headers || {}) } });
  if (!r.ok) throw new Error(`supabase ${r.status}: ${(await r.text()).slice(0, 200)}`);
  const t = await r.text();
  return t ? JSON.parse(t) : null;
}

// 검색 결과의 <b> 강조와 HTML 문자(&quot; 등)를 걷어냄
export function clean(s = "") {
  return s.replace(/<[^>]+>/g, "")
    .replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">")
    .replace(/&nbsp;/g, " ").replace(/&#(\d+);/g, (m, n) => String.fromCharCode(+n)).replace(/&amp;/g, "&")
    .replace(/\s+/g, " ").trim();
}

// 기사 주소로 언론사 이름 찾기 (없으면 도메인)
const PRESS = {
  "chosun.com": "조선일보", "joongang.co.kr": "중앙일보", "donga.com": "동아일보", "hani.co.kr": "한겨레", "khan.co.kr": "경향신문",
  "hankookilbo.com": "한국일보", "kmib.co.kr": "국민일보", "seoul.co.kr": "서울신문", "segye.com": "세계일보", "munhwa.com": "문화일보",
  "mk.co.kr": "매일경제", "hankyung.com": "한국경제", "sedaily.com": "서울경제", "edaily.co.kr": "이데일리", "mt.co.kr": "머니투데이",
  "fnnews.com": "파이낸셜뉴스", "heraldcorp.com": "헤럴드경제", "asiae.co.kr": "아시아경제", "ajunews.com": "아주경제", "newsis.com": "뉴시스",
  "yna.co.kr": "연합뉴스", "news1.kr": "뉴스1", "etnews.com": "전자신문", "zdnet.co.kr": "지디넷코리아", "ddaily.co.kr": "디지털데일리",
  "dt.co.kr": "디지털타임스", "inews24.com": "아이뉴스24", "bloter.net": "블로터", "aitimes.com": "AI타임스", "aitimes.kr": "인공지능신문",
  "it.chosun.com": "IT조선", "byline.network": "바이라인네트워크", "veritas-a.com": "베리타스알파", "edupress.kr": "에듀프레스",
  "eduinnews.co.kr": "교육플러스", "hangyo.com": "한국교육신문", "dhnews.co.kr": "대학저널", "kbs.co.kr": "KBS", "imbc.com": "MBC",
  "sbs.co.kr": "SBS", "jtbc.co.kr": "JTBC", "ytn.co.kr": "YTN", "mbn.co.kr": "MBN", "news.kmib.co.kr": "국민일보", "bizwatch.co.kr": "비즈워치",
  "thebell.co.kr": "더벨", "newspim.com": "뉴스핌", "nocutnews.co.kr": "노컷뉴스", "ohmynews.com": "오마이뉴스", "pressian.com": "프레시안",
  "kbookpaper.com": "한국출판문화신문", "bookdb.co.kr": "북DB", "kpipa.or.kr": "한국출판문화산업진흥원",
  "thelec.kr": "디일렉", "kyosu.net": "교수신문", "hansbiz.co.kr": "한스경제", "globalepic.co.kr": "글로벌이코노믹", "dailysmart.co.kr": "스마트경제",
  "venturesquare.net": "벤처스퀘어", "platum.kr": "플래텀", "itbiznews.com": "IT비즈뉴스", "boannews.com": "보안뉴스", "datanet.co.kr": "데이터넷",
  "ciokorea.com": "CIO Korea", "itworld.co.kr": "ITWorld", "edaily.co.kr": "이데일리", "news.einfomax.co.kr": "연합인포맥스", "sisajournal.com": "시사저널",
  "unn.net": "한국대학신문", "eduinnews.co.kr": "교육플러스", "edunews.co.kr": "에듀뉴스", "ebs.co.kr": "EBS", "kookje.co.kr": "국제신문", "busan.com": "부산일보",
};
export function pressOf(u) {
  try {
    const h = new URL(u).hostname.replace(/^(www|m|news|n)\./, "");
    for (const d of Object.keys(PRESS).sort((a, b) => b.length - a.length)) if (h === d || h.endsWith("." + d)) return PRESS[d];
    return h;
  } catch { return ""; }
}

const recent = d => d && !isNaN(d) && Date.now() - d.getTime() < DAYS * 864e5;

// 네이버 뉴스 검색 API (하루 25,000회 무료)
export function parseNaver(json) {
  return (json.items || []).map(it => {
    const d = new Date(it.pubDate);
    const naver = /^https:\/\/n\.news\.naver\.com\//.test(it.link || "");
    const url = naver ? it.link : (it.originallink || it.link || "");
    return { url, title: clean(it.title), summary: clean(it.description).slice(0, 200), source: pressOf(it.originallink || it.link), published_at: recent(d) ? d.toISOString() : null, portal: "naver" };
  }).filter(x => /^https?:\/\//.test(x.url) && x.title && x.published_at);
}
async function fetchNaver(q) {
  // 네이버 검색 API는 네이버 클라우드 API Hub로 옮겨짐 (api.ncloud-docs.com/docs/naver-api-hub-search-news). 주소가 또 바뀌면 NAVER_NEWS_URL로 바꿈.
  const base = process.env.NAVER_NEWS_URL || "https://naverapihub.apigw.ntruss.com/search/v1/news";
  const u = `${base}${base.includes("?") ? "&" : "?"}query=${encodeURIComponent(q)}&display=100&sort=sim&format=json`;
  const id = process.env.NAVER_CLIENT_ID, secret = process.env.NAVER_CLIENT_SECRET;
  const r = await fetch(u, { headers: { "X-NCP-APIGW-API-KEY-ID": id, "X-NCP-APIGW-API-KEY": secret }, signal: AbortSignal.timeout(10000) });
  if (!r.ok) throw new Error(`naver ${r.status}: ${(await r.text()).slice(0, 120)}`);
  return parseNaver(await r.json());
}

const FETCH = { naver: fetchNaver };
export const hasKey = p => p === "naver" && !!(process.env.NAVER_CLIENT_ID && process.env.NAVER_CLIENT_SECRET);

async function classify(items) {
  if (!client || !items.length) return [];
  const list = items.map((x, i) => `${i}. ${x.title}${x.summary ? " — " + x.summary.slice(0, 90) : ""} (${x.source})`).join("\n");
  const msg = await client.messages.create({
    model: "claude-haiku-5-5",
    max_tokens: 1500,
    output_config: { effort: "low" },
    system: "당신은 출판사 편집자를 위한 AX(AI 전환) 뉴스 큐레이터입니다. 기사 제목과 요약만 보고 판단합니다. 없는 내용을 지어내지 않습니다.",
    messages: [{ role: "user", content:
      `아래 기사 중 AI가 기사의 중심인 것만 고르세요: 기업·기관의 AI 전환(AX), 업무에 AI를 쓰는 사례, 교육·출판 분야 AI, AI 관련 정책, 업무용 AI 도구.\n` +
      `AI가 곁가지로만 나오는 기사(실적·주가·투자·공장·설비·인사·단순 수주), 광고성·코인·연예·단순 행사 홍보 기사, 같은 내용의 중복 기사는 뺍니다. 애매하면 뺍니다.\n` +
      `분류는 ${CATS.join(", ")} 중 하나입니다.\n` +
      `JSON 배열만 답하세요. 예: [{"i":0,"cat":"기업 AX"},{"i":3,"cat":"교육·출판"}]\n\n${list}` }],
  }, { timeout: 40000, maxRetries: 0 });
  const text = msg.content.filter(b => b.type === "text").map(b => b.text).join("");
  try {
    const arr = JSON.parse(text.slice(text.indexOf("["), text.lastIndexOf("]") + 1));
    return arr.filter(a => items[a.i] && CATS.includes(a.cat)).map(a => ({ ...items[a.i], cat: a.cat }));
  } catch { return []; }
}

// ===== AI 업데이트: 새 AI 모델·기능·서비스 출시 소식 (AI 소식 화면) =====
const UPD = "AI 업데이트";
// 11/5 첫 수집분(주제와 먼 기사 섞임)은 화면에서 숨김
const AX_FROM = "2026-11-05T00:05:00Z";
// 11/5 첫 AI 소식 수집분은 편집과 먼 B2B 소식이 섞여 있어, 고른 것만 보이고 나머지는 숨김
const UPD_FIRST_END = "2026-11-05T01:20:00Z";
const KEEP_FIRST = new Set(["Codex 디프스", "Gemini 3.8 TTS 음성 리믹스", "네이버지도 AI 플레이스"]);
// 예전 제품을 다시 다룬 기사, 같은 소식 겹침
const HIDE_PRODUCTS = new Set(["Claude 3.5 Haiku", "ChatGPT 이미지 GIF 생성"]);
const showUpd = x => !HIDE_PRODUCTS.has(x.product) && (x.fetched_at >= UPD_FIRST_END || KEEP_FIRST.has(x.product));
const UPD_QUERIES = ["ChatGPT 새 기능", "챗GPT 업데이트", "오픈AI 출시", "클로드 새 기능", "앤트로픽 출시", "제미나이 새 기능", "구글 제미나이 출시", "코파일럿 새 기능", "노트북LM", "퍼플렉시티 출시", "하이퍼클로바X 출시", "카나나 출시", "AI 모델 공개"];

let lastRaw = null;
async function classifyUpdates(items, known) {
  if (!client || !items.length) return [];
  const list = items.map((x, i) => `${i}. ${x.title}${x.summary ? " — " + x.summary.slice(0, 110) : ""} (${x.source})`).join("\n");
  const msg = await client.messages.create({
    model: "claude-haiku-5-5",
    max_tokens: 3000,
    output_config: { effort: "low" },
    system: "당신은 출판사 편집자에게 새 AI 도구 소식을 알려 주는 큐레이터입니다. 기사 제목과 요약만 보고 판단합니다. 없는 내용을 지어내지 않습니다.",
    messages: [{ role: "user", content:
      `아래 기사 중 편집자가 직접 써 볼 수 있는 범용 AI 도구의 새 모델·새 기능·요금제 변화를 실제로 출시하거나 공식 발표한 기사만 고르세요. (예: "ChatGPT 이미지 2.6, GIF 만들기 기능 추가")\n` +
      `범용 AI 도구: ChatGPT, Claude, Gemini, NotebookLM, Copilot, Perplexity, Grok, Meta AI, DeepSeek, 클로바X·큐:, 카나나, Adobe Firefly, Canva, Notion AI, Midjourney처럼 누구나 쓰는 대화·검색·문서·이미지·영상·음성 AI.\n` +
      `예전에 나온 모델·기능(2025년 이전 출시작 등)을 다시 소개하는 기사도 뺍니다. 오늘은 ${new Date().toISOString().slice(0, 10)}입니다.\n` +
      `빼는 것: 보안·클라우드·인프라·반도체·게임·광고·마케팅·산업 특화(자동차·금융·의료·법률 등) B2B 솔루션, 중소기업의 자사 솔루션 출시, 전망·칼럼·주가·투자·소송·인사·행사 홍보·루머, 기업이 AI를 도입했다는 기사. 애매하면 뺍니다. 같은 소식을 다룬 기사가 여러 개면 가장 잘 설명한 기사 하나만 고릅니다.\n` +
      (known.length ? `이미 실은 소식(다시 고르지 않음): ${known.join(" / ")}\n` : "") +
      `각 항목: co=회사(OpenAI, Anthropic, Google, Microsoft, Meta, 네이버, 카카오, 삼성, LG 등), product=제품·기능 이름(공식 이름 그대로, 짧고 구체적으로, 예: "ChatGPT"가 아니라 "ChatGPT 그룹 채팅"), what=무엇이 새로 됐는지 40자 이내 한 문장(기사에 나온 가장 눈에 띄는 새 기능을 구체적으로).\n` +
      `JSON 배열만 답하세요. 예: [{"i":2,"co":"OpenAI","product":"ChatGPT Images 2.6","what":"이미지로 짧은 GIF를 만드는 기능 추가"}]\n\n${list}` }],
  }, { timeout: 40000, maxRetries: 0 });
  const text = msg.content.filter(b => b.type === "text").map(b => b.text).join("");
  lastRaw = { stop: msg.stop_reason, text: text.slice(0, 600) };
  // 답이 중간에 잘려도 완성된 항목은 살림
  const arr = [];
  for (const m of text.matchAll(/\{[^{}]*\}/g)) { try { arr.push(JSON.parse(m[0])); } catch {} }
  return arr.filter(a => items[a.i] && a.co && a.product && a.what)
    .map(a => ({ ...items[a.i], cat: UPD, co: String(a.co).slice(0, 30), product: String(a.product).slice(0, 60), summary: String(a.what).slice(0, 120) }));
}

// 여러 묶음에서 같은 소식을 따로 고른 경우 하나만 남김
async function dedupeUpdates(rows) {
  if (!client || rows.length < 2) return rows;
  const list = rows.map((x, i) => `${i}. ${x.co} | ${x.product} | ${x.summary}`).join("\n");
  const msg = await client.messages.create({
    model: "claude-haiku-5-5", max_tokens: 300, output_config: { effort: "low" },
    messages: [{ role: "user", content: `아래 AI 소식 목록에서 같은 출시 소식을 다룬 항목이 여러 개면, 가장 잘 설명한 하나만 남기고 나머지 번호를 고르세요. 겹치는 게 없으면 []. JSON 숫자 배열만 답하세요. 예: [3,5]\n\n${list}` }],
  }, { timeout: 20000, maxRetries: 0 });
  const text = msg.content.filter(b => b.type === "text").map(b => b.text).join("");
  const br = text.slice(text.indexOf("["), text.indexOf("]") + 1);
  const drop = new Set((br.match(/\d+/g) || []).map(Number));
  return rows.filter((_, i) => !drop.has(i));
}

// 검색어 여러 개를 동시에 불러, 이미 실은 기사와 겹치는 것을 뺌
async function gather(p, queries, seen, errors) {
  const lists = await Promise.all(queries.map(q => FETCH[p](q).catch(e => { console.error("news fetch", p, q, e.message); if (errors.length < 2) errors.push(e.message.slice(0, 160)); return []; })));
  const got = [], titles = new Set();
  for (const x of lists.flat()) {
    const k = x.title.replace(/\s+/g, "");
    if (!seen.has(x.url) && !seen.has(k) && !titles.has(k)) { titles.add(k); got.push(x); }
  }
  return got.sort((a, b) => b.published_at.localeCompare(a.published_at));
}
const chunks = (arr, n) => { const out = []; for (let i = 0; i < arr.length; i += n) out.push(arr.slice(i, i + n)); return out; };
const fresh = (rows) => rows[0] && Date.now() - new Date(rows[0].fetched_at).getTime() < MIN_GAP_H * 3600e3;

async function refreshPortal(p, force, onlyFetch = false) {
  const t0 = Date.now();
  if (!hasKey(p)) return { portal: p, error: "no_key" };
  const lastAx = await rest(`news?select=fetched_at&portal=eq.${p}&cat=neq.${encodeURIComponent(UPD)}&fetched_at=gte.${AX_FROM}&order=fetched_at.desc&limit=1`);
  const lastUp = await rest(`news?select=fetched_at&portal=eq.${p}&cat=eq.${encodeURIComponent(UPD)}&order=fetched_at.desc&limit=1`);
  const doAx = force || !fresh(lastAx), doUp = force || !fresh(lastUp);
  if (!doAx && !doUp) return { portal: p, skipped: true, last: lastAx[0].fetched_at };
  const prev = await rest(`news?select=url,title,cat,co,product,fetched_at&portal=eq.${p}&order=fetched_at.desc&limit=1000`);
  // 숨긴 예전 AI 소식은 같은 기사만 다시 안 고르고, 같은 소식의 다른 기사는 다시 고를 수 있음
  const seen = new Set(prev.flatMap(x => [x.url, x.title.replace(/\s+/g, "")]));
  const known = prev.filter(x => x.cat === UPD && x.product && showUpd(x)).slice(0, 40).map(x => `${x.co} ${x.product}`);
  const errors = [], fail = tag => e => { console.error(tag, e.message); if (errors.length < 3) errors.push(tag + ": " + e.message.slice(0, 120)); return []; };
  const [ax, up] = await Promise.all([doAx ? gather(p, QUERIES, seen, errors) : [], doUp ? gather(p, UPD_QUERIES, seen, errors) : []]);
  if (onlyFetch === 2) { const r = await classifyUpdates(up.slice(0, 20), known).catch(e => ({ error: e.message.slice(0, 200) })); return { portal: p, tried: Math.min(20, up.length), picked: r, raw: lastRaw }; }
  if (onlyFetch) return { portal: p, fetched: ax.length, updates: up.length, ms: Date.now() - t0, sample: up.slice(0, 3).map(x => x.title), ...(errors.length ? { errors } : {}) };
  const axUrls = new Set();
  const [pickedAx, pickedUp] = await Promise.all([
    Promise.all(chunks(ax.slice(0, 120), 20).map(c => classify(c).catch(fail("classify")))).then(r => r.flat()),
    Promise.all(chunks(up.slice(0, 100), 20).map(c => classifyUpdates(c, known).catch(fail("updates")))).then(r => r.flat()),
  ]);
  pickedAx.forEach(x => axUrls.add(x.url));
  // 같은 제품 소식은 하나만
  const prodSeen = new Set(known.map(k => k.replace(/\s+/g, "").toLowerCase()));
  const upRows = (await dedupeUpdates(pickedUp).catch(e => { fail("dedupe")(e); return pickedUp; })).filter(x => { const k = (x.co + x.product).replace(/\s+/g, "").toLowerCase(); if (prodSeen.has(k) || axUrls.has(x.url)) return false; prodSeen.add(k); return true; });
  const axRows = pickedAx.map(x => ({ ...x, co: null, product: null }));
  const rows = [...axRows, ...upRows];
  if (rows.length) await rest("news?on_conflict=url", { method: "POST", headers: { prefer: "resolution=ignore-duplicates,return=minimal" }, body: JSON.stringify(rows) });
  return { portal: p, fetched: ax.length, saved: axRows.length, upPicked: pickedUp.length, updates: upRows.length, raw: lastRaw, ...(errors.length ? { errors } : {}) };
}


// ===== AI 회사 공식 발표: OpenAI·Anthropic·Google(Gemini) 공식 소식을 한국어로 정리 (AI 소식 > 공식 발표) =====
const OFFICIAL = "AI 공식";
const OFF_DAYS = 14; // 처음엔 최근 2주치까지 채움
const OFF_FEEDS = [
  { co: "OpenAI", source: "openai.com", rss: "https://openai.com/news/rss.xml" },
  { co: "Google", source: "blog.google", rss: "https://blog.google/products/gemini/rss/" },
];
async function getText(u) {
  const r = await fetch(u, { headers: { "user-agent": "Mozilla/5.0 (compatible; ai-usecase-site news reader)", accept: "*/*" }, signal: AbortSignal.timeout(10000) });
  if (!r.ok) throw new Error(`${new URL(u).host} ${r.status}`);
  return r.text();
}
const cdata = s => (s || "").replace(/^\s*<!\[CDATA\[([\s\S]*?)\]\]>\s*$/, "$1");
export function parseRss(xml, co, source) {
  const out = [];
  for (const m of xml.matchAll(/<item\b[\s\S]*?<\/item>/g)) {
    const tag = t => { const x = m[0].match(new RegExp(`<${t}\\b[^>]*>([\\s\\S]*?)</${t}>`)); return x ? cdata(x[1]) : ""; };
    const url = clean(tag("link")), d = new Date(tag("pubDate"));
    if (!/^https?:\/\//.test(url) || isNaN(d)) continue;
    out.push({ url, title: clean(tag("title")), desc: clean(cdata(tag("description"))).slice(0, 300), published_at: d.toISOString(), co, source });
  }
  return out;
}
// Anthropic은 RSS가 없어 소식 목록 페이지와 sitemap 날짜로 읽음
export function parseAnthropic(html, sitemap) {
  const dates = new Map([...sitemap.matchAll(/<loc>https:\/\/www\.anthropic\.com\/news\/([^<]+)<\/loc>\s*<lastmod>([^<]+)<\/lastmod>/g)].map(m => [m[1], m[2]]));
  const seen = new Map();
  for (const m of html.matchAll(/<a[^>]+href="\/news\/([a-z0-9-]+)"[^>]*>([\s\S]*?)<\/a>/gi)) {
    const h = m[2].match(/<h[1-6][^>]*>([\s\S]*?)<\/h[1-6]>/);
    const pp = m[2].match(/<p[^>]*>([\s\S]*?)<\/p>/);
    const had = seen.get(m[1]);
    if (had) { if (!had.desc && pp) had.desc = clean(pp[1]).slice(0, 300); continue; }
    if (!h) continue;
    const d = dates.get(m[1]);
    if (!d) continue;
    seen.set(m[1], { url: `https://www.anthropic.com/news/${m[1]}`, title: clean(h[1]), desc: pp ? clean(pp[1]).slice(0, 300) : "", published_at: new Date(d).toISOString(), co: "Anthropic", source: "anthropic.com" });
  }
  return [...seen.values()];
}
async function fetchOfficial(errors) {
  const note = tag => e => { console.error("official", tag, e.message); if (errors.length < 4) errors.push(tag + ": " + e.message.slice(0, 120)); return []; };
  const lists = await Promise.all([
    ...OFF_FEEDS.map(f => getText(f.rss).then(x => parseRss(x, f.co, f.source)).catch(note(f.co))),
    Promise.all([getText("https://www.anthropic.com/news"), getText("https://www.anthropic.com/sitemap.xml")]).then(([h, sm]) => parseAnthropic(h, sm)).catch(note("Anthropic")),
  ]);
  const since = Date.now() - OFF_DAYS * 864e5;
  return lists.flat().filter(x => x.title && new Date(x.published_at).getTime() >= since);
}
async function translateOfficial(items) {
  if (!client || !items.length) return [];
  const list = items.map((x, i) => `${i}. [${x.co}] ${x.title}${x.desc ? " — " + x.desc.slice(0, 200) : ""}`).join("\n");
  const msg = await client.messages.create({
    model: "claude-haiku-5-5", max_tokens: 3000, output_config: { effort: "low" },
    system: "당신은 출판사 편집자에게 AI 회사의 공식 발표를 한국어로 알려 주는 번역가입니다. 제목과 요약에 있는 내용만 씁니다. 지어내지 않습니다.",
    messages: [{ role: "user", content:
      `아래 AI 회사 공식 발표마다 title=자연스러운 한국어 제목(제품·모델 이름은 영어 그대로), what=무슨 내용인지 50자 이내 한국어 한 문장을 쓰세요.\n` +
      `JSON 배열만 답하세요. 예: [{"i":0,"title":"Claude, 엑셀에서 바로 쓴다","what":"엑셀 안에서 Claude로 표를 분석하고 수식을 고치는 기능 출시"}]\n\n${list}` }],
  }, { timeout: 40000, maxRetries: 0 });
  const text = msg.content.filter(b => b.type === "text").map(b => b.text).join("");
  const arr = [];
  for (const m of text.matchAll(/\{[^{}]*\}/g)) { try { arr.push(JSON.parse(m[0])); } catch {} }
  return arr.filter(a => items[a.i] && a.title).map(a => { const x = items[a.i];
    return { url: x.url, title: String(a.title).slice(0, 120), summary: String(a.what || "").slice(0, 140), source: x.source, cat: OFFICIAL, co: x.co, product: null, published_at: x.published_at, portal: "official" }; });
}
async function refreshOfficial(force, onlyFetch = false) {
  const t0 = Date.now();
  const last = await rest(`news?select=fetched_at&portal=eq.official&order=fetched_at.desc&limit=1`);
  if (!force && fresh(last)) return { portal: "official", skipped: true };
  const errors = [];
  const got = await fetchOfficial(errors);
  const prev = await rest(`news?select=url&portal=eq.official&order=fetched_at.desc&limit=500`);
  const seen = new Set(prev.map(x => x.url));
  const fresh_ = got.filter(x => !seen.has(x.url)).sort((a, b) => b.published_at.localeCompare(a.published_at)).slice(0, 60);
  if (onlyFetch) return { portal: "official", fetched: got.length, fresh: fresh_.length, ms: Date.now() - t0, sample: fresh_.slice(0, 4).map(x => `${x.co}: ${x.title}`), ...(errors.length ? { errors } : {}) };
  const rows = (await Promise.all(chunks(fresh_, 20).map(c => translateOfficial(c).catch(e => { errors.push("translate: " + e.message.slice(0, 120)); return []; })))).flat();
  if (rows.length) await rest("news?on_conflict=url", { method: "POST", headers: { prefer: "resolution=ignore-duplicates,return=minimal" }, body: JSON.stringify(rows) });
  return { portal: "official", fetched: got.length, saved: rows.length, ...(errors.length ? { errors } : {}) };
}

export async function refreshNews(force = false, onlyFetch = false) {
  if (!URL_ || !KEY) return { error: "no_store" };
  const run = (p, f) => f().catch(e => { console.error("news refresh", p, e.message); return { portal: p, error: "failed", msg: e.message.slice(0, 160) }; });
  const out = await Promise.all([
    ...PORTALS.map(p => run(p, () => refreshPortal(p, force, onlyFetch))),
    ...(onlyFetch === 2 ? [] : [run("official", () => refreshOfficial(force, onlyFetch))]),
  ]);
  // 실행 기록을 남김 (점검용, 화면에는 안 나옴)
  await rest("news_runs", { method: "POST", headers: { prefer: "return=minimal" }, body: JSON.stringify({ report: { results: out, check: onlyFetch || false } }) }).catch(e => console.error("news run log", e.message));
  return { results: out };
}

export async function handleNewsRefresh(req, res) {
  const send = (c, o) => { res.writeHead(c, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" }); res.end(JSON.stringify(o)); };
  const secret = process.env.CRON_SECRET;
  const q = new URL(req.url || "/", "http://x").searchParams;
  // 비밀 값(CRON_SECRET): Vercel 예약 실행은 Authorization 헤더로, 사람이 점검할 땐 ?key= 로 넣음
  const force = !!secret && (req.headers.authorization === `Bearer ${secret}` || q.get("key") === secret);
  // ?check=1 은 모으기만, ?check=2 는 AI 소식 분류만 시험 (점검용). 비용이 들어서 비밀 값이 있어야 함
  const onlyFetch = q.get("check") === "2" ? 2 : q.get("check") === "1";
  if (onlyFetch && !force) return send(403, { error: "need_key" });
  try { send(200, await refreshNews(force || onlyFetch, onlyFetch)); } catch (e) { console.error("news refresh", e.message); send(500, { error: "server" }); }
}

export async function handleNews(req, res) {
  const send = (c, o) => { res.writeHead(c, { "content-type": "application/json; charset=utf-8", "cache-control": "public, max-age=300" }); res.end(JSON.stringify(o)); };
  if (!URL_ || !KEY) return send(503, { error: "no_store" });
  try {
    const cols = "id,url,title,summary,source,cat,co,product,portal,published_at,fetched_at";
    const [news, updates, official] = await Promise.all([
      rest(`news?select=${cols}&portal=eq.naver&cat=neq.${encodeURIComponent(UPD)}&fetched_at=gte.${AX_FROM}&order=published_at.desc.nullslast&limit=200`),
      rest(`news?select=${cols}&portal=eq.naver&cat=eq.${encodeURIComponent(UPD)}&order=published_at.desc.nullslast&limit=300`).then(r => r.filter(showUpd).slice(0, 200)),
      rest(`news?select=${cols}&portal=eq.official&order=published_at.desc.nullslast&limit=200`),
    ]);
    send(200, { news, updates, official });
  } catch (e) { console.error("news list", e.message); send(500, { error: "server" }); }
}
