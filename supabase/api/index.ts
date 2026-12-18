// Rentcom — API (Supabase Edge Function, Deno muhiti)
// Yo'llar: /health, /business, /business/:slug, /auth/:slug, /log, /stats/:slug, /orders/:slug,
//         /telegram/connect/:slug, /tg/:slug (Telegram webhook)
// v2: ECC agentlari tekshiruvidan keyin mustahkamlandi (xavfsizlik, yashirin xatolar, baza, tezlik).
import { createClient } from "npm:@supabase/supabase-js@2";
import * as zlib from "node:zlib";
import { Buffer } from "node:buffer";

// Supabase ulanishi: kalitlar faqat muhit o'zgaruvchilaridan olinadi (kodda saqlanmaydi)
const SB_URL = Deno.env.get("SUPABASE_URL")!;
const SB_HOST = new URL(SB_URL).hostname;
const db = createClient(SB_URL, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
  auth: { persistSession: false },
});
const FN_BASE = `${SB_URL}/functions/v1/api`;

// CORS: sayt boshqa domenda turgani uchun brauzer so'rovlariga ruxsat
const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "content-type, x-edit-key, authorization, apikey",
  "Access-Control-Allow-Methods": "GET, POST, PUT, OPTIONS",
};
const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { ...CORS, "Content-Type": "application/json", "X-Content-Type-Options": "nosniff" },
  });

/** Mijoz xatosi: uning matnini foydalanuvchiga ko'rsatish xavfsiz. */
class Bad extends Error {
  constructor(msg: string, public status = 400) { super(msg); }
}

// Ochiq modellar katalogi: bir xil model brauzerda (WebLLM/WebGPU) yoki serverda (Ollama) ishlaydi
const MODELS: Record<string, { ollama: string }> = {
  "Qwen2.5-0.5B-Instruct-q4f16_1-MLC": { ollama: "qwen2.5:0.5b" },
  "Qwen2.5-1.5B-Instruct-q4f16_1-MLC": { ollama: "qwen2.5:1.5b" },
  "Qwen2.5-3B-Instruct-q4f16_1-MLC": { ollama: "qwen2.5:3b" },
  "Llama-3.2-1B-Instruct-q4f16_1-MLC": { ollama: "llama3.2:1b" },
  "Llama-3.2-3B-Instruct-q4f16_1-MLC": { ollama: "llama3.2:3b" },
  "gemma-2-2b-it-q4f16_1-MLC": { ollama: "gemma2:2b" },
  "Phi-3.5-mini-instruct-q4f16_1-MLC": { ollama: "phi3.5" },
  "SmolLM2-360M-Instruct-q4f16_1-MLC": { ollama: "smollm2:360m" },
};
const BTYPES = ["kafe", "salon", "dokon", "xizmat", "talim"];
const FONTS = ["Playfair Display", "Lora", "Montserrat", "Nunito", "Inter"];
const BLOCK_TYPES = ["hero", "features", "products", "about", "gallery", "reviews", "cta", "contact"];
const BLOCK_FIELDS = ["title", "subtitle", "cta", "kicker", "text", "button", "phone", "address", "hours"];
const ITEM_FIELDS = ["icon", "title", "text", "emoji", "caption", "name"];
const LOG_CHANNELS = ["web", "sayt", "panel-test"];
const HEX = /^#[0-9a-fA-F]{6}$/;

const sha256 = async (s: string) => {
  const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s));
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, "0")).join("");
};
// Tasodifiy tahrirlash kaliti (biznes yaratilganda bir marta beriladi, bazada faqat xeshi saqlanadi)
const randKey = (n = 24) => {
  const a = "abcdefghijkmnpqrstuvwxyz23456789";
  const r = crypto.getRandomValues(new Uint8Array(n));
  return [...r].map((x) => a[x % a.length]).join("");
};
const toHex = (u: Uint8Array) => "\\x" + Buffer.from(u).toString("hex");
const fromHex = (s: string) => Buffer.from(s.startsWith("\\x") ? s.slice(2) : s, "hex");
const str = (v: unknown, max: number) => String(v ?? "").slice(0, max);
const esc = (s: unknown) => String(s ?? "").replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" }[c]!));

