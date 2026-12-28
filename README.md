# Upminal Serverless — پلتفرم ساخت ربات آپلودر تلگرام (Managed Bots)

پلتفرم تمام‌سرورلس (**Telegram Serverless / `tgcloud`**) برای ساخت و مدیریت نامحدود ربات‌های آپلودر اختصاصی توسط کاربران، با استفاده از قابلیت رسمی **Managed Bots** در Telegram Bot API، پیام‌های **Rich Message**، کیبوردهای استایل‌دار، سیستم ناوبری اندرویدی (**Activity / Intent / Back-Stack**)، پشتیبانی دوزبانه (**فارسی / انگلیسی**) و **پنل مدیریت مینی‌اپ (Admin Mini App)**.

---

## ویژگی‌های کلیدی (Key Features)

- **ساخت ربات بدون BotFather (Managed Bots)**: کاربران با یک کلیک روی دکمه رسمی `request_managed_bot` ربات آپلودر اختصاصی خود را می‌سازند و توکن آن به‌صورت خودکار از طریق `getManagedBotToken` دریافت و متصل می‌شود.
- **امکانات کامل ربات آپلودر (Multi-Tenant Uploader Engine)**:
  - پشتیبانی از تمام فرمت‌های مدیا (`document`, `video`, `photo`, `audio`, `voice`, `animation`, `video_note`, `sticker`).
  - **مخازن مستقل و چندگانه (Independent Multi-Vault + File Recovery)**: مخازن به مالک تعلق دارند (`user_vaults`) و با حذف یک ربات از بین نمی‌روند؛ می‌توانید هر مخزن را به چند ربات وصل کنید و فایل‌های آرشیو شده را با یک کلیک به ربات جدید منتقل نمایید.
  - **ربات واسط اختیاری (Anti-Ban Relay Bot)**: قابلیت ساخت یا اتصال ربات واسط که هیچ فایلی ارسال نمی‌کند و لینک‌های دانلود را با آیدی واسط می‌سازد تا در صورت جایگزینی ربات آپلودر، هیچ لینکی در کانال‌ها خراب نشود.
  - ساخت لینک دانلود اختصاصی غیرعددی (`f-<secret>`) همراه با دکمه کپی فوری (`copy_text`).
  - **حذف خودکار اختیاری، محافظت فوروارد (`protect_content`) و رمز عبور فایل**: امکان فعال/غیرفعال‌سازی حذف خودکار پس‌زمینه، جلوگیری از فوروارد/ذخیره (در سطح ربات و هر فایل، پیش‌فرض آزاد) و تعیین رمز عبور اختصاصی برای فایل‌ها.
  - **جوین اجباری اختصاصی با انتخاب محل اعمال (`uploader` / `relay` / `both`)** و دو حالت دائمی و سهمیه‌ای + کش هوشمند عضویت.
- **جوین اجباری سراسری با بررسی واقعی توسط ربات اصلی + کش و پاکسازی از پنل ادمین**:
  - مدیر پلتفرم می‌تواند ربات اصلی را در کانال‌های حمایتی ادمین کند تا عضویت واقعی کاربران با `api.getChatMember` و کش DB بررسی شود (با پشتیبانی از `soft_once` / `soft_cooldown` برای لینک‌های خارجی و پاکسازی یک‌کلیکه کش از مینی‌اپ).
