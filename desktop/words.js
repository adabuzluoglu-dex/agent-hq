// The few words of the Windows program itself (the window's frame, the icon
// by the clock, its questions). The rest is Agent HQ's own interface.
const WORDS = {
  en: {
    starting: 'Starting Agent HQ…', looking: 'Looking for your earlier Agent HQ…', copying: 'Bringing your data over…',
    open: 'Open Agent HQ', browser: 'Open in the browser', autostart: 'Start with Windows', data: 'Open the data folder', quit: 'Quit Agent HQ',
    stillTitle: 'Agent HQ keeps working', stillText: 'Your agents carry on. To quit, right-click the gold diamond by the clock.',
    oldTitle: 'Your earlier Agent HQ was found', oldText: '{dir}\nLast used {day}.\n\nBring its agents, tasks, chats and settings into this program? The old folder stays as it is.', oldYes: 'Bring my data', oldNo: 'Start fresh',
    copyFailed: 'The data could not be brought over', copyFailedText: '{err}\n\nNothing happened to the old folder. Agent HQ asks again the next time it starts.',
    otherTitle: 'Another Agent HQ is running', otherText: 'The one started from its folder, or in a console window. Only one can run at a time. Stop it, and open this one?', otherYes: 'Stop it and go on', otherNo: 'Quit',
    failTitle: 'Agent HQ could not start', failText: 'Restarting the PC often helps. The last lines of its log:\n\n{log}', again: 'Try again', close: 'Close',
    cut: 'Cut', copy: 'Copy', paste: 'Paste', all: 'Select all', copyLink: 'Copy the link', saveImage: 'Save the picture', copyImage: 'Copy the picture', reload: 'Reload', ok: 'OK',
  },
  tr: {
    starting: 'Agent HQ açılıyor…', looking: 'Önceki Agent HQ aranıyor…', copying: 'Verilerin getiriliyor…',
    open: 'Agent HQ’yu aç', browser: 'Tarayıcıda aç', autostart: 'Windows ile başlat', data: 'Veri klasörünü aç', quit: 'Agent HQ’yu kapat',
    stillTitle: 'Agent HQ çalışmaya devam ediyor', stillText: 'Ajanların işini sürdürür. Kapatmak için saatin yanındaki altın elmasa sağ tıkla.',
    oldTitle: 'Önceki Agent HQ bulundu', oldText: '{dir}\nSon kullanım: {day}.\n\nAjanların, görevlerin, sohbetlerin ve ayarların bu programa getirilsin mi? Eski klasör olduğu gibi kalır.', oldYes: 'Verilerimi getir', oldNo: 'Sıfırdan başla',
    copyFailed: 'Veriler getirilemedi', copyFailedText: '{err}\n\nEski klasöre bir şey olmadı. Agent HQ bir dahaki açılışta yeniden sorar.',
    otherTitle: 'Başka bir Agent HQ çalışıyor', otherText: 'Klasöründen ya da konsol penceresinden başlatılmış olan. Aynı anda yalnızca biri çalışabilir. O durdurulup bu açılsın mı?', otherYes: 'Durdur ve devam et', otherNo: 'Vazgeç',
    failTitle: 'Agent HQ açılamadı', failText: 'Bilgisayarı yeniden başlatmak çoğu zaman yeter. Günlüğün son satırları:\n\n{log}', again: 'Yeniden dene', close: 'Kapat',
    cut: 'Kes', copy: 'Kopyala', paste: 'Yapıştır', all: 'Tümünü seç', copyLink: 'Bağlantıyı kopyala', saveImage: 'Resmi kaydet', copyImage: 'Resmi kopyala', reload: 'Yenile', ok: 'Tamam',
  },
};
// (where it isn't as on Windows)
const OTHER = {
  darwin: {
    en: { autostart: 'Start when I sign in', stillText: 'Your agents carry on. To quit, click the gold diamond in the menu bar.' },
    tr: { autostart: 'Oturum açınca başlat', stillText: 'Ajanların işini sürdürür. Kapatmak için menü çubuğundaki altın elmasa tıkla.' },
  },
  linux: {
    en: { autostart: 'Start when I sign in', stillText: 'Your agents carry on. Open Agent HQ again to bring the window back; Settings › Stop Agent HQ quits it.' },
    tr: { autostart: 'Oturum açınca başlat', stillText: 'Ajanların işini sürdürür. Pencere için Agent HQ’yu yeniden aç; kapatmak için Ayarlar › Agent HQ’yu durdur.' },
  },
};
export const words = (locale, platform = 'win32') => (key, vars = {}) => {
  const lang = /^tr/i.test(locale || '') ? 'tr' : 'en';
  return (OTHER[platform]?.[lang][key] ?? WORDS[lang][key] ?? key).replace(/\{(\w+)\}/g, (m, k) => vars[k] ?? m);
};
export const ALL = WORDS;
export const DIFFERENT = OTHER;