// ---- So'rov tanasini hajm chegarasi bilan o'qish
async function readJson(req: Request, max = 150_000) {
  const len = Number(req.headers.get("content-length") || 0);
  if (len > max) throw new Bad("So'rov juda katta", 413);
  const text = await req.text();
  if (text.length > max) throw new Bad("So'rov juda katta", 413);
  try {
    const v = JSON.parse(text || "{}");
    if (!v || typeof v !== "object" || Array.isArray(v)) throw new Error();
    return v as Record<string, unknown>;
  } catch {
    throw new Bad("JSON noto'g'ri");
  }
}

// ---- So'rovlar sonini cheklash (har bir isolate ichida; ishlab chiqarishda umumiy ombor kerak)
const hits = new Map<string, number[]>();
function limit(key: string, max: number, windowMs: number) {
  const now = Date.now();
  const arr = (hits.get(key) || []).filter((t) => now - t < windowMs);
  if (arr.length >= max) throw new Bad("Juda ko'p so'rov, birozdan keyin urinib ko'ring", 429);
  arr.push(now);
  hits.set(key, arr);
  if (hits.size > 5000) hits.clear();
}
const ipOf = (req: Request) => (req.headers.get("x-forwarded-for") || "").split(",")[0].trim() || "anon";

// ---- Ollama manzilini tekshirish (SSRF himoyasi): faqat ochiq https host, faqat origin qismi
function checkOllamaUrl(v: unknown): string | null {
  const s = String(v ?? "").trim();
  if (!s) return null;
  let u: URL;
  try { u = new URL(s); } catch { throw new Bad("Ollama manzili noto'g'ri"); }
  const host = u.hostname.toLowerCase();
  const isIp = /^\d+\.\d+\.\d+\.\d+$/.test(host) || host.includes(":") || host.startsWith("[");
  if (
    u.protocol !== "https:" || u.username || u.password || isIp || !host.includes(".") ||
    host === "localhost" || /\.(local|internal|localhost|lan|home|arpa)$/.test(host) ||
    host === SB_HOST || host.endsWith(".supabase.co") || host.endsWith(".supabase.in")
  ) {
    throw new Bad("Ollama manzili ochiq https domen bo'lishi kerak (masalan https://ai.sizningsayt.uz)");
  }
  return u.origin;
}

// ---- Biznes ma'lumotlarini tozalash: har bir tahrirlanadigan maydon uchun ruxsat ro'yxati va hajm chegarasi
function cleanSite(v: unknown) {
  if (!v || typeof v !== "object" || Array.isArray(v)) throw new Bad("Sayt ma'lumoti noto'g'ri");
  const s = v as { theme?: Record<string, unknown>; blocks?: unknown[] };
  const t = s.theme || {};
  const theme = {
    primary: HEX.test(String(t.primary)) ? String(t.primary) : "#4f46e5",
    bg: HEX.test(String(t.bg)) ? String(t.bg) : "#ffffff",
    text: HEX.test(String(t.text)) ? String(t.text) : "#111827",
    font: FONTS.includes(String(t.font)) ? String(t.font) : "Inter",
  };
  const blocks = (Array.isArray(s.blocks) ? s.blocks : []).slice(0, 30).flatMap((b) => {
    if (!b || typeof b !== "object") return [];
    const bb = b as Record<string, unknown>;
    if (!BLOCK_TYPES.includes(String(bb.type))) return [];
    const out: Record<string, unknown> = { type: bb.type };
    for (const f of BLOCK_FIELDS) if (bb[f] !== undefined) out[f] = str(bb[f], 1000);
    if (Array.isArray(bb.items)) {
      out.items = bb.items.slice(0, 12).filter((it) => it && typeof it === "object").map((it) => {
        const o: Record<string, string> = {};
        for (const f of ITEM_FIELDS) if ((it as Record<string, unknown>)[f] !== undefined) o[f] = str((it as Record<string, unknown>)[f], 500);
        return o;
      });
    }
    return [out];
  });
  return { theme, blocks };
}
function cleanBiz(b: Record<string, unknown>) {
  const out: Record<string, unknown> = {};
  if (b.name !== undefined) {
    out.name = str(b.name, 80).trim();
    if (!out.name) throw new Bad("Nom bo'sh bo'lmasin");
  }
  if (b.btype !== undefined) {
    if (!BTYPES.includes(String(b.btype))) throw new Bad("Biznes turi noto'g'ri");
    out.btype = b.btype;
  }
  if (b.model !== undefined) {
    if (!Object.hasOwn(MODELS, String(b.model))) throw new Bad("Model topilmadi");
    out.model = b.model;
  }
  if (b.system_prompt !== undefined) out.system_prompt = str(b.system_prompt, 8000);
  if (b.qa !== undefined) {
    if (!Array.isArray(b.qa)) throw new Bad("Savol-javob ro'yxat bo'lishi kerak");
    out.qa = b.qa.slice(0, 50).filter((x) => x && typeof x === "object")
      .map((x) => ({ q: str((x as Record<string, unknown>).q, 300), a: str((x as Record<string, unknown>).a, 1500) }))
      .filter((x) => x.q.trim() && x.a.trim());
  }
  if (b.products !== undefined) {
    if (!Array.isArray(b.products)) throw new Bad("Mahsulotlar ro'yxat bo'lishi kerak");
    out.products = b.products.slice(0, 100).filter((x) => x && typeof x === "object").map((x) => {
      const p = x as Record<string, unknown>;
      const price = Math.round(Number(p.price) || 0);
      return { name: str(p.name, 120), price: Math.min(Math.max(price, 0), 1e12), desc: str(p.desc, 500) };
    }).filter((p) => p.name.trim());
  }
  if (b.site !== undefined) out.site = cleanSite(b.site);
  if (b.ollama_url !== undefined) out.ollama_url = checkOllamaUrl(b.ollama_url);
  return out;
}

