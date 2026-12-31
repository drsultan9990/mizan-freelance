/**
 * Default categories, keywords, currencies, settings, and realistic
 * Egyptian anesthesiologist demo data for Mizan.
 */

export const CURRENCIES = [
  { code: 'EGP', symbol: 'ج.م', name: 'جنيه مصري' },
  { code: 'SAR', symbol: 'ر.س', name: 'ريال سعودي' },
  { code: 'AED', symbol: 'د.إ', name: 'درهم إماراتي' },
  { code: 'KWD', symbol: 'د.ك', name: 'دينار كويتي' },
  { code: 'QAR', symbol: 'ر.ق', name: 'ريال قطري' },
  { code: 'USD', symbol: '$', name: 'دولار أمريكي' },
  { code: 'EUR', symbol: '€', name: 'يورو' }
];

export const PAYMENT_METHODS = [
  { id: 'cash', name: 'كاش', keywords: ['كاش', 'نقدي', 'نقدا', 'فكة', 'cash'] },
  { id: 'instapay', name: 'إنستاباي', keywords: ['انستاباي', 'انستا باي', 'إنستاباي', 'انستا', 'تحويل لحظي', 'instapay', 'ipn', ] },
  { id: 'wallet', name: 'محفظة إلكترونية', keywords: ['فودافون كاش', 'اتصالات كاش', 'اورانج كاش', 'وي باي', 'محفظة', 'فوري', 'vf cash', 'vodafone cash', 'fawry'] },
  { id: 'card', name: 'خصم مباشر / فيزا', keywords: ['خصم مباشر', 'ديبت', 'فيزا', 'ماستر', 'كارت', 'بطاقة', 'cib pay', 'cibpay', 'nfc', 'contactless', 'google pay', 'لاتلامسي', 'visa', 'mastercard', 'debit', 'card', 'pos'] },
  { id: 'credit', name: 'كريديت كارد (مؤجل)', keywords: ['كريديت كارد', 'كريدت كارد', 'كريديت', 'كريدت', 'ائتمان', 'ائتمانية', 'الائتمانية', 'مشتريات', 'credit card', 'credit'] },
  { id: 'bank', name: 'تحويل بنكي', keywords: ['تحويل بنكي', 'تحويل', 'بنك', 'شيك', 'حساب', 'bank', 'transfer', 'cib', 'nbe', 'qnb', 'الاهلي', 'مصر'] }
];

export const ANESTHESIA_TYPES = [
  { id: 'project', name: 'مشروع كامل', keywords: ['مشروع', 'project', 'تسليم', 'موقع', 'تطبيق', 'تصميم'] },
  { id: 'hourly', name: 'ساعات عمل / شيفت', keywords: ['ساعات', 'ساعة', 'شيفت', 'hourly', 'shift'] },
  { id: 'consulting', name: 'استشارة / جلسة', keywords: ['استشارة', 'جلسة', 'consulting', 'session', 'كورس'] },
  { id: 'retainer', name: 'عقد شهري ثابت', keywords: ['عقد', 'شهري', 'retainer', 'اشتراك'] },
  { id: 'commission', name: 'عمولة / نسبة', keywords: ['عمولة', 'نسبة', 'commission', 'مبيعات'] },
  { id: 'list', name: 'مهام مجمّعة', keywords: ['مهام', 'مهمة', 'تاسك', 'task', 'list'] }
];

