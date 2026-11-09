// Ready-made missions: a few questions, then the right agents work through
// it one after another (a hand-off chain: each step gets the result of the
// step before). Shared by the server, the web version and the interface.
//
// A mission: { id, cat, icon, title, desc, fields, steps } with English and
// Turkish text; {field} in a step is replaced by what the user typed.
// lab: true opens the Research Lab instead; schedule makes it recurring.

export const MISSION_CATS = [
  { id: 'money', icon: '💰', en: 'Make money', tr: 'Para kazan' },
  { id: 'research', icon: '🔬', en: 'Research', tr: 'Araştırma' },
  { id: 'ai', icon: '🤖', en: 'Use AI', tr: 'Yapay zekâ' },
  { id: 'learning', icon: '🎓', en: 'Learn', tr: 'Öğren' },
  { id: 'content', icon: '✍️', en: 'Create content', tr: 'İçerik üret' },
  { id: 'career', icon: '💼', en: 'Career & business', tr: 'Kariyer ve iş' },
  { id: 'life', icon: '🏠', en: 'Everyday life', tr: 'Günlük hayat' },
];

const f = (id, en, tr, ph = {}, extra = {}) => ({ id, en, tr, ph, ...extra });

export const MISSIONS = [
  // ---------- make money ----------
  {
    id: 'digital-product', cat: 'money', icon: '📦',
    title: { en: 'Launch a digital product', tr: 'Dijital ürün çıkar' },
    desc: { en: 'Research what sells, make the product, and write the listing and launch posts.', tr: 'Neyin sattığını araştır, ürünü yap, ilanı ve tanıtım gönderilerini yaz.' },
    fields: [f('topic', 'Topic', 'Konu', { en: 'e.g. budget planners', tr: 'örn. bütçe planlayıcıları' }, { required: true }), f('audience', 'For whom', 'Kimin için', { en: 'e.g. students, small shop owners', tr: 'örn. öğrenciler, küçük dükkân sahipleri' })],
    steps: [
      { agentId: 'scout', en: 'Find what is selling right now around "{topic}"{for audience}: 5 digital product ideas with proof of demand (bestsellers, search trends, prices, links). Pick the best one and say why.', tr: '"{topic}" konusunda{for audience} şu an ne sattığını bul: talebi kanıtlanmış 5 dijital ürün fikri (çok satanlar, arama eğilimleri, fiyatlar, bağlantılar). En iyisini seç ve nedenini söyle.' },
      { agentId: 'nova', en: 'Make the product chosen in the step before, completely and ready to sell (all its content, as a PDF-ready document or template). Save it with save_note.', tr: 'Önceki adımda seçilen ürünü eksiksiz ve satışa hazır yap (tüm içeriğiyle, PDF\'e hazır belge ya da şablon olarak). save_note ile kaydet.' },
      { agentId: 'echo', en: 'Write the sales listing for this product (title, description, 13 tags, a price with reasons) and 5 social media posts to launch it.', tr: 'Bu ürün için satış ilanını (başlık, açıklama, 13 etiket, gerekçeli fiyat) ve tanıtım için 5 sosyal medya gönderisi yaz.' },
    ],
  },
  {
    id: 'pod-shop', cat: 'money', icon: '👕',
    title: { en: 'Print-on-demand designs', tr: 'Baskılı ürün tasarımları' },
    desc: { en: 'Trending themes, 8 design concepts with AI image prompts, and listings ready to post.', tr: 'Yükselen temalar, yapay zekâ görsel komutlarıyla 8 tasarım fikri ve yayına hazır ilanlar.' },
    fields: [f('theme', 'Theme or niche', 'Tema ya da niş', { en: 'e.g. cats, hiking, teachers', tr: 'örn. kediler, doğa yürüyüşü, öğretmenler' }, { required: true })],
    steps: [
      { agentId: 'scout', en: 'Research print-on-demand trends for "{theme}" right now: what sells on Etsy, Redbubble and Amazon Merch (styles, phrases, products, prices), with links.', tr: '"{theme}" için şu anki baskılı ürün (print-on-demand) eğilimlerini araştır: Etsy, Redbubble ve Amazon Merch\'te ne satıyor (stiller, sözler, ürünler, fiyatlar), bağlantılarıyla.' },
      { agentId: 'pixel', en: 'Create 8 design concepts from that research: for each the idea, the text on it, colors, style, and a detailed AI image prompt.', tr: 'Bu araştırmadan 8 tasarım fikri çıkar: her biri için fikir, üzerindeki yazı, renkler, stil ve ayrıntılı bir yapay zekâ görsel komutu.' },
      { agentId: 'atlas', en: 'Write a listing for each design (title, description, tags) and suggest which products and prices to start with.', tr: 'Her tasarım için bir ilan yaz (başlık, açıklama, etiketler) ve hangi ürünler ve fiyatlarla başlanacağını öner.' },
    ],
  },
  {
    id: 'freelance-kit', cat: 'money', icon: '🤝',
    title: { en: 'Freelance gig kit', tr: 'Serbest çalışma paketi' },
    desc: { en: 'Where to sell your skill, what to charge, and gig texts, a bio and a proposal template.', tr: 'Becerini nerede satarsın, ne kadar istersin; ilan metinleri, biyografi ve teklif şablonu.' },
    fields: [f('skill', 'Your skill', 'Becerin', { en: 'e.g. logo design, translation', tr: 'örn. logo tasarımı, çeviri' }, { required: true }), f('market', 'Country or market', 'Ülke ya da pazar', { en: 'e.g. Turkey, worldwide', tr: 'örn. Türkiye, tüm dünya' })],
    steps: [
      { agentId: 'hermes', en: 'Find the best platforms to sell "{skill}" as a freelancer{in market}: real example gigs, what they charge, what top sellers do differently. Links included.', tr: '"{skill}" becerisini serbest çalışarak{in market} satmak için en iyi platformları bul: gerçek ilan örnekleri, istedikleri ücretler, en iyi satıcıların farkı. Bağlantılarıyla.' },
      { agentId: 'quill', en: 'Write 3 gig descriptions (basic, standard, premium with prices), a profile bio and a proposal template to send to clients, based on that research.', tr: 'Bu araştırmaya göre 3 ilan metni (fiyatlarıyla temel, standart, premium), bir profil biyografisi ve müşterilere gönderilecek bir teklif şablonu yaz.' },
    ],
  },
  {
    id: 'affiliate-plan', cat: 'money', icon: '🔗',
    title: { en: 'Affiliate content plan', tr: 'Satış ortaklığı içerik planı' },
    desc: { en: 'Programs that pay, one honest review article, and a week of posts to promote it.', tr: 'Ödeme yapan programlar, dürüst bir inceleme yazısı ve onu tanıtacak bir haftalık gönderi.' },
    fields: [f('niche', 'Niche', 'Niş', { en: 'e.g. home office gear', tr: 'örn. ev ofisi ekipmanı' }, { required: true })],
    steps: [
      { agentId: 'scout', en: 'Find affiliate programs for "{niche}" with commission rates, cookie length and how to join (links), and the products people search for most.', tr: '"{niche}" için satış ortaklığı programlarını bul: komisyon oranları, çerez süresi ve nasıl katılınır (bağlantılar); en çok aranan ürünler.' },
      { agentId: 'quill', en: 'Write one complete, honest comparison article of the best products from that research, with an affiliate disclosure and clear recommendations.', tr: 'Bu araştırmadaki en iyi ürünleri karşılaştıran eksiksiz ve dürüst bir yazı yaz; satış ortaklığı açıklaması ve net önerilerle.' },
      { agentId: 'echo', en: 'Write a week of social posts (7) that point to that article, for the platforms that fit the niche.', tr: 'Bu yazıya yönlendiren bir haftalık sosyal medya gönderisi (7 adet) yaz; nişe uygun platformlar için.' },
    ],
  },
  {
    id: 'price-it', cat: 'money', icon: '🏷️',
    title: { en: 'Price my product or service', tr: 'Ürünüme ya da hizmetime fiyat koy' },
    desc: { en: 'Competitor prices, then price tiers with costs, margins and break-even.', tr: 'Rakip fiyatları, ardından maliyet, kâr marjı ve başa baş noktasıyla fiyat seçenekleri.' },
    fields: [f('product', 'What you sell', 'Ne satıyorsun', { en: 'e.g. handmade candles', tr: 'örn. el yapımı mumlar' }, { required: true }), f('costs', 'Your costs (if known)', 'Maliyetlerin (biliyorsan)', { en: 'e.g. 40 TRY per candle', tr: 'örn. mum başına 40 TL' }), f('market', 'Country or market', 'Ülke ya da pazar', { en: 'e.g. Turkey', tr: 'örn. Türkiye' })],
    steps: [
      { agentId: 'atlas', en: 'Find what competitors charge for "{product}"{in market}: at least 8 real examples with prices, what is included and how they position themselves (table, links).', tr: '"{product}" için rakiplerin{in market} ne fiyat istediğini bul: fiyatları, neyi kapsadıkları ve kendilerini nasıl konumlandırdıklarıyla en az 8 gerçek örnek (tablo, bağlantılar).' },
      { agentId: 'ledger', en: 'Suggest 3 price tiers for "{product}" using that research{with costs}: margins, break-even sales per month, and which tier to lead with. Show the calculations.', tr: 'Bu araştırmayı kullanarak "{product}" için 3 fiyat seçeneği öner{with costs}: kâr marjları, aylık başa baş satış sayısı ve hangisiyle başlanacağı. Hesapları göster.' },
    ],
  },
  {
    id: 'side-hustle', cat: 'money', icon: '🧭',
    title: { en: 'Find my best side hustle', tr: 'Bana en uygun ek işi bul' },
    desc: { en: 'Five options that fit your skills, time and budget, then a first-month plan.', tr: 'Becerine, zamanına ve bütçene uyan beş seçenek, ardından ilk ay planı.' },
    fields: [f('skills', 'Your skills and interests', 'Becerilerin ve ilgi alanların', { en: 'e.g. writing, Excel, cooking', tr: 'örn. yazı, Excel, yemek' }, { required: true }), f('hours', 'Hours a week', 'Haftada kaç saat', { en: 'e.g. 8', tr: 'örn. 8' }), f('budget', 'Money you can start with', 'Başlangıç bütçen', { en: 'e.g. 1,000 TRY', tr: 'örn. 1.000 TL' })],
    steps: [
      { agentId: 'sage', en: 'Match 5 realistic online side hustles to these skills: "{skills}"{hours}{budget}. For each: what it is, first steps, realistic earnings in the first 3 months, and risks. Pick the best fit.', tr: 'Bu becerilere uygun 5 gerçekçi çevrimiçi ek iş seç: "{skills}"{hours}{budget}. Her biri için: ne olduğu, ilk adımlar, ilk 3 ayda gerçekçi kazanç ve riskler. En uygununu seç.' },
      { agentId: 'ledger', en: 'Make a first-month plan for the chosen side hustle: week by week tasks, costs, and an income target, as a table.', tr: 'Seçilen ek iş için ilk ay planı yap: hafta hafta görevler, maliyetler ve gelir hedefi, tablo hâlinde.' },
    ],
  },
  // ---------- research ----------
  {
    id: 'deep-research', cat: 'research', icon: '🔬', lab: true,
    title: { en: 'Deep research (Research Lab)', tr: 'Derin araştırma (Araştırma Laboratuvarı)' },
    desc: { en: 'Several agents research one question from different angles at once, then one report with sources.', tr: 'Birkaç ajan bir soruyu aynı anda farklı açılardan araştırır, sonra kaynaklı tek bir rapor.' },
    fields: [], steps: [],
  },
  {
    id: 'market-research', cat: 'research', icon: '📊',
    title: { en: 'Market research report', tr: 'Pazar araştırması raporu' },
    desc: { en: 'Size, growth, players and prices, the latest news, then the opportunities.', tr: 'Büyüklük, büyüme, oyuncular ve fiyatlar, son haberler, sonra fırsatlar.' },
    fields: [f('market', 'Market', 'Pazar', { en: 'e.g. online language courses', tr: 'örn. çevrimiçi dil kursları' }, { required: true }), f('region', 'Region', 'Bölge', { en: 'e.g. Europe', tr: 'örn. Avrupa' })],
    steps: [
      { agentId: 'atlas', en: 'Research the market for "{market}"{in region}: size and growth (with sources), the main players and their prices, customer groups. Tables where useful.', tr: '"{market}" pazarını{in region} araştır: büyüklük ve büyüme (kaynaklarıyla), başlıca oyuncular ve fiyatları, müşteri grupları. Gerekirse tablolarla.' },
      { agentId: 'scout', en: 'Add the latest news and trends for this market (last 6 months, with dates and links): what is changing and why.', tr: 'Bu pazar için en son haberleri ve eğilimleri ekle (son 6 ay, tarih ve bağlantılarla): ne değişiyor ve neden.' },
      { agentId: 'sage', en: 'Turn the research into a short report: the 3 best opportunities, who to target, what to avoid, and next steps.', tr: 'Araştırmayı kısa bir rapora dönüştür: en iyi 3 fırsat, kimi hedeflemeli, nelerden kaçınmalı ve sonraki adımlar.' },
    ],
  },
  {
    id: 'competitors', cat: 'research', icon: '🥊',
    title: { en: 'Competitor analysis', tr: 'Rakip analizi' },
    desc: { en: 'Your top competitors compared, how they market themselves, and 5 moves to beat them.', tr: 'En güçlü rakiplerinin karşılaştırması, nasıl pazarlama yaptıkları ve onları geçmek için 5 hamle.' },
    fields: [f('business', 'Your business', 'İşin', { en: 'e.g. a vegan bakery in Izmir', tr: 'örn. İzmir\'de vegan fırın' }, { required: true }), f('competitors', 'Competitors you know (optional)', 'Bildiğin rakipler (isteğe bağlı)', { en: 'names or websites', tr: 'adlar ya da web siteleri' })],
    steps: [
      { agentId: 'atlas', en: 'Find the top 5 competitors of "{business}"{known competitors} and compare them in a table: offer, prices, strengths, weaknesses, reviews (links).', tr: '"{business}" için en güçlü 5 rakibi bul{known competitors} ve tabloda karşılaştır: teklif, fiyatlar, güçlü ve zayıf yanlar, yorumlar (bağlantılar).' },
      { agentId: 'echo', en: 'Study how these competitors market themselves: channels, messages, offers, what customers praise and complain about.', tr: 'Bu rakiplerin pazarlamasını incele: kanallar, mesajlar, teklifler, müşterilerin övdükleri ve şikâyet ettikleri.' },
      { agentId: 'sage', en: 'From all this, give 5 concrete moves to win customers from these competitors, in order of impact.', tr: 'Bunların hepsinden, bu rakiplerden müşteri kazanmak için etkisine göre sıralı 5 somut hamle öner.' },
    ],
  },
  {
    id: 'buy-compare', cat: 'research', icon: '🛒',
    title: { en: 'Compare before buying', tr: 'Almadan önce karşılaştır' },
    desc: { en: 'The 5 best options side by side, then the best value with the full cost.', tr: 'En iyi 5 seçenek yan yana, sonra toplam maliyetiyle en iyi fiyat/performans.' },
    fields: [f('product', 'What you want to buy', 'Ne almak istiyorsun', { en: 'e.g. a laptop for video editing', tr: 'örn. video düzenleme için dizüstü' }, { required: true }), f('budget', 'Budget', 'Bütçe', { en: 'e.g. 40,000 TRY', tr: 'örn. 40.000 TL' })],
    steps: [
      { agentId: 'atlas', en: 'Compare the 5 best options for "{product}"{within budget}: specs, current prices in shops (links), pros and cons from reviews, in a table.', tr: '"{product}" için en iyi 5 seçeneği karşılaştır{within budget}: özellikler, mağazalardaki güncel fiyatlar (bağlantılar), yorumlardan artı ve eksiler, tablo hâlinde.' },
      { agentId: 'ledger', en: 'Work out the full cost of each option (price, extras, running costs over 3 years) and name the best value. Show the calculation.', tr: 'Her seçeneğin toplam maliyetini hesapla (fiyat, ekler, 3 yıllık işletme maliyeti) ve en iyi fiyat/performansı söyle. Hesabı göster.' },
    ],
  },
  {
    id: 'fact-check', cat: 'research', icon: '✅',
    title: { en: 'Fact-check a claim', tr: 'Bir iddiayı doğrula' },
    desc: { en: 'True, false or unclear, with the evidence and sources.', tr: 'Doğru, yanlış ya da belirsiz; kanıtları ve kaynaklarıyla.' },
    fields: [f('claim', 'The claim', 'İddia', { en: 'paste what you read or heard', tr: 'okuduğunu ya da duyduğunu yapıştır' }, { required: true, long: true })],
    steps: [
      { agentId: 'nova', en: 'Fact-check this claim: "{claim}". Search reliable sources, then say: true, false, partly true or unclear, with the evidence for and against and every source link.', tr: 'Bu iddiayı doğrula: "{claim}". Güvenilir kaynakları ara, sonra şunu söyle: doğru, yanlış, kısmen doğru ya da belirsiz; lehte ve aleyhte kanıtlar ve tüm kaynak bağlantılarıyla.' },
    ],
  },
  {
    id: 'trend-watch', cat: 'research', icon: '📡', schedule: { kind: 'weekly', time: '09:00', day: 1 },
    title: { en: 'Weekly trend watch', tr: 'Haftalık eğilim takibi' },
    desc: { en: 'Every Monday: what changed in your topic this week, and why it matters.', tr: 'Her pazartesi: konunda bu hafta ne değişti ve neden önemli.' },
    fields: [f('topic', 'Topic', 'Konu', { en: 'e.g. electric cars, AI tools', tr: 'örn. elektrikli arabalar, yapay zekâ araçları' }, { required: true })],
    steps: [
      { agentId: 'scout', en: 'Weekly trend watch for "{topic}": the most important news and changes of the past 7 days (with dates and links), what they mean, and what to watch next week.', tr: '"{topic}" için haftalık eğilim takibi: son 7 günün en önemli haberleri ve değişiklikleri (tarih ve bağlantılarla), ne anlama geldikleri ve gelecek hafta neyin izleneceği.' },
    ],
  },
  // ---------- use AI ----------
  {
    id: 'prompt-pack', cat: 'ai', icon: '🧠',
    title: { en: 'Prompt pack for my work', tr: 'İşim için komut paketi' },
    desc: { en: 'What AI can do in your job, then 20 ready-to-use prompts saved to the library.', tr: 'Yapay zekâ işinde neler yapabilir, sonra kitaplığa kaydedilen 20 hazır komut.' },
    fields: [f('job', 'Your job or field', 'İşin ya da alanın', { en: 'e.g. accountant, teacher, shop owner', tr: 'örn. muhasebeci, öğretmen, dükkân sahibi' }, { required: true })],
    steps: [
      { agentId: 'byte', en: 'Find the 10 most useful things AI can do today for a "{job}" (with real examples and tools, links), from saving time to making money.', tr: 'Bugün yapay zekânın bir "{job}" için yapabileceği en yararlı 10 şeyi bul (gerçek örnekler ve araçlarla, bağlantılar); zaman kazanmaktan para kazanmaya.' },
      { agentId: 'quill', en: 'Write 20 ready-to-use prompts for those uses, each with a fill-in template and an example. Save them to the team library with library_write as "Prompts - {job}".', tr: 'Bu kullanımlar için 20 hazır komut yaz; her biri doldurulacak bir şablon ve bir örnekle. Bunları library_write ile ekip kitaplığına "Komutlar - {job}" adıyla kaydet.' },
    ],
  },
  {
    id: 'automate', cat: 'ai', icon: '⚙️',
    title: { en: 'Automate a chore with AI', tr: 'Bir işi yapay zekâyla otomatikleştir' },
    desc: { en: 'A working automation design (Zapier, Make, n8n or a script) and a setup checklist.', tr: 'Çalışan bir otomasyon tasarımı (Zapier, Make, n8n ya da betik) ve kurulum listesi.' },
    fields: [f('chore', 'The chore', 'Yapılacak iş', { en: 'e.g. answering the same customer emails', tr: 'örn. aynı müşteri e-postalarını yanıtlamak' }, { required: true, long: true }), f('tools', 'Tools you use', 'Kullandığın araçlar', { en: 'e.g. Gmail, Google Sheets', tr: 'örn. Gmail, Google E-Tablolar' })],
    steps: [
      { agentId: 'byte', en: 'Design an automation for this chore: "{chore}"{using tools}. Compare the options (Zapier, Make, n8n, a small script, local AI), pick one, and write it step by step; include the script or the AI prompts if needed. Save it with save_note.', tr: 'Bu iş için bir otomasyon tasarla: "{chore}"{using tools}. Seçenekleri karşılaştır (Zapier, Make, n8n, küçük bir betik, yerel yapay zekâ), birini seç ve adım adım yaz; gerekiyorsa betiği ya da yapay zekâ komutlarını ekle. save_note ile kaydet.' },
      { agentId: 'hermes', en: 'Turn that design into a setup checklist a beginner can follow, with what to test and what can go wrong.', tr: 'Bu tasarımı yeni başlayanın izleyebileceği bir kurulum listesine çevir; neyin test edileceği ve neyin ters gidebileceğiyle.' },
    ],
  },
  {
    id: 'ai-tools', cat: 'ai', icon: '🧰',
    title: { en: 'The best AI tools for me', tr: 'Bana en uygun yapay zekâ araçları' },
    desc: { en: 'The latest tools for your need, free and paid, and how to combine them.', tr: 'İhtiyacın için en yeni araçlar, ücretsiz ve ücretli, ve nasıl birlikte kullanılacakları.' },
    fields: [f('need', 'What you need AI for', 'Yapay zekâyı ne için istiyorsun', { en: 'e.g. making videos, studying, bookkeeping', tr: 'örn. video yapmak, ders çalışmak, defter tutmak' }, { required: true })],
    steps: [
      { agentId: 'scout', en: 'Find the best current AI tools for "{need}" (released or updated recently), free and paid, with prices, strengths and links.', tr: '"{need}" için şu anki en iyi yapay zekâ araçlarını bul (yeni çıkmış ya da güncellenmiş), ücretsiz ve ücretli; fiyatları, güçlü yanları ve bağlantılarıyla.' },
      { agentId: 'byte', en: 'Pick the best combination of those tools and write how to use them together, including what can run for free on this PC with local AI.', tr: 'Bu araçların en iyi birleşimini seç ve birlikte nasıl kullanılacaklarını yaz; bu bilgisayarda yerel yapay zekâyla ücretsiz neyin çalışabileceği dahil.' },
    ],
  },
  {
    id: 'custom-assistant', cat: 'ai', icon: '🤖',
    title: { en: 'Design my own AI assistant', tr: 'Kendi yapay zekâ asistanımı tasarla' },
    desc: { en: 'Its instructions, knowledge and example chats, and how to run it on your PC.', tr: 'Talimatları, bilgisi ve örnek sohbetleri, ve bilgisayarında nasıl çalıştırılacağı.' },
    fields: [f('purpose', 'What it should do', 'Ne yapmalı', { en: 'e.g. answer customer questions about my shop', tr: 'örn. dükkânım hakkındaki müşteri sorularını yanıtlamak' }, { required: true, long: true })],
    steps: [
      { agentId: 'quill', en: 'Design an AI assistant that will: "{purpose}". Write its full system instructions, the knowledge it needs (as a list to fill in), its tone, and 5 example conversations.', tr: 'Şunu yapacak bir yapay zekâ asistanı tasarla: "{purpose}". Tüm sistem talimatlarını, ihtiyaç duyduğu bilgileri (doldurulacak bir liste olarak), üslubunu ve 5 örnek sohbet yaz.' },
      { agentId: 'byte', en: 'Explain step by step how to run this assistant for free on this PC with local AI (Ollama or LM Studio): which model, settings, and how to give it the knowledge.', tr: 'Bu asistanın bu bilgisayarda yerel yapay zekâyla (Ollama ya da LM Studio) ücretsiz nasıl çalıştırılacağını adım adım anlat: hangi model, ayarlar ve bilgiyi ona nasıl vereceğin.' },
    ],
  },
  {
    id: 'local-ai-setup', cat: 'ai', icon: '🖥️',
    title: { en: 'Get more from local AI', tr: 'Yerel yapay zekâdan daha fazlasını al' },
    desc: { en: 'The best models and settings for your PC and the jobs you do.', tr: 'Bilgisayarın ve yaptığın işler için en iyi modeller ve ayarlar.' },
    fields: [f('pc', 'Your PC', 'Bilgisayarın', { en: 'e.g. 16 GB RAM, RTX 3060', tr: 'örn. 16 GB RAM, RTX 3060' }, { required: true }), f('jobs', 'What you use the agents for', 'Ajanları ne için kullanıyorsun', { en: 'e.g. writing, research, coding', tr: 'örn. yazı, araştırma, kod' })],
    steps: [
      { agentId: 'byte', en: 'Recommend the best local AI models (Ollama) for a PC with "{pc}"{for jobs}: which to install, expected speed, context size and settings, and how to split the work between them. Search for current benchmarks.', tr: '"{pc}" özellikli bir bilgisayar için en iyi yerel yapay zekâ modellerini (Ollama) öner{for jobs}: hangilerini kurmalı, beklenen hız, bağlam boyutu ve ayarlar, işin modeller arasında nasıl bölüneceği. Güncel karşılaştırmaları ara.' },
    ],
  },
  // ---------- learn ----------
  {
    id: 'learn-skill', cat: 'learning', icon: '🎓',
    title: { en: 'Learn a skill in 30 days', tr: '30 günde bir beceri öğren' },
    desc: { en: 'A 30-day plan, the first week of lessons in full, and the best free resources.', tr: '30 günlük plan, ilk haftanın dersleri eksiksiz ve en iyi ücretsiz kaynaklar.' },
    fields: [f('skill', 'Skill', 'Beceri', { en: 'e.g. Excel, guitar, Python', tr: 'örn. Excel, gitar, Python' }, { required: true }), f('level', 'Your level now', 'Şu anki seviyen', { en: 'e.g. complete beginner', tr: 'örn. tamamen yeni başlayan' }), f('minutes', 'Minutes a day', 'Günde kaç dakika', { en: 'e.g. 30', tr: 'örn. 30' })],
    steps: [
      { agentId: 'sage', en: 'Make a 30-day plan to learn "{skill}"{from level}{minutes}: a goal for each week and a task for each day, building up to a small final project.', tr: '"{skill}" öğrenmek için 30 günlük plan yap{from level}{minutes}: her hafta için bir hedef ve her gün için bir görev, küçük bir bitirme projesine doğru.' },
      { agentId: 'quill', en: 'Write the lessons of week 1 of that plan in full, with clear explanations, examples and exercises (answers at the end).', tr: 'Bu planın 1. haftasının derslerini eksiksiz yaz; açık anlatımlar, örnekler ve alıştırmalarla (cevaplar sonda).' },
      { agentId: 'nova', en: 'Find the best free resources for this plan (courses, videos, books, communities) with links, matched to the weeks.', tr: 'Bu plan için en iyi ücretsiz kaynakları bul (kurslar, videolar, kitaplar, topluluklar), bağlantılarıyla ve haftalara göre.' },
    ],
  },
  {
    id: 'explain', cat: 'learning', icon: '💡',
    title: { en: 'Explain it simply', tr: 'Basitçe anlat' },
    desc: { en: 'A clear explanation with analogies and examples, and a short quiz.', tr: 'Benzetmeler ve örneklerle açık bir anlatım, ve kısa bir test.' },
    fields: [f('topic', 'Topic', 'Konu', { en: 'e.g. how inflation works', tr: 'örn. enflasyon nasıl işler' }, { required: true }), f('level', 'For whom', 'Kimin için', { en: 'e.g. a 12-year-old, a beginner', tr: 'örn. 12 yaşında biri, yeni başlayan' })],
    steps: [
      { agentId: 'quill', en: 'Explain "{topic}"{for level} simply: an everyday analogy, the key ideas step by step, real examples, common mistakes, and a 5-question quiz with answers.', tr: '"{topic}" konusunu{for level} basitçe anlat: günlük hayattan bir benzetme, temel fikirler adım adım, gerçek örnekler, sık yapılan hatalar ve cevaplı 5 soruluk bir test.' },
    ],
  },
  {
    id: 'study-plan', cat: 'learning', icon: '📅',
    title: { en: 'Exam study plan', tr: 'Sınav çalışma planı' },
    desc: { en: 'A schedule up to the exam date, summary notes and practice questions.', tr: 'Sınav tarihine kadar bir program, özet notlar ve alıştırma soruları.' },
    fields: [f('exam', 'Exam and subjects', 'Sınav ve konular', { en: 'e.g. YKS maths, IELTS', tr: 'örn. YKS matematik, IELTS' }, { required: true }), f('date', 'Exam date', 'Sınav tarihi', { en: 'e.g. 15 June', tr: 'örn. 15 Haziran' })],
    steps: [
      { agentId: 'sage', en: 'Make a study schedule for "{exam}"{until date}: topics by week, revision and mock exams, with daily study times.', tr: '"{exam}" için çalışma programı yap{until date}: haftalara göre konular, tekrarlar ve deneme sınavları, günlük çalışma süreleriyle.' },
      { agentId: 'quill', en: 'Write summary notes and 15 practice questions (with worked answers) for the first topics of that schedule.', tr: 'Bu programın ilk konuları için özet notlar ve 15 alıştırma sorusu (çözümlü cevaplarıyla) yaz.' },
    ],
  },
  {
    id: 'language', cat: 'learning', icon: '🗣️',
    title: { en: 'Language practice pack', tr: 'Dil alıştırma paketi' },
    desc: { en: 'Words, dialogues and exercises on a topic you choose.', tr: 'Seçtiğin bir konuda kelimeler, diyaloglar ve alıştırmalar.' },
    fields: [f('language', 'Language', 'Dil', { en: 'e.g. German', tr: 'örn. Almanca' }, { required: true }), f('level', 'Level', 'Seviye', { en: 'e.g. A2', tr: 'örn. A2' }), f('topic', 'Topic', 'Konu', { en: 'e.g. at the doctor, job interview', tr: 'örn. doktorda, iş görüşmesi' })],
    steps: [
      { agentId: 'quill', en: 'Make a {language} practice pack{at level}{about topic}: 30 useful words and phrases with translations, 2 dialogues, grammar tips, and 10 exercises with answers.', tr: '{language} alıştırma paketi hazırla{at level}{about topic}: çevirileriyle 30 yararlı kelime ve kalıp, 2 diyalog, dil bilgisi ipuçları ve cevaplı 10 alıştırma.' },
    ],
  },
  // ---------- create content ----------
  {
    id: 'blog-post', cat: 'content', icon: '📝',
    title: { en: 'Blog post, idea to publish', tr: 'Fikirden yayına blog yazısı' },
    desc: { en: 'Keywords and what ranks, the full SEO article, then the social posts.', tr: 'Anahtar kelimeler ve öne çıkanlar, tam SEO yazısı, sonra sosyal medya gönderileri.' },
    fields: [f('topic', 'Topic', 'Konu', { en: 'e.g. how to start a vegetable garden', tr: 'örn. sebze bahçesine nasıl başlanır' }, { required: true }), f('audience', 'Readers', 'Okuyucular', { en: 'e.g. beginners in apartments', tr: 'örn. apartmanda yaşayan yeni başlayanlar' })],
    steps: [
      { agentId: 'scout', en: 'Research "{topic}" for a blog post{for audience}: the keywords people search, the top-ranking articles and what they miss (links).', tr: 'Bir blog yazısı için "{topic}" konusunu araştır{for audience}: insanların aradığı anahtar kelimeler, üst sıralardaki yazılar ve eksikleri (bağlantılar).' },
      { agentId: 'quill', en: 'Write the complete SEO blog post from that research: title, meta description, headings, 1,200–1,800 words, and an FAQ.', tr: 'Bu araştırmadan eksiksiz SEO blog yazısını yaz: başlık, meta açıklama, ara başlıklar, 1.200–1.800 kelime ve bir SSS.' },
      { agentId: 'echo', en: 'Write the posts to promote that article: 3 for X, 2 for LinkedIn, 2 for Instagram and a newsletter blurb.', tr: 'Bu yazıyı tanıtacak gönderileri yaz: X için 3, LinkedIn için 2, Instagram için 2 ve bir bülten tanıtım metni.' },
    ],
  },
  {
    id: 'youtube', cat: 'content', icon: '🎬',
    title: { en: 'YouTube video', tr: 'YouTube videosu' },
    desc: { en: 'What works for the topic, the full script, then titles and thumbnail ideas.', tr: 'Konuda neyin işe yaradığı, tam metin, sonra başlıklar ve kapak görseli fikirleri.' },
    fields: [f('topic', 'Video topic', 'Video konusu', { en: 'e.g. budget travel in Japan', tr: 'örn. Japonya\'da ucuz seyahat' }, { required: true }), f('length', 'Length', 'Uzunluk', { en: 'e.g. 8 minutes', tr: 'örn. 8 dakika' })],
    steps: [
      { agentId: 'scout', en: 'Study the top YouTube videos about "{topic}": their titles, hooks, length and what viewers ask for in the comments (links).', tr: '"{topic}" hakkındaki en iyi YouTube videolarını incele: başlıkları, girişleri, süreleri ve izleyicilerin yorumlarda istedikleri (bağlantılar).' },
      { agentId: 'quill', en: 'Write the full video script{length}: a strong hook, chapters, what to show on screen, and a call to action.', tr: 'Videonun tam metnini yaz{length}: güçlü bir giriş, bölümler, ekranda ne gösterileceği ve bir harekete geçirme çağrısı.' },
      { agentId: 'pixel', en: 'Suggest 5 titles and 3 thumbnail designs for that video (layout, text, colors, an AI image prompt for each).', tr: 'Bu video için 5 başlık ve 3 kapak görseli tasarımı öner (yerleşim, yazı, renkler, her biri için bir yapay zekâ görsel komutu).' },
    ],
  },
  {
    id: 'newsletter', cat: 'content', icon: '📨',
    title: { en: 'Newsletter issue', tr: 'Bülten sayısı' },
    desc: { en: "This week's news in your topic, written up as an issue ready to send.", tr: 'Konundaki bu haftanın haberleri, gönderilmeye hazır bir sayı olarak.' },
    fields: [f('topic', 'Newsletter topic', 'Bülten konusu', { en: 'e.g. small business tips', tr: 'örn. küçük işletme ipuçları' }, { required: true }), f('audience', 'Readers', 'Okuyucular', { en: 'e.g. shop owners', tr: 'örn. dükkân sahipleri' })],
    steps: [
      { agentId: 'scout', en: "Collect this week's 5–7 most useful news items and resources about \"{topic}\"{for audience}, with links.", tr: '"{topic}" hakkında bu haftanın en yararlı 5–7 haberini ve kaynağını topla{for audience}, bağlantılarıyla.' },
      { agentId: 'quill', en: 'Write the newsletter issue: a subject line (3 options), a short intro, each item with why it matters, and a sign-off.', tr: 'Bülten sayısını yaz: konu satırı (3 seçenek), kısa bir giriş, her haber için neden önemli olduğu ve bir kapanış.' },
    ],
  },
  {
    id: 'social-week', cat: 'content', icon: '📣',
    title: { en: 'A week of social posts', tr: 'Bir haftalık sosyal medya' },
    desc: { en: 'Seven posts with captions, hashtags and times, plus visual ideas.', tr: 'Açıklama, etiket ve saatleriyle yedi gönderi, artı görsel fikirleri.' },
    fields: [f('brand', 'Brand or account', 'Marka ya da hesap', { en: 'e.g. my handmade jewelry shop', tr: 'örn. el yapımı takı dükkânım' }, { required: true }), f('platform', 'Platform', 'Platform', { en: 'e.g. Instagram', tr: 'örn. Instagram' })],
    steps: [
      { agentId: 'echo', en: 'Plan and write a week of posts for "{brand}"{on platform}: 7 posts with captions, hashtags and the best time to post, mixing sales, tips and stories.', tr: '"{brand}" için bir haftalık gönderi planla ve yaz{on platform}: açıklama, etiket ve en iyi paylaşım saatiyle 7 gönderi; satış, ipucu ve hikâye karışık.' },
      { agentId: 'pixel', en: 'For each of those 7 posts, describe the visual and write an AI image prompt.', tr: 'Bu 7 gönderinin her biri için görseli tarif et ve bir yapay zekâ görsel komutu yaz.' },
    ],
  },
  {
    id: 'ebook', cat: 'content', icon: '📘',
    title: { en: 'Write an e-book', tr: 'E-kitap yaz' },
    desc: { en: 'An outline, the complete book saved as a file, then launch posts.', tr: 'Bir taslak, dosya olarak kaydedilen eksiksiz kitap, sonra tanıtım gönderileri.' },
    fields: [f('topic', 'Book topic', 'Kitap konusu', { en: 'e.g. meal prep for busy parents', tr: 'örn. yoğun ebeveynler için yemek hazırlığı' }, { required: true }), f('audience', 'Readers', 'Okuyucular', { en: 'e.g. beginners', tr: 'örn. yeni başlayanlar' })],
    steps: [
      { agentId: 'sage', en: 'Plan an e-book about "{topic}"{for audience}: title options, the promise to the reader, and a chapter-by-chapter outline with key points.', tr: '"{topic}" hakkında bir e-kitap planla{for audience}: başlık seçenekleri, okura verilen söz ve ana noktalarıyla bölüm bölüm taslak.' },
      { agentId: 'nova', en: 'Write the complete e-book from that outline (all chapters, practical and clear) and save it with save_note.', tr: 'Bu taslaktan e-kitabın tamamını yaz (tüm bölümler, pratik ve açık) ve save_note ile kaydet.' },
      { agentId: 'echo', en: 'Write the sales page text and 5 launch posts for that e-book.', tr: 'Bu e-kitap için satış sayfası metnini ve 5 tanıtım gönderisini yaz.' },
    ],
  },
  // ---------- career & business ----------
  {
    id: 'business-plan', cat: 'career', icon: '🗺️',
    title: { en: 'Business plan', tr: 'İş planı' },
    desc: { en: 'Market and competitors, the numbers for 12 months, then the full plan.', tr: 'Pazar ve rakipler, 12 aylık rakamlar, sonra planın tamamı.' },
    fields: [f('idea', 'Business idea', 'İş fikri', { en: 'e.g. a mobile car wash', tr: 'örn. mobil oto yıkama' }, { required: true }), f('budget', 'Starting budget', 'Başlangıç bütçesi', { en: 'e.g. 100,000 TRY', tr: 'örn. 100.000 TL' }), f('city', 'Where', 'Nerede', { en: 'e.g. Ankara', tr: 'örn. Ankara' })],
    steps: [
      { agentId: 'atlas', en: 'Research the market for "{idea}"{in city}: demand, customers, competitors and their prices (links).', tr: '"{idea}" için pazarı araştır{in city}: talep, müşteriler, rakipler ve fiyatları (bağlantılar).' },
      { agentId: 'ledger', en: 'Work out the numbers{with budget}: start-up costs, monthly costs, prices, sales needed to break even, and a 12-month forecast table.', tr: 'Rakamları çıkar{with budget}: kuruluş maliyetleri, aylık giderler, fiyatlar, başa baş için gereken satış ve 12 aylık tahmin tablosu.' },
      { agentId: 'sage', en: 'Write the business plan from all that: the business model, target customers, marketing, a launch plan for the first 90 days, and risks.', tr: 'Bunların hepsinden iş planını yaz: iş modeli, hedef müşteriler, pazarlama, ilk 90 günün başlangıç planı ve riskler.' },
    ],
  },
  {
    id: 'cv', cat: 'career', icon: '📄',
    title: { en: 'CV and cover letter', tr: 'Özgeçmiş ve ön yazı' },
    desc: { en: 'What employers want for the role, then your CV, cover letter and LinkedIn summary.', tr: 'İşverenlerin o pozisyonda ne istediği, sonra özgeçmişin, ön yazın ve LinkedIn özetin.' },
    fields: [f('role', 'The job you want', 'İstediğin iş', { en: 'e.g. junior data analyst', tr: 'örn. kıdemsiz veri analisti' }, { required: true }), f('experience', 'Your experience and education', 'Deneyimin ve eğitimin', { en: 'a few lines is enough', tr: 'birkaç satır yeter' }, { long: true })],
    steps: [
      { agentId: 'hermes', en: 'Find what employers ask for in "{role}" job ads now: skills, keywords, tools and typical requirements (real ad examples with links).', tr: 'İşverenlerin şu an "{role}" ilanlarında ne istediğini bul: beceriler, anahtar kelimeler, araçlar ve tipik şartlar (bağlantılarıyla gerçek ilan örnekleri).' },
      { agentId: 'quill', en: 'Write a CV, a cover letter and a LinkedIn summary for "{role}" using those keywords{from experience}. Mark what the user should fill in.', tr: 'Bu anahtar kelimeleri kullanarak "{role}" için bir özgeçmiş, bir ön yazı ve bir LinkedIn özeti yaz{from experience}. Kullanıcının doldurması gereken yerleri işaretle.' },
    ],
  },
  {
    id: 'job-hunt', cat: 'career', icon: '🔎',
    title: { en: 'Job search plan', tr: 'İş arama planı' },
    desc: { en: 'Where these jobs are posted and who is hiring, then a weekly plan and messages.', tr: 'Bu işlerin nerede ilan edildiği ve kimlerin işe aldığı, sonra haftalık plan ve mesajlar.' },
    fields: [f('role', 'Job', 'İş', { en: 'e.g. graphic designer', tr: 'örn. grafik tasarımcı' }, { required: true }), f('city', 'City or remote', 'Şehir ya da uzaktan', { en: 'e.g. Istanbul, remote', tr: 'örn. İstanbul, uzaktan' })],
    steps: [
      { agentId: 'scout', en: 'Find where "{role}" jobs{in city} are posted now and which companies are hiring (links), with typical salaries.', tr: '"{role}" işlerinin{in city} şu an nerede ilan edildiğini ve hangi şirketlerin işe aldığını bul (bağlantılar), tipik maaşlarla.' },
      { agentId: 'hermes', en: 'Make a 4-week job search plan from that: daily actions, 3 outreach message templates, and an interview preparation list.', tr: 'Bundan 4 haftalık bir iş arama planı yap: günlük adımlar, 3 iletişim mesajı şablonu ve bir mülakat hazırlık listesi.' },
    ],
  },
  {
    id: 'pitch', cat: 'career', icon: '🎤',
    title: { en: 'Pitch deck outline', tr: 'Sunum (pitch deck) taslağı' },
    desc: { en: 'A 10-slide investor deck with the content of each slide and the numbers.', tr: 'Her slaytın içeriği ve rakamlarıyla 10 slaytlık yatırımcı sunumu.' },
    fields: [f('idea', 'Your startup or project', 'Girişimin ya da projen', { en: 'what it does, for whom', tr: 'ne yapıyor, kimin için' }, { required: true, long: true })],
    steps: [
      { agentId: 'sage', en: 'Write a 10-slide pitch deck for: "{idea}". For each slide: title, the key message, what goes on it, and speaker notes.', tr: 'Şunun için 10 slaytlık bir sunum yaz: "{idea}". Her slayt için: başlık, ana mesaj, üzerinde ne olacağı ve konuşmacı notları.' },
      { agentId: 'ledger', en: 'Make the numbers for that deck: market size estimate, revenue model, a 3-year forecast and how much money to raise and for what.', tr: 'Bu sunumun rakamlarını çıkar: pazar büyüklüğü tahmini, gelir modeli, 3 yıllık tahmin ve ne kadar yatırım isteneceği ve ne için.' },
    ],
  },
  {
    id: 'client-emails', cat: 'career', icon: '✉️',
    title: { en: 'Client email templates', tr: 'Müşteri e-posta şablonları' },
    desc: { en: 'Ten ready emails: outreach, follow-ups, quotes, reminders and thank-yous.', tr: 'On hazır e-posta: tanışma, takip, teklif, hatırlatma ve teşekkür.' },
    fields: [f('business', 'Your business', 'İşin', { en: 'e.g. wedding photography', tr: 'örn. düğün fotoğrafçılığı' }, { required: true })],
    steps: [
      { agentId: 'hermes', en: 'Write 10 email templates for "{business}": first contact, follow-up, quote, booking confirmation, payment reminder, late payment, thank-you, review request, re-engaging an old client, and saying no politely. Save them with save_note.', tr: '"{business}" için 10 e-posta şablonu yaz: ilk iletişim, takip, fiyat teklifi, rezervasyon onayı, ödeme hatırlatma, geciken ödeme, teşekkür, yorum isteği, eski bir müşteriyi geri kazanma ve kibarca hayır deme. save_note ile kaydet.' },
    ],
  },
  // ---------- everyday life ----------
  {
    id: 'trip', cat: 'life', icon: '✈️',
    title: { en: 'Plan a trip', tr: 'Bir gezi planla' },
    desc: { en: 'A day-by-day plan with costs, then the budget.', tr: 'Maliyetleriyle gün gün plan, sonra bütçe.' },
    fields: [f('destination', 'Where', 'Nereye', { en: 'e.g. Rome', tr: 'örn. Roma' }, { required: true }), f('days', 'How many days', 'Kaç gün', { en: 'e.g. 4', tr: 'örn. 4' }), f('budget', 'Budget', 'Bütçe', { en: 'e.g. 30,000 TRY for two', tr: 'örn. iki kişi için 30.000 TL' })],
    steps: [
      { agentId: 'hermes', en: 'Plan a trip to {destination}{for days}{with budget}: day-by-day plan, where to stay, how to get around, food tips, and booking links, with prices.', tr: '{destination} gezisi planla{for days}{with budget}: gün gün plan, nerede kalınacağı, ulaşım, yemek önerileri ve rezervasyon bağlantıları, fiyatlarıyla.' },
      { agentId: 'ledger', en: 'Make the budget table for that trip (travel, stay, food, tickets, extras) with a total and ways to save.', tr: 'Bu gezi için bütçe tablosu yap (yol, konaklama, yemek, biletler, ekstralar), toplamı ve tasarruf yollarıyla.' },
    ],
  },
  {
    id: 'meal-plan', cat: 'life', icon: '🥗',
    title: { en: 'Weekly meal plan', tr: 'Haftalık yemek planı' },
    desc: { en: 'Seven days of meals, simple recipes and one shopping list.', tr: 'Yedi günlük yemek, basit tarifler ve tek bir alışveriş listesi.' },
    fields: [f('diet', 'Diet and taste', 'Beslenme ve damak tadı', { en: 'e.g. vegetarian, no spicy food', tr: 'örn. vejetaryen, acısız' }), f('people', 'For how many', 'Kaç kişilik', { en: 'e.g. 3', tr: 'örn. 3' }), f('budget', 'Weekly budget', 'Haftalık bütçe', { en: 'e.g. 2,000 TRY', tr: 'örn. 2.000 TL' })],
    steps: [
      { agentId: 'hermes', en: 'Make a 7-day meal plan{diet}{for people}{with budget}: breakfast, lunch and dinner, simple recipes for the main dishes, prep tips, and one shopping list grouped by aisle.', tr: '7 günlük yemek planı yap{diet}{for people}{with budget}: kahvaltı, öğle ve akşam yemeği, ana yemekler için basit tarifler, hazırlık ipuçları ve reyonlara göre gruplanmış tek bir alışveriş listesi.' },
    ],
  },
  {
    id: 'budget', cat: 'life', icon: '💳',
    title: { en: 'Monthly budget', tr: 'Aylık bütçe' },
    desc: { en: 'A budget by category, a savings plan and where to cut.', tr: 'Kategorilere göre bütçe, birikim planı ve nereden kısılabileceği.' },
    fields: [f('income', 'Monthly income', 'Aylık gelir', { en: 'e.g. 45,000 TRY', tr: 'örn. 45.000 TL' }, { required: true }), f('costs', 'Main costs', 'Ana giderler', { en: 'e.g. rent 15,000, car 4,000', tr: 'örn. kira 15.000, araba 4.000' }, { long: true }), f('goal', 'Saving goal', 'Birikim hedefi', { en: 'e.g. 50,000 TRY by summer', tr: 'örn. yaza kadar 50.000 TL' })],
    steps: [
      { agentId: 'ledger', en: 'Make a monthly budget for an income of {income}{with costs}{goal}: categories with amounts, a savings plan, 10 ways to cut costs, and a simple tracking table.', tr: '{income} gelir için aylık bütçe yap{with costs}{goal}: tutarlarıyla kategoriler, birikim planı, giderleri azaltmanın 10 yolu ve basit bir takip tablosu.' },
    ],
  },
  {
    id: 'gift', cat: 'life', icon: '🎁',
    title: { en: 'Gift ideas', tr: 'Hediye fikirleri' },
    desc: { en: 'Ten thoughtful ideas with prices and where to buy them.', tr: 'Fiyatları ve nereden alınacağıyla on özenli fikir.' },
    fields: [f('person', 'For whom', 'Kimin için', { en: 'e.g. my dad, 60, loves fishing', tr: 'örn. babam, 60 yaşında, balık tutmayı seviyor' }, { required: true }), f('budget', 'Budget', 'Bütçe', { en: 'e.g. up to 1,500 TRY', tr: 'örn. en fazla 1.500 TL' })],
    steps: [
      { agentId: 'atlas', en: 'Suggest 10 thoughtful gift ideas for {person}{within budget}, from practical to special: why each fits, the price, and where to buy it (links).', tr: '{person} için 10 özenli hediye fikri öner{within budget}; pratikten özele: her birinin neden uygun olduğu, fiyatı ve nereden alınacağı (bağlantılar).' },
    ],
  },
];

