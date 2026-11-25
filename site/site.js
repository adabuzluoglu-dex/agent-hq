// Agent HQ website: English and Turkish, light and dark, the looks gallery and
// the getting-started tabs. No libraries; the page reads fine without this.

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
        // (private window: remembered for this visit only)
      }
    },
  };

  // ---------- Turkish ----------

  const TR = {
    skip: 'İçeriğe geç',
    'nav.features': 'Özellikler',
    'nav.localai': 'Yerel AI',
    'nav.looks': 'Görünümler',
    'nav.bunker': 'Sığınak',
    'nav.faq': 'SSS',
    'nav.download': 'İndir',
    theme: 'Açık ya da koyu tema',
    'hero.new': 'Yeni',
    'hero.announce': 'Her oyun türü için bir tane: sekiz görünüm',
    'hero.h1a': 'Yapay zekâ ekibin,',
    'hero.h1b': 'kendi bilgisayarında çalışıyor.',
    'hero.lede': 'On yapay zekâ ajanı gece gündüz senin için araştırıyor, yazıyor, plan yapıyor ve üretiyor. Hepsi Agent HQ’nun kurduğu, başlattığı ve çalışır tuttuğu yerel yapay zekâyla. Görev başına ödeme yok, hiçbir şey bilgisayarından çıkmıyor ve onları 2.5D bir lonca salonunda çalışırken izliyorsun.',
    'hero.cta': 'Windows için indir',
    'hero.cta2': 'Neler yaptığını gör',
    'term.src': 'Kaynaktan',
    'term.w1': 'Aç:',
    'term.w2': 'Çift tıkla:',
    'term.w3': 'Bas:',
    'term.w3b': 'Her şeyi kur',
    'term.w4': 'Ollama kuruldu · qwen3:8b yüklendi · 10 ajan hazır',
    'term.s3': 'http://localhost:3000 adresini aç ve bir model seç',
    'works.label': 'Çalıştığı yerler',
    'stat.agents': 'yapay zekâ ajanı, her biri bir zanaatın ustası',
    'stat.missions': 'hazır görev',
    'stat.looks': 'görünüm, piksel sanattan holograma',
    'stat.cost': 'görev başına: yapay zekâ senin bilgisayarında',
    'feat.eyebrow': 'Özellikler',
    'feat.h2': 'Küçük bir ekibin yaptığı her şey, tek bilgisayarda',
    'feat.lede': 'Bir ajana görevi düz bir cümleyle ver. Web’de arar, sayfaları okur, dosya yazar, parçaları takım arkadaşlarına dağıtır ve bitmiş işi kaynaklarıyla birlikte getirir.',
    'f.team.h': 'On kişilik bir ekip',
    'f.team.p': 'Bir araştırmacı, bir pazar analisti, bir yazar, bir mühendis, bir pazarlamacı, bir ekip lideri, bir tasarımcı, bir finans uzmanı, bir haber avcısı ve bir kişisel asistan. Her birinin kendi odası, hafızası, becerileri ve oyun kitabı var; büyük işlerde birlikte çalışıyorlar.',
    'mini.loaded': 'yüklendi, %93’ü ekran kartında',
    'mini.speed': 'saniyede 40 token',
    'mini.p1': 'Görevler, sonuçlar ve dosyalar',
    'mini.stay': 'bilgisayarında',
    'mini.p2': 'Ajanların hafızası',
    'mini.stay2': 'bilgisayarında',
    'mini.p3': 'Web aramaları ve sayfalar',
    'mini.out': 'yalnızca bunlar çıkar',
    'f.local.h': 'Kendi kendini yöneten yerel AI',
    'f.local.p': 'Ollama’yı kurar, bilgisayarına uyan modeli seçer, yükler ve çökerse yeniden başlatır. Görevler başarısız olmaz, sırada bekler.',
    'f.private.h': 'Baştan gizli',
    'f.private.p': 'Ajanların okuduğu ve yazdığı her şey bilgisayarında kalır. Dışarı yalnızca web aramaları çıkar; Çevrimdışı mod onları da durdurur. API anahtarı gerekmez.',
    'f.money.h': 'Para motoru',
    'f.money.p': 'Tek tıkla her ajan kendi çevrimiçi gelir alanında bir takvime göre çalışır: dijital ürünler, ilanlar, makaleler, gönderiler, müşteri teklifleri. Kazanç takibi neyin gerçekten sattığını gösterir.',
    'f.missions.h': '35 hazır görev',
    'f.missions.p': 'Yedi grupta hazır işler: dijital ürün çıkar, pazar araştırması, iş planı, özgeçmiş, gezi, yemek planı. Birkaç soruyu yanıtla, doğru ajanlar sırayla üzerinde çalışsın.',
    'f.research.h': 'Araştırma Laboratuvarı',
    'f.research.p': 'Tek soru, aynı anda yedi açıya kadar: gerçekler, yenilikler, pazar rakamları, insanların ne dediği, maliyetler. Ekip lideri tüm kaynaklarıyla tek bir rapor yazar.',
    'f.live.h': 'Olurken izle',
    'f.live.p': 'Her ajanın üstündeki etiket o an ne yaptığını söyler. Canlı akış her aramayı, sayfayı ve dosyayı gösterir; her görev zaman çizelgesini, kaynaklarını ve hızını saklar.',
    'f.train.h': 'Kendi kendine gelişir',
    'f.train.p': 'Bilgisayarına göre hız ayarı, haftalık sınav, öz değerlendirmeler, oyun kitapları ve ekip boştayken alıştırmalar. Puanların yükseldiğini görürsün.',
    'f.bunker.h': 'Sığınak modu',
    'f.bunker.p': 'Kendi sürücünde Wikipedia, tıp, hayatta kalma ve tamir rehberlerinden oluşan çevrimdışı bir kütüphane. İnternet gidince ajanlar onu arar ve kaynak gösterir.',
    'f.ipad.h': 'iPad’de oyna',
    'f.ipad.p': 'Bir QR kodu okut, lonca salonu Wi-Fi üzerinden iPad’inde ya da telefonunda açılsın; özel bir erişim koduyla korunur. iPad uyurken bilgisayar çalışmaya devam eder.',
    'f.own.h': 'Kendi yapay zekâmız',
    'f.own.p': 'Sıfırdan yazılmış küçük bir dil modeli, bilgisayarın boştayken üzerinde öğrenir ve ekibi hızlandıran küçük işleri ancak yeterince doğru bildiğini kanıtlayınca üstlenir.',
    'f.docs.h': 'Belgelerin',
    'f.docs.p': 'PDF, Word, Excel ve metin klasörlerini göster. Ajanlar bunları bu bilgisayarda, internetsiz arar, okur ve belgeyle sayfasını kaynak gösterir.',
    'f.pics.h': 'Gerçek görseller',
    'f.pics.p': 'Bilgisayarında ComfyUI ya da bir Stable Diffusion WebUI varsa Pixel kapaklar, maketler ve gönderiler yapar; işin yanına PNG olarak kaydeder.',
    'f.voice.h': 'Onlarla konuş',
    'f.voice.p': '"Nova, en çok satan ajandaları bul" de, görev onun olsun. Sonuçlar bilgisayarının kendi sesleriyle sesli okunur.',
    'f.more.h': 'Gününü düzenler',
    'f.more.p': 'Çalışma saatleri, zamanlanmış görevler, telefon bildirimleri, günlük özet, aylık gelir hedefi, yedekler, kupalar ve her ekran için klavye kısayolları.',
    'la.eyebrow': 'Yerel AI',
    'la.h2': 'Bir sohbet penceresi değil, bir yerel AI yöneticisi',
    'la.p': 'Yerel AI sayfası motoru, bilgisayarının belleğini ve ekran kartını, üzerindeki her modeli boyutu, hızı ve yetenekleriyle gösterir. Modelleri tek tıkla indir, yükle, dene ve değiştir.',
    'la.l1': 'Agent HQ ile başlar ve çalışır kalır: çökerse yeniden başlar, görev devam eder',
    'la.l2': 'Bilgisayarına uyan modeli önerir: sığar, sıkışık ya da çok büyük diye işaretler',
    'la.l3': 'Doktor her şeyi baştan sona kontrol eder ve her çözümü tek tık uzağa koyar',
    'la.l4': 'Hız ayarı modelin bilgisayarında nasıl çalıştığını ölçer ve onu en hızlı şekilde yükler',
    'la.l5': 'İsteğe bağlı Beyin 1, Claude ya da Gemini üzerinde yerel AI’yi denetler ve çalıştırır; senin görevlerini asla yapmaz',
    'mt.caption': 'Önerilen modeller',
    'mt.dl': 'İndirme',
    'mt.pc': 'Bilgisayarında olmalı',
    'mt.good': 'Ne için iyi',
    'mt.r1': 'Hafif; çoğu görev için yeterli',
    'mt.r2': 'Küçük ve görselleri de okur',
    'mt.r3': 'İyi bir denge',
    'mt.r4': 'Daha yeni, görselleri de okur',
    'mt.pc5': '16 GB RAM, en iyisi 12 GB ekran kartıyla',
    'mt.r5': 'Görsel okur, araç kullanır, önce düşünür',
    'mt.pc6': '32 GB RAM ya da 24 GB ekran kartı',
    'mt.r6': 'En güçlüsü; en iyi işi yazar',
    'tr.eyebrow': 'Zamanla gelişir',
    'tr.h2': 'Sen yokken antrenman yapan ajanlar',
    'tr.p': 'Bir ajanın yapacak işi kalmayınca becerilerinden birini çalışır ve ekip için yeniden kullanılabilir bir şey üretir: bir kontrol listesi, bir şablon, kısa bir rehber. Biten her görev değerlendirilir ve dersler, sonrasında uyduğu bir oyun kitabına dönüşür.',
    'tr.l1': 'Yedi soruluk haftalık sınav, yeni bir modelin ya da ayarın ekibi iyileştirip iyileştirmediğini gösterir',
    'tr.l2': 'Öz değerlendirmeler her sonuca 1’den 10’a puan verir ve bir sonraki sefer için bir ders çıkarır',
    'tr.l3': 'Bu bilgisayar için en iyi AI: ekibinin hangi modeli kullanacağını Beyin 1’e ya da yerel AI’ye sor',
    'tr.l4': 'Beceriler her antrenman, görev ve beğeniyle seviye atlar',
    'trio.money': 'Para motoru',
    'trio.money.p': 'Takvimli on alan, günde yaklaşık beş çalışma; her biri sıradaki adımlarınla biter.',
    'trio.missions': 'Hazır görevler',
    'trio.missions.p': 'Bir görev seç, birkaç soruyu yanıtla; ajanlar işi bir zincir boyunca birbirine aktarsın.',
    'trio.research': 'Araştırma Laboratuvarı',
    'trio.research.p': 'Hızlı, standart ya da derin: ana bulgular, görüş ayrılıkları ve tüm kaynaklarla tek bir rapor.',
    'looks.eyebrow': 'Görünümler',
    'looks.h2': 'Her biri farklı bir oyun türü gibi çizilen sekiz görünüm',
    'looks.lede': 'Agent HQ ilk açıldığında birini seç, istediğin zaman V tuşuyla değiştir. Her birinin kendi çizim tarzı, dünyası, efektleri ve karakterleri var; ekranlar da ona uyar.',
    'lk.classic': 'Klasik Zindan',
    'lk.classic.g': 'Fantastik RPG',
    'lk.cozy': 'Sıcacık Ada',
    'lk.cozy.g': 'Yaşam simülasyonu',
    'lk.pixel': 'Retro Piksel',
    'lk.pixel.g': '8-bit atari',
    'lk.space': 'Uzay İstasyonu',
    'lk.space.g': 'Bilim kurgu',
    'lk.sketch': 'Eskiz Defteri',
    'lk.sketch.g': 'Elle çizim',
    'lk.cartoon': 'Çizgi Kasaba',
    'lk.cartoon.g': 'Çizgi film',
    'lk.hologram': 'Hologram',
    'lk.hologram.g': 'Strateji ekranı',
    'lk.cyber': 'Neon Şehir',
    'lk.cyber.g': 'Siberpunk',
    'lkd.classic': 'Yıldızlı gece göğünün altında meşalelerle aydınlanan taş salonlar.',
    'lkd.cozy': 'Güneşli, uçan bir çimen ada, süzülen bulutlar, havada pırıltılar ve iri parlak gözlü, yuvarlak, tatlı karakterler.',
    'lkd.pixel': 'Eski bir konsolun renklerinde iri pikseller, çizgili bir piksel gün batımının altında; piksel yazı tipi.',
    'lkd.space': 'Yıldızların arasında, halkalı bir gezegenin yanında çelik ve mavi ışıklar; ekip cam uzay kasklarıyla.',
    'lkd.sketch': 'Çizgili bir defter sayfası; her çizgi elle çizilmiş gibi, koyu yerler kurşun kalemle taranmış; el yazısı.',
    'lkd.cartoon': 'Kalın siyah konturlar, canlı düz renkler, çizgi film güneşi ve çimen bir ada; tatlı karakterler.',
    'lkd.hologram': 'Salon şeffaf bir yansıtma gibi: ufka uzanan ızgaranın üstünde parlayan camgöbeği kenarlar.',
    'lkd.cyber': 'Gece şehir siluetinin üstünde yağmur ve neon; parlayan vizörlü ajanlar.',
    'bk.eyebrow': 'Sığınak modu',
    'bk.h2': 'İnternet gidince de hazır',
    'bk.p': 'Yerel AI zaten internetsiz çalışıyor. Sığınak modu ajanlara web yerine kullanacakları bir kütüphane verir; internet varken bir kez senin sürücüne indirilir.',
    'bk.l1': 'Sürücülerini ölçer ve en hızlısını önerir: en iyisi M.2 NVMe SSD',
    'bk.l2': 'Sağlık ve hayatta kalma rehberleri, tamir kılavuzları, İngilizce ve Türkçe Wikipedia: yaklaşık 60–70 GB',
    'bk.l3': 'İndirmeler her şeyden sonra kaldığı yerden sürer, doğrulanır ve milisaniyelik aramalar için dizinlenir',
    'bk.l4': 'Ağ kesilince aramalar kendiliğinden kütüphaneden yanıt verir; yedek sürücüde bir kopyası da durur',
    'ag.eyebrow': 'Ekip',
    'ag.h2': 'Loncayla tanış',
    'ag.lede': 'Her ajanın bir sınıfı, bir zanaatı ve kendine ait bir odası var. Herhangi birine görev ver ya da ekibe bir proje ver, lider işi bölüştürsün.',
    'ag.nova': 'Başbüyücü · Araştırmacı',
    'ag.atlas': 'Simyacı · Pazar analisti',
    'ag.quill': 'Ozan · Yazar',
    'ag.byte': 'Zanaatkâr · Mühendis',
    'ag.echo': 'Haberci · Pazarlamacı',
    'ag.sage': 'Paladin · Stratejist ve ekip lideri',
    'ag.pixel': 'İllüzyonist · Tasarımcı',
    'ag.ledger': 'Tüccar · Finans',
    'ag.scout': 'İzci · Haber avcısı',
    'ag.hermes': 'Ulak · Kişisel asistan',
    'dl.eyebrow': 'Başla',
    'dl.h2': 'Üç adımda hazır',
    'st.1h': 'İndir ve aç',
    'st.1p': 'Windows paketi ihtiyacı olan her şeyi, Node.js’i de içerir. İstediğin yere, örneğin Belgeler’e çıkar.',
    'st.2h': 'Agent HQ’yu başlat',
    'st.2p': 'Start Agent HQ’ya çift tıkla. Kurulum bilgisayarını ve ona uyan modeli gösterir; Her şeyi kur gerisini halleder, yönetici izni gerekmez.',
    'st.3h': 'Görev ver',
    'st.3p': 'Bir ajana tıkla ve ne istediğini yaz. Ya da Para motorunu, bir hazır görevi veya bir araştırmayı başlat ve salonun canlandığını izle.',
    'dl.card.h': 'Windows 10 ve 11 için Agent HQ',
    'dl.card.p': '64-bit · yaklaşık 34 MB · ücretsiz, MIT lisansı. macOS ve Linux’ta Node.js 20 ya da üstüyle kaynaktan çalıştır.',
    'dl.btn': 'AgentHQ-Windows-x64.zip’i indir',
    'dl.src': 'GitHub’da kaynak',
    'rq.caption': 'Bilgisayar gereksinimleri',
    'rq.min': 'En az',
    'rq.rec': 'Önerilen',
    'rq.os': 'İşletim sistemi',
    'rq.os1': 'Windows 10 (64-bit), macOS 12 ya da Linux',
    'rq.cpu': 'İşlemci',
    'rq.cpu1': '2 çekirdek, 2015 ya da sonrası',
    'rq.cpu2': '4 çekirdek ya da daha fazla',
    'rq.ram': 'Bellek',
    'rq.ram2': '16 GB ya da daha fazla',
    'rq.gpu': 'Ekran kartı',
    'rq.gpu1': 'Gerekmez: modeli işlemci çalıştırabilir',
    'rq.gpu2': '8 GB+ ekran belleği: kat kat daha hızlı',
    'rq.disk': 'Boş disk alanı',
    'rq.disk1': '6 GB',
    'rq.disk2': '20 GB ya da daha fazla, büyük modeller için',
    'rq.net': 'İnternet',
    'rq.net1': 'Yalnızca model indirmek ve web araştırması için',
    'rq.net2': 'Geniş bant',
    'faq.eyebrow': 'SSS',
    'faq.h2': 'Sorular ve yanıtlar',
    q1: 'Gerçekten ücretsiz mi?',
    a1: 'Evet. Yapay zekâ senin bilgisayarında çalıştığı için görev başına ödeme yok; maliyet, çalışırken bilgisayarının elektriği. Beyin 1 isteğe bağlı: bağlarsan Claude ya da Gemini’ye kendi anahtarınla soru başına ödersin, senin belirlediğin günlük sınıra kadar.',
    q2: 'Verilerim bilgisayarımdan çıkıyor mu?',
    a2: 'Ajanların okuduğu ve yazdığı her şey bilgisayarında kalır. Dışarı yalnızca web aramaları ve açtıkları sayfalar çıkar; Çevrimdışı mod bunları durdurur. Beyin 1 açıksa görev ve yerel AI’nin yanıtı denetlenmek üzere seçtiğin servise gider; anahtarların, dosyaların ve ajanların hafızası asla gitmez.',
    q3: 'Ekran kartı gerekli mi?',
    a3: 'Hayır. Modeli işlemci çalıştırabilir; 8 GB ya da daha fazla belleği olan bir ekran kartı onu kat kat hızlandırır. Yerel AI sayfası bilgisayarını kontrol eder ve hangi modelin sığdığını söyler.',
    q4: 'Benim için para kazanabilir mi?',
    a4: 'Ajanlar işi hazırlar: ürünler, ilanlar, makaleler, gönderiler ve teklifler, her biri sıradaki adımlarınla birlikte. Yayınlayan, satan ve parayı alan sensin; ajanlar asla paranı harcamaz ya da bir yere üye olmaz. Kimse gelir garanti edemez.',
    q5: 'Windows bilgisayarımı korudu diyor. Normal mi?',
    a5: 'Evet: uygulama Microsoft Store’dan değil. Ek bilgi’ye, sonra Yine de çalıştır’a tıkla. Her paket yayınlanmadan önce Microsoft Defender ile taranır.',
    q6: 'iPad’de ya da telefonda kullanabilir miyim?',
    a6: 'Bilgisayarında iPad modunda başlat ve QR kodu okut. Lonca salonu Safari’de açılır; Ana Ekran’a ekle, bir uygulama gibi tam ekran açılsın.',
    q7: 'İnternet olmadan çalışır mı?',
    a7: 'Yerel AI çalışır. Araştırma için internet varken Sığınak modunu kur: ağ kesilince ajanlar çevrimdışı kütüphanede arar ve okur.',
    'final.h2': 'Lonca salonunu aç.',
    'final.p': 'On ajan, kendi kendini yöneten bir yerel AI ve görev başına sıfır ödeme.',
    'final.cta': 'Windows için indir',
    'final.docs': 'Belgeleri oku',
    'foot.p': 'MIT lisansıyla ücretsiz. Ollama, LM Studio, llama.cpp ve Jan kendi yapımcılarının projeleridir.',
    'foot.docs': 'Belgeler',
    'foot.top': 'Başa dön',
  };

  const LOOK_DESC_EN = {
    classic: 'Torch-lit stone halls under a starry night sky.',
    cozy: 'A sunny floating island of grass, clouds drifting by, sparkles in the air, and round little characters with big shiny eyes.',
    pixel: 'Chunky pixels in an old console’s colours, under a striped pixel sunset; pixel lettering.',
    space: 'Steel and blue lights among the stars, by a ringed planet; the crew in glass space helmets.',
    sketch: 'A ruled notebook page; every line drawn by hand, the dark parts shaded in pencil; handwriting.',
    cartoon: 'Thick black outlines, bold flat colours, a cartoon sun and a grassy island; cute characters.',
    hologram: 'The hall as a see-through projection: glowing cyan edges over a grid that runs to the horizon.',
    cyber: 'Rain and neon over a city skyline at night; agents with glowing visors.',
  };

  // ---------- language ----------

  const nodes = [...document.querySelectorAll('[data-i18n]')];
  const english = new Map(nodes.map((n) => [n, n.textContent]));
  const labelled = [...document.querySelectorAll('[data-i18n-label]')];
  const englishLabels = new Map(labelled.map((n) => [n, n.getAttribute('aria-label')]));
  const langBtn = document.getElementById('lang');
  let lang = store.get('hq-site-lang') || ((navigator.language || '').toLowerCase().startsWith('tr') ? 'tr' : 'en');

  function setLang(next) {
    lang = next === 'tr' ? 'tr' : 'en';
    root.lang = lang;
    for (const n of nodes) {
      const key = n.dataset.i18n;
      n.textContent = lang === 'tr' && TR[key] ? TR[key] : english.get(n);
    }
    for (const n of labelled) n.setAttribute('aria-label', lang === 'tr' && TR[n.dataset.i18nLabel] ? TR[n.dataset.i18nLabel] : englishLabels.get(n));
    langBtn.textContent = lang === 'tr' ? 'EN' : 'TR';
    langBtn.setAttribute('aria-label', lang === 'tr' ? 'Switch to English' : 'Türkçeye geç');
    showLook(current, false);
  }
  langBtn.addEventListener('click', () => {
    setLang(lang === 'tr' ? 'en' : 'tr');
    store.set('hq-site-lang', lang);
  });

  // ---------- light and dark ----------

  const themeBtn = document.getElementById('theme');
  const dark = matchMedia('(prefers-color-scheme: dark)');
  const mode = () => root.dataset.theme || (dark.matches ? 'dark' : 'light');
  const paintMode = () => {
    root.dataset.mode = mode();
  };
  const saved = store.get('hq-site-theme');
  if (saved === 'dark' || saved === 'light') root.dataset.theme = saved;
  paintMode();
  dark.addEventListener?.('change', paintMode);
  // (the page's host may set data-theme itself)
  new MutationObserver(paintMode).observe(root, { attributes: true, attributeFilter: ['data-theme'] });
  themeBtn.addEventListener('click', () => {
    root.dataset.theme = mode() === 'dark' ? 'light' : 'dark';
    store.set('hq-site-theme', root.dataset.theme);
  });

  // ---------- getting started tabs ----------

  const termTabs = [...document.querySelectorAll('[data-term]')];
  for (const tab of termTabs) {
    tab.addEventListener('click', () => {
      for (const t of termTabs) t.setAttribute('aria-selected', String(t === tab));
      for (const body of document.querySelectorAll('[data-term-body]')) body.hidden = body.dataset.termBody !== tab.dataset.term;
    });
  }

  // ---------- the looks ----------

  const lookTabs = [...document.querySelectorAll('[data-look]')];
  const lookImg = document.querySelector('[data-look-img]');
  const lookName = document.querySelector('[data-look-name]');
  const lookDesc = document.querySelector('[data-look-desc]');
  let current = 'classic';
  const nameOf = (id) => {
    const b = lookTabs.find((t) => t.dataset.look === id)?.querySelector('b');
    return lang === 'tr' ? TR[`lk.${id}`] : b && english.get(b);
  };

  function showLook(id, focus) {
    current = id;
    for (const t of lookTabs) {
      const on = t.dataset.look === id;
      t.setAttribute('aria-selected', String(on));
      t.tabIndex = on ? 0 : -1;
      if (on && focus) t.focus();
    }
    const name = nameOf(id) || id;
    lookImg.src = `assets/look-${id}.jpg`;
    lookImg.alt = lang === 'tr' ? `${name} görünümünde Agent HQ.` : `Agent HQ in the ${name} look.`;
    lookName.textContent = name;
    lookDesc.textContent = lang === 'tr' ? TR[`lkd.${id}`] : LOOK_DESC_EN[id];
  }
  lookTabs.forEach((t, i) => {
    t.addEventListener('click', () => showLook(t.dataset.look, false));
    t.addEventListener('keydown', (e) => {
      const step = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
      if (!step) return;
      e.preventDefault();
      showLook(lookTabs[(i + step + lookTabs.length) % lookTabs.length].dataset.look, true);
    });
  });
  // (the other looks' pictures load once the gallery is in sight)
  const preload = () => lookTabs.forEach((t) => {
    const img = new Image();
    img.src = `assets/look-${t.dataset.look}.jpg`;
  });
  if ('IntersectionObserver' in window) {
    const io = new IntersectionObserver((entries) => {
      if (entries.some((e) => e.isIntersecting)) {
        preload();
        io.disconnect();
      }
    }, { rootMargin: '400px' });
    io.observe(lookImg);
  }

  setLang(lang);
})();
