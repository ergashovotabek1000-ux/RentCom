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
- **Kontent fabrikasi.** Kontent reja, post, Reels ssenariysi va brend poster. Rasm va video generatsiya GPU serverga ulanadigan keyingi bosqich (hozir ishga tushirilmagan).

## Tuzilma

```
web/                    Statik SPA (bitta index.html), Vercel'da
  index.html            Butun frontend: router, yaratish ustasi, panel, sayt, chat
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

## Xavfsizlik

- Kalit va tokenlar kodda saqlanmaydi. Tahrirlash kalitining faqat xeshi bazada turadi.
- Bazada RLS yoqilgan; jadvallarga faqat Edge Function (service role) kiradi.
- Ollama manzili SSRF'dan himoyalangan, foydalanuvchi ma'lumotlari tozalanadi, so'rovlar soni cheklanadi.

## Claude Code bilan ishlash

Loyiha papkasini Claude Code'da oching va yozing:

```
rentcom-orchestrator agentini ishlat: <vazifa>
```

Agent vazifani rejalashtiradi, ECC agentlariga tekshiruvga beradi, tuzatadi va natijani o'zbek tilida hisobot qiladi.