export const DEFAULT_EXPENSE_CATEGORIES = [
  {
    id: 'basics',
    name: 'أساسيات ومعيشة',
    type: 'expense',
    color: '#2D8A68',
    icon: 'cat_grocery',
    fixed: false,
    defaultBucket: 'needs',
    subCategories: [
      'بقالة وطعام البيت',
      'فواتير واتصالات',
      'مدرسة ومستلزمات الأبناء',
      'مصاريف تعليمية وعلمية',
      'عناية شخصية وحلاقة'
    ],
    keywords: [
      'أساسيات ومعيشة', 'اساسيات ومعيشة', 'اساسيات',
      // بقالة وطعام البيت
      'سوبرماركت', 'سوبر ماركت', 'ماركت', 'بقالة', 'بقاله', 'هايبر', 'السوق', 'سوق', 'مشتريات البيت',
      'طلبات للبيت', 'طلبات البيت', 'احتياجات البيت', 'طلبات بقالة', 'أوردر بقالة', 'اوردر بقالة',
      'خضار', 'خضروات', 'فاكهة', 'فاكهه', 'فواكه', 'طماطم', 'بطاطس', 'بصل', 'خيار', 'موز', 'تفاح', 'برتقال',
      'لحمة', 'لحمه', 'لحوم', 'جزار', 'كبده', 'كبدة', 'سجق', 'سمك', 'جمبري', 'بانيه', 'دواجن', 'فرارجي',
      'لبن', 'حليب', 'ألبان', 'البان', 'جبنة', 'جبنه', 'زبادي', 'زبادو', 'قشطة', 'زبدة', 'سمنة', 'بيض', 'عيش', 'عيش بلدي', 'عيش فينو', 'فطير', 'خبز', 'فرن', 'مخبز',
      'فول وطعمية', 'رز', 'ارز', 'أرز', 'سكر', 'زيت اكل', 'دقيق', 'صلصة', 'تونة', 'مية', 'مياه', 'مياه معدنية', 'منظفات', 'صابون', 'مسحوق', 'اريال', 'برسيل', 'كلور', 'مناديل',
      'كارفور', 'كازيون', 'بيم', 'فتح الله', 'سعودي', 'سبينس', 'مترو ماركت', 'خير زمان', 'ألفا', 'بريدفاست', 'رابيت',
      'grocery', 'supermarket', 'carrefour', 'breadfast', 'rabbit', 'market', 'milk', 'cheese', 'bread',
      // فواتير واتصالات
      'فاتورة', 'فاتوره', 'فواتير', 'كهرباء', 'كهربا', 'شحن كهرباء', 'عداد', 'ميه حكومة', 'غاز', 'غاز طبيعي',
      'نت', 'انترنت', 'إنترنت', 'راوتر', 'وي', 'تليفون', 'ارضي', 'أرضي', 'موبايل', 'خط', 'باقة', 'باقه', 'شحن', 'رصيد',
      'فودافون', 'اتصالات', 'اورانج', 'أورانج', 'كارت شحن', 'سباك', 'كهربائي', 'نجار', 'تكييف',
      'bill', 'bills', 'electricity', 'internet', 'wifi', 'recharge', 'vodafone', 'orange', 'we',
      // مدرسة ومستلزمات الأبناء + مصاريف تعليمية وعلمية
      'حضانة', 'حضانه', 'مدرسة', 'مدرسه', 'مصاريف مدرسة', 'لوازم مدرسة', 'لانش بوكس', 'دروس', 'درس',
      'قرآن', 'قران', 'محفظة', 'بامبرز', 'حفاضات', 'لبن اطفال', 'الأبناء', 'الابناء', 'الأولاد', 'الاولاد',
      'مصروف البيت', 'رسالة دكتوراه', 'طباعة رسالة', 'طباعة', 'رسالة', 'مصاريف تعليمية', 'كتب', 'كتاب', 'ماجستير', 'دكتوراه', 'امتحان',
      'school', 'nursery', 'kids', 'pampers', 'education', 'amazon',
      // عناية شخصية وحلاقة
      'حلاق', 'حلاقة', 'حلاقه', 'شعر', 'دقن', 'عناية', 'برفان', 'عطر', 'شامبو', 'شاور', 'كريم', 'غسول', 'معجون', 'فرشة',
      'لبس', 'ملابس', 'هدوم', 'قميص', 'بنطلون', 'تيشيرت', 'تيشرت', 'جاكيت', 'جزمة', 'شوز', 'كوتشي', 'مغسلة', 'مكوة', 'دراي كلين',
      'barber', 'clothes', 'shoes', 'perfume', 'laundry', 'noon'
    ]
  },
  {
    id: 'health',
    name: 'صحة وعلاج',
    type: 'expense',
    color: '#DC4C64',
    icon: 'cat_health',
    fixed: false,
    defaultBucket: 'needs',
    subCategories: [
      'صيدلية وأدوية',
      'كشوفات وتحاليل وأشعة',
      'أسنان ونظارات وعلاج'
    ],
    keywords: [
      'صحة وعلاج', 'صحة', 'الصحة', 'علاج', 'العلاج',
      'صيدلية', 'صيدليه', 'دواء', 'دوا', 'أدوية', 'ادوية', 'ادويه', 'علاج', 'برشام', 'فيتامين', 'فيتامينات', 'مكملات', 'مضاد',
      'كشف طبي', 'كشف دكتور', 'كشف', 'دكتور', 'طبيب', 'تحليل', 'تحاليل', 'معمل', 'المختبر', 'البرج', 'ألفا سكان', 'أشعة', 'اشعة', 'اشعه', 'سونار', 'رنين', 'اسنان', 'أسنان',
      'نظارة', 'عدسات', 'مستلزمات صحية', 'فصيح', 'العزبي', 'سيف', '19011',
      'pharmacy', 'medicine', 'doctor', 'lab', 'almokhtabar', 'fasih', 'scan', 'dental', 'vitamin', 'health',
      'مستشفى علاج', 'عملية جراحية', 'علاج طبيعي', 'جلسات علاج', 'تأمين طبي', 'ادوية مزمنة'
    ]
  },
  {
    id: 'home_delivery',
    name: 'أكل دليفري في البيت',
    type: 'expense',
    color: '#C84B31',
    icon: 'cat_home_delivery',
    fixed: false,
    defaultBucket: 'leisure',
    subCategories: [
      'مطاعم ودليفري البيت',
      'حلويات ومقرمشات'
    ],
    keywords: [
      'أكل دليفري في البيت', 'اكل دليفري في البيت', 'دليفري في البيت', 'دليفري البيت', 'دليفري للبيت',
      'مطاعم ودليفري البيت', 'فطار دليفري في البيت', 'غدا دليفري في البيت', 'عشا دليفري في البيت',
      'فطار في البيت', 'غدا في البيت', 'غداء في البيت', 'عشا في البيت', 'عشاء في البيت', 'أكل في البيت', 'اكل في البيت',
      'أوردر أكل', 'اوردر اكل', 'أوردر دليفري', 'اوردر دليفري', 'طلبات أكل', 'طلبات اكل',
      'دليفري', 'دليفرى', 'مطعم', 'منيو', 'elmenus', 'home delivery', 'delivery',
      'اكل', 'أكل', 'غدا', 'غداء', 'تغديت', 'اتغديت', 'عشا', 'عشاء', 'اتعشيت', 'تعشيت', 'فطار', 'فطور', 'افطار', 'فطرت',
      'بيتزا', 'شاورما', 'برجر', 'ساندوتش', 'ساندويتش', 'كشري', 'كشرى', 'فراخ', 'مشوي', 'مشويات', 'كفتة', 'كباب', 'حواوشي', 'كريب', 'مكرونة', 'سوشي',
      'وجبة', 'وجبات', 'سناك', 'مقرمشات', 'شيبسي', 'بسكوت', 'حلويات', 'كنافة', 'بسبوسة',
      'ايس كريم', 'جيلاتي', 'تورتة', 'جاتوه', 'ماك', 'كنتاكي', 'بازوكا', 'بلبن', 'العبد', 'تسيباس',
      'talabat', 'food', 'lunch', 'dinner', 'breakfast', 'burger', 'pizza', 'kfc', 'mcdonalds', 'tseppas', 'dessert'
    ]
  },
  {
    id: 'work',
    name: 'مصاريف الشغل والأدوات',
    type: 'expense',
    color: '#0D6E6E',
    icon: 'cat_work',
    fixed: false,
    defaultBucket: 'pro',
    subCategories: [
      'وجبات وطعام عمل',
      'وجبات وإفطار عمل',
      'مشروبات وضيافة عمل',
      'مواقف وتنقلات'
    ],
    keywords: [
      'مصاريف مهنية وتنقلات', 'مصاريف مهنية', 'مصاريف الشغل',
      // وجبات وطعام عمل / إفطار عمل
      'دليفري في الشغل', 'دليفري الشغل', 'دليفري أثناء الشغل', 'دليفري اثناء الشغل',
      'دليفري في العمل', 'دليفري أثناء العمل', 'دليفري اثناء العمل', 'دليفري المستشفى', 'دليفري في المستشفى',
      'دليفري الشيفت', 'دليفري في الشيفت', 'دليفري الشفت', 'دليفري النبطشية',
      'أكل في الشغل', 'اكل في الشغل', 'أكل الشغل', 'اكل الشغل', 'أكل أثناء العمل', 'اكل اثناء العمل',
      'أكل في المستشفى', 'اكل في المستشفى', 'أكل الشيفت', 'اكل الشيفت', 'أكل النبطشية',
      'غداء أثناء العمل', 'غدا أثناء العمل', 'غداء اثناء العمل', 'غدا في الشغل', 'غداء في الشغل', 'غدا في المستشفى', 'غداء في المستشفى', 'غدا في الشيفت',
      'إفطار أثناء العمل', 'افطار أثناء العمل', 'إفطار اثناء العمل', 'فطار في الشغل', 'فطار أثناء العمل', 'فطار في المستشفى', 'فطار في الشيفت', 'فطار وقهوة أثناء العمل',
      'عشاء أثناء العمل', 'عشا أثناء العمل', 'عشا في الشغل', 'عشا في المستشفى', 'عشا في الشيفت', 'عشاء شفت',
      'وجبة طعام أثناء العمل', 'وجبة أثناء العمل', 'وجبة دليفري أثناء العمل', 'وجبة دليفري أثناء الشغل', 'وجبة في الشغل', 'وجبة شفت', 'وجبة شيفت',
      'توصيل أثناء العمل', 'كانتين', 'كافيتريا المستشفى', 'بوفيه المستشفى', 'كافيتريا', 'work lunch', 'shift food', 'hospital food',
      // مشروبات وضيافة عمل
      'قهوة أثناء العمل', 'قهوة في الشغل', 'قهوة في المستشفى', 'شاي أثناء العمل', 'إسبرسو أثناء العمل',
      'قهوة', 'قهوه', 'لاتيه', 'اسبريسو', 'إسبرسو', 'سبريسو', 'اسبرسو', 'كابتشينو', 'نسكافيه', 'موكا',
      'امريكانو', 'فلات وايت', 'ماتشا', 'شاي', 'شاى', 'ينسون', 'عصير', 'سموزي', 'مشروب', 'مشروبات',
      'كافيه', 'كافى', 'كوفي', 'ستاربكس', 'كوستا', 'سيلانترو', 'دانكن', 'بن',
      'coffee', 'cafe', 'latte', 'espresso', 'cappuccino', 'tea', 'juice', 'starbucks', 'costa',
      // مواقف وتنقلات + مستلزمات مهنية
      'ركنة', 'ركنه', 'باركنج', 'جراج', 'سايس', 'كارته', 'كارتة', 'مواقف', 'موقف', 'بوابة', 'رسوم طريق',
      'اوبر', 'أوبر', 'كريم', 'اندرايف', 'إن درايف', 'ديدي', 'تاكسي', 'مواصلات', 'مترو', 'ميكروباص', 'اتوبيس', 'قطار',
      'سكراب', 'بالطو', 'سماعة', 'سماعه', 'كروكس', 'جوانتي', 'ماسك', 'لارنج', 'مستلزمات', 'ادوات طبية', 'أدوات طبية',
      'نقابة', 'كارنيه', 'ترخيص', 'ضرائب', 'محاسب', 'مؤتمر', 'كورس', 'زمالة',
      'uber', 'careem', 'indrive', 'parking', 'taxi', 'scrub', 'crocs', 'conference', 'course'
    ]
  },
  {
    id: 'fuel',
    name: 'بنزين',
    type: 'expense',
    color: '#0284C7',
    icon: 'cat_fuel',
    fixed: false,
    defaultBucket: 'fuel',
    subCategories: ['بنزين سيارة'],
    keywords: [
      'بنزين', 'بنزين سيارة', 'تفويل', 'فولت', 'تفويلة', 'بنزينة', 'سولار', 'محطة بنزين',
      'تشيل اوت', 'chillout', 'توتال', 'موبيل', 'شيل', 'محطة طاقة', 'طاقة بنزين', 'taqa', 'وطنية', 'fuel', 'gas', 'petrol'
    ]
  },
  {
    id: 'car_maint',
    name: 'صيانة سيارة',
    type: 'expense',
    color: '#1D8A99',
    icon: 'cat_car_maint',
    fixed: false,
    defaultBucket: 'pro',
    subCategories: ['صيانة ونظافة السيارة'],
    keywords: [
      'صيانة سيارة', 'صيانة عربية', 'صيانة العربية', 'غسيل السيارة', 'غسيل سيارة', 'غسيل عربية', 'غسيل العربية', 'غسلت العربية', 'مغسلة عربية',
      'تلميع', 'غيار زيت', 'زيت عربية', 'تغيير زيت', 'فلتر', 'كاوتش', 'بطارية عربية', 'ميكانيكي', 'توكيل', 'سمكرة', 'فرامل', 'مرور', 'رخصة', 'مخالفة', 'تأمين عربية',
      'car wash', 'car maintenance', 'oil change', 'mechanic', 'tire'
    ]
  },
  {
    id: 'installments',
    name: 'أقساط والتزامات',
    type: 'expense',
    color: '#475569',
    icon: 'cat_housing',
    fixed: true,
    defaultBucket: 'needs',
    subCategories: ['أقساط والتزامات شهرية'],
    keywords: [
      'أقساط والتزامات', 'اقساط والتزامات', 'أقساط والتزامات شهرية',
      'قسط', 'اقساط', 'أقساط', 'قسط كريديت', 'قسط سهولة', 'سهولة', 'سهوله', 'فاليو', 'أمان', 'كونتكت', 'سيمبل', 'تمارا',
      'سداد كريديت', 'تسديد كريديت', 'سداد الكريديت', 'تسديد الكريديت', 'سددت الكريديت', 'سددت كريديت',
      'سداد بطاقة ائتمانية', 'سداد بطاقتكم الائتمانية', 'سداد البطاقة الائتمانية', 'سداد بطاقة الائتمان', 'سداد مديونية', 'credit card payment',
      'ايجار', 'إيجار', 'شقة', 'سكن', 'بيت ايجار', 'جمعية', 'جمعيه', 'وديعة', 'كمبوند', 'صيانة كمبوند', 'قرض', 'تمويل', 'تأمين شقة', 'مقدم',
      'souhoola', 'valu', 'installment', 'rent', 'mortgage', 'loan'
    ]
  },
  {
    id: 'leisure',
    name: 'مصاريف شخصية وترفيه',
    type: 'expense',
    color: '#6D597A',
    icon: 'cat_leisure',
    fixed: false,
    defaultBucket: 'leisure',
    subCategories: [
      'عزومات وضيافة عائلية',
      'تحويلات ومجاملات عائلية'
    ],
    keywords: [
      'مصاريف شخصية وترفيه', 'شخصية وترفيه', 'ترفيه',
      'عزومة', 'عزومه', 'عزومات', 'ضيافة عائلية', 'تحويل للأخت', 'تحويل للاخت', 'مجاملات', 'مجاملة', 'هدية', 'هدايا', 'فرح', 'عيدية', 'نقطة',
      'ماما', 'بابا', 'والدتي', 'والدي', 'أهلي', 'اهلي', 'أختي', 'اختي', 'أخويا', 'اخويا',
      'سينما', 'فيلم', 'خروجة', 'خروجه', 'فسحة', 'سفر', 'رحلة', 'فندق', 'اوتيل', 'مصيف', 'الساحل', 'العين السخنة', 'شرم', 'الغردقة', 'دهب', 'اسكندرية',
      'طيران', 'تذكرة طيران', 'كورة', 'ملعب', 'بادل', 'بلايستيشن', 'جيمز', 'جيم', 'نادي',
      'نتفلكس', 'شاهد', 'واتش ات', 'سبوتيفاي', 'انغامي', 'يوتيوب', 'اشتراك', 'شات جي بي تي',
      'cinema', 'movie', 'travel', 'hotel', 'flight', 'netflix', 'spotify', 'padel', 'playstation', 'gift', 'subscription'
    ]
  },
  {
    id: 'charity',
    name: 'صدقات وتبرعات',
    type: 'expense',
    color: '#3F8E5C',
    icon: 'cat_charity',
    fixed: false,
    defaultBucket: 'needs',
    subCategories: ['صدقات وتبرعات'],
    keywords: [
      'صدقات وتبرعات', 'صدقة', 'صدقه', 'صدقات', 'زكاة', 'زكاه', 'تبرع', 'تبرعات', 'اتبرعت', 'خير', 'مساعدة', 'كفالة', 'إطعام', 'اطعام',
      'رسالة', 'مرسال', '57357', 'مجدي يعقوب', 'بقشيش', 'تبس', 'تيبس', 'اكرامية', 'إكرامية', 'سلفة', 'سلفت', 'دين', 'مساهمة',
      'charity', 'donation', 'zakat', 'tip', 'tips'
    ]
  }
];

