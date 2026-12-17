// Agent HQ's product page: English and Turkish, light and dark, and the chat
// demo in the hero (Allow / Always allow / Don't run, as in the app).
(() => {
  const root = document.documentElement;
  const store = {
    get(k) {
      try {
        return localStorage.getItem(k);
      } catch {
        return null;
      }
    },
    set(k, v) {
      try {
        localStorage.setItem(k, v);
      } catch {
        // (for this visit only)
      }
    },
  };

  // ---------- Turkish (English is in the page) ----------
  const TR = {
    skip: 'İçeriğe geç',
    'nav.new': 'Yenilikler',
    'nav.chat': 'Sohbet',
    'nav.web': 'Yerel Web',
    'nav.terminal': 'Terminal',
    'nav.hq': '3D merkez',
    'nav.chrome': 'Chrome',
    'nav.server': 'Sunucu',
    'nav.setup': 'Kurulum',
    'nav.faq': 'SSS',
    'nav.download': 'İndir',
    theme: 'Açık ya da koyu tema',

    'hero.pill': '3D bir merkez, Chrome ve hesapların',
    'hero.h1a': 'Bilgisayarındaki yapay zekâyla konuş.',
    'hero.h1b': 'Düşünürken izle.',
    'hero.lede': "Agent HQ, seçtiğin yerel yapay zekâyla bir sohbet ve 3D bir merkezde çalışan on ajanlık bir ekip sunar. Düşüncesi düşünürken görünür, sen izin verince bilgisayarının terminalinde komut çalıştırır; ekip de giriş yaptığın hesaplarla gerçek bir Chrome'da, yerel yapay zekâyla ya da Claude'la çalışır. Kendi bilgisayarında çalışır: Windows, macOS ve Linux'ta.",
    'hero.cta2': 'Diğer sistemler',
    'hero.f1': 'Windows, macOS ve Linux',
    'hero.f2': 'Yaklaşık 40 MB, Node.js içinde',
    'hero.f3': 'Ücretsiz, görev başına ödeme yok',
    'hero.f4': 'Hiçbir şey bilgisayarından çıkmaz',

    'demo.label': "Agent HQ'da bir sohbet, denemek için",
    'demo.think': 'Düşünme',
    'demo.web': 'Yerel Web',
    'demo.ask': 'Terminal: bana sor',
    'demo.auto': 'Terminal: sormadan çalıştır',
    'demo.q': 'Hangi yapay zekâ modellerim var? Terminalden bak.',
    'demo.thought': '1 sn düşündü',
    'demo.thinking': 'Bu bilgisayardaki modelleri görmek istiyor. “ollama list” onları gösterir ve yalnızca okur, yani çalıştırmak güvenli.',
    'demo.why': '⌨️ Bu bilgisayardaki yapay zekâ modellerini listeler (yalnızca okur).',
    'demo.waiting': 'seni bekliyor',
    'demo.running': 'çalışıyor…',
    'demo.done': '✓ · 0,4 sn',
    'demo.denied': 'izin verilmedi',
    'demo.allow': 'İzin ver',
    'demo.always': 'Bu sohbette hep izin ver',
    'demo.deny': 'Çalıştırma',
    'demo.answer': '<p>Bu bilgisayarda <b>3 model</b> var:</p><ul><li><b>qwen3:8b</b> (5,2 GB), ekibin kullandığı</li><li><b>gemma4:12b</b> (8,0 GB), resim de okuyabilir</li><li><b>qwen3:4b</b> (2,5 GB), küçük ve hızlı</li></ul><p>Yer açmak için birini kaldırmamı ister misin?</p>',
    'demo.answerDenied': "<p>Peki, çalıştırmıyorum. Modellerini <b>Yerel YZ</b> sayfasında da görebilirsin: her birinin boyutu ve hangi ajanların kullandığıyla.</p>",
    'demo.foot': 'Sohbetin bir denemesi: düğmelere bas.',
    'demo.replay': '↺ Baştan başla',

    'new.h2': 'Yenilikler',
    'new.p': 'En yeni en üstte. Hepsi kendi bilgisayarında çalışır; uygulamadaki yerlerin soldaki çubukta kendi düğmesi, çoğunun da bir tuşu var.',
    'new.notes': "GitHub'daki sürüm notları →",
    'new.chat': 'Sohbet',
    'new.chatText': 'Herhangi bir yerel yapay zekâyla konuş. Düşüncesini gör, istersen terminalde komut çalıştırsın.',
    'new.web': 'Yerel Web',
    'new.webText': 'Bilgisayarına indirilen makalelerde, belgelerinde ve ekip kitaplığında arama yapan bir arama motoru.',
    'new.term': 'Terminal',
    'new.termText': "Bilgisayarının terminali Agent HQ'nun içinde; seninle sohbet için tek ve aynı terminal.",
    'new.find': 'Bu bilgisayarda ara',
    'new.findText': 'Bilgisayarında çalışan her yerel yapay zekâyı, hangi portta olursa olsun bulur; kurulu ama çalışmayanları da.',
    'new.setup': 'Kendini kurar',
    'new.setupText': "İlk açılış Ollama'yı kurar, bilgisayarına uygun modeli indirir ve yükler.",

    'chat.eyebrow': 'Sohbet',
    'chat.h2': 'Ne yaptığını gösteren bir sohbet.',
    'chat.p': 'Bir yerel yapay zekâ ve model seç, konuş. Yanıt geldikçe yazılır, hızıyla birlikte; kopyalayabilir, sesli dinleyebilir ya da yeniden sorabilirsin.',
    'chat.l1': '<b>Düşüncesi, düşünürken.</b> Yanıtlamadan önce düşünen modeller bunu yanıtın üstünde katlanan bir bölümde gösterir: düşünürken açık, bitince “8 sn düşündü” diye katlanmış.',
    'chat.l2': '<b>Komutlar senin izninle.</b> Bilgisayarınla ilgili bir şey sor, terminalde bir komut çalıştırabilir. Önce komutu ve nedenini görürsün: <i>İzin ver</i>, <i>Bu sohbette hep izin ver</i> ya da <i>Çalıştırma</i>. Silme ya da biçimlendirme gibi riskli olanlar her seferinde sorar.',
    'chat.l3': "<b>Her yerel yapay zekâ.</b> Ollama, LM Studio, llama.cpp, Jan, LocalAI, vLLM ve OpenAI API'si konuşan her şey.",
    'chat.alt': 'Agent HQ sohbeti: PowerShell örneği olan bir yanıt, ardından yapay zekânın düşüncesi ve İzin ver, Bu sohbette hep izin ver ya da Çalıştırma bekleyen “ollama list” komutu.',

    'web.eyebrow': 'Yerel Web',
    'web.h2': 'Bilgisayarındakiler için bir arama motoru.',
    'web.p': "Yerel Web, Sığınak'ın indirdiği makalelerde (çevrimdışı bir Vikipedi, rehberler ve daha fazlası), belgeler klasöründe ve ekip kitaplığında arama yapar. Sayfalar bağlantılarıyla açılır; internet olmadan bir makaleden ötekine geçebilirsin.",
    'web.c1': 'Çevrimdışı Vikipedi sonuçları, aranan kelimeler kalın.',
    'web.c2': 'Diğer makalelere bağlantılarıyla bir sayfa ve “Bu sayfayı sohbete sor”.',
    'web.c3': 'Sohbetin yapay zekâsı da arar, sayfayı okur ve adını verir.',
    'web.alt1': 'Yerel Web’de “safe drinking water” sonuçları: Chlorine, Water purification, First aid, Boiling ve Bread, her biri çevrimdışı Vikipedi’den adresiyle.',
    'web.alt2': 'Yerel Web’de “Water purification” sayfası: bölümleri, diğer makalelere bağlantıları ve sayfayı sohbete sorma düğmesi.',
    'web.alt3': 'Sohbet Yerel Web’de “water purification” aradı, sayfayı okudu ve yanıtladı: suyu bir dakika kaynat; bilginin geldiği sayfanın adıyla.',
    'web.t1': '<b>Sekmeler</b>: tümü, makaleler, belgelerin ve ekip kitaplığı',
    'web.t2': '<b>Tüm makaleler</b> paket paket, bir de <b>rastgele makale</b>',
    'web.t3': '<b>Çevrimdışı çalışır</b>: hiçbir şey internette aranmaz',

    'term.eyebrow': 'Terminal',
    'term.h2': 'Bilgisayarının terminali, sohbetle ortak.',
    'term.p': "Her türlü ayar için: yerel yapay zekâ, modelleri, ayarların. Windows'ta PowerShell. Her komut bir öncekinin bittiği klasörde çalışır, yani <code>cd</code> geçerli kalır.",
    'term.l1': '<b>İkisine tek terminal.</b> Sohbetin komutları aynı listede, geldiği sohbetin adıyla görünür; etiketi o sohbeti açar.',
    'term.l2': '<b>Sohbete sor.</b> Bir komuttaki “Sor”, onu çıktısıyla birlikte sohbete verir: bu neden başarısız oldu?',
    'term.l3': '<b>Denemesi güvenli.</b> Çıktı yazıldıkça gelir, Durdur ya da Ctrl+C komutu bitirir, yazı bekleyen bir program takılmak yerine biter.',
    'term.l4': "<b>Yalnızca bu bilgisayarda.</b> Wi-Fi'ındaki telefon ya da iPad Agent HQ'yu görür, terminali görmez.",
    'term.alt': 'Agent HQ’nun Terminal sayfası: bir sohbetten yapay zekânın çalıştırdığı “ollama list”, ardından kullanıcının çalıştırdığı cd, “ollama ps” ve ls; altta kullanışlı komutlar.',

    'find.eyebrow': 'Bu bilgisayarda ara',
    'find.h2': 'Bilgisayarındaki her yerel yapay zekâyı bulur.',
    'find.p': 'Bilgisayarında dinleyen her programa, alışılmış portlarda olmasa da, yerel yapay zekâ olup olmadığını sorar ve adını söyler. Kurulu ama çalışmayan yapay zekâ uygulamalarını listeler, diskteki modelleri sayar. Birini tek tıkla ekle; tüm ekibe, bir ajana ya da bir sohbete ver.',
    'find.table': 'Yerel yapay zekâ uygulamaları ve alışılmış portları',
    'find.app': 'Uygulama',
    'find.port': 'Alışılmış port',
    'find.api': 'Konuştuğu API',
    'find.note': 'LocalAI ve llamafile da, yazacağın başka herhangi bir adres de.',
    'find.alt': 'Bu bilgisayarda ara sonrası Yerel yapay zekâlar penceresi: 1234 portunda iki modelli LM Studio bulundu, yanında Ekle düğmesi; kendi portunda zaten eklenmiş Ollama.',

    'setup.eyebrow': 'İlk açılış',
    'setup.h2': 'İlk açılış her şeyi kurar.',
    'setup.p': 'Aranacak kurulum dosyası yok, yazılacak bir şey yok. Kurulum penceresinden izle ya da pencereyi kapat: kurulum sürer, hazır olunca görürsün.',
    'setup.s1': 'Zip’i aç, çift tıkla',
    'setup.s1p': 'Zip’i istediğin yere çıkar ve <b>Start Agent HQ</b>’ya çift tıkla. Node.js paketin içinde gelir.',
    'setup.s2': 'Ollama kendini kurar',
    'setup.s2p': "Ollama, yapay zekâyı çalıştıran ücretsiz uygulamadır. Agent HQ onu winget ile ya da Ollama'nın kendi kurulum dosyasıyla kurar; bu dosya yalnızca Windows onun Ollama tarafından imzalandığını doğrularsa çalıştırılır. Yönetici izni gerekmez.",
    'setup.s3': 'Doğru model iner',
    'setup.s3p': 'Bilgisayarının belleğine göre bir model seçer ve indirir; ilerlemesi kurulum penceresinde görünür.',
    'setup.s4': 'Ekip işe koyulur',
    'setup.s4p': 'Model yüklenir, ajanlar hazırdır. Bundan sonra yapay zekâ, Agent HQ her açıldığında kendiliğinden başlar.',
    'setup.alt': 'İlk açılışta kurulum penceresi: Agent HQ kendini kuruyor ve qwen3:8b indiriyor, %50 (5,2 GB’ın 2,6 GB’ı).',
    'setup.table': 'Bilgisayarının belleğine göre seçtiği model',
    'setup.mem': 'Bilgisayarının belleği',
    'setup.model': 'Seçtiği model',
    'setup.size': 'İndirme',
    'setup.r1': '12 GB’tan az',
    'setup.r2': '12 – 27 GB',
    'setup.r3': '28 GB ya da fazlası',
    'setup.d1': '2,5 GB',
    'setup.d2': '5,2 GB',
    'setup.already': "Ollama ya da LM Studio zaten çalışıyor mu? Agent HQ onu olduğu gibi kullanır ve kurulumu atlar.",

    'hall.eyebrow': 'Lonca salonu',
    'hall.h2': 'On ajan da hâlâ gece gündüz çalışıyor.',
    'hall.p': "Sohbet, Agent HQ'yu Agent HQ yapan ekibin yanında duruyor: bilgisayarındaki yapay zekâyla araştıran, yazan, plan yapan ve üreten on ajan, izleyebileceğin 2.5D bir salonda. Misyonlar, araştırma, para motoru, eğitim ve Sığınak'ın çevrimdışı kütüphanesi de yerli yerinde.",
    'hall.alt': 'Agent HQ lonca salonu: izometrik bir salonda çalışan altı ajan, her birinin görevi bir balonda, sağda ekip listesi.',
    'look.classic': 'Klasik',
    'look.cozy': 'Sıcak',
    'look.pixel': 'Piksel',
    'look.space': 'Uzay',
    'look.sketch': 'Çizim',
    'look.cartoon': 'Çizgi film',
    'look.hologram': 'Hologram',
    'look.cyber': 'Siber',

    'dl.h2': 'Agent HQ\'yu edin',
    'dl.p': 'Windows, macOS ve Linux için. Ücretsiz; Node.js içinde, başka bir şey kurmak gerekmez.',
    'dl.s1': 'Bilgisayarının paketini indir ve aç (Windows’ta: sağ tıkla › <b>Tümünü Ayıkla</b>).',
    'dl.s2': 'Klasördeki <b>Start Agent HQ</b>’yı başlat (Linux’ta: <code>./agent-hq</code>). Tarayıcında açılır, penceresi de ona yazman için açık kalır. O pencereyi kapatmak onu durdurur.',
    'dl.s3': 'Windows ilk seferde yerel yapay zekâyı kendisi kurar. Mac’te ya da Linux’ta önce <a href="https://ollama.com/download">Ollama</a>’yı kur; gerisini Agent HQ yapar.',
    'dl.notes': 'Sürüm notları ve her dosyanın SHA-256 değeri →',
    'dl.memory': 'Bellek',
    'dl.memoryV': '8 GB; 16 GB ya da fazlası daha iyi',
    'dl.disk': 'Disk',
    'dl.diskV': 'Küçük bir model için 6 GB boş alan',
    'dl.gpu': 'Ekran kartı',
    'dl.gpuV': 'Gerekmez; 8 GB ya da fazlası çok hızlandırır',

    'new.tag': 'Yeni',
    'new.os': 'macOS ve Linux',
    'new.osText': 'Windows paketinin yanında Mac\'ler (Apple Silicon ve Intel) ve Linux (x64 ve ARM) için hazır paketler.',
    'new.bg': 'Tek pencere: konsol',
    'new.bgText': 'Start Agent HQ açık kalan tek bir pencere açar: oraya yazarak yerel yapay zekâyla konuşur ya da bir ajana görev verirsin. Kapatınca her şey durur; /background çalışmaya devam ettirir.',
    'new.pack': 'Eksiksiz açılır, temiz kaldırılır',
    'new.packText': 'Paket yaklaşık 140 dosya, bu yüzden Tümünü Ayıkla hepsini çıkarır; biri eksikse hangisi olduğunu ve ne yapılacağını söyler. /uninstall her şeyi durdurur, klasör silinebilir.',
    'new.gfx': 'Grafik: Yüksek, Düşük ya da Kapalı',
    'new.gfxText': 'Ekran kartı olmayan bir bilgisayarda ya da sunucuda akıcı: Düşük daha az çizer, Kapalı yalnızca panelleri gösterir. Otomatik senin için seçer.',
    'dl.s4': '“Bilgisayarınız Windows tarafından korundu” mu? <b>Ek bilgi › Yine de çalıştır</b>. Mac dosyayı denetleyemiyor mu? <b>Sistem Ayarları › Gizlilik ve Güvenlik › Yine de Aç</b>.',
    'dl.win': '10 ve 11, 64 bit',
    'dl.mac': '12 ya da daha yenisi',
    'dl.macArm': 'Apple Silicon (M1–M4)',
    'dl.macIntel': 'Intel',
    'dl.linux': 'masaüstü ya da sunucu',
    'dl.linuxArm': 'ARM (Raspberry Pi 5)',
    'faq.q8': 'Nasıl durdururum ya da kaldırırım?',
    'faq.a8': 'Agent HQ penceresini kapat: onu da başlattığı yerel yapay zekâyı da durdurur. (Ya da Ayarlar › Agent HQ\'yu durdur; Linux\'ta ayrıca ./agent-hq stop.) Kaldırmak için o pencereye /uninstall yaz, sonra klasörü sil.',
    'faq.h2': 'Sorular',
    'faq.q1': 'Bilgisayarımdan dışarı bir şey çıkıyor mu?',
    'faq.a1': "İstemedikçe hayır. Yerel yapay zekâ bilgisayarında çalışır; sohbetlerin, belgelerin ve sonuçların Agent HQ'nun klasöründe kalır. İnternet Ollama'yı ve modelleri indirmek için, bir ajana bu yeteneği verirsen web araştırması ve Chrome için, bir de bir ajan, görev ya da sohbet için Claude'u seçersen kullanılır: o iş kendi anahtarınla Anthropic'e gider.",
    'faq.q2': 'Sohbetin yapay zekâsı bilgisayarıma zarar verebilir mi?',
    'faq.a2': '“Bu sohbette hep izin ver”i seçmedikçe iznin olmadan hiçbir komut çalıştırmaz; riskli komutlar (silme, biçimlendirme, indirilen bir betiği çalıştırma) her seferinde sorar. Bir sohbet için terminali kapatabilirsin de. Terminal yalnızca bilgisayarın kendisinde çalışır.',
    'faq.q3': 'Ücretsiz mi?',
    'faq.a3': 'Evet. Agent HQ da Ollama da ücretsiz; görev ya da mesaj başına ödenecek bir şey yok.',
    'faq.q4': 'Ekran kartı gerekiyor mu?',
    'faq.a4': 'Hayır. Modeli işlemci de çalıştırabilir; 8 GB ya da daha fazla belleği olan bir ekran kartı onu kat kat hızlandırır. Agent HQ bilgisayarını kontrol eder ve hangi modelin uyduğunu söyler.',
    'faq.q5': 'Zaten LM Studio, llama.cpp ya da Jan kullanıyorum.',
    'faq.a5': "Sunucusunu başlat ve Yerel YZ'de Bu bilgisayarda ara'ya bas: Agent HQ onu bulur ve tek tıkla ekler. Tüm ekibe, tek bir ajana verebilir ya da bir sohbette seçebilirsin.",
    'faq.q6': "Yerel Web'de neler var?",
    'faq.a6': "Sığınak'ta indirdiğin paketler (Kiwix kütüphanesinden çevrimdışı bir Vikipedi, tıp, onarım rehberleri ve daha fazlası), belgeler klasöründeki PDF'ler ve dosyalar, bir de ajanların yazdığı ekip kitaplığı.",
    'faq.q7': 'Mac ya da Linux?',
    'faq.a7': 'Evet: Mac\'ler (Apple Silicon ve Intel) ve Linux (x64 ve ARM) için paketler var. Önce Ollama\'yı kur; Agent HQ bilgisayara uygun modeli indirir ve gerisini yapar.',

    // 0.14
    'new.hq': '3D bir merkez',
    'new.hqText': 'Grafik: Yüksek, ekibi gerçekçi bir 3D ofis katında, şehir manzarasıyla, gece ve gündüz gösterir. Ekran kartı olmayan bir bilgisayar 2.5D salonu kullanır.',
    'new.chrome': 'Chrome ve hesapların',
    'new.chromeText': 'Ekip, sohbet ve Claude Code gerçek bir Chrome kullanır: siteleri açar, okur, tıklar ve yazar; giriş yaptığın hesaplarla. Satın alma, gönderme ya da silme önce sana sorulur.',
    'new.claude': 'Claude ya da yerel yapay zekâ',
    'new.claudeText': 'Her ajan ve her görev için işi kimin yapacağını seç: ücretsiz yerel yapay zekâ ya da kendi anahtarınla, günlük adım sınırı içinde Claude.',
    'new.cc': 'Sohbette Claude Code',
    'new.ccText': 'Sohbette Claude Code\'u seç: kod yazar ve bilgisayarında çalışır, önce sistemi tanır; istersen her adımdan önce sorar.',
    'new.server': 'Cihazların için bir sunucu',
    'new.serverText': 'Kendi girişi olan kişiler, API anahtarları, HTTPS, OpenAI ve Ollama tarzı bir model API\'si, güvenlik denetimi, davet bağlantıları ve uyarılar.',
    'new.power': 'Diğer bilgisayarlarından güç',
    'new.powerText': 'Başka bilgisayarlar gücünü ödünç verir: ajanlar modeli olan en hızlı bilgisayarda çalışır; ayrılan bir bilgisayar işini geri verir.',
    'new.cli': 'agent komutu, her model',
    'new.cliText': 'Ollama\'dan bildiğin gibi agent run, agent pull ve diğerleri. Her modeli ekle: bir Ollama adı, bir Hugging Face deposu ya da bir .gguf dosyası.',
    'new.files': 'Görevlerde ve sohbette dosyalar',
    'new.filesText': 'Bir göreve ya da sohbet mesajına dosya bırak: ajanlar okur, görebilen modeller resimleri de okur.',
    'new.own': 'Kendi yapay zekâmız büyüyor',
    'new.ownText': 'Agent HQ\'nun kendi küçük yapay zekâsı ekip boştayken bir öğretmenden öğrenir; 10 milyon token sonra her yerel yapay zekâ gibi yanıt verir. Dışa aktar, geri getir.',

    'hq.eyebrow': 'Merkez',
    'hq.h2': 'On ajan, 3D bir ofiste iş başında.',
    'hq.p': "Bilgisayarındaki yapay zekâyla gece gündüz araştırır, yazar, plan yapar ve üretirler. Her biri kendi ofisinde, görevi ekranında; birine bir şey sor, yanına yürür. Misyonlar, araştırma, para motoru, eğitim ve Sığınak'ın çevrimdışı kütüphanesi de burada.",
    'hq.alt': 'Agent HQ merkezi gece 3D: ışıklı bir şehrin üstünde bir ofis katı, görevleri konuşma balonlarında masalarında sekiz ajan, sağda ekip listesi.',
    'hq.cap': 'Grafik: Yüksek. Güneş, lambalar ve şehrin pencereleri saate göre değişir.',
    'hq.t1': '<b>Gerçek ışık</b>: yumuşak gölgeler, cam ve çelik, gece ışıklanan bir şehir',
    'hq.t2': '<b>Her bilgisayar</b>: Otomatik, ekran kartıyla 3D, kartsız 2.5D salon seçer; kareler yavaşlarsa bir kademe iner',
    'hq.t3': '<b>Her görünüm biçimi de belirler</b>: panellerin boyutu, yazısı ve düğmeleri onunla değişir',
    'hall.looks': 'Daha zayıf bir bilgisayarda: sekiz görünümüyle 2.5D salon',

    'chrome.eyebrow': 'Chrome ve hesaplar',
    'chrome.h2': 'Ekip gerçek bir tarayıcıda, senin hesaplarınla çalışır.',
    'chrome.p': "Bir ajana “Gmail'imde bu ayki faturaları bul” gibi bir görev ver: siteyi Chrome'da açar, okur, tıklar ve yazar; senin adınla giriş yapmış olarak. Her görevin ve sohbetin kendi sekmesi vardır, hepsini görebilirsin.",
    'chrome.l1': "<b>Bir kez giriş yap.</b> Agent HQ'nun kendi Chrome profili var (ya da açık Chrome'una bağlanır). Gmail'den GitHub'a 36 sitede nerede giriş yaptığını görür; ekibin hangilerini kullanabileceğini sen seçersin.",
    'chrome.l2': '<b>Önce sorar.</b> Satın alma, ödeme, silme, gönderme ya da paylaşma senin <i>Evet</i>ini bekler. Şifre ve kart alanlarına hiç yazmaz; para işi olan siteler sen açana dek kapalıdır.',
    'chrome.l3': '<b>API anahtarları yerinde kalır.</b> GitHub, Discord, Telegram, Slack, Notion ve diğerlerinin anahtarları bilgisayarında durur; yapay zekâ anahtarı hiç görmeden hizmeti kullanır.',
    'chrome.l4': '<b>Her özellik, her an.</b> Görevin ortasında tarayıcıya, terminale, belgelere ya da Yerel Web\'e ihtiyaç duyan ajan onu kendisi açar.',
    'chrome.alt': "Chrome ve hesaplar sayfası: her biri bir ajanın görevine ait üç sekme; Hacker News, Hugging Face ve Ollama kütüphanesi, her birinin sayfa resmiyle.",
    'chrome.cap': 'Kullanılan sekmeler: her ajanın görevinin kendi sekmesi, sayfanın resmiyle.',
    'chrome.alt2': "Kim yapsın: ajanın kendi ayarı, yerel yapay zekâ (ücretsiz ve gizli) ya da Claude (gerçek sitelerde daha iyi, kendi anahtarınla), günde en çok 300 adım.",
    'chrome.c2': '<b>Claude ya da yerel yapay zekâ</b>, her ajan ve her görev için. Claude kendi anahtarında para tutar, günlük adım sınırı içinde; sınır dolunca yerel yapay zekâ devam eder.',
    'chrome.alt3': "Chrome kullanan bir sohbet: yerel yapay zekâ Hacker News'i açtı ve ön sayfadaki üç yapay zekâ haberini listeledi.",
    'chrome.c3': '<b>Sohbette de</b>: 🧭 Chrome düğmesiyle sohbetin yapay zekâsı sayfaları açar ve okur; her adım bir kart olarak görünür.',

    'chat.l4': "<b>Ya da Claude Code.</b> Listeden seç: Claude anahtarınla kod yazar ve bilgisayarında çalışır, önce Agent HQ'yu anlatan kısa bir rehberi okur. Her adımdan önce sorup sormayacağını sen seçersin.",
    'chat.l5': '<b>Dosyalar ve resimler.</b> Bir mesaja dosya bırak ya da yapıştır; görebilen bir model resimleri de okur.',

    'server.eyebrow': 'Sunucu ve Güç',
    'server.h2': 'Bir bilgisayar ötekilere hizmet eder. Ötekiler gücünü ödünç verir.',
    'server.p': "Agent HQ'yu telefonuna, dizüstüne ya da tüm ofise aç; bilgisayarın nasıl olduğunu gör: işlemci, bellek, diskler ve bellekteki model, şimdi ve gün boyu.",
    'server.l1': '<b>Kişiler ve anahtarlar.</b> Herkese rolüyle bir giriş ve istersen ikinci adım; uygulamalara sınırlı API anahtarları. HTTPS kendi sertifikasıyla gelir; davet bağlantısı birini bir kez içeri alır.',
    'server.l2': "<b>Bir model API'si.</b> Diğer uygulamalar yerel yapay zekânı OpenAI ya da Ollama tarzı bir adresle, bir anahtarla kullanır.",
    'server.l3': '<b>Baştan güvenli.</b> Güvenlik denetimi kurulumu puanlar, düzeltebildiğini tek tıkla düzeltir; işlemci ısınınca ya da disk dolunca uyarılar haber verir.',
    'server.l4': '<b>⚡ Güç.</b> Başka bilgisayarlar bir anahtarla katılır ve ajanların adımlarını bu bilgisayar için çalıştırır; modeli olan en hızlısı önce. Ayrılan bir bilgisayar işini geri verir.',
    'server.alt': 'Sunucu sayfası: uyarılar sakin; işlemci, bellek, disk ve ağ şu an, bellekteki model, çalışan sekiz görev ve bir saatlik geçmiş.',
    'cli.h3': 'agent komutu',
    'cli.p': "Ollama komutunun yaptığı her şey, aynı görünümle, fazlasıyla: Hugging Face'ten ya da bir .gguf dosyasından her model, bu bilgisayara sığan boyutlar, ajanlarının görevleri ve agent login sonrası başka bir bilgisayarın Agent HQ'su.",
    'cli.label': 'Bir terminalde agent komutu',

    'faq.q9': 'Ekibin hesaplarımı kullanması güvenli mi?',
    'faq.a9': "Ekibin giriş yapılmış hangi siteleri kullanabileceğini sen seçersin; para işi olan siteler sen açana dek kapalıdır. Satın alma, ödeme, silme, gönderme ve paylaşma önce sana sorulur; şifre ve kart alanlarına hiç yazmaz. Agent HQ'nun kendi Chrome profilinde çalışır, günlük Chrome'un olduğu gibi kalır; tarayıcıyı yalnızca bu bilgisayar kullanabilir.",
    'faq.q10': 'Claude ne kadar tutar?',
    'faq.a10': "Yalnızca Anthropic'in, verdiğin iş için kendi anahtarından aldığı kadar. Agent HQ senin belirlediğin günlük adım sınırına uyar (başta 300), sonra yerel yapay zekâyla devam eder. Anahtar yoksa her şey ücretsiz olarak yerel yapay zekâyla çalışır.",
    'faq.q11': 'Telefonumdan ya da başka bir bilgisayardan kullanabilir miyim?',
    'faq.a11': "Evet. Sunucu › Erişim onu QR koduyla Wi-Fi'ına açar; HTTPS ve kendi sertifikasıyla. Kişilere kendi girişlerini ver ya da bir davet bağlantısı gönder. Başka bir bilgisayar da ⚡ Güç'e katılıp ajanların adımlarını bu bilgisayar için çalıştırabilir.",

    'foot.p': 'Yapay zekâ ekibin, kendi bilgisayarında.',
    'foot.code': "GitHub'da kod",
    'foot.releases': 'Tüm sürümler',
    'foot.ollama': 'Ollama',
    'foot.fonts': 'Bricolage Grotesque, Figtree ve JetBrains Mono ile dizildi (SIL Open Font License).',
  };

  // English for the parts the script writes (the rest is in the page)
  const EN = {
    'demo.ask': 'Terminal: ask me',
    'demo.auto': 'Terminal: just run',
    'demo.waiting': 'waiting for you',
    'demo.running': 'running…',
    'demo.done': '✓ · 0.4 s',
    'demo.denied': 'not allowed',
    'demo.answer': '<p>You have <b>3 models</b> on this PC:</p><ul><li><b>qwen3:8b</b> (5.2 GB), the one the team uses</li><li><b>gemma4:12b</b> (8.0 GB), which can also read pictures</li><li><b>qwen3:4b</b> (2.5 GB), small and quick</li></ul><p>Want me to free some space by removing one?</p>',
    'demo.answerDenied': '<p>All right, I won\'t run it. You can see your models on the <b>Local AI</b> page too, each with its size and the agents that use it.</p>',
    theme: 'Switch between light and dark',
  };

  let lang = store.get('hq-site-lang') || ((navigator.language || '').toLowerCase().startsWith('tr') ? 'tr' : 'en');
  const original = new Map(); // element -> its English (text, html or attribute)
  const t = (key) => (lang === 'tr' ? TR[key] : EN[key]) ?? EN[key] ?? key;

  function applyLang() {
    root.lang = lang;
    for (const el of document.querySelectorAll('[data-i18n]')) {
      if (!original.has(el)) original.set(el, el.textContent);
      const v = lang === 'tr' ? TR[el.dataset.i18n] : null;
      el.textContent = v ?? original.get(el);
    }
    for (const el of document.querySelectorAll('[data-i18n-html]')) {
      if (!original.has(el)) original.set(el, el.innerHTML);
      const v = lang === 'tr' ? TR[el.dataset.i18nHtml] : null;
      el.innerHTML = v ?? original.get(el);
    }
    for (const el of document.querySelectorAll('[data-i18n-alt]')) {
      if (!original.has(el)) original.set(el, el.alt);
      el.alt = lang === 'tr' ? (TR[el.dataset.i18nAlt] ?? original.get(el)) : original.get(el);
    }
    for (const el of document.querySelectorAll('[data-i18n-label]')) {
      const key = el.dataset.i18nLabel;
      if (!el.dataset.labelEn) el.dataset.labelEn = el.getAttribute('aria-label') || '';
      el.setAttribute('aria-label', lang === 'tr' ? (TR[key] ?? el.dataset.labelEn) : el.dataset.labelEn);
    }
    const btn = document.getElementById('lang');
    btn.textContent = lang === 'tr' ? 'EN' : 'TR';
    btn.setAttribute('aria-label', lang === 'tr' ? 'English' : 'Türkçe');
    demo.settle();
    demo.relabel();
    heroDownload();
  }

  document.getElementById('lang').addEventListener('click', () => {
    lang = lang === 'tr' ? 'en' : 'tr';
    store.set('hq-site-lang', lang);
    applyLang();
  });

  // ---------- light / dark: the system's, until the button is used ----------
  const saved = store.get('hq-site-theme');
  if (saved === 'light' || saved === 'dark') root.dataset.theme = saved;
  document.getElementById('theme').addEventListener('click', () => {
    const dark = root.dataset.theme ? root.dataset.theme === 'dark' : matchMedia('(prefers-color-scheme: dark)').matches;
    root.dataset.theme = dark ? 'light' : 'dark';
    store.set('hq-site-theme', root.dataset.theme);
  });

  // ---------- the chat demo ----------
  const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const $ = (id) => document.getElementById(id);
  const OUTPUT = 'NAME          ID              SIZE      MODIFIED\nqwen3:8b      500a1f067a9f    5.2 GB    2 days ago\ngemma4:12b    c6eb396dbd59    8.0 GB    5 days ago\nqwen3:4b      359d7dd4bcda    2.5 GB    3 weeks ago';
  const THINK_EN = $('demo-thinking').textContent;
  const demo = {
    state: 'ask', // ask | running | done | denied
    mode: 'ask', // the chat's terminal setting: ask | auto
    timers: [],
    later(fn, ms) {
      this.timers.push(setTimeout(fn, calm ? 0 : ms));
    },
    clear() {
      for (const id of this.timers) clearTimeout(id);
      this.timers = [];
    },
    relabel() {
      $('demo-mode').textContent = t(this.mode === 'auto' ? 'demo.auto' : 'demo.ask');
      $('demo-mode').classList.toggle('on', this.mode === 'auto');
      const states = { ask: 'demo.waiting', running: 'demo.running', done: 'demo.done', denied: 'demo.denied' };
      $('demo-state').textContent = t(states[this.state]);
      if (this.state === 'done') $('demo-answer').innerHTML = t('demo.answer');
      if (this.state === 'denied') $('demo-answer').innerHTML = t('demo.answerDenied');
    },
    set(state) {
      this.state = state;
      $('demo-tool').dataset.state = state;
      $('demo-acts').hidden = state !== 'ask';
      this.relabel();
    },
    // a language switch mid-way: the demo jumps to where it was going
    settle() {
      if (!this.timers.length) return;
      this.clear();
      const think = document.querySelector('.demo .think');
      think.classList.remove('live');
      $('demo-tool').hidden = false;
      if (this.state === 'running') {
        $('demo-out').textContent = OUTPUT;
        this.set('done');
      }
      if (this.state === 'done' || this.state === 'denied') $('demo-answer').hidden = false;
    },
    reveal(el) {
      el.hidden = false;
      el.classList.remove('reveal');
      void el.offsetWidth;
      el.classList.add('reveal');
    },
    run() {
      this.set('running');
      const out = $('demo-out');
      out.textContent = '';
      this.reveal(out);
      OUTPUT.split('\n').forEach((line, i) => this.later(() => (out.textContent += (i ? '\n' : '') + line), 250 + i * 140));
      this.later(() => {
        this.set('done');
        this.reveal($('demo-answer'));
      }, 1000);
    },
    deny() {
      this.set('denied');
      this.later(() => this.reveal($('demo-answer')), 250);
    },
    reset() {
      this.clear();
      this.mode = 'ask';
      $('demo-out').hidden = true;
      $('demo-answer').hidden = true;
      $('demo-answer').innerHTML = '';
      this.set('ask');
      // the thinking streams in again, then the command waits
      const think = document.querySelector('.demo .think');
      const p = $('demo-thinking');
      const full = lang === 'tr' ? TR['demo.thinking'] : THINK_EN;
      p.textContent = full;
      const tool = $('demo-tool');
      if (calm) return;
      tool.hidden = true;
      think.classList.add('live');
      think.open = true;
      const words = full.split(/(\s+)/);
      p.textContent = '';
      words.forEach((w, i) => this.later(() => (p.textContent += w), 30 + i * 28));
      this.later(() => {
        p.textContent = full;
        think.classList.remove('live');
        this.reveal(tool);
      }, 60 + words.length * 28);
    },
  };

  document.querySelector('.demo').addEventListener('click', (e) => {
    const b = e.target.closest('[data-demo]');
    if (!b || demo.state !== 'ask') return;
    if (b.dataset.demo === 'always') demo.mode = 'auto';
    if (b.dataset.demo === 'deny') demo.deny();
    else demo.run();
  });
  $('demo-replay').addEventListener('click', () => demo.reset());

  // ---------- the download for this computer ----------
  // Windows gets its package at once; a Mac or Linux has two (the browser
  // can't tell Apple Silicon from Intel reliably): those go to the choice.
  const OS = (() => {
    const p = `${navigator.userAgentData?.platform || ''} ${navigator.platform || ''} ${navigator.userAgent || ''}`;
    if (/android|iphone|ipad|ipod/i.test(p)) return 'other';
    if (/win/i.test(p)) return 'windows';
    if (/mac/i.test(p)) return 'mac';
    if (/linux|x11|cros/i.test(p)) return 'linux';
    return 'other';
  })();
  const CTA = {
    en: { windows: 'Download for Windows', mac: 'Download for macOS', linux: 'Download for Linux', other: 'Download for your computer' },
    tr: { windows: 'Windows için indir', mac: 'macOS için indir', linux: 'Linux için indir', other: 'Bilgisayarın için indir' },
  };
  function heroDownload() {
    const link = $('hero-dl');
    $('hero-dl-label').textContent = CTA[lang === 'tr' ? 'tr' : 'en'][OS];
    if (OS !== 'windows') link.setAttribute('href', '#download');
    for (const el of document.querySelectorAll('.dl-os')) el.classList.toggle('mine', el.dataset.os === OS);
  }

  applyLang();
})();
