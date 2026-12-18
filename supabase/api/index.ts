// Rentcom — API (Supabase Edge Function, Deno muhiti)
// Yo'llar: /health, /business, /business/:slug, /auth/:slug, /log, /stats/:slug, /orders/:slug,
//         /telegram/connect/:slug, /tg/:slug (Telegram webhook)
// v3 yo'llari: /config, /admin/*, /keys/:slug, /v1/models, /v1/chat/completions, /chat/:slug, /ai/:slug,
//         /generate/:slug, /pbot (platforma boti webhooki)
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
  "Access-Control-Allow-Headers": "content-type, x-edit-key, x-admin-token, authorization, apikey",
  "Access-Control-Allow-Methods": "GET, POST, PUT, DELETE, OPTIONS",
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
const LOG_CHANNELS = ["web", "sayt", "panel-test", "miniapp"];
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

const BIZ_COLS = "id, slug, name, btype, model, system_prompt, qa, site, products, tg_username, tg_token, ollama_url, edit_key_hash, disabled, created_at";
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
  has_ollama: !!b.ollama_url, disabled: !!b.disabled, created_at: b.created_at,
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
  if (!biz || !biz.tg_token || biz.disabled) return json({ ok: true });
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
  // biznesning o'z serveri bo'lmasa — admin ulagan platforma modeli
  if (!answer) {
    try {
      if ((await getSetting("llm")).value.url) {
        const r = await llmChat([{ role: "system", content: bizSystem(biz) }, { role: "user", content: text }], ollamaName(biz.model), 320);
        if (r.text) { answer = r.text; source = "platform"; }
      }
    } catch (e) { console.error("platform llm failed", e); }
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

// =====================================================================
// v3: admin panel, shifrlangan sozlamalar, platforma inference serveri,
//     model API kalitlari (OpenAI bilan mos /v1) va rasm/video generator
// =====================================================================
const SITE_ORIGIN = "https://rentcom-ai.vercel.app";
const b64u = (u: Uint8Array) => Buffer.from(u).toString("base64url");
const randToken = (bytes = 32) => b64u(crypto.getRandomValues(new Uint8Array(bytes)));
// Vaqt bo'yicha teng solishtirish (xeshlarni solishtirishda vaqt orqali sizib chiqmasin)
function safeEq(a: string, b: string) {
  if (a.length !== b.length) return false;
  let r = 0;
  for (let k = 0; k < a.length; k++) r |= a.charCodeAt(k) ^ b.charCodeAt(k);
  return r === 0;
}

// ---- Parol: PBKDF2-SHA256, 150 000 marta, tasodifiy tuz bilan
const PBKDF2_ITER = 150_000;
async function pbkdf2(password: string, salt: Uint8Array, iter = PBKDF2_ITER) {
  const k = await crypto.subtle.importKey("raw", new TextEncoder().encode(password), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt, iterations: iter }, k, 256);
  return new Uint8Array(bits);
}
async function hashPassword(password: string) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  return `pbkdf2$${PBKDF2_ITER}$${b64u(salt)}$${b64u(await pbkdf2(password, salt))}`;
}
async function checkPassword(password: string, stored: string | null) {
  const [alg, iterS, saltS, hashS] = String(stored || "").split("$");
  if (alg !== "pbkdf2" || !saltS || !hashS) return false;
  const got = await pbkdf2(password, Buffer.from(saltS, "base64url"), Number(iterS) || PBKDF2_ITER);
  return safeEq(b64u(got), hashS);
}

// ---- Maxfiy sozlamalarni shifrlash: AES-GCM, kalit service role kalitidan HKDF bilan olinadi.
// Shifrlash kaliti kodda ham, bazada ham saqlanmaydi.
let aesKey: CryptoKey | null = null;
async function getAesKey() {
  if (aesKey) return aesKey;
  const base = await crypto.subtle.importKey("raw", new TextEncoder().encode(Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!), "HKDF", false, ["deriveKey"]);
  aesKey = await crypto.subtle.deriveKey(
    { name: "HKDF", hash: "SHA-256", salt: new TextEncoder().encode("rentcom-settings-v1"), info: new TextEncoder().encode("settings-secret") },
    base, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"],
  );
  return aesKey;
}
async function encSecret(obj: Record<string, string>) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, await getAesKey(), new TextEncoder().encode(JSON.stringify(obj))));
  const out = new Uint8Array(12 + ct.length);
  out.set(iv); out.set(ct, 12);
  return toHex(out);
}
async function decSecret(hex: string | null): Promise<Record<string, string>> {
  if (!hex) return {};
  try {
    const raw = new Uint8Array(fromHex(hex));
    const pt = await crypto.subtle.decrypt({ name: "AES-GCM", iv: raw.slice(0, 12) }, await getAesKey(), raw.slice(12));
    return JSON.parse(new TextDecoder().decode(pt));
  } catch (e) {
    console.error("settings decrypt failed", e);
    return {};
  }
}