export const SHEET_CATEGORY_NAME_TO_ID = {
  'أساسيات ومعيشة': 'basics',
  'صحة وعلاج': 'health',
  'أكل دليفري في البيت': 'home_delivery',
  'مصاريف الشغل والأدوات': 'work',
  'بنزين': 'fuel',
  'صيانة سيارة': 'car_maint',
  'أقساط والتزامات': 'installments',
  'مصاريف شخصية وترفيه': 'leisure',
  'صدقات وتبرعات': 'charity'
};

export const SHEET_CATEGORY_ID_TO_NAME = Object.fromEntries(
  Object.entries(SHEET_CATEGORY_NAME_TO_ID).map(([name, id]) => [id, name])
);

export function baseSubCategory(sub = '') {
  return String(sub || '').replace(/\s*-\s*(?:Talabat|Breadfast)$/i, '').trim();
}

export function isWorkFoodSub(sub = '') {
  const s = String(sub || '').trim();
  return s === 'وجبات وطعام عمل' || s === 'وجبات وإفطار عمل';
}

export function isWorkDrinkSub(sub = '') {
  return String(sub || '').trim() === 'مشروبات وضيافة عمل';
}

export function detectSubCategory(categoryId, description = '') {
  const d = String(description || '');
  if (categoryId === 'basics') {
    if (/فاتور|كهربا|مياه\s*حكوم|ميه\s*حكوم|غاز|نت|انترنت|إنترنت|راوتر|(?:^|\s)(?:وي|we)(?=\s|$)|تليفون|[أا]رض[يى]|موبايل|باق[ةه]|شحن|رصيد|فودافون|اتصالات|[أا]ورانج|vodafone|orange|bill|internet|electricity/i.test(d)) return 'فواتير واتصالات';
    if (/حضان|مدرس|لانش\s*بوكس|دروس|درس|قر[آا]ن|محفظ[ةه]?\s*(?:ال)?قر[آا]ن|بامبرز|حفاض|[أا]بناء|[أا]ولاد|school|nursery|kids/i.test(d)) return 'مدرسة ومستلزمات الأبناء';
    if (/رسال[ةه]\s*دكتوراه|دكتوراه|ماجستير|طباع|تعليمي|علمي|كتاب|كتب|امتحان|education|phd|thesis/i.test(d)) return 'مصاريف تعليمية وعلمية';
    if (/حلاق|شعر|دقن|عناي|برفان|عطر|شامبو|شاور|كريم|غسول|لبس|ملابس|هدوم|قميص|بنطلون|تيشيرت|جاكيت|جزم|شوز|كوتش|مغسل|مكو|دراي\s*كلين|barber|clothes|shoes|laundry/i.test(d)) return 'عناية شخصية وحلاقة';
    return 'بقالة وطعام البيت';
  }
  if (categoryId === 'health') {
    if (/صيدلي|دوا|دواء|[أا]دوي|برشام|فيتامين|مكمل|pharmacy|medicine|vitamin/i.test(d)) return 'صيدلية وأدوية';
    if (/[أا]سنان|نظار|عدس|علاج\s*طبيع|جلس|dental/i.test(d)) return 'أسنان ونظارات وعلاج';
    return 'كشوفات وتحاليل وأشعة';
  }
  if (categoryId === 'home_delivery') {
    if (/حلوي|تسيباس|بلبن|كناف|بسبوس|تورت|جاتوه|ايس\s*كريم|جيلاتي|شيبسي|بسكوت|العبد|مقرمش|دونتس|tseppas|dessert|sweet|cake/i.test(d)) return 'حلويات ومقرمشات';
    return 'مطاعم ودليفري البيت';
  }
  if (categoryId === 'work') {
    if (/فطار|فطور|[أإا]فطار|فطرت|breakfast/i.test(d)) return 'وجبات وإفطار عمل';
    if (/غدا|عشا|[أا]كل|دليفر|طلبات|وجب|ساندوت?ش|شاورما|بيتزا|برجر|فول|طعمي|كشر|كريب|فراخ|مشوي|كانتين|كافيتريا|بوفيه|توصيل|lunch|dinner|food|delivery|talabat/i.test(d)) return 'وجبات وطعام عمل';
    if (/قهو|شا[يى]|لاتيه|[إا]سبريسو|[إا]سبرسو|سبريسو|كابتشينو|نسكافيه|موكا|[أا]مريكانو|ماتشا|عصير|ينسون|مشروب|كافيه|ستاربكس|كوستا|سيلانترو|دانكن|coffee|tea|latte|espresso|cafe/i.test(d)) return 'مشروبات وضيافة عمل';
    return 'مواقف وتنقلات';
  }
  if (categoryId === 'fuel') return 'بنزين سيارة';
  if (categoryId === 'car_maint') return 'صيانة ونظافة السيارة';
  if (categoryId === 'installments') return 'أقساط والتزامات شهرية';
  if (categoryId === 'leisure') {
    if (/عزوم|ضياف|خروج|سينما|فسح|سفر|رحل|فندق|مصيف|ساحل|شرم|بادل|ملعب|جيم|ناد[يى]|كور[ةه]|بلايستيشن|جيمز|نتفلكس|شاهد|سبوتيفاي|يوتيوب|[أا]نغام[يى]|اشتراك|cinema|travel|hotel|netflix|gym|padel/i.test(d)) return 'عزومات وضيافة عائلية';
    return 'تحويلات ومجاملات عائلية';
  }
  if (categoryId === 'charity') return 'صدقات وتبرعات';
  return '';
}

