# Upminal Serverless — پلتفرم ساخت ربات آپلودر تلگرام (Managed Bots)

پلتفرم تمام‌سرورلس (**Telegram Serverless / `tgcloud`**) برای ساخت و مدیریت نامحدود ربات‌های آپلودر اختصاصی توسط کاربران، با استفاده از قابلیت رسمی **Managed Bots** در Telegram Bot API، پیام‌های **Rich Message**، کیبوردهای استایل‌دار، سیستم ناوبری اندرویدی (**Activity / Intent / Back-Stack**)، پشتیبانی دوزبانه (**فارسی / انگلیسی**) و **پنل مدیریت مینی‌اپ مدرن (Admin Mini App)**.

---

## ویژگی‌های کلیدی (Key Features)

- **ساخت ربات بدون BotFather (Managed Bots)**: کاربران با یک کلیک روی دکمه رسمی `request_managed_bot` ربات آپلودر اختصاصی خود را می‌سازند و توکن آن به‌صورت خودکار از طریق `getManagedBotToken` دریافت و متصل می‌شود.
- **امکانات کامل ربات آپلودر (Multi-Tenant Uploader Engine)**:
  - پشتیبانی از تمام فرمت‌های مدیا (`document`, `video`, `photo`, `audio`, `voice`, `animation`, `video_note`, `sticker`).
  - **کارکرد فوری بدون نیاز به مخزن (PV-as-Default Storage)**: بلافاصله پس از ساخت ربات، پی‌وی کاربر در ربات به‌عنوان مخزن پیش‌فرض عمل می‌کند و نیازی به تنظیم اولیه کانال مخزن نیست.
  - **مخازن بکاپ مستقل و چندگانه (Optional Multi-Vault Backup + File Recovery)**: افزودن کانال مخزن کاملاً اختیاری است و برای بکاپ خودکار، ارسال جایگزین در صورت پاک شدن پیام پی‌وی و انتقال یک‌کلیکی فایل‌ها به ربات‌های جدید (`user_vaults`) کاربرد دارد.
  - **ربات واسط اختیاری (Anti-Ban Relay Bot)**: قابلیت ساخت یا اتصال ربات واسط که هیچ فایلی ارسال نمی‌کند و لینک‌های دانلود را با آیدی واسط می‌سازد تا در صورت جایگزینی ربات آپلودر، هیچ لینکی در کانال‌ها خراب نشود.
  - **آپلود دسته‌ای / پکیج چندفایلی (`b-<secret>` / `/batch`)**: ارسال چند فایل یا آلبوم پشت‌سرهم و دریافت یک لینک واحد با ارسال یکجا و حذف خودکار یکپارچه.
  - **پنل مدیریت دکمه‌ای داخل خود ربات (`InBotAdminPanel`)**: ارسال `/start` داخل ربات ساخته‌شده پنل کامل دکمه‌ای شامل آپلود سریع، آپلود مرحله‌ای (۸ گام)، آپلود دسته‌ای، جستجو با لینک، **جوین اجباری اختصاصی (`📢`)**، **تنظیمات کلی همه فایل‌ها (`⚙️` — زمان حذف خودکار ۱۰ تا ۶۰ ثانیه/دلخواه، جلوگیری از فوروارد/ذخیره، حالت زبان و پیام‌های سفارشی)**، آمار زنده و مدیریت ساب‌ادمین‌ها را بدون نیاز به بازگشت به ربات مدیریت در اختیار می‌گذارد.
  - **کنترل‌های امنیتی و محدودیت لینک**: سوییچ اختیاری حذف خودکار با گزینه‌های آماده ۱۰ تا ۶۰ ثانیه و مقدار دلخواه، جلوگیری از فوروارد/ذخیره (`protect_content` — پیش‌فرض آزاد)، **رمز عبور اختصاصی فایل (`password`)**، **سقف تعداد دانلود (`max_downloads`)** و **تاریخ انقضای لینک (`expires_at`)**.
  - **ادمین‌های آپلودر هر ربات**: افزودن ادمین با انتخابگر بومی تلگرام (`request_users`)، فوروارد پیام، آیدی عددی (با راهنمای `@ShowChatIdBot`) یا `@username` و سطح دسترسی تفکیک‌شده (`upload`, `files`, `delete_files`, `force_join`, `settings`, `stats`, `admins`).
  - **جوین اجباری اختصاصی با انتخاب محل اعمال (`uploader` / `relay` / `both`)** و دو حالت دائمی و سهمیه‌ای (`quota` با غیرفعال‌سازی خودکار پس از تکمیل ظرفیت) + کش هوشمند عضویت.
- **جوین اجباری سراسری با بررسی واقعی توسط ربات اصلی + کش و پاکسازی از پنل ادمین**:
  - مدیر پلتفرم می‌تواند ربات اصلی را در کانال‌های حمایتی ادمین کند تا عضویت واقعی کاربران با `api.getChatMember` و کش DB (`global_force_join_members`) بررسی شود (با پشتیبانی از `soft_once` / `soft_cooldown` برای لینک‌های خارجی و پاکسازی یک‌کلیکه کش از مینی‌اپ).
