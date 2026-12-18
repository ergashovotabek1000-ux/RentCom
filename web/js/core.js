/* Rentcom — umumiy modul: bosh sahifa, Mini App panel va admin panel shu fayldan foydalanadi.
   Bu yerda maxfiy kalit yo'q: API manzili ochiq, biznes kaliti foydalanuvchi qurilmasida saqlanadi. */
export const API = 'https://exfyyzapaxpdnainamax.supabase.co/functions/v1/api';
export const ORIGIN = 'https://rentcom-ai.vercel.app';
export const $ = (s, r = document) => r.querySelector(s);
export const $$ = (s, r = document) => [...r.querySelectorAll(s)];
export const h = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
export const fmt = (n) => new Intl.NumberFormat('ru-RU').format(Math.round(n || 0));
export const kb = (b) => (b < 1024 ? b + ' B' : (b / 1024).toFixed(1) + ' KB');

/* Qisqa xabar (toast): sahifada #toast bo'lmasa o'zi yaratadi */
let toastT = 0;
export function toast(t, ms = 2800) {
  let d = document.getElementById('toast');
  if (!d) { d = document.createElement('div'); d.id = 'toast'; d.className = 'toast'; d.setAttribute('role', 'status'); d.setAttribute('aria-live', 'polite'); document.body.append(d); }
  d.textContent = t; clearTimeout(toastT); toastT = setTimeout(() => (d.textContent = ''), ms);
}

/* API'ga so'rov: vaqt chegarasi bilan, xato matni foydalanuvchiga tushunarli qilib qaytadi */
export async function api(path, opt = {}) {
  const ctl = new AbortController(); const tm = setTimeout(() => ctl.abort(), opt.timeout || 25000);
  let r;
  try { r = await fetch(API + path, { ...opt, signal: ctl.signal, headers: { 'content-type': 'application/json', ...(opt.headers || {}) } }); }
  catch (e) { throw new Error(e.name === 'AbortError' ? "Server javob bermadi. Qayta urinib ko'ring." : 'Internet aloqasini tekshiring'); }
  finally { clearTimeout(tm); }
  const j = await r.json().catch(() => ({}));
  if (!r.ok) { const err = new Error(j.error?.message || j.error || j.message || 'Xato ' + r.status); err.status = r.status; throw err; }
  return j;
}

/* Biznes tahrirlash kaliti: shu qurilmada (localStorage) saqlanadi. Kalit nomi eski versiya bilan bir xil. */
export const keyOf = (slug) => localStorage.getItem('bb_key_' + slug);
export const setKey = (slug, k) => (k ? localStorage.setItem('bb_key_' + slug, k) : localStorage.removeItem('bb_key_' + slug));
export const myBizList = () => Object.keys(localStorage).filter((k) => k.startsWith('bb_key_')).map((k) => k.slice(7));
export const authH = (slug) => ({ 'x-edit-key': keyOf(slug) || '' });

/* Platforma konfiguratsiyasi (qaysi generatorlar ulangan, bosh sahifa matnlari). Kalitlar bu yerga kelmaydi. */
let cfgP = null;
export const getConfig = () => (cfgP ||= api('/config').catch(() => ({ landing: {}, llm: false, image: false, video: false, models: [] })));

/* ---------------- Ochiq modellar katalogi ---------------- */
export const MODELS = [
  { id: 'Qwen2.5-1.5B-Instruct-q4f16_1-MLC', name: 'Qwen 2.5 · 1.5B', org: 'Alibaba', vram: 1630, uz: "O'rtacha", speed: 'Tez', rec: true, note: 'Tavsiya: tezlik va sifat balansi' },
  { id: 'Qwen2.5-0.5B-Instruct-q4f16_1-MLC', name: 'Qwen 2.5 · 0.5B', org: 'Alibaba', vram: 945, uz: 'Past', speed: 'Juda tez', note: 'Zaif kompyuter va tez demo uchun' },
  { id: 'Qwen2.5-3B-Instruct-q4f16_1-MLC', name: 'Qwen 2.5 · 3B', org: 'Alibaba', vram: 2505, uz: 'Yaxshi', speed: "O'rtacha", note: 'Sifatliroq javob, kuchliroq kompyuter' },
  { id: 'gemma-2-2b-it-q4f16_1-MLC', name: 'Gemma 2 · 2B', org: 'Google', vram: 1895, uz: 'Yaxshi', speed: "O'rtacha", note: "Ko'p tilli, muloyim uslub" },
  { id: 'Llama-3.2-1B-Instruct-q4f16_1-MLC', name: 'Llama 3.2 · 1B', org: 'Meta', vram: 879, uz: 'Past', speed: 'Juda tez', note: 'Ingliz/rus tilida yaxshi' },
  { id: 'Llama-3.2-3B-Instruct-q4f16_1-MLC', name: 'Llama 3.2 · 3B', org: 'Meta', vram: 2264, uz: "O'rtacha", speed: "O'rtacha", note: 'Universal' },
  { id: 'Phi-3.5-mini-instruct-q4f16_1-MLC', name: 'Phi 3.5 mini · 3.8B', org: 'Microsoft', vram: 3672, uz: "O'rtacha", speed: 'Sekin', note: 'Mantiq va hisob-kitobga kuchli' },
  { id: 'SmolLM2-360M-Instruct-q4f16_1-MLC', name: 'SmolLM2 · 360M', org: 'Hugging Face', vram: 376, uz: 'Juda past', speed: 'Juda tez', note: 'Faqat inglizcha, eng yengil' },
];
export const modelOf = (id) => MODELS.find((m) => m.id === id) || MODELS[0];
export const gb = (mb) => (mb / 1024).toFixed(1);