export const DEFAULT_INCOME_CATEGORIES = [
  {
    id: 'cases',
    name: 'مشاريع ومهام',
    type: 'income',
    frequency: 'daily',
    color: '#0D6E6E',
    icon: 'cat_cases',
    keywords: [
      'حالة', 'حاله', 'حالات', 'حالتين', 'لستة', 'لسته', 'ليستة', 'ليسته', 'لستات', 'عملية', 'عمليه', 'عمليات', 'عمليتين',
      'تدخل', 'تدخلات', 'eye see', 'اي سي', 'الاكاديمية', 'الأكاديمية', 'العيون',
      'قيصرية', 'قيصريه', 'ولادة', 'عظام', 'جراحة', 'مسالك', 'انف واذن', 'رمد', 'مخ واعصاب', 'قلب', 'تجميل', 'منظار', 'مناظير',
      'قسطرة', 'تخدير', 'كلي', 'نصفي', 'اسباينال', 'سباينال', 'ايبيديورال', 'تسكين', 'أورام', 'اطفال جراحة', 'لوز', 'زايدة', 'مرارة', 'فتق', 'بواسير', 'سمنة', 'تكميم',
      'case', 'cases', 'list', 'or', 'surgery', 'cesarean', 'spinal', 'epidural', 'anesthesia'
    ]
  },
  {
    id: 'shifts',
    name: 'استشارات وساعات عمل',
    type: 'income',
    frequency: 'daily',
    color: '#147A54',
    icon: 'cat_shifts',
    keywords: [
      'نبطشية', 'نبطشيه', 'نبطشيات', 'نباطشيات', 'نوبتجية', 'نوبتجيه', 'شيفت', 'شفت', 'شيفتات', 'سهر', 'سهرة',
      'طوارئ', 'عناية', 'رعاية', 'مركزة', 'icu', 'بديل', 'تغطية', '24 ساعة', '12 ساعة', 'ويك اند',
      'shift', 'oncall', 'on-call', 'night shift', 'duty'
    ]
  },
  {
    id: 'salary',
    name: 'راتب شهري',
    type: 'income',
    frequency: 'monthly',
    color: '#1E6F5C',
    icon: 'cat_salary',
    keywords: [
      'مرتب', 'راتب', 'الراتب', 'المرتب', 'اساسي', 'أساسي', 'حكومي', 'الجامعة', 'التأمين الصحي',
      'عقد شهري', 'شهري', 'حافز', 'حوافز', 'بدل', 'بدلات', 'نوبتجيات حكومي', 'قبض الشهر', 'قبضت الشهر',
      'salary', 'payroll', 'monthly'
    ]
  },
  {
    id: 'clinic',
    name: 'عيادة واستشارات',
    type: 'income',
    frequency: 'daily',
    color: '#2B8A7E',
    icon: 'cat_clinic',
    keywords: [
      'عيادة', 'عياده', 'كشف عيادة', 'استشارة', 'استشاره', 'تحضير', 'تقييم', 'علاج ألم', 'علاج الم', 'تردد حراري', 'حقن جذور',
      'clinic', 'consultation', 'pain clinic'
    ]
  },
  {
    id: 'bonus',
    name: 'دخل إضافي',
    type: 'income',
    frequency: 'variable',
    color: '#2C7A4B',
    icon: 'cat_bonus',
    keywords: [
      'مكافأة', 'مكافاه', 'بونص', 'ارباح', 'أرباح', 'عائد', 'شهادة', 'فوائد', 'استثمار', 'اسهم',
      'رصيد مرحل', 'تسوية', 'اضافي', 'إضافي', 'تحصيل سلفة', 'رجعلي', 'استرداد', 'كاش باك', 'تدريس', 'محاضرة', 'اشراف',
      'bonus', 'dividend', 'interest', 'refund', 'cashback', 'extra'
    ]
  }
];

export const DEFAULT_SETTINGS = {
  currency: 'EGP',
  currencySymbol: 'ج.م',
  numeralStyle: 'western', // 'western' (1,250) | 'arabic' (١٬٢٥٠)
  theme: 'light', // 'light' | 'dark' | 'auto'
  weekStart: 6, // 6 = Saturday (Egypt default), 0 = Sunday, 1 = Monday
  monthStartDay: 1,
  activeMonthCycle: null, // null = calendar month; or { startIso, startedAt, label }
  defaultMonthlySalary: 0,
  defaultSalarySource: '',
  weeklyBudget: 0,
  monthlyBudget: 0,
  categoryBudgets: {
    basics: 12000,
    health: 3000,
    home_delivery: 5500,
    work: 2600,
    fuel: 2400,
    car_maint: 500,
    installments: 1500,
    leisure: 1000,
    charity: 500
  },
  aiProvider: 'local', // 'local' | 'gemini' | 'openai'
  aiApiKey: '',
  aiModel: '',
  sheetsUrl: '',
  sheetsToken: '',
  sheetsAutoSync: false,
  publicSheetUrl: '',
  lastSyncAt: '',
  showExampleChips: true,
  balanceMode: 'cash', // 'cash' (الباقي كاش وبنوك) | 'all' (الباقي بعد كل المصاريف شامل الكريديت)
  planProfile: 'smart', // 'smart' | 'balanced' | 'aggressive' | 'custom'
  plannedMonthlyIncome: 0, // 0 = auto-computed realistic expected monthly income
  planExcludeExceptional: true,
  customPlanPcts: { needs: 42, emergency: 20, wealth: 20, pro: 5, fuel: 6, leisure: 7 },
  goldPricePerGram: 0, // optional manual EGP/gram reference price entered by user
  splitPrioritizeCredit: true,
  isDemoData: false,
  doctorName: 'دكتور'
};

