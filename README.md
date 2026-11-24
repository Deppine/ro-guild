# เว็บกิลด์ RO The New World (Vercel)

## ติดตั้ง
1. อัปโหลดโฟลเดอร์นี้ขึ้น GitHub (repo ใหม่)
2. เข้า https://vercel.com/new → Import repo นี้ → Deploy
3. ในโปรเจกต์บน Vercel: Storage → Create / Connect → **Upstash for Redis** (แพ็กเกจฟรี) → Connect กับโปรเจกต์
4. Settings → Environment Variables → เพิ่ม `EDIT_PIN` = รหัสแก้ไขที่ต้องการ
5. Deployments → Redeploy

ทุกคนเปิดลิงก์ `.vercel.app` ดูได้ คนที่รู้ `EDIT_PIN` กด "เข้าโหมดแก้ไข" แล้วแก้ได้