/* Kontent fabrikasi uchun mos ochiq (lokal o'rnatiladigan) modellar. Hammasi GPU serverda ishlaydi;
   qaysi biri ulanganini admin panelda administrator belgilaydi. */
export const MEDIA_MODELS = {
  image: [
    { id: 'flux.1-schnell', name: 'FLUX.1 [schnell]', org: 'Black Forest Labs', note: '1–4 qadamda tez rasm, matnni yaxshi chizadi' },
    { id: 'sd-3.5-large-turbo', name: 'Stable Diffusion 3.5 Large Turbo', org: 'Stability AI', note: 'Yuqori sifat, kam qadam' },
    { id: 'sd-3.5-medium', name: 'Stable Diffusion 3.5 Medium', org: 'Stability AI', note: "O'rtacha GPU uchun muvozanat" },
    { id: 'sdxl-turbo', name: 'SDXL-Turbo', org: 'Stability AI', note: 'Bir qadamda, eng tez prototip' },
    { id: 'pixart-sigma', name: 'PixArt-Σ', org: 'PixArt', note: "Yuqori aniqlikdagi poster va banner" },
  ],
  video: [
    { id: 'wan2.1-t2v-1.3b', name: 'Wan 2.1 T2V · 1.3B', org: 'Alibaba', note: 'Yengil, oddiy GPU uchun qisqa roliklar' },
    { id: 'wan2.1-t2v-14b', name: 'Wan 2.1 T2V · 14B', org: 'Alibaba', note: 'Sifatli, kuchli GPU kerak' },
    { id: 'ltx-video', name: 'LTX-Video', org: 'Lightricks', note: 'Juda tez generatsiya, Reels uchun qulay' },
    { id: 'hunyuanvideo', name: 'HunyuanVideo', org: 'Tencent', note: 'Kinematografik sifat, og\'ir model' },
    { id: 'cogvideox-5b', name: 'CogVideoX-5B', org: 'Zhipu AI', note: '6 soniyalik roliklar' },
    { id: 'mochi-1', name: 'Mochi 1', org: 'Genmo', note: 'Harakati silliq roliklar' },
  ],
};
/* Model API mahsulotidagi model nomlari (Ollama nomlari; /v1/models shu ro'yxatni qaytaradi) */
export const OLLAMA_OF = {
  'Qwen2.5-0.5B-Instruct-q4f16_1-MLC': 'qwen2.5:0.5b', 'Qwen2.5-1.5B-Instruct-q4f16_1-MLC': 'qwen2.5:1.5b', 'Qwen2.5-3B-Instruct-q4f16_1-MLC': 'qwen2.5:3b',
  'Llama-3.2-1B-Instruct-q4f16_1-MLC': 'llama3.2:1b', 'Llama-3.2-3B-Instruct-q4f16_1-MLC': 'llama3.2:3b', 'gemma-2-2b-it-q4f16_1-MLC': 'gemma2:2b',
  'Phi-3.5-mini-instruct-q4f16_1-MLC': 'phi3.5', 'SmolLM2-360M-Instruct-q4f16_1-MLC': 'smollm2:360m',
};