export const WORK_CONTEXT_RE = /(?:^|\s)(?:(?:في|ف|اثناء|أثناء)\s+)?(?:(?:[فب]?ال|لل)(?:شغل|عمل|مستشف[ىي]|شي?فت|نبطشي[ةه]|عياد[ةه]|عمليات|عناي[ةه])|مستشف[ىي]|شي?فت|نبطشي[ةه]|نوبتج?ي[ةه]|كانتين|كافيتريا\s+المستشف[ىي]|قبل\s+اللست[ةه]|بعد\s+اللست[ةه]|eye\s*see|اي\s*سي|الصفا|الجو[يى]|air\s*hospital|الاكاديمي[ةه]|الأكاديمي[ةه]|at\s+work|work\s+lunch|shift|on[- ]?call|hospital|canteen|icu)(?=\s|$|[.,،!()\-])/i;

export const HOME_CONTEXT_RE = /(?:^|\s)(?:(?:في|ف)\s+)?(?:(?:[فب]?ال|لل)(?:بيت|منزل)|مع\s+ال[أا]سر[ةه]|ال[أا]سر[ةه]|العيل[ةه]|ال[أا]ولاد|الولاد|زوجت[يى]|مرات[يى]|عزوم[ةه]|at\s+home|home|family)(?=\s|$|[.,،!()\-])/i;

export const DELIVERY_CUE_RE = /(?:^|\s)(?:دليفر[يى]|home\s*delivery|delivery|elmenus|[أا]وردر\s*[أا]كل|[أا]وردر\s*دليفر[يى]|طلبات\s*[أا]كل|توصيل\s*[أا]كل)(?=\s|$|[.,،!()\-])/i;

// Matches credit card bill REPAYMENTS / SETTLEMENTS (NOT credit card purchases or merchant refunds!)
export const CREDIT_CARD_REPAYMENT_RE = /(?:(?:تم\s*)?(?:سداد|تسديد|[إا]يداع(?:\s*سداد)?)\s+(?:مبلغ\s*)?(?:[\d,.]+\s*(?:ج\s*\.?\s*م\.?|جم|جنيه|egp|le)?\s*)?(?:سداد\s*)?(?:في|فى|علي|على|لـ?|لصالح|الي|إلى)?\s*(?:ل?حساب\s*)?(?:ال)?(?:كريديت|كريدت|بطاق(?:[ةه]|تكم|تك)\s*(?:ال)?ا[ئي]تمان(?:ي[ةه])?|كارت\s*(?:ال)?(?:مشتريات|ا[ئي]تمان|كريديت)|فيزا\s*مشتريات|مديوني[ةه])|(?:سداد|تسديد|سددت|دفع|دفعت)\s+(?:قسط\s+|فاتور[ةه]\s+|مديوني[ةه]\s+|مستحقات\s+)?(?:ال)?(?:كريديت|كريدت|البطاق[ةه]\s*الا[ئي]تماني[ةه]|بطاق[ةه]\s*(?:ال)?ا[ئي]تمان(?:ي[ةه])?|بطاقت(?:كم|ك)\s*الا[ئي]تماني[ةه]|فيزا\s*مشتريات|كارت\s*(?:ال)?(?:مشتريات|ا[ئي]تمان|كريديت))|payment\s+(?:of\s+(?:[^\n]|\n(?!\n)){0,32})?(?:received|credited|posted|towards|for|on)\s+(?:your\s+)?credit\s*card|credit\s*card\s+(?:bill\s+)?payment|thank\s+you\s+for\s+your\s+(?:credit\s*card\s+)?payment|credit\s*card(?:[^\n]|\n(?!\n)){0,35}(?:has\s+been|was)\s+credited\s+with\s+(?:(?:a\s+)?payment\s+(?:of\s+)?)?(?:egp|le)?\s*[\d,.]+|(?:egp|le)\s*[\d,.]+\s+(?:has\s+been|was)\s+credited\s+to\s+(?:your\s+)?credit\s*card)/i;

// Generic context-dependent single words that must NEVER lock a bare single-word learned override
export const AMBIGUOUS_LEARN_WORDS = new Set([
  'غدا', 'غداء', 'فطار', 'فطور', 'افطار', 'عشا', 'عشاء', 'اكل', 'وجبه', 'وجبات',
  'دليفري', 'طلبات', 'اوردر', 'توصيل', 'مطعم', 'قهوه', 'شاي', 'مشروب', 'مشروبات', 'عصير',
  'ساندوتش', 'ساندويتش', 'شغل', 'الشغل', 'العمل', 'البيت', 'المستشفي', 'مستشفي',
  'الشيفت', 'شيفت', 'الشفت', 'شفت', 'النبطشيه', 'نبطشيه', 'كشف', 'تحويل', 'مبلغ',
  'فلوس', 'دفع', 'صرف', 'شراء', 'كاش', 'انستاباي', 'فيزا', 'كريديت', 'كريدت', 'بنك',
  'فراخ', 'لحمه', 'سمك', 'غسيل', 'صيانه', 'اشتراك', 'قسط', 'مصاريف', 'مصروف', 'فاتوره',
  'حاله', 'حالات', 'عمليه', 'عمليات', 'مركز', 'عياده', 'جنيه', 'للبيت', 'بالبيت', 'فالبيت',
  'للشغل', 'بالشغل', 'فالشغل'
]);

export function defaultBucketForCategory(categoryId, description = '') {
  if (categoryId === 'fuel') return 'fuel';
  if (categoryId === 'work' || categoryId === 'car_maint' || categoryId === 'work_food' || categoryId === 'transport') return 'pro';
  if (categoryId === 'home_delivery' || categoryId === 'leisure' || categoryId === 'food') return 'leisure';
  if (categoryId === 'coffee') {
    const d = String(description || '');
    if (WORK_CONTEXT_RE.test(d) && !HOME_CONTEXT_RE.test(d)) return 'pro';
    return 'leisure';
  }
  return 'needs';
}

export function isWorkExpenseTx(tx) {
  if (!tx || tx.type !== 'expense') return false;
  if (tx.allocBucket === 'pro') return true;
  if (tx.allocBucket === 'fuel' || tx.category === 'fuel') return false;
  if (tx.category === 'work' || tx.category === 'car_maint' || tx.category === 'work_food') return true;
  if (tx.allocBucket === 'needs' || tx.allocBucket === 'leisure') return false;
  if (tx.category === 'transport') return true;
  const d = String(tx.description || '');
  return WORK_CONTEXT_RE.test(d) && !HOME_CONTEXT_RE.test(d);
}

/** Check if a configured monthly salary source has already been recorded in YYYY-MM */
export function isSalaryLoggedInMonth(sal, transactions, monthPrefix) {
  if (!sal || !Array.isArray(transactions) || !monthPrefix) return false;
  const kws = (sal.matchKeywords && sal.matchKeywords.length ? sal.matchKeywords : [sal.source])
    .map((k) => String(k || '').toLowerCase().replace(/[أإآ]/g, 'ا').replace(/ى/g, 'ي').replace(/ة/g, 'ه').trim())
    .filter((k) => k.length >= 3);
  return transactions.some((t) => {
    if (!t || t.type !== 'income' || t.category !== 'salary') return false;
    if (!String(t.date || '').startsWith(monthPrefix)) return false;
    if (t.salaryId && t.salaryId === sal.id) return true;
    const hay = `${t.hospital || ''} ${t.description || ''}`.toLowerCase().replace(/[أإآ]/g, 'ا').replace(/ى/g, 'ي').replace(/ة/g, 'ه');
    return kws.some((k) => hay.includes(k));
  });
}

/**
 * Canonical income source bucket for «إيرادات المستشفيات والجهات» and ledger drill-down.
 * Always separates monthly salaries (e.g. «مرتب مستشفى الصفا») from daily interventions/cases
 * (e.g. «تدخلات مستشفى الصفا»), even on legacy rows that shared hospital === 'مستشفى الصفا'.
 */
