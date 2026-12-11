# تشغيل المنصة للتجربة من جهازك (مجاناً وبدون بطاقة)

The whole platform runs on one computer with Docker. Three free Cloudflare quick tunnels give it public `https://….trycloudflare.com` links, so it opens on any phone. No account or card is needed. English notes are at the end.

**تجربة فقط:** أكواد الدخول تظهر على الشاشة بدل رسائل SMS. لا تستخدمها مع زبائن حقيقيين.

## المطلوب مرة واحدة
1. **Docker Desktop**: من docker.com/products/docker-desktop
   - ثبّته ثم أعد تشغيل الجهاز.
   - افتحه وانتظر حتى يظهر "Engine running".
   - على ويندوز يطلب تفعيل WSL 2، فوافق.
2. **الكود**:
   - افتح المستودع على GitHub واختر الفرع `claude/charming-sagan-y6xnxh`.
   - اضغط **Code → Download ZIP**.
   - فك الضغط في مجلد مثل `C:\barber`.
3. الجهاز يحتاج **8 جيجا رام** على الأقل، و**10 جيجا** مساحة فارغة.

## التشغيل
افتح **PowerShell** داخل مجلد `infrastructure\trial`. افتح المجلد في المستكشف، واكتب `powershell` في شريط العنوان واضغط Enter. ثم:

```
docker compose up -d --build
```

أول مرة تأخذ من ١٥ إلى ٣٠ دقيقة لأنها تبني كل شيء، وبعدها تكون دقيقة واحدة.

## الروابط
```
docker compose logs tunnel-salon tunnel-book tunnel-admin | findstr trycloudflare
```
| الخدمة | من نفس الجهاز | من أي موبايل |
|---|---|---|
| تطبيق الصالون | http://localhost:8081 | رابط `tunnel-salon` |
| تطبيق الزبائن | http://localhost:8082 | رابط `tunnel-book` |
| لوحة الإدارة | http://localhost:8083 | رابط `tunnel-admin` |

روابط trycloudflare تتغير كل مرة تعيد فيها التشغيل، فاستخرجها بنفس الأمر.

## دخول لوحة الإدارة
```
docker compose logs api | findstr "admin login"
```
يظهر الرقم وكلمة المرور، والرقم هو `01000000000`.

## أوامر مفيدة
| الأمر | ماذا يفعل |
|---|---|
| `docker compose stop` | إيقاف المنصة، والبيانات محفوظة |
| `docker compose start` | تشغيلها مرة أخرى |
| `docker compose up -d --build` | بعد تحميل نسخة أحدث من الكود |
| `docker compose down -v` | **حذف كل البيانات** والبدء من الصفر |

الروابط تعمل فقط والجهاز مفتوح و Docker شغال.

---
### English notes
- **Services:** postgres, redis, api (the production image), web (nginx serving the three web apps), and three `cloudflared` quick tunnels.
- **Same-origin:** each app calls the API on its own address (`/api/v1`), and nginx forwards it, so no CORS setup is needed and the random tunnel hosts don't matter.
- **Secrets:** generated on first start and kept on the `api-var` volume (`TRIAL_SECRETS_FILE`). Uploads are stored there too.
- **Database:** has no published port. Postgres uses trust auth inside the compose network only. The API connects as `barber_app` (NOBYPASSRLS), so RLS applies.