// ---- Siqish: brotli(q9), zstd (muhitda bo'lsa) va gzip(9); eng kichik natija saqlanadi
function compress(text: string) {
  const raw = Buffer.from(text, "utf8");
  const cands: { algo: string; data: Uint8Array }[] = [];
  try {
    cands.push({
      algo: "brotli",
      data: zlib.brotliCompressSync(raw, {
        params: {
          [zlib.constants.BROTLI_PARAM_QUALITY]: 9,
          [zlib.constants.BROTLI_PARAM_MODE]: zlib.constants.BROTLI_MODE_TEXT,
          [zlib.constants.BROTLI_PARAM_SIZE_HINT]: raw.length,
        },
      }),
    });
  } catch (e) { console.error("brotli unavailable", e); }
  try {
    // deno-lint-ignore no-explicit-any
    const z = zlib as any;
    if (typeof z.zstdCompressSync === "function") cands.push({ algo: "zstd", data: z.zstdCompressSync(raw) });
  } catch (e) { console.error("zstd failed", e); }
  try { cands.push({ algo: "gzip", data: zlib.gzipSync(raw, { level: 9 }) }); } catch (e) { console.error("gzip failed", e); }
  cands.push({ algo: "none", data: raw });
  cands.sort((a, b) => a.data.length - b.data.length);
  return { raw_bytes: raw.length, ...cands[0] };
}
// Siqilgan suhbatni qayta ochish (panelda ko'rsatish uchun)
function decompress(algo: string, data: Uint8Array): string {
  const b = Buffer.from(data);
  // deno-lint-ignore no-explicit-any
  const z = zlib as any;
  if (algo === "brotli") return zlib.brotliDecompressSync(b).toString("utf8");
  if (algo === "zstd") return z.zstdDecompressSync(b).toString("utf8");
  if (algo === "gzip") return zlib.gunzipSync(b).toString("utf8");
  return b.toString("utf8");
}

const BIZ_COLS = "id, slug, name, btype, model, system_prompt, qa, site, products, tg_username, tg_token, ollama_url, edit_key_hash, created_at";
// Biznesni slug bo'yicha bazadan olish
async function getBiz(slug: string, cols = BIZ_COLS) {
  const { data, error } = await db.from("businesses").select(cols).eq("slug", slug).maybeSingle();
  if (error) throw error;
  // deno-lint-ignore no-explicit-any
  return data as any;
}
// x-edit-key sarlavhasidagi kalitni tekshirish; noto'g'ri bo'lsa 401
async function authBiz(req: Request, slug: string) {
  const biz = await getBiz(slug);
  if (!biz) throw new Bad("Biznes topilmadi", 404);
  const key = req.headers.get("x-edit-key") || "";
  if (!key || (await sha256(key)) !== biz.edit_key_hash) throw new Bad("Kalit noto'g'ri", 401);
  return biz;
}
// Ommaga ko'rsatiladigan maydonlar (token va kalit xeshi chiqmaydi)
const publicBiz = (b: Record<string, unknown>) => ({
  slug: b.slug, name: b.name, btype: b.btype, model: b.model, system_prompt: b.system_prompt,
  qa: b.qa, site: b.site, products: b.products, tg_username: b.tg_username,
  has_ollama: !!b.ollama_url, created_at: b.created_at,
});

