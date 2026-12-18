# Rentcom

Har qanday biznes uchun AI platforma: bepul ochiq modellar asosida shaxsiy chatbot, siqilgan suhbatlar bazasi, biznes turiga mos sayt va sodda muharrir, Telegram do'kon va kontent fabrikasi.

AI Challenge 2026 (Navoiy) hakatoni uchun qurilgan demo.

- Demo: https://rentcom-ai.vercel.app
- Namuna sayt: https://rentcom-ai.vercel.app/s/sharq-taomlari

## Imkoniyatlar

- **Shaxsiy chatbot.** Biznes 8 ta ochiq modeldan birini tanlaydi (Qwen, Gemma, Llama, Phi, SmolLM) va botni system prompt yoki savol-javoblar orqali o'rgatadi. Model brauzerda (WebLLM, WebGPU) yoki biznes serverida (Ollama) ishlaydi.
- **Siqilgan baza.** Har bir suhbat brotli, zstd va gzip bilan siqiladi, eng kichigi `bytea` ustunida bayt ko'rinishida saqlanadi. Har bir biznesning ma'lumoti alohida.
- **Sayt shablonlari.** 5 ta biznes turi (kafe, salon, do'kon, ta'mir, o'quv markazi) uchun tayyor dizayn. Matnni sahifada bevosita bosib tahrirlash mumkin.
- **Telegram do'kon.** BotFather tokeni bilan ulanadi: katalog, buyurtma va savol-javob.
- **Kontent fabrikasi.** Kontent reja, post, Reels ssenariysi va brend poster. Rasm va video generatsiya admin panelda GPU server ulanganda ishlaydi (tavsiya etilgan ochiq modellar: FLUX.1 schnell, Stable Diffusion 3.5, SDXL Turbo, PixArt-Sigma; video uchun Wan 2.1, LTX-Video, HunyuanVideo, CogVideoX, Mochi 1). Server ulanmaguncha tugmalar halol "ulanmagan" xabarini ko'rsatadi.
- **Model API kalitlari.** Har bir biznes o'z panelidan `rk_...` kalit yaratadi va platformadagi ochiq modellarga OpenAI bilan mos `/v1/chat/completions` orqali murojaat qiladi. Kalitning faqat xeshi saqlanadi.
- **Telegram Mini App panel.** Mijoz paneli (`/app`) Telegram ichida ochiladi: Telegram mavzusi, MainButton, BackButton, haptik va CloudStorage bilan.
- **Admin panel.** `/admin` — oddiy boshqaruv: model, rasm va video server manzili hamda API kalitlari (bazada AES-GCM bilan shifrlangan), platforma boti, bosh sahifa matni va bizneslarni to'xtatish.

## Tuzilma

```
web/                    Statik frontend, Vercel'da
  index.html            Bosh sahifa, yaratish ustasi, ochiq sayt va chat
  app.html              Mijoz paneli: Telegram Mini App
  admin.html            Admin panel (sozlamalar va kalitlar)
  js/core.js            Umumiy modul: API, shablonlar, sayt renderi, WebLLM chat
  css/site.css          Sayt va chat uslublari
  vercel.json           Rewrite va xavfsizlik sarlavhalari
supabase/
  api/index.ts          Edge Function `api` (Deno): biznes, log, statistika, Telegram webhook
  migrations/           Baza sxemasi va mustahkamlash
.claude/agents/         rentcom-orchestrator: loyihani boshqaradigan agent
docs/PROCESS.md         Ish jarayoni va tekshiruv ro'yxatlari
```

## Ishga tushirish

1. Supabase loyiha yarating va `supabase/migrations/` dagi SQL fayllarni tartib bilan bajaring.
2. `supabase/api/index.ts` ni `api` nomli Edge Function sifatida joylang (`verify_jwt: false`). `SUPABASE_URL` va `SUPABASE_SERVICE_ROLE_KEY` Supabase tomonidan avtomatik beriladi (namuna: `.env.example`).
3. `web/index.html` dagi `API` manzilini o'z loyihangiz manziliga almashtiring.
4. `web/` papkasini Vercel'ga (yoki istalgan statik hostingga) joylang.
5. Admin parolini o'rnatish uchun bir martalik sozlash tokenini yarating va uning SHA-256 xeshini `admin_auth.setup_hash` ga yozing (`setup_expires` bilan), so'ng `/admin#setup=<token>` ni oching. Token hech qachon repoga yozilmaydi.
6. Telegram Mini App: BotFather'da `/newapp` yoki Menu Button orqali `https://<sayt>/app` manzilini bering, yoki admin panelda platforma boti tokenini kiriting — menyu tugmasi avtomatik o'rnatiladi.

## Xavfsizlik

- Kalit va tokenlar kodda saqlanmaydi. Tahrirlash kalitining faqat xeshi bazada turadi.
- Bazada RLS yoqilgan; jadvallarga faqat Edge Function (service role) kiradi.
- Admin paroli PBKDF2 bilan xeshlanadi, sessiyalar 12 soatlik va faqat xesh ko'rinishida saqlanadi.
- Generator va model serverlarining API kalitlari bazada shifrlangan, brauzerga faqat oxirgi 4 belgisi ko'rsatiladi.
- Ollama va generator manzillari SSRF'dan himoyalangan, foydalanuvchi ma'lumotlari tozalanadi, so'rovlar soni cheklanadi.

## Claude Code bilan ishlash

Loyiha papkasini Claude Code'da oching va yozing:

```
rentcom-orchestrator agentini ishlat: <vazifa>
```

Agent vazifani rejalashtiradi, ECC agentlariga tekshiruvga beradi, tuzatadi va natijani o'zbek tilida hisobot qiladi.