export function resolveIncomeSource(tx) {
  const rawHosp = String(tx?.hospital || '').trim();
  const desc = String(tx?.description || '').trim();
  const isSalary = tx?.category === 'salary' || tx?.incomeFrequency === 'monthly';
  const normSimple = (s) => String(s || '').toLowerCase().replace(/[أإآٱ]/g, 'ا').replace(/ى/g, 'ي').replace(/ة/g, 'ه').replace(/\s+/g, ' ').trim();
  const nh = normSimple(rawHosp);
  const nd = normSimple(desc);
  const isSafaHosp = /^(?:(?:تدخلات|مرتب|راتب)\s+)?(?:مستشفي\s+)?الصفا$/.test(nh);
  const isAirHosp = /المستشفي\s+الجوي|مستشفي\s+الجوي|air\s*hospital/.test(nh);

  if (isSalary) {
    const cleanBase = rawHosp.replace(/^(?:مرتب|راتب|تدخلات)\s+(?:شهري\s*[-–—]?\s*)?/i, '').trim();
    if (isSafaHosp || (!cleanBase && /الصفا/.test(nd))) {
      return { key: 'sal:مستشفى الصفا', label: 'مرتب مستشفى الصفا', kind: 'salary', baseHospital: 'مستشفى الصفا' };
    }
    if (isAirHosp || (!cleanBase && /الجوي|air\s*hospital/.test(nd))) {
      return { key: 'sal:المستشفى الجوي التخصصي', label: 'مرتب المستشفى الجوي التخصصي', kind: 'salary', baseHospital: 'المستشفى الجوي التخصصي' };
    }
    if (!cleanBase || cleanBase === 'غير محدد') {
      return { key: 'sal:general', label: 'راتب شهري', kind: 'salary', baseHospital: '' };
    }
    const label = /^بنك\s+/i.test(cleanBase) ? `مرتب شهري (${cleanBase})` : `مرتب ${cleanBase}`;
    return { key: `sal:${cleanBase}`, label, kind: 'salary', baseHospital: cleanBase };
  }

  // Non-salary daily income (cases / interventions / shifts / clinic / bonus)
  if (isSafaHosp || (!rawHosp && /تدخلات.*الصفا|الصفا.*تدخلات/.test(nd))) {
    return { key: 'daily:تدخلات مستشفى الصفا', label: 'تدخلات مستشفى الصفا', kind: 'cases', baseHospital: 'تدخلات مستشفى الصفا' };
  }
  const cleanLabel = rawHosp || 'غير محدد';
  return {
    key: `daily:${cleanLabel}`,
    label: cleanLabel,
    kind: tx?.category === 'bonus' ? 'other' : 'cases',
    baseHospital: cleanLabel
  };
}

export const DEFAULT_MONTHLY_SALARIES = [];

export const DEFAULT_CREDIT_INSTALLMENTS = [];

export const DEFAULT_SAVINGS_GOALS = [
  { id: 'goal_credit_9842', name: 'سداد كريديت كارد ****9842', kind: 'debt', target: 8601.3, saved: 0, color: '#C2820A', note: 'تحاليل المختبر المؤجلة — أولوية أولى قبل الفوائد' },
  { id: 'goal_emergency', name: 'صندوق الطوارئ والرصيد الطبي', kind: 'emergency', target: 90000, saved: 0, color: '#2B6CB0', note: 'سيولة سريعة تغطي ~3 شهور أساسيات أو تحاليل مفاجئة' },
  { id: 'goal_gold', name: 'بناء الثروة (سبائك ذهب / أصول)', kind: 'gold', target: 100000, saved: 0, color: '#B47B09', note: 'تحويش طويل المدى يحفظ قيمة الفلوس من التضخم' }
];

export const DEFAULT_RECURRING = [];

export const QUICK_EXAMPLES = [
  'صرفت 400 بنزين وقهوة ب 50',
  'استلمت 5000 من عميل تصميم',
  'أكل دليفري في البيت 350',
  'مشروع شركة النيل 3500 آجل'
];

export const ARABIC_MONTHS = [
  'يناير', 'فبراير', 'مارس', 'أبريل', 'مايو', 'يونيو',
  'يوليو', 'أغسطس', 'سبتمبر', 'أكتوبر', 'نوفمبر', 'ديسمبر'
];

export const ARABIC_MONTHS_SHORT = [
  'ينا', 'فبر', 'مار', 'أبر', 'ماي', 'يون',
  'يول', 'أغس', 'سبت', 'أكت', 'نوف', 'ديس'
];

export const ARABIC_WEEKDAYS = [
  'الأحد', 'الإثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت'
];

export const ARABIC_WEEKDAYS_SHORT = [
  'أحد', 'إثن', 'ثلا', 'أرب', 'خمي', 'جمع', 'سبت'
];

