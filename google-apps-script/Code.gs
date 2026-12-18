/**
 * ميزان (Mizan) — Google Apps Script للمزامنة الثنائية مع Google Sheets
 *
 * خطوات التفعيل (دقيقة واحدة):
 * 1. افتح شيت Google Sheets الخاص بك (أو أنشئ شيت جديد).
 * 2. من القائمة العليا اختر: Extensions (الإضافات) -> Apps Script.
 * 3. امسح أي كود موجود والصق هذا الكود بالكامل ثم اضغط حفظ (Ctrl+S).
 * 4. اضغط Deploy (نشر) -> New deployment (نشر جديد).
 * 5. اختر النوع: Web app (تطبيق ويب).
 *    - Execute as: Me (أنا)
 *    - Who has access: Anyone (أي شخص لديه الرابط)
 *    - (اختياري للأمان: عيّن كلمة سر في SYNC_TOKEN بالأسفل وضع نفس الكلمة في إعدادات التطبيق).
 * 6. انسخ رابط Web app URL والصقه داخل تطبيق "ميزان" -> الإعدادات -> مزامنة Google Sheets.
 */

var SHEET_NAME = 'Mizan_Transactions';
var SYNC_TOKEN = ''; // اختياري: اكتب رمز سري هنا وفي التطبيق لحماية الرابط

var HEADERS = [
  'id',
  'date',
  'type',
  'amount',
  'category',
  'categoryName',
  'description',
  'paymentMethod',
  'status',
  'hospital',
  'anesthesiaType',
  'caseCount',
  'incomeFrequency',
  'collectedDate',
  'rawInput',
  'createdAt',
  'updatedAt'
];

var ARABIC_HEADERS = [
  'المعرّف (ID)',
  'التاريخ',
  'النوع',
  'المبلغ',
  'كود الفئة',
  'الفئة',
  'الوصف',
  'طريقة الدفع',
  'الحالة',
  'المستشفى / الجهة',
  'نوع التخدير / الشغل',
  'عدد الحالات',
  'دورية الدخل',
  'تاريخ التحصيل',
  'النص الأصلي',
  'تاريخ الإنشاء',
  'آخر تعديل'
];

function getOrCreateSheet_() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sheet = ss.getSheetByName(SHEET_NAME);
  if (!sheet) {
    sheet = ss.insertSheet(SHEET_NAME);
    sheet.setRightToLeft(true);
    sheet.getRange(1, 1, 1, ARABIC_HEADERS.length).setValues([ARABIC_HEADERS]);
    var headerRange = sheet.getRange(1, 1, 1, ARABIC_HEADERS.length);
    headerRange.setBackground('#0D6E6E');
    headerRange.setFontColor('#FFFFFF');
    headerRange.setFontWeight('bold');
    sheet.setFrozenRows(1);
    sheet.setColumnWidth(1, 140);
    sheet.setColumnWidth(2, 110);
    sheet.setColumnWidth(4, 100);
    sheet.setColumnWidth(6, 150);
    sheet.setColumnWidth(7, 240);
    sheet.setColumnWidth(10, 170);
  }
  return sheet;
}

function checkToken_(token) {
  if (!SYNC_TOKEN) return true;
  return token === SYNC_TOKEN;
}

function jsonResponse_(obj) {
  return ContentService
    .createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}

function formatDateCell_(val) {
  if (!val) return '';
  if (val instanceof Date) {
    var y = val.getFullYear();
    var m = ('0' + (val.getMonth() + 1)).slice(-2);
    var d = ('0' + val.getDate()).slice(-2);
    return y + '-' + m + '-' + d;
  }
  return String(val).trim();
}