/* ---------------- Biznes turlari va shablonlar ---------------- */
export const TYPES = {
  kafe: { label: 'Kafe / restoran', emoji: '🍽️', theme: { primary: '#b45309', bg: '#fffbf5', text: '#2b1d12', font: 'Playfair Display' } },
  salon: { label: "Go'zallik saloni", emoji: '💅', theme: { primary: '#be185d', bg: '#fff7fa', text: '#2a1020', font: 'Lora' } },
  dokon: { label: "Onlayn do'kon", emoji: '🛍️', theme: { primary: '#4f46e5', bg: '#f8f9ff', text: '#111827', font: 'Inter' } },
  xizmat: { label: "Qurilish va ta'mir", emoji: '🛠️', theme: { primary: '#c2410c', bg: '#fafaf9', text: '#1c1917', font: 'Montserrat' } },
  talim: { label: "O'quv markazi", emoji: '🎓', theme: { primary: '#0f766e', bg: '#f6fdfb', text: '#0f2a26', font: 'Nunito' } },
};
export const SEED = {
  kafe: {
    hero: ['Har kuni yangi, mazali va issiq taomlar', "Milliy va zamonaviy oshxona. Shahar bo'ylab 40 daqiqada yetkazib beramiz.", "Menyuni ko'rish"],
    feats: [['🔥', 'Tandir va qozon', 'Taomlar har kuni ertalab yangidan tayyorlanadi'], ['🛵', 'Tez yetkazish', 'Shahar ichida 40 daqiqada'], ['👨‍👩‍👧', 'Oilaviy muhit', 'Bolalar burchagi va keng zal']],
    about: "Biz 2015-yildan beri mehmonlarni uy taomlari bilan siylaymiz. Go'sht va sabzavotlar mahalliy fermerlardan keladi.",
    gal: [['🍲', 'Osh'], ['🥟', 'Somsa'], ['🍵', 'Choy'], ['🍰', 'Desertlar']],
    rev: [['Dilnoza', 'Oshi juda mazali, xizmat tez!'], ['Jasur', 'Oilam bilan har dam olish kuni kelamiz.']],
    products: [['Navoiy oshi', 35000, "Qozonda, mol go'shti bilan"], ["Lag'mon", 32000, "Qo'lda cho'zilgan xamir"], ['Tandir somsa', 8000, "Go'shtli, issiq"], ['Kapuchino', 18000, 'Yangi qovurilgan qahva']],
    q: { hours: '09:00 – 23:00, har kuni', delivery: "Bor, shahar ichida 40 daqiqa, 150 000 so'mdan yuqori buyurtmaga bepul", payment: 'Naqd, Click, Payme, karta' },
  },
  salon: {
    hero: ["O'zingizni yangidan kashf eting", "Soch, tirnoq va teri parvarishi bo'yicha tajribali ustalar.", 'Yozilish'],
    feats: [['✂️', 'Tajribali ustalar', '10 yillik tajriba'], ['🌿', 'Sifatli vositalar', 'Sertifikatlangan brendlar'], ['📅', 'Onlayn yozilish', "Qulay vaqtni o'zingiz tanlang"]],
    about: "Salonimiz ayollar va erkaklar uchun to'liq go'zallik xizmatlarini taklif etadi. Har bir mijozga alohida yondashuv.",
    gal: [['💇‍♀️', 'Soch'], ['💅', 'Manikyur'], ['🧖‍♀️', 'Parvarish'], ['💄', 'Makiyaj']],
    rev: [['Madina', "Ustalar juda e'tiborli, natijadan xursandman."], ['Sevara', 'Manikyur 3 haftadan beri yangidek turibdi!']],
    products: [['Soch turmagi', 80000, 'Yuvish va ukladka bilan'], ['Manikyur + gel lak', 120000, 'Kafolat 2 hafta'], ['Yuz parvarishi', 250000, '60 daqiqalik protsedura']],
    q: { hours: '10:00 – 20:00, dushanbadan shanbagacha', delivery: "Uyga chiqish xizmati bor (qo'shimcha 50 000 so'm)", payment: 'Naqd, karta, Click' },
  },
  dokon: {
    hero: ['Gadjetlar va aksessuarlar — kafolat bilan', "Original mahsulotlar, 1 yillik kafolat va O'zbekiston bo'ylab yetkazib berish.", 'Katalog'],
    feats: [['✅', 'Original', 'Rasmiy distribyutorlardan'], ['🚚', 'Yetkazib berish', 'Viloyatlarga 1–3 kunda'], ['🔁', 'Qaytarish', '14 kun ichida']],
    about: "Onlayn do'konimiz texnika va aksessuarlarni qulay narxda yetkazib beradi. Buyurtmani sayt yoki Telegram bot orqali bering.",
    gal: [['🎧', 'Audio'], ['⌚', 'Soatlar'], ['🔋', 'Quvvat'], ['📱', 'Aksessuar']],
    rev: [['Aziz', 'Buyurtma ertasiga keldi, original ekan.'], ['Nodira', 'Narxi bozordan arzon chiqdi.']],
    products: [['Simsiz quloqchin', 189000, 'Shovqinni pasaytirish, 24 soat'], ['Smart soat', 349000, 'Puls, qadam, xabarlar'], ['Powerbank 20 000 mAh', 129000, 'Tez quvvatlash']],
    q: { hours: 'Onlayn 24/7, operator 09:00 – 21:00', delivery: "Shahar ichida bepul, viloyatlarga 25 000 so'm", payment: 'Click, Payme, karta, naqd (yetkazganda)' },
  },
  xizmat: {
    hero: ["Uyingizni kalit topshirish ta'miri", 'Smeta bepul. Sifat va muddatga kafolat beramiz.', 'Bepul smeta'],
    feats: [['📐', "Bepul o'lchov", 'Usta bepul keladi'], ['🧱', 'Sifatli material', 'Ishonchli yetkazib beruvchilar'], ['🛡️', 'Kafolat', 'Ishlarga 2 yil kafolat']],
    about: "Jamoamiz 8 yildan beri kvartira va xususiy uylarni ta'mirlaydi: kafel, gipsokarton, elektr va santexnika.",
    gal: [['🛁', 'Hammom'], ['🍳', 'Oshxona'], ['🛋️', 'Mehmonxona'], ['💡', 'Elektr']],
    rev: [['Sardor', 'Muddatidan oldin tugatishdi, toza ishlashadi.'], ['Gulnora', "Smeta aniq bo'ldi, qo'shimcha xarajat chiqmadi."]],
    products: [['Kafel yotqizish (m²)', 60000, 'Material alohida'], ['Gipsokarton shift (m²)', 75000, 'Karkas bilan'], ['Elektr montaj (nuqta)', 45000, 'Rozetka, chiroq']],
    q: { hours: '08:00 – 19:00, yakshanbadan tashqari', delivery: "Usta viloyat bo'ylab chiqadi, o'lchov bepul", payment: 'Bosqichma-bosqich: 30% oldindan, qolgani ish yakunida' },
  },
  talim: {
    hero: ['Bilim — kelajagingizga eng yaxshi sarmoya', 'IELTS, matematika va IT kurslari. Birinchi dars bepul.', 'Bepul darsga yozilish'],
    feats: [['👩‍🏫', 'Kuchli ustozlar', "IELTS 8.0+ va olimpiada g'oliblari"], ['👥', 'Kichik guruhlar', '8 kishigacha'], ['📊', 'Natija nazorati', 'Har oy test va hisobot']],
    about: "O'quv markazimiz 2018-yildan beri o'quvchilarni xalqaro imtihonlar va oliygohlarga tayyorlaydi.",
    gal: [['📚', 'Kutubxona'], ['💻', 'IT xona'], ['🧪', 'Laboratoriya'], ['🏆', 'Natijalar']],
    rev: [['Bekzod', '6 oyda IELTS 7.0 oldim!'], ['Ota-ona', 'Farzandimning bahosi sezilarli yaxshilandi.']],
    products: [['IELTS kursi (oy)', 600000, 'Haftada 3 dars'], ['Matematika (oy)', 400000, 'Abituriyentlar uchun'], ['IT asoslari (oy)', 500000, 'Python va web']],
    q: { hours: '09:00 – 20:00, dushanbadan shanbagacha', delivery: 'Onlayn darslar ham bor', payment: "Naqd, karta, Click; oylik to'lov" },
  },
};
/* Biznes turiga mos tayyor sayt bloklarini yaratish */
export function seedSite(type, name, contact = {}) {
  const s = SEED[type];
  return {
    theme: { ...TYPES[type].theme },
    blocks: [
      { type: 'hero', title: s.hero[0], subtitle: s.hero[1], cta: s.hero[2], kicker: name },
      { type: 'features', title: 'Nega aynan biz?', items: s.feats.map(([icon, title, text]) => ({ icon, title, text })) },
      { type: 'products', title: type === 'kafe' ? 'Menyu' : type === 'talim' ? 'Kurslar' : type === 'dokon' ? 'Katalog' : 'Xizmatlar va narxlar' },
      { type: 'about', title: 'Biz haqimizda', text: s.about },
      { type: 'gallery', title: 'Galereya', items: s.gal.map(([emoji, caption]) => ({ emoji, caption })) },
      { type: 'reviews', title: 'Mijozlar fikri', items: s.rev.map(([name, text]) => ({ name, text })) },
      { type: 'contact', title: "Biz bilan bog'laning", phone: contact.phone || '+998 90 000 00 00', address: contact.address || 'Navoiy shahri', hours: s.q.hours },
    ],
  };
}
export const seedProducts = (type) => SEED[type].products.map(([name, price, desc]) => ({ name, price, desc }));
export const BLOCK_LIB = {
  hero: () => ({ type: 'hero', title: 'Yangi sarlavha', subtitle: 'Qisqa tavsif matni', cta: 'Batafsil', kicker: '' }),
  features: () => ({ type: 'features', title: 'Afzalliklar', items: [{ icon: '⭐', title: 'Afzallik', text: 'Tavsif' }, { icon: '⚡', title: 'Afzallik', text: 'Tavsif' }, { icon: '💎', title: 'Afzallik', text: 'Tavsif' }] }),
  products: () => ({ type: 'products', title: 'Mahsulotlar' }),
  about: () => ({ type: 'about', title: 'Biz haqimizda', text: 'Kompaniya haqida matn' }),
  gallery: () => ({ type: 'gallery', title: 'Galereya', items: [{ emoji: '📷', caption: 'Rasm' }, { emoji: '🖼️', caption: 'Rasm' }, { emoji: '✨', caption: 'Rasm' }] }),
  reviews: () => ({ type: 'reviews', title: 'Mijozlar fikri', items: [{ name: 'Mijoz', text: 'Fikr matni' }] }),
  cta: () => ({ type: 'cta', title: 'Bugun buyurtma bering', text: 'Chegirma faqat shu hafta', button: 'Buyurtma' }),
  contact: () => ({ type: 'contact', title: 'Aloqa', phone: '+998', address: 'Manzil', hours: '09:00 – 18:00' }),
};
export const BLOCK_NAMES = { hero: 'Bosh ekran', features: 'Afzalliklar', products: 'Mahsulot / narxlar', about: 'Biz haqimizda', gallery: 'Galereya', reviews: 'Sharhlar', cta: 'Chaqiruv (aksiya)', contact: 'Aloqa' };

