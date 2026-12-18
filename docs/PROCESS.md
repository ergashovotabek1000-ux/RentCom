# Rentcom — ish jarayoni

Bosh agent: `.claude/agents/rentcom-orchestrator.md`. Claude Code'da loyiha papkasini oching va yozing:
"rentcom-orchestrator agentini ishlat: <vazifa>".

## Bosqichlar

1. Reja — `ecc:planner` / `ecc:architect` (katta vazifada)
2. Qurish — orkestr o'zi
3. Tekshirish — mos ECC agentlari parallel, faqat o'qish rejimida
4. Tuzatish — orkestr, topilmalar bitta ro'yxatda
5. Joylash — kod → migratsiya → Edge Function → Vercel
6. Sinash — brauzer + bazadan tasdiq
7. Hisobot — o'zbekcha

## Joylashdan oldin tekshiruv ro'yxati

- [ ] `node --check` sahifa skripti uchun
- [ ] `tsc --noEmit` API uchun (importlar stub)
- [ ] Migratsiya idempotent, ma'lumot yo'qotmaydi
- [ ] Hech qayerda kalit/token yo'q (`grep -rn "edit_key\|bot[0-9]\{5,\}:" .`)
- [ ] Metrio'ga tegilmagan

## Joylashdan keyin

- [ ] `GET /functions/v1/api/health` → `{ok:true}`
- [ ] Bosh sahifa, /yaratish, /panel/<slug>, /s/<slug> ochiladi
- [ ] Chat javob beradi, suhbat bazaga yoziladi (Baza bo'limi)
- [ ] Sayt saqlash ishlaydi