// ---- Sozlamalar guruhlari: qaysi maydon oddiy, qaysi biri maxfiy
const SETTING_GROUPS: Record<string, { fields: string[]; secrets: string[] }> = {
  llm: { fields: ["url", "default_model"], secrets: ["key"] },        // OpenAI bilan mos inference server (Ollama /v1, vLLM, llama.cpp)
  image: { fields: ["url", "model"], secrets: ["key"] },              // rasm generatori (OpenAI images API bilan mos)
  video: { fields: ["url", "model"], secrets: ["key"] },              // video generatori (JSON POST)
  platform_bot: { fields: ["username"], secrets: ["token"] },         // Mini App ochadigan platforma boti
  landing: { fields: ["hero_title", "hero_sub", "notice"], secrets: [] }, // bosh sahifa matnlari
};
type Setting = { value: Record<string, string>; secret: Record<string, string> };
const settingsCache = new Map<string, { at: number; s: Setting }>();
async function getSetting(key: string): Promise<Setting> {
  const c = settingsCache.get(key);
  if (c && Date.now() - c.at < 30_000) return c.s;
  const { data, error } = await db.from("settings").select("value, secret").eq("key", key).maybeSingle();
  if (error) throw error;
  const s = { value: (data?.value || {}) as Record<string, string>, secret: await decSecret(data?.secret as string | null) };
  settingsCache.set(key, { at: Date.now(), s });
  return s;
}

// Admin kiritgan tashqi manzil (inference / generator): faqat ochiq https host (SSRF himoyasi), yo'l saqlanadi
function checkPublicUrl(v: unknown, label: string): string | null {
  const s = String(v ?? "").trim();
  if (!s) return null;
  let u: URL;
  try { u = new URL(s); } catch { throw new Bad(`${label} manzili noto'g'ri`); }
  if (u.search || u.hash) throw new Bad(`${label} manzilida ? yoki # bo'lmasin`);
  let origin: string | null;
  try { origin = checkOllamaUrl(u.origin); } catch { throw new Bad(`${label} manzili ochiq https domen bo'lishi kerak (IP, localhost va ichki tarmoq manzillari qabul qilinmaydi)`); }
  return origin + u.pathname.replace(/\/+$/, "");
}

// ---- Platforma inference serveri (OpenAI bilan mos /chat/completions)
async function llmChat(messages: { role: string; content: string }[], model: string, max_tokens = 400) {
  const s = await getSetting("llm");
  if (!s.value.url) throw new Bad("Platforma model serveri hali ulanmagan", 503);
  const r = await fetch(`${s.value.url}/chat/completions`, {
    method: "POST", redirect: "error", signal: AbortSignal.timeout(45_000),
    headers: { "Content-Type": "application/json", ...(s.secret.key ? { Authorization: `Bearer ${s.secret.key}` } : {}) },
    body: JSON.stringify({ model, messages, stream: false, temperature: 0.4, max_tokens }),
  });
  const body = await r.text();
  if (!r.ok) { console.error("llm backend", r.status, body.slice(0, 300)); throw new Bad("Model serveri xato qaytardi", 502); }
  if (body.length > 400_000) throw new Bad("Model javobi juda katta", 502);
  const j = JSON.parse(body);
  const text = j?.choices?.[0]?.message?.content;
  return { text: typeof text === "string" ? text.trim().slice(0, 6000) : "", tokens: Number(j?.usage?.total_tokens) || 0 };
}
const ollamaName = (id: string) => MODELS[id]?.ollama || "qwen2.5:1.5b";
const OPEN_MODELS = Object.values(MODELS).map((m) => m.ollama);