/* ---------------- Mavzu (rang va shrift) ---------------- */
export const FONTS = ['Playfair Display', 'Lora', 'Montserrat', 'Nunito', 'Inter'];
const HEXC = /^#[0-9a-fA-F]{6}$/;
const DEF_THEME = { primary: '#4f46e5', bg: '#ffffff', text: '#111827', font: 'Inter' };
/* Mavzu qiymatlari style atributiga tushadi, shuning uchun faqat xavfsiz qiymatlar o'tadi (saqlangan XSS'dan himoya) */
export function safeTheme(t = {}) {
  return {
    primary: HEXC.test(t.primary) ? t.primary : DEF_THEME.primary,
    bg: HEXC.test(t.bg) ? t.bg : DEF_THEME.bg,
    text: HEXC.test(t.text) ? t.text : DEF_THEME.text,
    font: FONTS.includes(t.font) ? t.font : DEF_THEME.font,
  };
}
const FONT_CSS = { 'Playfair Display': 'Playfair+Display:wght@600;700', Lora: 'Lora:wght@500;600', Montserrat: 'Montserrat:wght@600;700;800', Nunito: 'Nunito:wght@600;700;800' };
export function loadFont(f) {
  if (!FONT_CSS[f] || document.querySelector(`link[data-font="${f}"]`)) return;
  const l = document.createElement('link'); l.rel = 'stylesheet'; l.dataset.font = f;
  l.href = `https://fonts.googleapis.com/css2?family=${FONT_CSS[f]}&display=swap`; document.head.append(l);
}
export const siteStyle = (t0) => { const t = safeTheme(t0); loadFont(t.font); return `--p:${t.primary};--sbg:${t.bg};--stx:${t.text};--sf:'${t.font}'`; };

