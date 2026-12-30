# README Feature Synchronization Rule (Mandatory)

Whenever ANY feature or capability is **added**, **changed**, or **removed** in Upminal Serverless (whether in the Manager Bot, Managed Uploader/Relay Bots, Background Tasks/Alerts, or Admin Mini App):

1. **Always update `README.md` in the same task/commit**:
   - Update the **Users & Bot Owners** section (`قابلیت‌های کاربران، صاحبان ربات و دریافت‌کنندگان فایل`) for any user-facing or bot-owner capability (uploads, links, Stars/VIP, force-join, vaults, relay, search, settings, etc.).
   - Update the **Platform Admins & Mini App** section (`قابلیت‌های ادمین‌های پلتفرم و مینی‌اپ مدیریت`) for any admin capability, RBAC permission, Mini App tab, export/import, broadcast, sponsor, monitoring, or alert feature.
   - Update the **Project Structure** section if tables count (`tgcloud/schema.js`), directories, or major modules changed.
2. **If a feature is removed or renamed**:
   - Immediately remove or rename its mention in `README.md` so the documentation never advertises dead or outdated capabilities.
3. **Never ship a feature change without verifying `README.md` reflects the exact current behavior of the codebase.**