// Optional answers inside a step: "{in market}" becomes " in Turkey" when
// "market" was filled in and nothing when it wasn't; "{hours}" has its own
// words; some fields read better with their own phrase in any position.
const JOINS = { for: ' for ', in: ' in ', with: ' with ', within: ' within ', using: ' using ', from: ' from ', until: ' until ', at: ' at ', about: ' about ', on: ' on ' };
const KEYED = {
  en: { costs: (v) => ` (my costs: ${v})`, experience: (v) => ` (my background: ${v})`, days: (v) => ` for ${v} days`, competitors: (v) => ` (including ${v})` },
  tr: { costs: (v) => ` (maliyetlerim: ${v})`, experience: (v) => ` (geçmişim: ${v})`, days: (v) => `, ${v} gün`, competitors: (v) => ` (bilinenler: ${v})` },
};
const BARE = {
  en: { hours: (v) => `, about ${v} hours a week`, budget: (v) => `, starting with ${v}`, minutes: (v) => `, ${v} minutes a day`, length: (v) => ` (${v})`, diet: (v) => ` (${v})`, goal: (v) => `, aiming for ${v}` },
  tr: { hours: (v) => `, haftada yaklaşık ${v} saat`, budget: (v) => `, ${v} başlangıç bütçesiyle`, minutes: (v) => `, günde ${v} dakika`, length: (v) => ` (${v})`, diet: (v) => ` (${v})`, goal: (v) => `, hedef: ${v}` },
};