type Msg = { role: string; content: string; source?: string; ts?: number };
// Suhbat xabarlarini tekshirib, toza ko'rinishga keltirish
function normMessages(v: unknown): Msg[] {
  if (!Array.isArray(v)) return [];
  return v.slice(-60).filter((m) => m && typeof m === "object").map((m) => {
    const o = m as Record<string, unknown>;
    const out: Msg = { role: o.role === "assistant" ? "assistant" : "user", content: str(o.content, 2000) };
    if (o.source) out.source = str(o.source, 16);
    if (Number.isFinite(Number(o.ts))) out.ts = Number(o.ts);
    return out;
  }).filter((m) => m.content);
}

// Har bir (biznes, sessiya) uchun bitta qator: upsert eng oxirgi siqilgan nusxani saqlaydi.
async function storeConversation(business_id: string, session_id: string, channel: string, messages: Msg[]) {
  const text = JSON.stringify(messages);
  if (text.length > 200_000) throw new Bad("Suhbat juda uzun", 413);
  const c = compress(text);
  const { error } = await db.from("conversations").upsert({
    business_id, session_id, channel, algo: c.algo, raw_bytes: c.raw_bytes,
    comp_bytes: c.data.length, data: toHex(c.data), created_at: new Date().toISOString(),
  }, { onConflict: "business_id,session_id" });
  if (error) throw error;
  return { algo: c.algo, raw_bytes: c.raw_bytes, comp_bytes: c.data.length };
}