/* ---------------- Sayt renderer (Mini App muharriri va ommaviy sayt uchun bitta) ---------------- */
const tgOf = (biz) => (biz.tg_username ? `https://t.me/${biz.tg_username}` : null);
/* Bitta sayt blokini HTML'ga aylantirish. Barcha matnlar h() orqali o'tadi (XSS'dan himoya). */
export function renderBlock(b, i, biz, opt = {}) {
  const tg = tgOf(biz);
  const items = b.items || [];
  const sel = opt.sel === i ? ' s-sel' : '';
  const sec = (cls, inner, extra = '') => `<section ${extra} class="s-b ${cls}${sel}" data-i="${i}"><div class="s-in">${inner}</div></section>`;
  const emoji = TYPES[biz.btype]?.emoji || '✦';
  switch (b.type) {
    case 'hero':
      return sec('s-hero', `<div class="s-hero-txt">${b.kicker ? `<div class="s-kick">${h(b.kicker)}</div>` : ''}<h1 class="s-hd">${h(b.title)}</h1><p>${h(b.subtitle)}</p><div class="s-acts"><a class="s-btn" href="${opt.preview ? '#' : '#mahsulotlar'}">${h(b.cta)}</a>${tg ? `<a class="s-btn s-ghost" href="${opt.preview ? '#' : tg}" target="_blank" rel="noopener">Telegram</a>` : ''}</div></div><div class="s-hero-art" aria-hidden="true"><div class="s-medal"><span>${emoji}</span></div></div>`);
    case 'features':
      return sec('', `<h2 class="s-hd">${h(b.title)}</h2><div class="s-grid">${items.map((it, k) => `<div class="s-card"><div class="s-ico">${h(it.icon)}</div><h3>${h(it.title)}</h3><p>${h(it.text)}</p><span class="s-no">0${k + 1}</span></div>`).join('')}</div>`);
    case 'products':
      return sec('s-alt', `<h2 class="s-hd">${h(b.title)}</h2><div class="s-grid">${(biz.products || []).map((p) => `<div class="s-card s-prod"><h3>${h(p.name)}</h3><p>${h(p.desc || '')}</p><div class="s-row"><b class="s-price">${fmt(p.price)} so'm</b>${tg && !opt.preview ? `<a class="s-btn s-sm" href="${tg}" target="_blank" rel="noopener">Buyurtma</a>` : ''}</div></div>`).join('') || `<p class="s-mut">Mahsulotlar panelda qo'shiladi.</p>`}</div>`, 'id="mahsulotlar"');
    case 'about':
      return sec('', `<div class="s-about"><h2 class="s-hd">${h(b.title)}</h2><p>${h(b.text)}</p></div>`);
    case 'gallery':
      return sec('', `<h2 class="s-hd">${h(b.title)}</h2><div class="s-gal">${items.map((it) => `<figure class="s-tile"><span>${h(it.emoji)}</span><figcaption>${h(it.caption)}</figcaption></figure>`).join('')}</div>`);
    case 'reviews':
      return sec('s-alt', `<h2 class="s-hd">${h(b.title)}</h2><div class="s-grid">${items.map((it) => `<blockquote class="s-card s-quote"><p>${h(it.text)}</p><footer>— ${h(it.name)}</footer></blockquote>`).join('')}</div>`);
    case 'cta':
      return sec('s-cta', `<h2 class="s-hd">${h(b.title)}</h2><p>${h(b.text)}</p><a class="s-btn" href="${!opt.preview && tg ? tg : '#'}">${h(b.button)}</a>`);
    case 'contact':
      return sec('', `<h2 class="s-hd">${h(b.title)}</h2><div class="s-grid s-contact"><div class="s-card"><div class="s-ico">📞</div><h3>${h(b.phone)}</h3><p>Telefon</p></div><div class="s-card"><div class="s-ico">📍</div><h3>${h(b.address)}</h3><p>Manzil</p></div><div class="s-card"><div class="s-ico">🕘</div><h3>${h(b.hours)}</h3><p>Ish vaqti</p></div>${tg ? `<div class="s-card"><div class="s-ico">✈️</div><h3><a href="${opt.preview ? '#' : tg}" target="_blank" rel="noopener">@${h(biz.tg_username)}</a></h3><p>Telegram do'kon</p></div>` : ''}</div>`);
  }
  return '';
}
export function renderSite(biz, opt = {}) {
  const site = biz.site || {};
  const t = site.theme || TYPES.kafe.theme;
  const blocks = (site.blocks || []);
  const tg = tgOf(biz);
  const head = opt.noHeader ? '' : `<header class="s-top"><div class="s-in"><b class="s-hd">${h(biz.name)}</b><span class="s-sp"></span><a href="#mahsulotlar">${blocks.some((b) => b.type === 'products') ? h(blocks.find((b) => b.type === 'products').title) : 'Narxlar'}</a>${tg ? `<a class="s-btn s-sm" href="${opt.preview ? '#' : tg}" target="_blank" rel="noopener">Telegram</a>` : ''}</div></header>`;
  const list = opt.only != null ? [[blocks[opt.only], opt.only]] : blocks.map((b, i) => [b, i]);
  return `<div class="site" style="${siteStyle(t)}">${head}${list.filter(([b]) => b).map(([b, i]) => renderBlock(b, i, biz, opt)).join('')}${opt.only != null ? '' : `<footer class="s-foot">© ${new Date().getFullYear()} ${h(biz.name)} · ${opt.preview ? 'Rentcom' : '<a href="/">Rentcom</a>'} platformasida yaratilgan</footer>`}</div>`;
}
export function setPath(obj, path, val) { const p = path.split('.'); let o = obj; for (let k = 0; k < p.length - 1; k++) o = o[p[k]]; o[p[p.length - 1]] = val; }

/* ---------------- Chat dvigateli: Q&A + brauzerdagi lokal model (WebLLM) ---------------- */
export const norm = (s) => String(s || '').toLowerCase().replace(/[‘’ʻʼ`']/g, "'").replace(/[^a-z0-9а-яёўқғҳ' ]+/gi, ' ');
/* Savolni Q&A bazasidagi savollar bilan so'zma-so'z solishtirib, eng mosini topish */
export function qaMatch(qa, text) {
  const words = norm(text).split(/\s+/).filter((w) => w.length > 2);
  let best = null;
  for (const it of qa || []) {
    const qw = norm(it.q).split(/\s+/).filter((w) => w.length > 2);
    if (!qw.length) continue;
    let hit = 0;
    for (const w of qw) if (words.some((u) => u.startsWith(w.slice(0, 5)) || w.startsWith(u.slice(0, 5)))) hit++;
    const score = hit / qw.length;
    if (!best || score > best.score) best = { a: it.a, score };
  }
  return best && best.score >= 0.34 ? best : null;
}
/* Model uchun system prompt: biznes matni, mahsulotlar va savol-javoblar */
export function systemFor(biz) {
  const qa = (biz.qa || []).map((x) => `- S: ${x.q}\n  J: ${x.a}`).join('\n');
  const pr = (biz.products || []).map((p) => `- ${p.name}: ${fmt(p.price)} so'm${p.desc ? ' (' + p.desc + ')' : ''}`).join('\n');
  return `${biz.system_prompt || ''}\n\nMahsulot va narxlar:\n${pr || '-'}\n\nTez-tez so'raladigan savollar:\n${qa || '-'}\n\nQoidalar: faqat yuqoridagi ma'lumotlarga tayan, bilmasang o'ylab topma va operator bilan bog'lanishni taklif qil. Qisqa javob ber (2–4 gap).`;
}
let webllm = null;
/* WebLLM kutubxonasini CDN'dan yuklash (biri ishlamasa ikkinchisidan) */
async function loadLib() {
  if (webllm) return webllm;
  try { webllm = await import('https://esm.run/@mlc-ai/web-llm@0.2.89'); }
  catch (_) { webllm = await import('https://unpkg.com/@mlc-ai/web-llm@0.2.89/lib/index.js'); }
  return webllm;
}
/* Brauzerdagi model dvigateli: bir vaqtda bitta model yuklanadi, javob oqim (stream) bilan chiqadi */
export const Engine = {
  eng: null, model: null, loading: null,
  load(model, onp) {
    if (this.eng && this.model === model) return Promise.resolve();
    if (this.loading && this.loading.model === model) return this.loading.p;
    const p = this._load(model, onp).finally(() => { if (this.loading?.p === p) this.loading = null; });
    this.loading = { model, p };
    return p;
  },
  async _load(model, onp) {
    if (!navigator.gpu) throw new Error("Bu brauzerda WebGPU yo'q. Kompyuterda Chrome yoki Edge'ning yangi versiyasida oching.");
    const lib = await loadLib();
    if (this.eng) { try { await this.eng.unload(); } catch (_) {} this.eng = null; }
    this.eng = await lib.CreateMLCEngine(model, { initProgressCallback: (p) => onp && onp(p) });
    this.model = model;
  },
  ready(model) { return !!this.eng && this.model === model; },
  async generate(messages, onTok, max = 320) {
    const it = await this.eng.chat.completions.create({ messages, stream: true, temperature: 0.4, max_tokens: max });
    let t = '', queued = false;
    for await (const c of it) {
      t += c.choices?.[0]?.delta?.content || '';
      if (onTok && !queued) { queued = true; requestAnimationFrame(() => { queued = false; onTok(t); }); }
    }
    onTok && onTok(t);
    return t.trim();
  },
};
/* Javob tartibi: 1) aniq Q&A mosligi 2) yuklangan model 3) taxminiy Q&A 4) operatorga yo'naltirish */
/* Javob tartibi: 1) aniq Q&A  2) qurilmadagi model (WebGPU)  3) platforma serveridagi model (admin ulagan bo'lsa)
   4) taxminiy Q&A  5) operatorga yo'naltirish */
export async function answer(biz, history, onTok) {
  const last = history[history.length - 1].content;
  const hit = qaMatch(biz.qa, last);
  if (hit && hit.score >= 0.6) return { text: hit.a, source: 'Biznes bazasi (Q&A)' };
  if (Engine.ready(biz.model)) {
    const msgs = [{ role: 'system', content: systemFor(biz) }, ...history.slice(-8).map((m) => ({ role: m.role, content: m.content }))];
    const text = await Engine.generate(msgs, onTok);
    return { text: text || '...', source: modelOf(biz.model).name + ' · qurilmada' };
  }
  const cfg = await getConfig();
  if (cfg.llm) {
    try {
      const r = await api('/chat/' + biz.slug, { method: 'POST', body: JSON.stringify({ messages: history.slice(-8).map((m) => ({ role: m.role, content: m.content })) }), timeout: 50000 });
      if (r.text) return { text: r.text, source: r.model + ' · Rentcom serveri' };
    } catch (e) { console.error('server chat failed', e); }
  }
  if (hit) return { text: hit.a, source: 'Biznes bazasi (Q&A)' };
  const phone = (biz.site?.blocks || []).find((b) => b.type === 'contact')?.phone;
  return { text: `Bu savolga hozir aniq javob bera olmayman. Operatorimiz yordam beradi${phone ? ': ' + phone : ''}.`, source: 'Zaxira javob' };
}
/* Chat oynasi; har bir javobdan keyin suhbat /log orqali siqilib bazaga yoziladi */
export function mountChat(el, biz, { channel = 'web', onLog, showLoad = true } = {}) {
  const sid = (crypto.randomUUID ? crypto.randomUUID() : String(Math.random()).slice(2) + Date.now()).slice(0, 13);
  const hist = [];
  const m = modelOf(biz.model);
  const canGpu = !!navigator.gpu;
  el.innerHTML = `<div class="chat"><div class="c-top"><span class="c-ava" aria-hidden="true">${h((biz.name || '?').slice(0, 1))}</span><div class="c-who"><b>${h(biz.name)}</b><small class="st">Q&A rejimi</small></div>${showLoad && canGpu ? '<button type="button" class="c-ld">Modelni yuklash</button>' : ''}</div>
  <div class="c-pr" hidden><div class="prog"><i></i></div><small class="pt"></small></div>
  <div class="c-msgs" role="log" aria-live="polite" aria-label="Suhbat"><div class="m a">Assalomu alaykum! ${h(biz.name)} yordamchisiman. Savolingizni yozing.<span class="src">Model: ${h(m.name)} · ochiq, bepul</span></div></div>
  <form class="c-form"><input type="text" placeholder="Savol yozing..." aria-label="Savolingiz" required maxlength="1000"><button aria-label="Yuborish">➤</button></form></div>`;
  const msgs = $('.c-msgs', el), st = $('.st', el), ld = $('.c-ld', el);
  getConfig().then((c) => { if (c.llm && !Engine.ready(biz.model)) st.textContent = 'Server modeli · ' + (OLLAMA_OF[biz.model] || ''); });
  const refresh = () => { if (Engine.ready(biz.model)) { st.textContent = m.name + ' · qurilmada'; if (ld) ld.hidden = true; } };
  refresh();
  if (ld) ld.onclick = async () => {
    ld.disabled = true; $('.c-pr', el).hidden = false;
    try {
      await Engine.load(biz.model, (p) => { $('.prog i', el).style.width = Math.round((p.progress || 0) * 100) + '%'; $('.pt', el).textContent = p.text || ''; });
      refresh(); $('.c-pr', el).hidden = true; toast('Model yuklandi, endi u shu qurilmada ishlaydi');
    } catch (e) { $('.pt', el).textContent = e.message; ld.disabled = false; toast(e.message, 5000); }
  };
  let busy = false;
  $('form', el).onsubmit = async (ev) => {
    ev.preventDefault();
    const inp = $('input', el), q = inp.value.trim(); if (!q || busy) return; inp.value = '';
    busy = true; $('form button', el).disabled = true;
    hist.push({ role: 'user', content: q, ts: Date.now() });
    msgs.insertAdjacentHTML('beforeend', `<div class="m u">${h(q)}</div>`);
    const a = document.createElement('div'); a.className = 'm a typing'; a.textContent = '…'; msgs.append(a); msgs.scrollTop = 1e9;
    try {
      const r = await answer(biz, hist, (t) => { a.classList.remove('typing'); a.textContent = t; msgs.scrollTop = 1e9; });
      a.classList.remove('typing');
      a.innerHTML = `${h(r.text)}<span class="src">${h(r.source)}</span>`;
      hist.push({ role: 'assistant', content: r.text, source: r.source.slice(0, 16), ts: Date.now() });
      api('/log', { method: 'POST', body: JSON.stringify({ slug: biz.slug, session_id: sid, channel, messages: hist }) })
        .then((s) => onLog && onLog(s))
        .catch((e) => { console.error('log failed', e); $('.src', a)?.insertAdjacentText('beforeend', ' · bazaga yozilmadi'); });
    } catch (e) { a.classList.remove('typing'); a.textContent = 'Xato: ' + e.message; }
    finally { busy = false; $('form button', el).disabled = false; }
    msgs.scrollTop = 1e9;
  };
}
