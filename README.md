<p align="center">
  <img src="./www/icons/og-cover.png" alt="ميزان للفريلانسرز — Mizan Freelance" width="100%" />
</p>

<p align="center">
  <a href="https://github.com/drsultan9990/mizan-freelance/releases/latest">
    <img src="https://img.shields.io/github/v/release/drsultan9990/mizan-freelance?label=Release&color=0D6E6E" alt="Latest Release" />
  </a>
  <a href="https://github.com/drsultan9990/mizan-freelance/releases">
    <img src="https://img.shields.io/github/downloads/drsultan9990/mizan-freelance/total?label=APK%20Downloads&color=149191" alt="APK Downloads" />
  </a>
  <a href="https://drsultan9990.github.io/mizan-freelance/">
    <img src="https://img.shields.io/badge/iPhone%20PWA-Live%20Web%20App-0D6E6E?logo=safari&logoColor=white" alt="iPhone PWA" />
  </a>
  <a href="https://github.com/drsultan9990/mizan-freelance/stargazers">
    <img src="https://img.shields.io/github/stars/drsultan9990/mizan-freelance?style=flat&color=E9B949" alt="GitHub Stars" />
  </a>
  <img src="https://img.shields.io/badge/License-MIT-blue.svg" alt="MIT License" />
</p>

# ميزان للفريلانسرز — Mizan Freelance

تطبيق مالي ذكي **أوفلاين أولاً (Offline-First)** مصمّم خصيصاً للفريلانسرز وأصحاب الدخل المتغير في مصر والوطن العربي (**Android APK + iPhone PWA**).

Smart, privacy-first personal finance & cash-flow co-pilot built for **freelancers & variable-income professionals** (Android + iPhone PWA).

---

## 📱 التحميل والتشغيل الفوري / Download & Install

### 🤖 Android (APK جاهز للتثبيت)
- **[⬇️ تحميل mizan-freelance-v1.0.0-release.apk مباشرة](https://github.com/drsultan9990/mizan-freelance/releases/download/v1.0.0/mizan-freelance-v1.0.0-release.apk)** (أو من [صفحة Releases](https://github.com/drsultan9990/mizan-freelance/releases/latest)).
- يتضمن محرك القراءة المحلي (Tesseract.js OCR) باللغتين العربية والإنجليزية للعمل أوفلاين 100%.

### 🍎 iPhone / iPad (iOS Safari PWA)
1. افتح رابط التطبيق من متصفح **Safari**: **[https://drsultan9990.github.io/mizan-freelance/](https://drsultan9990.github.io/mizan-freelance/)**
2. اضغط زر المشاركة **(⬆️)** في أسفل الشاشة.
3. اختر **«إضافة إلى الشاشة الرئيسية» (Add to Home Screen)** — وسيعمل كتطبيق مستقل أوفلاين.

---

## ✨ أهم المميزات / Key Features

- **🎙️ تسجيل سريع بالصوت والكتابة العامية:** اكتب أو قول بالصوت *"صرفت 400 بنزين وقهوة بـ 50"* أو *"استلمت 5000 من عميل تصميم"* — والتطبيق يصنّفها تلقائياً.
- **📩 قراءة إشعارات البنك وCIB Pay (NFC) وإنستاباي تلقائياً (أندرويد):** يلتقط رسائل الـ SMS وتطبيقات الدفع المصرية محلياً على الموبايل، ويطلّعلك إشعار بضغطة **«✓ تأكيد وتسجيل»** بدون حتى ما تفتح التطبيق (مع فلتر صارم يمنع إشعارات الأخبار والعروض).
- **💳 تبويب مستقل للأقساط + محاكي القرارات (What-If):**
  - استورد صورة أو كذا صورة من جدول أقساط البنك (EPP) ليعرضلك **مطلوب كام كل شهر** وإمتى الأقساط هتخف.
  - **محاكي القرارات:** قبل أي شراء أو قسط جديد، شوف مقارنة الـ 6 شهور الجايين (قبل ← بعد) وأفضل شهر تبدأ فيه.
- **🧠 «عقل ميزان» — محلل مالي هجين:** يشتغل أوفلاين فورياً أو مع **Google Gemini** (اختياري بمفتاحك الشخصي)، شايف كل تبويبات التطبيق الستة، ويقدر يعدّل البنود ويسجّل عمليات والأقساط بضغطة تأكيد.
- **📊 تقارير نهائية (شهري / ربع سنوي / سنوي):** مع تصدير **HTML للطباعة / PDF** و**CSV** وملخص نصي، وقاعدة بيانات **IndexedDB** تتحمل عشرات السنين (100,000+ عملية).
- **🔒 خصوصية 100%:** كل بياناتك محفوظة محلياً على جهازك فقط — لا سيرفرات ولا اشتراكات ولا تتبع.

---

## 💬 الاقتراحات والإبلاغ عن المشاكل / Feedback & Support

- لو واجهت أي مشكلة أو عندك اقتراح ميزة جديدة، افتح [Issue جديدة](https://github.com/drsultan9990/mizan-freelance/issues) أو شاركنا في [Discussions](https://github.com/drsultan9990/mizan-freelance/discussions).
- لو التطبيق فادك، ادعمه بـ ⭐ **Star** على GitHub وشاركه مع أصحابك الفريلانسرز!

---

## 🛠️ البناء من الكود / Build from Source

```bash
npm install
npx cap sync android
./android/gradlew -p android assembleRelease
```

*(للتوقيع محلياً، أنشئ `android/keystore.properties` — ملفات التوقيع مستبعدة تلقائياً من الريبو في `.gitignore`.)*

---

## 📄 الرخصة / License
MIT License — مفتوح المصدر للاستخدام والتطوير.