// ---- Oddiy savol-javob qidiruvi (modelsiz ham ishlaydi)
const norm = (s: string) => s.toLowerCase().replace(/[‘’ʻʼ`']/g, "'").replace(/[^a-z0-9а-яёўқғҳ' ]+/gi, " ");
function qaMatch(qa: { q: string; a: string }[], text: string) {
  const words = new Set(norm(text).split(/\s+/).filter((w) => w.length > 2));
  let best: { a: string; score: number } | null = null;
  for (const item of qa || []) {
    const qw = norm(item.q).split(/\s+/).filter((w) => w.length > 2);
    if (!qw.length) continue;
    let hit = 0;
    for (const w of qw) for (const u of words) if (u.startsWith(w.slice(0, 5)) || w.startsWith(u.slice(0, 5))) { hit++; break; }
    const score = hit / qw.length;
    if (!best || score > best.score) best = { a: item.a, score };
  }
  return best && best.score >= 0.34 ? best.a : null;
}

// ---- Telegram bot
// deno-lint-ignore no-explicit-any
// Telegram Bot API'ga so'rov yuborish
async function tg(token: string, method: string, body: unknown): Promise<any> {
  try {
    const r = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
      signal: AbortSignal.timeout(10_000),
    });
    const j = await r.json().catch(() => ({ ok: false, description: "bad json" }));
    if (!j.ok) console.error(`tg ${method} failed`, j.description);
    return j;
  } catch (e) {
    console.error(`tg ${method} error`, e);
    return { ok: false, description: "Telegram javob bermadi" };
  }
}
// Webhook maxfiy kaliti: so'rov rostdan Telegram'dan kelganini tekshiradi
const tgSecret = (token: string, slug: string) => sha256(`${slug}:${token}`).then((h) => h.slice(0, 48));
const money = (n: number) => new Intl.NumberFormat("ru-RU").format(n) + " so'm";

// Biznesning o'z Ollama serveridagi modelga savol berish
async function askOllama(origin: string, model: string, system: string, text: string) {
  const r = await fetch(`${origin}/api/chat`, {
    method: "POST", headers: { "Content-Type": "application/json" }, redirect: "error",
    signal: AbortSignal.timeout(25_000),
    body: JSON.stringify({
      model: MODELS[model]?.ollama || "qwen2.5:1.5b", stream: false,
      messages: [{ role: "system", content: system }, { role: "user", content: text }],
    }),
  });
  if (!r.ok) throw new Error(`ollama ${r.status}`);
  const body = await r.text();
  if (body.length > 200_000) throw new Error("ollama answer too large");
  const j = JSON.parse(body);
  const a = j?.message?.content;
  return typeof a === "string" && a.trim() ? a.slice(0, 4000) : null;
}

// Telegram webhook: /start, /katalog, buyurtma tugmalari va erkin savollar
async function handleTelegram(req: Request, slug: string) {
  const biz = await getBiz(slug);
  if (!biz || !biz.tg_token) return json({ ok: true });
  const secret = await tgSecret(biz.tg_token, slug);
  if (req.headers.get("x-telegram-bot-api-secret-token") !== secret) return json({ ok: false }, 403);
  const upd = await readJson(req, 100_000);
  const token = biz.tg_token as string;
  const products = (biz.products || []) as { name: string; price: number; desc?: string }[];

  // deno-lint-ignore no-explicit-any
  const cq = upd.callback_query as any;
  if (cq) {
    const chat = cq.message?.chat?.id;
    if (!chat) {
      await tg(token, "answerCallbackQuery", { callback_query_id: cq.id });
      return json({ ok: true });
    }
    const [kind, idxS] = String(cq.data || "").split(":");
    const p = products[Number(idxS)];
    if (kind === "p" && p) {
      await tg(token, "sendMessage", {
        chat_id: chat, parse_mode: "HTML",
        text: `<b>${esc(p.name)}</b>\n${esc(p.desc || "")}\n\nNarxi: <b>${money(p.price)}</b>`,
        reply_markup: { inline_keyboard: [[{ text: "🛒 Buyurtma berish", callback_data: `o:${idxS}` }]] },
      });
    } else if (kind === "o" && p) {
      const who = [cq.from?.first_name, cq.from?.username ? "@" + cq.from.username : ""].filter(Boolean).join(" ").slice(0, 200);
      const { error } = await db.from("orders").insert({ business_id: biz.id, channel: "telegram", customer: who, items: [p], total: p.price });
      if (error) {
        console.error("order insert failed", error);
        await tg(token, "sendMessage", { chat_id: chat, text: "Kechirasiz, buyurtmani saqlab bo'lmadi. Birozdan keyin qayta urinib ko'ring." });
      } else {
        await tg(token, "sendMessage", {
          chat_id: chat,
          text: `✅ Buyurtmangiz qabul qilindi: ${p.name} — ${money(p.price)}.\n${biz.name} xodimlari tez orada siz bilan bog'lanadi.`,
        });
      }
    }
    await tg(token, "answerCallbackQuery", { callback_query_id: cq.id });
    return json({ ok: true });
  }

  // deno-lint-ignore no-explicit-any
  const msg = upd.message as any;
  if (!msg || typeof msg.text !== "string" || !msg.chat?.id) return json({ ok: true });
  const chat = msg.chat.id;
  const text = msg.text.slice(0, 2000);
  const catalogKb = {
    inline_keyboard: products.slice(0, 20).map((p, i) => [{ text: `${p.name} — ${money(p.price)}`.slice(0, 64), callback_data: `p:${i}` }]),
  };
  if (text === "/start" || text === "/katalog" || /katalog|menyu|menu/i.test(text)) {
    await tg(token, "sendMessage", {
      chat_id: chat,
      text: text === "/start"
        ? `Assalomu alaykum! ${biz.name} botiga xush kelibsiz.\nSavolingizni yozing yoki katalogdan tanlang 👇`
        : products.length ? "Katalog 👇" : "Hozircha katalog bo'sh.",
      reply_markup: products.length ? catalogKb : undefined,
    });
    return json({ ok: true });
  }

  // erkin matn: 1) biznesning savol-javob bazasi  2) biznesning o'z Ollama serveri  3) muloyim zaxira javob
  let answer = qaMatch(biz.qa || [], text);
  let source = "qa";
  if (!answer && biz.ollama_url) {
    try {
      answer = await askOllama(checkOllamaUrl(biz.ollama_url)!, biz.model, biz.system_prompt || "", text);
      if (answer) source = "ollama";
    } catch (e) { console.error("ollama failed", e); }
  }
  if (!answer) {
    answer = "Rahmat! Savolingizni operatorga yetkazdim, tez orada javob beramiz. Katalog uchun /katalog yozing.";
    source = "fallback";
  }
  await tg(token, "sendMessage", { chat_id: chat, text: answer });

  // Shu chatning kunlik tarixiga qo'shish (oldingi nusxani o'qib, oxirgi 60 ta xabarni saqlaydi)
  const sid = `tg-${chat}-${new Date().toISOString().slice(0, 10)}`;
  try {
    let prev: Msg[] = [];
    const { data, error } = await db.from("conversations").select("algo, data")
      .eq("business_id", biz.id).eq("session_id", sid).maybeSingle();
    if (error) throw error;
    if (data) prev = JSON.parse(decompress(data.algo, fromHex(data.data as string)));
    const now = Date.now();
    await storeConversation(biz.id, sid, "telegram", [
      ...prev,
      { role: "user", content: text, ts: now },
      { role: "assistant", content: answer, source, ts: now },
    ].slice(-60));
  } catch (e) { console.error("tg history save failed", e); }
  return json({ ok: true });
}