- **سهمیه ربات رایگان + پرداخت تلگرام استارز (`XTR`)**: تنظیم حداکثر ربات رایگان و قیمت هر ربات اضافه به استارز از پنل ادمین (`pre_checkout_query` + `successful_payment`).
- **مانیتور زنده پس‌زمینه در پنل ادمین (`/admin`)**: مشاهده زنده وضعیت Poller، Watchdog، صف حذف خودکار، درآمد استارز، پاکسازی کش‌ها و اجرای دستی کرون پاکسازی.
- **معماری ماژولار Bot OS**:
  - ناوبری شبیه اندروید (`Activity`, `Intent`, `NavigationManager`) با حفظ کامل وضعیت و Back-Stack کاربر در دیتابیس.
  - **Rich Messages** (HTML + `<blockquote>` + کارت‌های کلید-مقدار) و دکمه‌های رنگی (`primary`, `success`, `danger`).
  - **دوزبانه (`fa` / `en`)** با تشخیص خودکار زبان تلگرام کاربر، امکان تغییر از منوی اصلی و فایل‌های زبان ماژولار برای هر بخش.
- **پنل مدیریت مینی‌اپ (`/admin`)**:
  - ساخته شده با React 19 + Tailwind CSS v4 + Vite، راست‌به‌چپ/چپ‌به‌راست، با مدیریت کامل داشبورد، جوین سراسری، ربات‌ها، کاربران (بلاک/آنبلاک/بن)، ادمین‌ها (RBAC) و تنظیمات پلتفرم.

---

## پیش‌نیازها (Prerequisites)

1. فعال‌سازی **Serverless** و **Managed Bots** برای ربات اصلی (Manager Bot) در `@BotFather`.
2. نصب Node.js 20+ و ورود به `tgcloud`:
   ```bash
   npx tgcloud login
   ```

---

## راه‌اندازی و دیپلوی (Setup & Deploy)

1. نصب وابستگی‌ها:
   ```bash
   npm install
   ```
2. کپی فایل تنظیمات محیطی و قرار دادن آیدی عددی ادمین اصلی:
   ```bash
   cp .env.example .env
   ```
   مقدار `SUPERADMIN_ID` را در `.env` با آیدی عددی تلگرام خود جایگزین کنید.
3. اجرای تست‌ها و بیلد نهایی (esbuild + Vite + بررسی محدودیت ۱ مگابایت ماژول‌ها):
   ```bash
   npm test
   npm run build
   ```
4. دیپلوی روی Telegram Serverless و اجرای مایگریشن دیتابیس:
   ```bash
   npm run deploy
   npm run migrate
   ```

---

## ساختار پروژه (Project Structure)

```text
├── .env.example                 # قالب متغیرهای محیطی (SUPERADMIN_ID، نام ربات، پیش‌فرض‌ها)
├── .agents/                     # قوانین (rules) و مهارت‌های (skills) مخصوص پروژه
├── scripts/build.js             # پایپ‌لاین بیلد esbuild + Vite + کنترل سقف 1MB
├── tgcloud.jsonc                # تنظیمات static Mini App و کرون‌جاب‌های پس‌زمینه
├── tgcloud/schema.js            # اسکیمای ۱۵ جدولی SQLite (بدون Foreign Key)
├── src/
│   ├── core/                    # هسته Bot OS (Activity, RichMessage, i18n, ChatTracker, AdminManager, BotApiClient)
│   ├── locales/                 # فایل‌های زبان ماژولار (core, manager, uploader, admin) به فارسی و انگلیسی
│   ├── activities/              # ۱۲ صفحه دکمه‌ای ربات مدیریت
│   ├── handlers/                # هندلرهای ربات مدیریت (message, callback_query, managed_bot, my_chat_member)
│   ├── services/                # ManagedBotService (ساخت، چرخش توکن، حذف آبشاری)
│   ├── uploader/                # موتور کامل آپلودر چندکاربره (Upload, ForceJoin, Delivery, Router)
│   ├── tasks/                   # تسک‌های پس‌زمینه (pollManagedBots, pollerWatchdog, deleteMessages, cleanupDeletions)
│   ├── endpoints/admin.js       # اندپوینت RBAC پنل مدیریت مینی‌اپ
│   └── webapp/                  # فرانت‌اند React 19 + Tailwind CSS v4 پنل مدیریت
└── test/                        # تست‌های واحد و یکپارچگی (Vitest)
```