- **سهمیه ربات رایگان + پرداخت تلگرام استارز (`XTR`)**: تنظیم حداکثر ربات رایگان و قیمت هر ربات اضافه به استارز از پنل ادمین (`pre_checkout_query` + `successful_payment`).
- **ضداسپم و محدودیت فقط پی‌وی (PV-Only + Rate Limiting)**: محدودیت نرخ درخواست مبتنی بر `sdk/cache` (`RateLimiter`) و گارد سخت‌گیرانه `chat.type === 'private'` روی تمامی پیام‌ها و دکمه‌ها.
- **پنل مدیریت مینی‌اپ فول‌اسکرین دسکتاپ (`/admin`)**:
  - ساخته شده با React 19 + Tailwind CSS v4 + Vite با سیستم طراحی مدرن **Graphite/Zinc**، پشتیبانی کامل از **حالت فول‌اسکرین تلگرام ۸+ (`requestFullscreen` / `exitFullscreen`)** و safe-area، **سایدبار راست ثابت و جمع‌شونده در دسکتاپ (RTL)** (و منوی کشویی استاندارد `<dialog>` + `BackButton` در موبایل)، جداول دسکتاپ و همگام‌سازی خودکار زبان با `chats.language_code`.
  - **مانیتور زنده پس‌زمینه**: مشاهده زنده Poller، Watchdog، صف حذف خودکار، درآمد استارز، پاکسازی کش‌ها و اجرای دستی کرون.
  - **استودیو ارسال پیام همگانی پس‌زمینه (فقط ادمین)**: اجرا در ورکر کاملاً مستقل (`runBroadcast` با قفل `kv` به ازای هر Job، جدا از حذف خودکار و Poller) با پشتیبانی از ارسال به ربات اصلی، یک ربات مشخص یا همه ربات‌ها، **فیلتر نوع چت (`private`/`group`/`supergroup`/`channel`) و زبان**، **لیست چت‌آیدی‌های ایگنور**، حالت متنی (`sendMessage`) و کپی پیام (`copyMessage` با خوانش لینک `t.me/c/...`)، **سازنده دکمه‌های شیشه‌ای چندردیفه در همه حالت‌ها**، ارسال تست به خودم، رصد زنده ۳ ثانیه‌ای و کنترل کامل **توقف موقت (Pause) / ادامه (Resume) / توقف کامل / حذف**.
  - **جستجو و صفحه‌بندی** در لیست ربات‌ها و کاربران + **ریست بزرگ پلتفرم (`Factory Reset`)** با رمز `FACTORY_RESET_PASSWORD` در `.env` و تأیید ۳ مرحله‌ای (مخصوص Root SuperAdmin).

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
2. کپی فایل تنظیمات محیطی و قرار دادن `SUPERADMIN_ID` و `FACTORY_RESET_PASSWORD`:
   ```bash
   cp .env.example .env
   ```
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
├── .env.example                 # قالب متغیرهای محیطی (SUPERADMIN_ID، FACTORY_RESET_PASSWORD، پیش‌فرض‌ها)
├── .agents/                     # قوانین (rules) و مهارت‌های (skills) مخصوص پروژه
├── scripts/build.js             # پایپ‌لاین بیلد esbuild + Vite + کنترل سقف 1MB
├── tgcloud.jsonc                # تنظیمات static Mini App و کرون‌جاب‌های پس‌زمینه
├── tgcloud/schema.js            # اسکیمای ۲۱ جدولی SQLite (بدون Foreign Key)
├── src/
│   ├── core/                    # هسته Bot OS (Activity, RichMessage, i18n, RateLimiter, ChatTracker, AdminManager, BotApiClient)
│   ├── locales/                 # فایل‌های زبان ماژولار (core, manager, uploader, admin) به فارسی و انگلیسی
│   ├── activities/              # ۱۴ صفحه دکمه‌ای ربات مدیریت (شامل BotRelayActivity و MyVaultsActivity)
│   ├── handlers/                # هندلرهای ربات مدیریت (message, callback_query, managed_bot, my_chat_member, pre_checkout_query)
│   ├── services/                # ManagedBotService، ManagedBotCascade و BroadcastService (ساخت ربات، استارز، مخازن، انتقال فایل، پاکسازی دسته‌ای، ارسال همگانی)
│   ├── uploader/                # موتور کامل آپلودر چندکاربره (InBotAdminPanel, Upload, Batch, ForceJoin, Delivery, Relay, Router)
│   ├── tasks/                   # تسک‌های پس‌زمینه (pollManagedBots, pollerWatchdog, deleteMessages, cleanupDeletions, runBroadcast, checkBotsHealth, cleanupBotData)
│   ├── endpoints/admin.js       # اندپوینت RBAC پنل مدیریت مینی‌اپ (شامل Broadcast Studio، Monitor و Factory Reset)
│   └── webapp/                  # فرانت‌اند React 19 + Tailwind CSS v4 پنل مدیریت فول‌اسکرین دسکتاپ (Sidebar + <dialog> Drawer)
└── test/                        # تست‌های واحد و یکپارچگی (Vitest — ۱۷ فایل، ۸۱ تست)
```