function bizSystem(biz: Record<string, unknown>) {
  const qa = ((biz.qa || []) as { q: string; a: string }[]).map((x) => `- S: ${x.q}\n  J: ${x.a}`).join("\n");
  const pr = ((biz.products || []) as { name: string; price: number; desc?: string }[])
    .map((p) => `- ${p.name}: ${money(p.price)}${p.desc ? " (" + p.desc + ")" : ""}`).join("\n");
  return `${biz.system_prompt || ""}\n\nMahsulot va narxlar:\n${pr || "-"}\n\nTez-tez so'raladigan savollar:\n${qa || "-"}\n\nQoidalar: faqat yuqoridagi ma'lumotlarga tayan, bilmasang o'ylab topma va operator bilan bog'lanishni taklif qil. Qisqa javob ber (2–4 gap).`;
}

// ---- Admin sessiyasi
async function adminSession(req: Request) {
  const t = req.headers.get("x-admin-token") || "";
  if (t.length < 20) throw new Bad("Admin sifatida kiring", 401);
  const { data, error } = await db.from("admin_sessions").select("expires_at").eq("token_hash", await sha256(t)).maybeSingle();
  if (error) throw error;
  if (!data || new Date(data.expires_at as string).getTime() < Date.now()) throw new Bad("Sessiya tugagan, qayta kiring", 401);
}
async function newAdminSession() {
  const token = randToken();
  await db.from("admin_sessions").delete().lt("expires_at", new Date().toISOString());
  const { error } = await db.from("admin_sessions").insert({ token_hash: await sha256(token), expires_at: new Date(Date.now() + 12 * 3600_000).toISOString() });
  if (error) throw error;
  return token;
}
function checkNewPassword(p: unknown) {
  const s = String(p ?? "");
  if (s.length < 10 || s.length > 200) throw new Bad("Parol kamida 10 ta belgidan iborat bo'lsin");
  return s;
}

// ---- Model API kaliti (Authorization: Bearer rk_...)
async function apiKeyAuth(req: Request) {
  const m = (req.headers.get("authorization") || "").match(/^Bearer\s+(rk_[A-Za-z0-9_-]{20,80})$/);
  if (!m) throw new Bad("API kalit kerak: Authorization: Bearer rk_...", 401);
  const { data, error } = await db.from("api_keys").select("id, business_id, revoked, businesses(disabled)")
    .eq("key_hash", await sha256(m[1])).maybeSingle();
  if (error) throw error;
  // deno-lint-ignore no-explicit-any
  const d = data as any;
  if (!d || d.revoked) throw new Bad("API kalit noto'g'ri yoki bekor qilingan", 401);
  if (d.businesses?.disabled) throw new Bad("Biznes vaqtincha to'xtatilgan", 403);
  return d as { id: string; business_id: string };
}
const oaiErr = (message: string, status: number) =>
  json({ error: { message, type: status === 401 ? "invalid_request_error" : status === 429 ? "rate_limit_error" : "api_error" } }, status);

// Platforma boti: /start bosilganda Mini App panelini ochadigan tugma yuboradi
async function handlePlatformBot(req: Request) {
  const s = await getSetting("platform_bot");
  const token = s.secret.token;
  if (!token) return json({ ok: true });
  const secret = (await sha256(`pbot:${token}`)).slice(0, 48);
  if (req.headers.get("x-telegram-bot-api-secret-token") !== secret) return json({ ok: false }, 403);
  const upd = await readJson(req, 100_000);
  // deno-lint-ignore no-explicit-any
  const msg = upd.message as any;
  if (msg?.chat?.id && typeof msg.text === "string") {
    await tg(token, "sendMessage", {
      chat_id: msg.chat.id,
      text: "Rentcom'ga xush kelibsiz! Biznesingiz paneli — chatbot, sayt, Telegram do'kon va kontent fabrikasi — shu yerda ochiladi 👇",
      reply_markup: { inline_keyboard: [[{ text: "📱 Panelni ochish", web_app: { url: `${SITE_ORIGIN}/app` } }], [{ text: "🌐 Rentcom sayti", url: SITE_ORIGIN }]] },
    });
  }
  return json({ ok: true });
}