export function toIsoDate(d) {
  const dt = d instanceof Date ? d : new Date(d);
  const y = dt.getFullYear();
  const m = String(dt.getMonth() + 1).padStart(2, '0');
  const day = String(dt.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function uid(prefix = 'tx') {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}

/**
 * Generates realistic Egyptian anesthesiologist transactions spanning
 * the current year up to `refDate` so weekly, monthly, and yearly analytics
 * all render rich, meaningful patterns right out of the box.
 */
export function buildDemoTransactions(refDate = new Date()) {
  const today = new Date(refDate.getFullYear(), refDate.getMonth(), refDate.getDate());
  const y = today.getFullYear();
  const curM = today.getMonth();
  const curD = today.getDate();

  const items = [];
  let seq = 1;
  const add = (dateStr, type, amount, category, description, extra = {}) => {
    items.push({
      id: `demo_${seq++}`,
      date: dateStr,
      type,
      amount: Math.round(amount),
      category,
      sheetCategory: type === 'expense' ? (SHEET_CATEGORY_ID_TO_NAME[category] || '') : '',
      subCategory: type === 'expense' ? (extra.subCategory || detectSubCategory(category, description)) : '',
      allocBucket: type === 'expense' ? (extra.allocBucket || defaultBucketForCategory(category, description)) : '',
      description,
      paymentMethod: extra.paymentMethod || 'cash',
      status: extra.status || 'settled',
      hospital: extra.hospital || '',
      anesthesiaType: extra.anesthesiaType || '',
      caseCount: extra.caseCount || 0,
      incomeFrequency: extra.incomeFrequency || (type === 'income' ? (category === 'salary' ? 'monthly' : 'daily') : ''),
      collectedDate: extra.status === 'pending' ? '' : (extra.collectedDate || dateStr),
      rawInput: extra.rawInput || '',
      createdAt: `${dateStr}T12:00:00.000Z`,
      updatedAt: `${dateStr}T12:00:00.000Z`
    });
  };

  const clampDate = (year, month, day) => {
    const maxDay = new Date(year, month + 1, 0).getDate();
    const d = Math.min(day, maxDay);
    const dt = new Date(year, month, d);
    if (dt > today) return null;
    return toIsoDate(dt);
  };

  const hospitals = [
    'دار الفؤاد',
    'السلام الدولي',
    'النيل التخصصي',
    'مركز الصفا الجراحي',
    'الصفوة التخصصي'
  ];

  // Historical months (earlier this year up to previous month)
  for (let m = 0; m < curM; m++) {
    const seasonal = [0.95, 0.92, 1.08, 1.02, 1.05, 1.15, 1.12, 1.04, 1.0, 1.06, 1.09, 1.1][m];
    const seed = (m + 1) * 137;
    const jitter = (k, span) => (((seed + k * 53) % (span * 2 + 1)) - span);

    // Fixed monthly salary
    const dSal = clampDate(y, m, 25) || clampDate(y, m, 1);
    if (dSal) add(dSal, 'income', 14500, 'salary', 'الراتب الشهري الأساسي', { hospital: 'المستشفى الجامعي', paymentMethod: 'bank', incomeFrequency: 'monthly' });

    // Daily OR cases / lists across the month (6-7 entries)
    const caseDays = [2, 6, 10, 14, 18, 22, 27];
    caseDays.forEach((cd, idx) => {
      const ds = clampDate(y, m, cd);
      if (!ds) return;
      const hosp = hospitals[(m + idx) % hospitals.length];
      const count = 2 + ((m + idx) % 3);
      const amt = Math.round((count * 1750 + jitter(idx, 350)) * seasonal / 50) * 50;
      const types = ['general', 'spinal', 'list', 'regional'];
      const labels = ['لستة عظام', 'حالات قيصرية ونصفي', 'لستة جراحة عامة', 'مناظير وجراحة أنف وأذن', 'حالات مسالك'];
      add(ds, 'income', amt, 'cases', `${labels[(m + idx) % labels.length]} (${count} حالات)`, {
        hospital: hosp,
        anesthesiaType: types[(m + idx) % types.length],
        caseCount: count,
        paymentMethod: idx % 2 === 0 ? 'instapay' : 'cash'
      });
    });

    // Night shifts / ICU on-calls (2-3 per month)
    [8, 16, 24].forEach((sd, idx) => {
      if (idx === 2 && m % 2 === 0) return;
      const ds = clampDate(y, m, sd);
      if (!ds) return;
      const hosp = hospitals[(idx + 1) % hospitals.length];
      const amt = idx % 2 === 0 ? 2800 : 2200;
      add(ds, 'income', amt, 'shifts', idx % 2 === 0 ? 'نبطشية عناية مركزة 24 ساعة' : 'شيفت طوارئ 12 ساعة', {
        hospital: hosp,
        anesthesiaType: 'icu',
        paymentMethod: 'instapay'
      });
    });

    // Fixed monthly expenses
    const d1 = clampDate(y, m, 1);
    if (d1) add(d1, 'expense', 6000, 'installments', 'إيجار الشقة الشهري', { paymentMethod: 'bank', subCategory: 'أقساط والتزامات شهرية' });
    const d5 = clampDate(y, m, 5);
    if (d5) add(d5, 'expense', 420, 'basics', 'إنترنت منزلي WE', { paymentMethod: 'instapay', subCategory: 'فواتير واتصالات' });
    const d10 = clampDate(y, m, 10);
    if (d10) add(d10, 'expense', 950 + jitter(1, 200), 'basics', 'كهرباء ومياه وغاز', { paymentMethod: 'wallet', subCategory: 'فواتير واتصالات' });
    const d12 = clampDate(y, m, 12);
    if (d12) add(d12, 'expense', 310, 'basics', 'باقة الموبايل', { paymentMethod: 'wallet', subCategory: 'فواتير واتصالات' });

    // Recurring variable spending patterns
    [3, 11, 19, 26].forEach((gd, i) => {
      const ds = clampDate(y, m, gd);
      if (ds) add(ds, 'expense', 1150 + jitter(i + 2, 280), 'basics', i % 2 === 0 ? 'مشتريات سوبرماركت وخضار' : 'لحوم وفواكه وألبان', { paymentMethod: i % 2 === 0 ? 'card' : 'cash', subCategory: 'بقالة وطعام البيت' });
    });
    [4, 13, 21, 28].forEach((td, i) => {
      const ds = clampDate(y, m, td);
      if (ds) add(ds, 'expense', 620 + jitter(i + 5, 160), 'fuel', 'تفويل بنزين 95', { paymentMethod: 'card', subCategory: 'بنزين سيارة' });
    });
    [2, 7, 14, 20, 25].forEach((fd, i) => {
      const ds = clampDate(y, m, fd);
      if (ds) add(ds, 'expense', 480 + jitter(i + 8, 170), i % 2 === 0 ? 'work' : 'home_delivery', i % 2 === 0 ? 'غداء في المستشفى ودليفري' : 'أكل دليفري في البيت', { paymentMethod: i % 2 === 0 ? 'instapay' : 'cash' });
    });
    [5, 12, 18, 24].forEach((cd, i) => {
      const ds = clampDate(y, m, cd);
      if (ds) add(ds, 'expense', 240 + jitter(i + 11, 80), 'work', 'قهوة ومشروبات شيفتات الأسبوع', { paymentMethod: 'cash', subCategory: 'مشروبات وضيافة عمل' });
    });
    const dFam = clampDate(y, m, 15);
    if (dFam) add(dFam, 'expense', 2900 + jitter(9, 450), 'basics', 'مصروف الأسرة والمنزل', { paymentMethod: 'instapay', subCategory: 'مدرسة ومستلزمات الأبناء' });
    const dChar = clampDate(y, m, 17);
    if (dChar) add(dChar, 'expense', 1000, 'charity', 'صدقة شهرية', { paymentMethod: 'instapay', subCategory: 'صدقات وتبرعات' });

    if (m % 2 === 1) {
      const dMaint = clampDate(y, m, 9);
      if (dMaint) add(dMaint, 'expense', 950 + jitter(3, 250), 'car_maint', 'صيانة وغسيل السيارة', { paymentMethod: 'card', subCategory: 'صيانة ونظافة السيارة' });
    }
    if (m === 6 || m === 7) {
      const dLeis = clampDate(y, m, 20);
      if (dLeis) add(dLeis, 'expense', 4200, 'leisure', 'عزومة ورحلة ويك إند بالساحل', { paymentMethod: 'card' });
    } else if (m % 3 === 0) {
      const dShop = clampDate(y, m, 22);
      if (dShop) add(dShop, 'expense', 1850, 'basics', 'حلاقة وعناية شخصية', { paymentMethod: 'card', subCategory: 'عناية شخصية وحلاقة' });
    }
  }

  // Last month pending receivable (realistic hospital delayed settlement!)
  const prevMonthDate = (daysBack) => {
    const dt = new Date(today);
    dt.setDate(dt.getDate() - daysBack);
    return toIsoDate(dt);
  };

  add(prevMonthDate(16), 'income', 5200, 'cases', 'لستة عظام (3 حالات — كلي ونصفي)', {
    hospital: 'النيل التخصصي',
    anesthesiaType: 'list',
    caseCount: 3,
    status: 'pending',
    paymentMethod: 'bank'
  });
  add(prevMonthDate(9), 'income', 2800, 'shifts', 'نبطشية عناية مركزة 24 ساعة', {
    hospital: 'السلام الدولي',
    anesthesiaType: 'icu',
    status: 'pending',
    paymentMethod: 'instapay'
  });

  // Rich daily entries for the last 7 days + start of current month
  const dMonth1 = clampDate(y, curM, 1);
  if (dMonth1) add(dMonth1, 'expense', 6000, 'installments', 'إيجار الشقة الشهري', { paymentMethod: 'bank' });
  const dMonth2 = clampDate(y, curM, 2);
  if (dMonth2) add(dMonth2, 'income', 14500, 'salary', 'الراتب الشهري الأساسي', { hospital: 'المستشفى الجامعي', paymentMethod: 'bank', incomeFrequency: 'monthly' });

  const recentEntries = [
    { back: 6, type: 'expense', amt: 1380, cat: 'basics', desc: 'مشتريات كارفور خضار وفاكهة وألبان', pm: 'card' },
    { back: 6, type: 'expense', amt: 85, cat: 'work', desc: 'لاتيه قبل اللستة', pm: 'cash' },
    { back: 5, type: 'income', amt: 4500, cat: 'cases', desc: 'حالتين قيصرية وحالة منظار', hosp: 'دار الفؤاد', anes: 'spinal', cnt: 3, pm: 'instapay' },
    { back: 5, type: 'expense', amt: 420, cat: 'basics', desc: 'فاتورة إنترنت WE', pm: 'instapay' },
    { back: 5, type: 'expense', amt: 195, cat: 'work', desc: 'غداء شاورما وعصير في المستشفى', pm: 'cash' },
    { back: 4, type: 'expense', amt: 680, cat: 'fuel', desc: 'تفويل بنزين 95', pm: 'card' },
    { back: 4, type: 'expense', amt: 70, cat: 'work', desc: 'إسبريسو دبل كوستا', pm: 'cash' },
    { back: 4, type: 'expense', amt: 30, cat: 'work', desc: 'ركنة جراج المستشفى', pm: 'cash' },
    { back: 3, type: 'income', amt: 2600, cat: 'shifts', desc: 'شيفت رعاية وطوارئ 12 ساعة', hosp: 'مركز الصفا الجراحي', anes: 'icu', pm: 'cash' },
    { back: 3, type: 'expense', amt: 540, cat: 'home_delivery', desc: 'عشاء مشويات دليفري في البيت', pm: 'card' },
    { back: 3, type: 'expense', amt: 160, cat: 'basics', desc: 'فيتامينات من الصيدلية', pm: 'wallet' },
    { back: 2, type: 'expense', amt: 1850, cat: 'basics', desc: 'مصروف البيت وطلبات الأولاد', pm: 'instapay' },
    { back: 2, type: 'expense', amt: 150, cat: 'car_maint', desc: 'غسيل العربية وتلميع', pm: 'cash' },
    { back: 2, type: 'expense', amt: 90, cat: 'work', desc: 'قهوة فرنساوي أثناء العمل', pm: 'cash' },
    { back: 1, type: 'income', amt: 3800, cat: 'cases', desc: 'لستة أنف وأذن (حالتين كلي)', hosp: 'الصفوة التخصصي', anes: 'general', cnt: 2, status: 'pending', pm: 'instapay' },
    { back: 1, type: 'expense', amt: 310, cat: 'basics', desc: 'شحن باقة الموبايل فودافون', pm: 'wallet' },
    { back: 1, type: 'expense', amt: 220, cat: 'home_delivery', desc: 'دليفري غداء في البيت', pm: 'instapay' },
    { back: 1, type: 'expense', amt: 950, cat: 'work', desc: 'سكراب عمليات جديد', pm: 'card' },
    { back: 0, type: 'income', amt: 3400, cat: 'cases', desc: 'حالتين تخدير نصفي وعصب', hosp: 'دار الفؤاد', anes: 'regional', cnt: 2, pm: 'instapay', raw: 'عملت حالتين نصفي في دار الفؤاد ب 3400 انستاباي' },
    { back: 0, type: 'expense', amt: 250, cat: 'fuel', desc: 'بنزين', pm: 'cash', raw: 'صرفت 250 بنزين وجبت قهوة ب 85' },
    { back: 0, type: 'expense', amt: 85, cat: 'work', desc: 'قهوة', pm: 'cash', raw: 'صرفت 250 بنزين وجبت قهوة ب 85' },
    { back: 0, type: 'expense', amt: 140, cat: 'work', desc: 'فطار وساندوتشات قبل العمليات', pm: 'cash' }
  ];

  recentEntries.forEach((e) => {
    const ds = prevMonthDate(e.back);
    // Avoid duplicating day 1 rent if curD <= 6 — those are fine because different items
    if (e.back <= curD - 1 || curM > 0) {
      add(ds, e.type, e.amt, e.cat, e.desc, {
        paymentMethod: e.pm,
        hospital: e.hosp || '',
        anesthesiaType: e.anes || '',
        caseCount: e.cnt || 0,
        status: e.status || 'settled',
        rawInput: e.raw || ''
      });
    }
  });

  // Sort newest first
  items.sort((a, b) => b.date.localeCompare(a.date) || b.id.localeCompare(a.id));
  return items;
}

export const APPS_SCRIPT_TEMPLATE = `/**
 * ميزان (Mizan) — مزامنة ثنائية مع Google Sheets
 * الصقه داخل: Extensions -> Apps Script ثم Deploy -> Web app
 */
var SHEET_NAME = 'Mizan_Transactions';
var SYNC_TOKEN = ''; // اختياري: ضع كلمة سر هنا وفي إعدادات التطبيق

var HEADERS = ['id','date','type','amount','category','categoryName','description','paymentMethod','status','hospital','anesthesiaType','caseCount','incomeFrequency','collectedDate','rawInput','createdAt','updatedAt'];
var ARABIC_HEADERS = ['المعرّف','التاريخ','النوع','المبلغ','كود الفئة','الفئة','الوصف','طريقة الدفع','الحالة','المستشفى','نوع التخدير','عدد الحالات','دورية الدخل','تاريخ التحصيل','النص الأصلي','تاريخ الإنشاء','آخر تعديل'];

function getSheet_() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sh = ss.getSheetByName(SHEET_NAME);
  if (!sh) {
    sh = ss.insertSheet(SHEET_NAME);
    sh.setRightToLeft(true);
    sh.getRange(1,1,1,ARABIC_HEADERS.length).setValues([ARABIC_HEADERS]).setBackground('#0D6E6E').setFontColor('#FFFFFF').setFontWeight('bold');
    sh.setFrozenRows(1);
  }
  return sh;
}
function resp_(o) { return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON); }
function okTok_(t) { return !SYNC_TOKEN || t === SYNC_TOKEN; }
function fmtD_(v) { if (!v) return ''; if (v instanceof Date) return Utilities.formatDate(v, Session.getScriptTimeZone(), 'yyyy-MM-dd'); return String(v).trim(); }

function doGet(e) {
  try {
    var p = (e && e.parameter) || {};
    if (!okTok_(p.token || '')) return resp_({ ok: false, error: 'INVALID_TOKEN' });
    var sh = getSheet_();
    if (sh.getLastRow() <= 1) return resp_({ ok: true, rows: [], total: 0 });
    var vals = sh.getRange(2, 1, sh.getLastRow() - 1, HEADERS.length).getValues();
    var rows = [];
    for (var i = 0; i < vals.length; i++) {
      var r = vals[i];
      if (!r[1] && !r[3] && !r[6]) continue;
      rows.push({
        id: String(r[0] || 'gs_'+(i+2)), date: fmtD_(r[1]), type: String(r[2]||'expense'),
        amount: Number(r[3])||0, category: String(r[4]||''), categoryName: String(r[5]||''),
        description: String(r[6]||''), paymentMethod: String(r[7]||'cash'),
        status: String(r[8]||'settled'), hospital: String(r[9]||''),
        anesthesiaType: String(r[10]||''), caseCount: Number(r[11])||0,
        incomeFrequency: String(r[12]||''), collectedDate: fmtD_(r[13]),
        rawInput: String(r[14]||''), createdAt: String(r[15]||''), updatedAt: String(r[16]||'')
      });
    }
    return resp_({ ok: true, total: rows.length, rows: rows });
  } catch (err) { return resp_({ ok: false, error: String(err) }); }
}

function doPost(e) {
  try {
    var body = JSON.parse((e && e.postData && e.postData.contents) || '{}');
    if (!okTok_(body.token || '')) return resp_({ ok: false, error: 'INVALID_TOKEN' });
    var sh = getSheet_();
    var map = {};
    if (sh.getLastRow() > 1) {
      var ids = sh.getRange(2,1,sh.getLastRow()-1,1).getValues();
      for (var i = 0; i < ids.length; i++) if (ids[i][0]) map[String(ids[i][0]).trim()] = i + 2;
    }
    var ins = [], upd = 0;
    (body.rows || []).forEach(function(tx) {
      if (!tx || !tx.id) return;
      var row = [String(tx.id),String(tx.date||''),String(tx.type||'expense'),Number(tx.amount)||0,String(tx.category||''),String(tx.categoryName||''),String(tx.description||''),String(tx.paymentMethod||'cash'),String(tx.status||'settled'),String(tx.hospital||''),String(tx.anesthesiaType||''),Number(tx.caseCount)||0,String(tx.incomeFrequency||''),String(tx.collectedDate||''),String(tx.rawInput||''),String(tx.createdAt||''),String(tx.updatedAt||new Date().toISOString())];
      if (map[String(tx.id)]) { sh.getRange(map[String(tx.id)],1,1,HEADERS.length).setValues([row]); upd++; }
      else ins.push(row);
    });
    if (ins.length) sh.getRange(sh.getLastRow()+1,1,ins.length,HEADERS.length).setValues(ins);
    return resp_({ ok: true, inserted: ins.length, updated: upd, totalRows: Math.max(0, sh.getLastRow()-1) });
  } catch (err) { return resp_({ ok: false, error: String(err) }); }
}`;