// ---- Asosiy marshrutlash (router)
Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  const url = new URL(req.url);
  const parts = url.pathname.split("/").filter(Boolean);
  const i = parts.indexOf("api");
  const [route, a1, a2] = parts.slice(i + 1);

  // Telegram har doim 200 javob olishi kerak, aks holda u bir xil xabarni qayta-qayta yuboradi.
  if (route === "tg" && a1 && req.method === "POST") {
    try { return await handleTelegram(req, a1); } catch (e) {
      console.error("telegram webhook error", e);
      return json({ ok: true });
    }
  }

  try {
    // Server ishlayotganini tekshirish
    if (route === "health") {
      if (url.searchParams.get("bench") !== "1") return json({ ok: true });
      const c = compress(JSON.stringify([{ role: "user", content: "Salom, ish vaqtingiz qanday?" }]).repeat(20));
      return json({ ok: true, best_algo: c.algo, raw: c.raw_bytes, comp: c.data.length });
    }

    // Yangi biznes yaratish: chatbot, sayt va baza bitta so'rovda
    if (route === "business" && !a1 && req.method === "POST") {
      limit("biz:" + ipOf(req), 5, 10 * 60_000);
      const b = await readJson(req);
      const slug = String(b.slug || "").toLowerCase().trim();
      if (!/^[a-z0-9](?:[a-z0-9-]{1,38})[a-z0-9]$/.test(slug)) {
        throw new Bad("Manzil (slug) 3–40 ta lotin harf, raqam yoki '-' bo'lsin");
      }
      if (await getBiz(slug, "id")) throw new Bad("Bu manzil band, boshqasini tanlang", 409);
      const edit_key = randKey();
      const row: Record<string, unknown> = { name: slug, ...cleanBiz(b), slug, edit_key_hash: await sha256(edit_key) };
      const { error } = await db.from("businesses").insert(row);
      if (error) {
        if (error.code === "23505") throw new Bad("Bu manzil band, boshqasini tanlang", 409);
        throw error;
      }
      return json({ slug, edit_key });
    }

    // Biznesning ommaviy ma'lumotlari (sayt va chatbot uchun)
    if (route === "business" && a1 && req.method === "GET") {
      const biz = await getBiz(a1);
      return biz ? json(publicBiz(biz)) : json({ error: "Biznes topilmadi" }, 404);
    }

    // Biznesni tahrirlash (faqat kalit bilan)
    if (route === "business" && a1 && req.method === "PUT") {
      const biz = await authBiz(req, a1);
      const patch = cleanBiz(await readJson(req));
      if (!Object.keys(patch).length) throw new Bad("O'zgartirish yo'q");
      const { error } = await db.from("businesses").update({ ...patch, updated_at: new Date().toISOString() }).eq("id", biz.id);
      if (error) throw error;
      return json({ ok: true });
    }

    // Panelga kirish uchun yengil kalit tekshiruvi (suhbat ma'lumotlarisiz)
    if (route === "auth" && a1) {
      const biz = await authBiz(req, a1);
      return json({ ok: true, name: biz.name });
    }

    // Suhbatni siqib bazaga yozish
    if (route === "log" && req.method === "POST") {
      limit("log:" + ipOf(req), 30, 60_000);
      const b = await readJson(req);
      const sid = String(b.session_id || "");
      if (!/^[A-Za-z0-9-]{8,64}$/.test(sid) || sid.startsWith("tg-")) throw new Bad("session_id noto'g'ri");
      const channel = LOG_CHANNELS.includes(String(b.channel)) ? String(b.channel) : "web";
      const messages = normMessages(b.messages);
      if (!messages.length) throw new Bad("messages kerak");
      const biz = await getBiz(String(b.slug || ""), "id");
      if (!biz) throw new Bad("Biznes topilmadi", 404);
      return json(await storeConversation(biz.id, sid, channel, messages));
    }

    // Panel uchun statistika va oxirgi suhbatlar (faqat kalit bilan)
    if (route === "stats" && a1) {
      const biz = await authBiz(req, a1);
      const [{ data, error }, totals] = await Promise.all([
        db.from("conversations")
          .select("session_id, channel, algo, raw_bytes, comp_bytes, data, created_at")
          .eq("business_id", biz.id).order("created_at", { ascending: false }).limit(30),
        db.rpc("conversation_stats", { p_business: biz.id }),
      ]);
      if (error) throw error;
      const rows = (data || []).map((r) => {
        let messages: Msg[] = [];
        let broken = false;
        try { messages = JSON.parse(decompress(r.algo, fromHex(r.data as string))); } catch (e) {
          console.error("decompress failed", r.session_id, e);
          broken = true;
        }
        return {
          session_id: r.session_id, channel: r.channel, algo: r.algo, raw_bytes: r.raw_bytes,
          comp_bytes: r.comp_bytes, created_at: r.created_at, messages, broken,
        };
      });
      // Jami ko'rsatkichlar bazadagi funksiyadan olinadi; u bo'lmasa, yuklangan qatorlardan hisoblanadi
      const t = !totals.error && Array.isArray(totals.data) && totals.data[0] ? totals.data[0] : null;
      if (totals.error) console.error("conversation_stats rpc", totals.error.message);
      return json({
        total: t ? Number(t.total) : rows.length,
        raw_bytes: t ? Number(t.raw_bytes) : rows.reduce((s, r) => s + r.raw_bytes, 0),
        comp_bytes: t ? Number(t.comp_bytes) : rows.reduce((s, r) => s + r.comp_bytes, 0),
        conversations: rows,
      });
    }

    // Buyurtmalar ro'yxati (faqat kalit bilan)
    if (route === "orders" && a1) {
      const biz = await authBiz(req, a1);
      const { data, error } = await db.from("orders").select("id, channel, customer, items, total, created_at")
        .eq("business_id", biz.id).order("created_at", { ascending: false }).limit(100);
      if (error) throw error;
      return json({ orders: data || [] });
    }

    // Telegram botni ulash: tokenni tekshirish va webhook o'rnatish
    if (route === "telegram" && a1 === "connect" && a2 && req.method === "POST") {
      limit("tgc:" + ipOf(req), 5, 60_000);
      const biz = await authBiz(req, a2);
      const { token } = await readJson(req, 2000);
      const t = String(token || "").trim();
      if (!/^\d{5,}:[A-Za-z0-9_-]{30,}$/.test(t)) throw new Bad("Token formati noto'g'ri (BotFather beradigan token)");
      const me = await tg(t, "getMe", {});
      if (!me.ok) throw new Bad("Telegram tokenni qabul qilmadi");
      const hook = await tg(t, "setWebhook", {
        url: `${FN_BASE}/tg/${biz.slug}`, secret_token: await tgSecret(t, biz.slug),
        allowed_updates: ["message", "callback_query"], drop_pending_updates: true,
      });
      if (!hook.ok) throw new Bad("Webhook o'rnatilmadi: " + str(hook.description, 200));
      const { error } = await db.from("businesses").update({ tg_token: t, tg_username: me.result.username }).eq("id", biz.id);
      if (error) {
        console.error("tg token save failed", error);
        await tg(t, "deleteWebhook", {});
        throw new Bad("Tokenni saqlab bo'lmadi, qayta urinib ko'ring", 500);
      }
      await tg(t, "setMyCommands", { commands: [{ command: "start", description: "Boshlash" }, { command: "katalog", description: "Katalog" }] });
      return json({ ok: true, username: me.result.username });
    }

    return json({ error: "Not found" }, 404);
  } catch (e) {
    if (e instanceof Bad) return json({ error: e.message }, e.status);
    console.error("api error", route, e);
    return json({ error: "Serverda xato yuz berdi, birozdan keyin urinib ko'ring" }, 500);
  }
});