function doGet(e) {
  try {
    var params = (e && e.parameter) || {};
    if (!checkToken_(params.token || '')) {
      return jsonResponse_({ ok: false, error: 'INVALID_TOKEN' });
    }
    var sheetName = params.sheet || SHEET_NAME;
    var ss = SpreadsheetApp.getActiveSpreadsheet();
    var sheet = ss.getSheetByName(sheetName) || getOrCreateSheet_();
    var lastRow = sheet.getLastRow();
    var lastCol = sheet.getLastColumn();
    if (lastRow <= 1 || lastCol === 0) {
      return jsonResponse_({ ok: true, rows: [], sheetName: sheet.getName(), total: 0 });
    }

    var values = sheet.getRange(2, 1, lastRow - 1, Math.max(lastCol, HEADERS.length)).getValues();
    var rows = [];
    for (var i = 0; i < values.length; i++) {
      var r = values[i];
      if (!r[1] && !r[3] && !r[6]) continue;
      rows.push({
        id: String(r[0] || ('gs_' + (i + 2))),
        date: formatDateCell_(r[1]),
        type: String(r[2] || 'expense'),
        amount: Number(r[3]) || 0,
        category: String(r[4] || ''),
        categoryName: String(r[5] || ''),
        description: String(r[6] || ''),
        paymentMethod: String(r[7] || 'cash'),
        status: String(r[8] || 'settled'),
        hospital: String(r[9] || ''),
        anesthesiaType: String(r[10] || ''),
        caseCount: Number(r[11]) || 0,
        incomeFrequency: String(r[12] || ''),
        collectedDate: formatDateCell_(r[13]),
        rawInput: String(r[14] || ''),
        createdAt: String(r[15] || ''),
        updatedAt: String(r[16] || '')
      });
    }

    return jsonResponse_({
      ok: true,
      sheetName: sheet.getName(),
      total: rows.length,
      rows: rows
    });
  } catch (err) {
    return jsonResponse_({ ok: false, error: String(err) });
  }
}

function doPost(e) {
  try {
    var payload = JSON.parse((e && e.postData && e.postData.contents) || '{}');
    if (!checkToken_(payload.token || '')) {
      return jsonResponse_({ ok: false, error: 'INVALID_TOKEN' });
    }

    var sheet = getOrCreateSheet_();
    var incoming = payload.rows || [];
    var deletedIds = payload.deletedIds || [];

    var lastRow = sheet.getLastRow();
    var existingMap = {};
    if (lastRow > 1) {
      var existingIds = sheet.getRange(2, 1, lastRow - 1, 1).getValues();
      for (var i = 0; i < existingIds.length; i++) {
        var id = String(existingIds[i][0] || '').trim();
        if (id) existingMap[id] = i + 2;
      }
    }

    var updated = 0;
    var inserted = [];

    for (var j = 0; j < incoming.length; j++) {
      var tx = incoming[j];
      if (!tx || !tx.id) continue;
      var rowArr = [
        String(tx.id),
        String(tx.date || ''),
        String(tx.type || 'expense'),
        Number(tx.amount) || 0,
        String(tx.category || ''),
        String(tx.categoryName || ''),
        String(tx.description || ''),
        String(tx.paymentMethod || 'cash'),
        String(tx.status || 'settled'),
        String(tx.hospital || ''),
        String(tx.anesthesiaType || ''),
        Number(tx.caseCount) || 0,
        String(tx.incomeFrequency || ''),
        String(tx.collectedDate || ''),
        String(tx.rawInput || ''),
        String(tx.createdAt || ''),
        String(tx.updatedAt || new Date().toISOString())
      ];

      var rowIndex = existingMap[String(tx.id)];
      if (rowIndex) {
        sheet.getRange(rowIndex, 1, 1, HEADERS.length).setValues([rowArr]);
        updated++;
      } else {
        inserted.push(rowArr);
      }
    }

    if (inserted.length > 0) {
      var startRow = sheet.getLastRow() + 1;
      sheet.getRange(startRow, 1, inserted.length, HEADERS.length).setValues(inserted);
      sheet.getRange(startRow, 4, inserted.length, 1).setNumberFormat('#,##0.##');
    }

    // Remove explicitly deleted rows (from bottom to top)
    if (deletedIds.length > 0 && sheet.getLastRow() > 1) {
      var delSet = {};
      for (var d = 0; d < deletedIds.length; d++) delSet[String(deletedIds[d])] = true;
      var allIds = sheet.getRange(2, 1, sheet.getLastRow() - 1, 1).getValues();
      for (var r = allIds.length - 1; r >= 0; r--) {
        if (delSet[String(allIds[r][0])]) {
          sheet.deleteRow(r + 2);
        }
      }
    }

    return jsonResponse_({
      ok: true,
      inserted: inserted.length,
      updated: updated,
      totalRows: Math.max(0, sheet.getLastRow() - 1)
    });
  } catch (err) {
    return jsonResponse_({ ok: false, error: String(err) });
  }
}
