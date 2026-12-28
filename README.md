# مرسال

برنامج حملات ومحادثات بيع على واتساب الرسمي (WhatsApp Cloud API).

- **القوالب:** سحب القوالب من ميتا بحالتها ومعاينتها.
- **جهات الاتصال:** إضافة واستيراد CSV، ووسوم وحقول إضافية، وسجل موافقة العميل.
- **المزامنة:** Google Sheets وmonday مع جهات الاتصال، في اتجاه واحد أو في الاتجاهين.
- **الحملات:** اختيار العملاء بالوسم أو بحقل أو من نتيجة حملة سابقة، وجدولة، وإيقاف واستكمال، وتقرير.
- **المحادثات:** صندوق مشترك للفريق، وإسناد، وملاحظات، وردود جاهزة وتلقائية.

## التشغيل على السيرفر

محتاج سيرفر عليه Docker، ودومين بـ https قدام المنفذ 3000 (ميتا بترفض الروابط من غير https).

```bash
cp .env.example .env
# املأ APP_URL وSETUP_KEY، وضيف POSTGRES_PASSWORD (حروف وأرقام بس)
# وENCRYPTION_KEY من: openssl rand -hex 32
docker compose up -d --build
```

افتح `/setup` واعمل حساب المالك بمفتاح `SETUP_KEY`، وبعدها اربط الرقم من الإعدادات.

احتفظ بنسخة من `ENCRYPTION_KEY`. لو ضاع لازم تربط ميتا وجوجل وmonday من جديد.

## المطلوب من ميتا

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

بيانات ربط الرقم التجريبي بتظهر عند تشغيل `demo:meta`.

## التطوير

```bash
npm run typecheck && npm run lint
npm test             # محتاج قاعدة بيانات اسمها ينتهي بـ _test، شوف TEST_DATABASE_URL
```

الموقع (Next.js) بيسجل الحملات والإشعارات في Postgres. العامل `src/worker` هو اللي بيبعت، ويعالج إشعارات ميتا، ويزامن جهات الاتصال. الرسالة اللي نتيجتها مش معروفة ما بتتعادش، علشان العميل ما يستلمهاش مرتين.
