# مرسال

برنامج حملات ومحادثات بيع على واتساب الرسمي (WhatsApp Cloud API)، لشركة تسويق بتدير أكتر من شركة.

- **الشركات:** كل شركة ليها رقمها وعملائها وقوالبها ومزامنتها وإعداداتها وفريقها، وشاشة واحدة بتقارن أداء الشركات كلها.
- **القوالب:** سحب القوالب من ميتا بحالتها ومعاينتها.
- **جهات الاتصال:** إضافة واستيراد CSV، ووسوم وحقول إضافية، وسجل موافقة العميل.
- **المزامنة:** Google Sheets وmonday مع جهات الاتصال، في اتجاه واحد أو في الاتجاهين.
- **الحملات:** اختيار العملاء بالوسم أو بحقل أو من نتيجة حملة سابقة، وجدولة، وإيقاف واستكمال، وتقرير.
- **المحادثات:** صندوق مشترك للفريق، وإسناد، وملاحظات، وردود جاهزة وتلقائية.

## التشغيل المجاني: Render وSupabase

البرنامج على Render وقاعدة البيانات على Supabase، من غير سيرفر. قاعدة البيانات بتبص كل 10 ثواني، ولو فيه حملة أو مزامنة أو إشعار مستني بتصحي الموقع يشتغل عليه.

1. **Supabase:** اعمل مشروع في منطقة East US (Ohio)، وكلمة سر القاعدة حروف إنجليزي وأرقام بس. من زرار Connect انسخ رابط **Transaction pooler** (المنفذ 6543)، وحط كلمة السر مكان `[YOUR-PASSWORD]`.
2. **Render:** New، ثم Web Service، واختار المشروع من GitHub، وبعدها:
   - Branch: `main`
   - Language: `Node`
   - Region: الأقرب لقاعدة البيانات (Ohio لو القاعدة في Ohio، وFrankfurt لو في أوروبا)
   - Build Command: `npm ci && npm run release`
   - Start Command: `npm start`
   - Compute: `Free`
3. ضيف الـ Environment Variables دي:
   - `DATABASE_URL`: رابط Supabase.
   - `ENCRYPTION_KEY`: 64 حرف من أمر `openssl rand -hex 32`. على ويندوز من PowerShell:
     ```powershell
     $b = New-Object byte[] 32; [Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($b); -join ($b | % { $_.ToString('x2') })
     ```
   - `SETUP_KEY`: كلمة سر من اختيارك لإنشاء أول حساب.
4. بعد الـ Deploy افتح `/setup` واعمل حساب المالك.

الجداول والمواعيد بتتجهز لوحدها مع كل Deploy. شغّل نسخة واحدة بس على نفس قاعدة البيانات. لو ركبت دومين خاص، ضيفه في `APP_URL` واعمل Deploy جديد، وبعدها اربط رقم كل شركة من جديد من إعداداتها، علشان ميتا تبعت على الرابط الجديد.

حدود الخطط المجانية:

- **Render:** الموقع بينام بعد 15 دقيقة من غير استخدام، وأول فتحة بعدها بتاخد حوالي دقيقة. 750 ساعة في الشهر، والمعالج محدود، وRender مش بينصح بالخطة المجانية للشغل الأساسي.
- **Supabase:** 500 ميجا، ومفيش نسخ احتياطي تلقائي، والمشروع بيقف لو ما اتستخدمش أسبوع.
- الاتصال بـ Supabase مشفر. علشان يتأكد كمان من هوية السيرفر، نزّل الشهادة من Database settings وحط محتواها في `DATABASE_CA`.

Netlify مش مناسب: من يونيو 2026 شبكات الإنترنت في مصر مش بتوصل لمواقعه.

## التشغيل على سيرفر خاص

محتاج سيرفر عليه Docker، ودومين بـ https قدام المنفذ 3000 (ميتا بترفض الروابط من غير https).

```bash
cp .env.example .env
# املأ APP_URL وSETUP_KEY، وضيف POSTGRES_PASSWORD (حروف وأرقام بس)
# وENCRYPTION_KEY من: openssl rand -hex 32
docker compose up -d --build
```

افتح `/setup` واعمل حساب المالك بمفتاح `SETUP_KEY`، وبعدها اربط الرقم من إعدادات الشركة. باقي الشركات بتتضاف من الصفحة الرئيسية.

احتفظ بنسخة من `ENCRYPTION_KEY`. لو ضاع لازم تربط ميتا وجوجل وmonday من جديد.

## الصلاحيات

- **المالك:** كل الشركات، وإضافة شركة، والفريق.
- **المدير:** كل حاجة في الشركات المحددة له بس. ينفع تديه لصاحب الشركة نفسه.
- **موظف المبيعات:** المحادثات وجهات الاتصال في الشركات المحددة له.

الشركة المفتوحة بتتحدد من الرابط (`/c/<id>/...`)، و`companiesOf` في `src/server/auth.ts` هي اللي بتقرر مين يدخل على إيه.

## المطلوب من ميتا لكل شركة

1. تطبيق من نوع Business عليه منتج WhatsApp، ومنه WABA ID وPhone number ID وApp secret.
2. مفتاح دائم من System user بصلاحيتي `whatsapp_business_messaging` و`whatsapp_business_management`.
3. من WhatsApp ثم Configuration: رابط ومفتاح الـ Webhook الموجودين في إعدادات البرنامج، مع الحقول `messages` و`message_template_status_update` و`business_capability_update` و`user_preferences`.

البرنامج بيربط استقبال الرسايل لوحده، بس تحديثات القوالب والحد اليومي بتروح للرابط الأساسي بتاع التطبيق، علشان كده الخطوة 3 مهمة.

## التجربة من غير حساب ميتا

محتاج Node 22 وPostgres. في `.env` حدد `DATABASE_URL` و`ENCRYPTION_KEY` و`SETUP_KEY`، وضيف:

```bash
META_GRAPH_URL=http://127.0.0.1:4010
GOOGLE_TOKEN_URL=http://127.0.0.1:4010/token
GOOGLE_SHEETS_URL=http://127.0.0.1:4010
MONDAY_API_URL=http://127.0.0.1:4010/monday
```

```bash
npm install
npm run db:migrate
npm run demo:seed    # بيطبع بيانات الدخول
npm run demo:meta    # بديل محلي لميتا وجوجل وmonday
npm run worker       # في نافذة تانية
npm run dev          # في نافذة تالتة
```

في البيانات التجريبية 3 شركات. بيانات ربط رقم «معرض الندى» بتظهر عند تشغيل `demo:meta`.

## التطوير

```bash
npm run typecheck && npm run lint
npm test             # محتاج قاعدة بيانات اسمها ينتهي بـ _test، شوف TEST_DATABASE_URL
```

الموقع (Next.js) بيسجل الحملات والإشعارات في Postgres. الشغل نفسه (الإرسال وإشعارات ميتا والمزامنة) في `src/server/jobs.ts`، وبيشغله العامل `src/worker` على السيرفر الخاص، أو `/api/jobs` على الاستضافة المجانية. الرسالة اللي نتيجتها مش معروفة ما بتتعادش، علشان العميل ما يستلمهاش مرتين.