// Rasm/video generatori javobidan natijani ajratib olish (faqat https havola yoki base64)
function pickMedia(j: Record<string, unknown>) {
  // deno-lint-ignore no-explicit-any
  const a = j as any;
  const d = Array.isArray(a?.data) ? a.data[0] : a;
  const b64 = d?.b64_json || d?.b64 || a?.b64 || a?.video_b64;
  const url = d?.url || a?.url || a?.video_url || a?.output?.[0];
  if (typeof b64 === "string" && b64.length > 100) return { b64: b64.slice(0, 15_000_000) };
  if (typeof url === "string" && /^https:\/\//.test(url)) return { url: url.slice(0, 2000) };
  return null;
}

// v3 yo'llari. null qaytsa — bu yo'l v3'ga tegishli emas.
async function routeV3(req: Request, url: URL, route: string, a1?: string, a2?: string, a3?: string): Promise<Response | null> {
  // Ommaviy konfiguratsiya: bosh sahifa matnlari va qaysi generatorlar ulangani (kalitlar emas!)
  if (route === "config" && req.method === "GET") {
    const [landing, llm, image, video, bot] = await Promise.all(["landing", "llm", "image", "video", "platform_bot"].map(getSetting));
    return json({
      landing: landing.value,
      llm: !!llm.value.url, image: !!image.value.url, video: !!video.value.url,
      image_model: image.value.model || null, video_model: video.value.model || null,
      bot_username: bot.secret.token ? bot.value.username || null : null,
      models: OPEN_MODELS,
    });
  }

  // ---------- Admin ----------
  if (route === "admin") {
    // Bir martalik sozlash tokeni bilan birinchi parolni o'rnatish
    if (a1 === "setup" && req.method === "POST") {
      limit("adm-setup:" + ipOf(req), 5, 15 * 60_000);
      const b = await readJson(req, 2000);
      const pass = checkNewPassword(b.password);
      const { data, error } = await db.from("admin_auth").select("setup_hash, setup_expires").eq("id", 1).maybeSingle();
      if (error) throw error;
      const tokHash = await sha256(String(b.token || ""));
      if (!data?.setup_hash || !safeEq(tokHash, data.setup_hash) || new Date(data.setup_expires as string).getTime() < Date.now()) {
        throw new Bad("Sozlash havolasi noto'g'ri yoki muddati o'tgan", 401);
      }
      const { error: e2 } = await db.from("admin_auth").update({ pass_hash: await hashPassword(pass), setup_hash: null, setup_expires: null, updated_at: new Date().toISOString() }).eq("id", 1);
      if (e2) throw e2;
      await db.from("admin_sessions").delete().gte("expires_at", "1970-01-01");
      return json({ token: await newAdminSession() });
    }
    if (a1 === "login" && req.method === "POST") {
      limit("adm-login:" + ipOf(req), 6, 15 * 60_000);
      limit("adm-login:all", 30, 15 * 60_000);
      const b = await readJson(req, 2000);
      const { data, error } = await db.from("admin_auth").select("pass_hash").eq("id", 1).maybeSingle();
      if (error) throw error;
      if (!data?.pass_hash || !(await checkPassword(String(b.password || ""), data.pass_hash as string))) throw new Bad("Parol noto'g'ri", 401);
      return json({ token: await newAdminSession() });
    }
    if (a1 === "logout" && req.method === "POST") {
      const t = req.headers.get("x-admin-token") || "";
      if (t) await db.from("admin_sessions").delete().eq("token_hash", await sha256(t));
      return json({ ok: true });
    }

    await adminSession(req);

    // Panel holati: sozlamalar (maxfiylari faqat "o'rnatilgan" belgisi bilan) va bizneslar
    if (a1 === "state" && req.method === "GET") {
      const { data: rows, error } = await db.from("settings").select("key, value, secret, updated_at");
      if (error) throw error;
      const settings: Record<string, unknown> = {};
      for (const g of Object.keys(SETTING_GROUPS)) {
        const r = (rows || []).find((x) => x.key === g);
        const sec = await decSecret((r?.secret as string) || null);
        settings[g] = {
          value: r?.value || {},
          secrets: Object.fromEntries(SETTING_GROUPS[g].secrets.map((k) => [k, sec[k] ? "•••• " + String(sec[k]).slice(-4) : null])),
          updated_at: r?.updated_at || null,
        };
      }
      const [{ data: biz, error: e1 }, { data: keys, error: e2 }] = await Promise.all([
        db.from("businesses").select("id, slug, name, btype, tg_username, disabled, created_at").order("created_at", { ascending: false }).limit(500),
        db.from("api_keys").select("business_id, requests, revoked"),
      ]);
      if (e1) throw e1;
      if (e2) throw e2;
      const businesses = (biz || []).map((x) => {
        const ks = (keys || []).filter((k) => k.business_id === x.id);
        return { slug: x.slug, name: x.name, btype: x.btype, tg_username: x.tg_username, disabled: x.disabled, created_at: x.created_at,
          api_keys: ks.filter((k) => !k.revoked).length, api_requests: ks.reduce((s, k) => s + Number(k.requests || 0), 0) };
      });
      return json({ settings, businesses, models: OPEN_MODELS });
    }

    // Sozlama guruhini saqlash. Maxfiy maydon bo'sh yuborilsa — eskisi qoladi; clear=[...] bilan o'chiriladi.
    if (a1 === "settings" && req.method === "PUT") {
      const b = await readJson(req, 20_000);
      const g = String(b.group || "");
      const def = SETTING_GROUPS[g];
      if (!def) throw new Bad("Sozlama guruhi noto'g'ri");
      const inV = (b.value || {}) as Record<string, unknown>;
      const inS = (b.secret || {}) as Record<string, unknown>;
      const clear = Array.isArray(b.clear) ? b.clear.map(String) : [];
      const value: Record<string, string> = {};
      for (const f of def.fields) {
        let v = str(inV[f], g === "landing" ? 400 : 300).trim();
        if (f === "url" && v) v = checkPublicUrl(v, "Server")!;
        if (v) value[f] = v;
      }
      const cur = await getSetting(g);
      const secret: Record<string, string> = { ...cur.secret };
      for (const f of def.secrets) {
        const v = str(inS[f], 500).trim();
        if (v) secret[f] = v;
        if (clear.includes(f)) delete secret[f];
      }
      // Platforma boti: tokenni tekshirish, webhook va menyu tugmasini (Mini App) o'rnatish
      if (g === "platform_bot") {
        if (secret.token && secret.token !== cur.secret.token) {
          if (!/^\d{5,}:[A-Za-z0-9_-]{30,}$/.test(secret.token)) throw new Bad("Bot token formati noto'g'ri");
          const me = await tg(secret.token, "getMe", {});
          if (!me.ok) throw new Bad("Telegram tokenni qabul qilmadi");
          value.username = me.result.username;
          const hook = await tg(secret.token, "setWebhook", {
            url: `${FN_BASE}/pbot`, secret_token: (await sha256(`pbot:${secret.token}`)).slice(0, 48),
            allowed_updates: ["message"], drop_pending_updates: true,
          });
          if (!hook.ok) throw new Bad("Webhook o'rnatilmadi: " + str(hook.description, 200));
          await tg(secret.token, "setChatMenuButton", { menu_button: { type: "web_app", text: "Panel", web_app: { url: `${SITE_ORIGIN}/app` } } });
        } else if (secret.token) {
          value.username = cur.value.username || "";
        }
        if (!secret.token && cur.secret.token) await tg(cur.secret.token, "deleteWebhook", {});
      }
      const hasSecret = Object.keys(secret).length > 0;
      const { error } = await db.from("settings").upsert({
        key: g, value, secret: hasSecret ? await encSecret(secret) : null, updated_at: new Date().toISOString(),
      });
      if (error) throw error;
      settingsCache.delete(g);
      return json({ ok: true });
    }

    // Biznesni to'xtatish / qayta yoqish
    if (a1 === "business" && a2 && a3 === "toggle" && req.method === "POST") {
      const biz = await getBiz(a2, "id, disabled");
      if (!biz) throw new Bad("Biznes topilmadi", 404);
      const { error } = await db.from("businesses").update({ disabled: !biz.disabled }).eq("id", biz.id);
      if (error) throw error;
      return json({ ok: true, disabled: !biz.disabled });
    }

    // Inference serverni sinash (kalit brauzerga chiqmaydi, faqat natija)
    if (a1 === "test" && a2 === "llm" && req.method === "POST") {
      const s = await getSetting("llm");
      const r = await llmChat([{ role: "user", content: "Salom! Bir gapda o'zingni tanishtir." }], s.value.default_model || "qwen2.5:1.5b", 80);
      return json({ ok: true, text: r.text });
    }

    if (a1 === "password" && req.method === "PUT") {
      const b = await readJson(req, 2000);
      const { data, error } = await db.from("admin_auth").select("pass_hash").eq("id", 1).maybeSingle();
      if (error) throw error;
      if (!(await checkPassword(String(b.old || ""), data?.pass_hash as string))) throw new Bad("Joriy parol noto'g'ri", 401);
      const { error: e2 } = await db.from("admin_auth").update({ pass_hash: await hashPassword(checkNewPassword(b.new)), updated_at: new Date().toISOString() }).eq("id", 1);
      if (e2) throw e2;
      await db.from("admin_sessions").delete().gte("expires_at", "1970-01-01");
      return json({ token: await newAdminSession() });
    }
    return json({ error: "Not found" }, 404);
  }

  // ---------- Biznes egasining API kalitlari ----------
  if (route === "keys" && a1) {
    const biz = await authBiz(req, a1);
    if (req.method === "GET") {
      const { data, error } = await db.from("api_keys").select("id, name, prefix, created_at, last_used_at, requests, tokens, revoked")
        .eq("business_id", biz.id).order("created_at", { ascending: false });
      if (error) throw error;
      return json({ keys: data || [], base_url: `${FN_BASE}/v1`, models: OPEN_MODELS });
    }
    if (req.method === "POST") {
      limit("keys:" + a1, 10, 60 * 60_000);
      const b = await readJson(req, 2000);
      const name = str(b.name, 60).trim() || "Kalit";
      const { count, error: ce } = await db.from("api_keys").select("id", { count: "exact", head: true }).eq("business_id", biz.id).eq("revoked", false);
      if (ce) throw ce;
      if ((count || 0) >= 10) throw new Bad("Faol kalitlar soni 10 tadan oshmasin");
      const key = "rk_" + randToken(24);
      const { data, error } = await db.from("api_keys").insert({ business_id: biz.id, name, key_hash: await sha256(key), prefix: key.slice(0, 7) + "…" + key.slice(-4) })
        .select("id").single();
      if (error) throw error;
      return json({ id: data.id, key });
    }
    if (req.method === "DELETE" && a2) {
      const { error } = await db.from("api_keys").update({ revoked: true }).eq("id", a2).eq("business_id", biz.id);
      if (error) throw error;
      return json({ ok: true });
    }
  }

  // ---------- OpenAI bilan mos model API ----------
  if (route === "v1") {
    try {
      if (a1 === "models" && req.method === "GET") {
        return json({ object: "list", data: OPEN_MODELS.map((id) => ({ id, object: "model", owned_by: "rentcom" })) });
      }
      if (a1 === "chat" && a2 === "completions" && req.method === "POST") {
        const k = await apiKeyAuth(req);
        limit("v1:" + k.id, 60, 60_000);
        const b = await readJson(req, 200_000);
        const model = String(b.model || "");
        if (!OPEN_MODELS.includes(model)) throw new Bad(`Model topilmadi. Mavjud: ${OPEN_MODELS.join(", ")}`, 404);
        const messages = (Array.isArray(b.messages) ? b.messages : []).slice(-40)
          .filter((m) => m && typeof m === "object")
          .map((m) => {
            const o = m as Record<string, unknown>;
            return { role: ["system", "assistant"].includes(String(o.role)) ? String(o.role) : "user", content: str(o.content, 8000) };
          }).filter((m) => m.content);
        if (!messages.length) throw new Bad("messages bo'sh");
        if (b.stream) throw new Bad("stream hozircha qo'llab-quvvatlanmaydi, stream:false yuboring");
        const max = Math.min(Math.max(Number(b.max_tokens) || 512, 1), 2048);
        const r = await llmChat(messages, model, max);
        await db.rpc("bump_api_key", { p_id: k.id, p_tokens: r.tokens });
        return json({
          id: "chatcmpl-" + randToken(9), object: "chat.completion", created: Math.floor(Date.now() / 1000), model,
          choices: [{ index: 0, message: { role: "assistant", content: r.text }, finish_reason: "stop" }],
          usage: { total_tokens: r.tokens },
        });
      }
      return oaiErr("Not found", 404);
    } catch (e) {
      if (e instanceof Bad) return oaiErr(e.message, e.status);
      throw e;
    }
  }

  // ---------- Sayt chatboti uchun server javobi (platforma modeli ulangan bo'lsa) ----------
  if (route === "chat" && a1 && req.method === "POST") {
    limit("chat:" + ipOf(req), 20, 60_000);
    limit("chat-biz:" + a1, 300, 60 * 60_000);
    const biz = await getBiz(a1);
    if (!biz || biz.disabled) throw new Bad("Biznes topilmadi", 404);
    const msgs = normMessages((await readJson(req, 60_000)).messages).slice(-8).map((m) => ({ role: m.role, content: m.content }));
    if (!msgs.length) throw new Bad("messages kerak");
    const r = await llmChat([{ role: "system", content: bizSystem(biz) }, ...msgs], ollamaName(biz.model), 320);
    return json({ text: r.text || "...", model: ollamaName(biz.model) });
  }

  // ---------- Egasi uchun erkin AI so'rovi (kontent fabrikasi matnlari) ----------
  if (route === "ai" && a1 && req.method === "POST") {
    const biz = await authBiz(req, a1);
    limit("ai:" + a1, 20, 60_000);
    const b = await readJson(req, 30_000);
    const prompt = str(b.prompt, 4000).trim();
    if (!prompt) throw new Bad("prompt kerak");
    const r = await llmChat([
      { role: "system", content: "Sen o'zbek tilida (lotin) yozadigan SMM mutaxassisisan. Javobni faqat o'zbek tilida yoz." },
      { role: "user", content: prompt },
    ], ollamaName(biz.model), 600);
    return json({ text: r.text, model: ollamaName(biz.model) });
  }

  // ---------- Kontent fabrikasi: rasm va video generatsiya (admin ulagan GPU server orqali) ----------
  if (route === "generate" && a1 && req.method === "POST") {
    const biz = await authBiz(req, a1);
    if (biz.disabled) throw new Bad("Biznes vaqtincha to'xtatilgan", 403);
    limit("gen:" + a1, 10, 10 * 60_000);
    const b = await readJson(req, 10_000);
    const kind = b.kind === "video" ? "video" : "image";
    const prompt = str(b.prompt, 1500).trim();
    if (!prompt) throw new Bad("Prompt kerak");
    const s = await getSetting(kind);
    if (!s.value.url) throw new Bad(kind === "image" ? "Rasm generatori hali ulanmagan (admin GPU serverni sozlashi kerak)" : "Video generatori hali ulanmagan (admin GPU serverni sozlashi kerak)", 503);
    const payload = kind === "image"
      ? { model: s.value.model || "flux.1-schnell", prompt, n: 1, size: "1024x1024", response_format: "b64_json" }
      : { model: s.value.model || "wan2.1-t2v-1.3b", prompt };
    const r = await fetch(s.value.url, {
      method: "POST", redirect: "error", signal: AbortSignal.timeout(120_000),
      headers: { "Content-Type": "application/json", ...(s.secret.key ? { Authorization: `Bearer ${s.secret.key}` } : {}) },
      body: JSON.stringify(payload),
    });
    const text = await r.text();
    if (!r.ok) { console.error("gen backend", kind, r.status, text.slice(0, 300)); throw new Bad("Generator server xato qaytardi", 502); }
    if (text.length > 20_000_000) throw new Bad("Natija juda katta", 502);
    let j: Record<string, unknown>;
    try { j = JSON.parse(text); } catch { throw new Bad("Generator javobi JSON emas", 502); }
    const media = pickMedia(j);
    if (!media) throw new Bad("Generator natija qaytarmadi", 502);
    return json({ kind, model: payload.model, ...media });
  }

  return null;
}

// ---- Asosiy marshrutlash (router)
Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  const url = new URL(req.url);
  const parts = url.pathname.split("/").filter(Boolean);
  const i = parts.indexOf("api");
  const [route, a1, a2, a3] = parts.slice(i + 1);

  // Telegram har doim 200 javob olishi kerak, aks holda u bir xil xabarni qayta-qayta yuboradi.
  if (route === "tg" && a1 && req.method === "POST") {
    try { return await handleTelegram(req, a1); } catch (e) {
      console.error("telegram webhook error", e);
      return json({ ok: true });
    }
  }
  if (route === "pbot" && req.method === "POST") {
    try { return await handlePlatformBot(req); } catch (e) {
      console.error("platform bot webhook error", e);
      return json({ ok: true });
    }
  }

  try {
    const v3 = await routeV3(req, url, route, a1, a2, a3);
    if (v3) return v3;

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
      const biz = await getBiz(String(b.slug || ""), "id, disabled");
      if (!biz || biz.disabled) throw new Bad("Biznes topilmadi", 404);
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