export const missionById = (id) => MISSIONS.find((m) => m.id === id) || null;

// The steps of a mission with the user's answers filled in, in a language.
// values: { field: text }. Returns [{ agentId, prompt }] or { error, field }.
export function missionSteps(mission, values = {}, lang = 'en') {
  const L = lang === 'tr' ? 'tr' : 'en';
  const fields = mission.fields || [];
  const clean = Object.fromEntries(fields.map((fl) => [fl.id, String(values?.[fl.id] ?? '').replace(/\s+/g, ' ').trim().slice(0, fl.long ? 1500 : 200)]));
  const missing = fields.find((fl) => fl.required && !clean[fl.id]);
  if (missing) return { error: 'mission.missing', field: missing.id };
  const fill = (text) =>
    text
      .replace(/\{(\w+) (\w+)\}/g, (_, join, key) => {
        const v = clean[key];
        if (!v) return '';
        if (KEYED[L][key]) return KEYED[L][key](v);
        return L === 'tr' ? ` (${v})` : `${JOINS[join] || ' '}${v}`;
      })
      .replace(/\{(\w+)\}/g, (_, key) => {
        const v = clean[key] || '';
        const field = fields.find((fl) => fl.id === key);
        if (field && !field.required && BARE[L][key]) return v ? BARE[L][key](v) : '';
        return v;
      });
  return mission.steps.map((st) => ({ agentId: st.agentId, prompt: fill(st[L] || st.en) }));
}
