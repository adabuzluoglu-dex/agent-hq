// The Money engine: each agent works one online-income sector on a schedule
// and prepares finished work for the user (products, listings, articles,
// posts, proposals, a daily to-do list). One click starts every job; the
// user publishes, sells and gets paid. Shared by the server, the web version
// and the interface.
//
// Schedules are in local time (see server/schedule.js); day: 0 = Sunday.
// startNow: the first run starts right away instead of at the next time.

export const SECTORS = {
  scout: {
    name: 'Opportunity radar',
    jobs: [{
      id: 'scout-radar',
      schedule: { kind: 'daily', time: '07:30' },
      startNow: true,
      prompt: {
        en: "Opportunity radar: find today's 5 best ways for me to earn money online: topics, products and searches that are rising, new platforms and programs, contests and paid gigs. For each: why now, what it can realistically earn, what it takes, and which teammate should act on it.",
        tr: 'Fırsat radarı: bugün internetten para kazanmam için en iyi 5 yolu bul: yükselen konular, ürünler ve aramalar, yeni platformlar ve programlar, yarışmalar ve ücretli işler. Her biri için: neden şimdi, gerçekçi olarak ne kazandırabilir, ne gerektirir ve hangi ekip arkadaşı üzerinde çalışmalı.',
      },
    }],
  },
  nova: {
    name: 'Digital products',
    jobs: [{
      id: 'nova-product',
      schedule: { kind: 'weekly', day: 2, time: '09:30' },
      startNow: true,
      prompt: {
        en: "Digital product of the week: pick one digital product people are buying right now (an e-book, guide, checklist, planner or template pack) and write it completely, ready to sell on Gumroad, Etsy or Payhip: the title, the full content, a price with reasons, the listing description and 10 search keywords.",
        tr: 'Haftanın dijital ürünü: insanların şu an satın aldığı bir dijital ürün seç (e-kitap, rehber, kontrol listesi, planlayıcı ya da şablon paketi) ve Gumroad, Etsy veya Payhip\'te satılmaya hazır şekilde eksiksiz yaz: başlık, tüm içerik, gerekçeli bir fiyat, ilan açıklaması ve 10 arama kelimesi.',
      },
    }],
  },
  atlas: {
    name: 'E-commerce',
    jobs: [{
      id: 'atlas-ecommerce',
      schedule: { kind: 'weekly', day: 3, time: '09:30' },
      startNow: true,
      prompt: {
        en: 'E-commerce opportunities: find 5 products I could sell online this month (print-on-demand, Etsy, Amazon or my own Shopify store) with real competitor prices, demand signals, costs and margins. For the best one, write the complete listing: title, description, bullet points, tags and price.',
        tr: 'E-ticaret fırsatları: bu ay internette satabileceğim 5 ürün bul (baskı-talep, Etsy, Amazon ya da kendi Shopify mağazam); gerçek rakip fiyatları, talep işaretleri, maliyetler ve kâr marjlarıyla. En iyisi için eksiksiz ilanı yaz: başlık, açıklama, madde işaretleri, etiketler ve fiyat.',
      },
    }],
  },
  quill: {
    name: 'Content and blogging',
    jobs: [{
      id: 'quill-article',
      schedule: { kind: 'weekdays', time: '11:00' },
      startNow: true,
      prompt: {
        en: "Today's article: write one complete, original, search-optimized article (1,200 to 1,800 words) for my blog, Medium or Substack on a topic people are searching for in my niche, with natural places for relevant affiliate products (marked as affiliate). Add the title, the meta description and 5 keywords.",
        tr: 'Bugünün yazısı: nişimde insanların aradığı bir konuda blogum, Medium ya da Substack için eksiksiz, özgün ve arama motoru uyumlu bir yazı yaz (1.200-1.800 kelime); ilgili ortaklık (affiliate) ürünleri için doğal yerler bırak ve bunları ortaklık bağlantısı olarak işaretle. Başlık, meta açıklama ve 5 anahtar kelime ekle.',
      },
    }],
  },
  echo: {
    name: 'Social media and affiliate marketing',
    jobs: [{
      id: 'echo-social',
      schedule: { kind: 'daily', time: '10:00' },
      startNow: true,
      prompt: {
        en: "Today's social media: write ready-to-post content that promotes what the team made (products, articles, offers): 3 posts with captions and hashtags, 1 short-video script (hook, scenes, caption) for TikTok, Reels or Shorts, and the best times to post. If my publishing automation or one of my apps can publish or schedule posts, use it.",
        tr: 'Bugünün sosyal medyası: ekibin hazırladıklarını (ürünler, yazılar, teklifler) tanıtan, paylaşılmaya hazır içerik yaz: açıklama ve etiketleriyle 3 gönderi, TikTok, Reels ya da Shorts için 1 kısa video senaryosu (kanca, sahneler, açıklama) ve en iyi paylaşım saatleri. Yayın otomasyonum ya da uygulamalarımdan biri gönderi paylaşabiliyor veya planlayabiliyorsa onu kullan.',
      },
    }],
  },
  pixel: {
    name: 'Designs to sell',
    jobs: [{
      id: 'pixel-designs',
      schedule: { kind: 'weekly', day: 4, time: '10:30' },
      startNow: true,
      prompt: {
        en: 'Designs to sell: create 5 print-on-demand or digital design ideas that fit current trends (t-shirts, mugs, stickers, wall art, Canva templates). For each: the exact text and layout, colors and fonts, a detailed prompt for an AI image tool, the product types, and the listing title and tags.',
        tr: 'Satılacak tasarımlar: güncel trendlere uyan 5 baskı-talep ya da dijital tasarım fikri oluştur (tişört, kupa, çıkartma, duvar sanatı, Canva şablonları). Her biri için: tam metin ve yerleşim, renkler ve yazı tipleri, bir yapay zekâ görsel aracı için ayrıntılı komut, ürün türleri ve ilan başlığıyla etiketler.',
      },
    }],
  },
  byte: {
    name: 'Small tools and tech services',
    jobs: [{
      id: 'byte-tools',
      schedule: { kind: 'weekly', day: 5, time: '09:30' },
      startNow: true,
      prompt: {
        en: 'A small tool to sell: design and build one small, useful thing people pay for (a spreadsheet template with formulas, a simple web tool, a browser extension, a no-code automation or a script), with the full code or formulas, setup steps, and how and where to sell it or offer it as a service.',
        tr: 'Satılacak küçük bir araç: insanların para verdiği küçük ve işe yarar bir şey tasarla ve yap (formüllü bir tablo şablonu, basit bir web aracı, bir tarayıcı eklentisi, kodsuz bir otomasyon ya da bir betik); tam kodu ya da formülleri, kurulum adımlarını ve nerede, nasıl satılacağını ya da hizmet olarak sunulacağını ekle.',
      },
    }],
  },
  hermes: {
    name: 'Freelance clients',
    jobs: [{
      id: 'hermes-freelance',
      schedule: { kind: 'weekdays', time: '13:00' },
      startNow: true,
      prompt: {
        en: 'Freelance clients: from my skills, find 3 kinds of paid jobs I could get now (on Upwork, Fiverr, from local businesses and elsewhere) and write a ready-to-send proposal or outreach message for each, plus one gig I can publish on Fiverr or Upwork (title, description, packages and prices).',
        tr: 'Serbest çalışma müşterileri: becerilerime göre şu an alabileceğim 3 tür ücretli iş bul (Upwork, Fiverr, yerel işletmeler ve diğerleri) ve her biri için gönderilmeye hazır bir teklif ya da tanıtım mesajı yaz; ayrıca Fiverr veya Upwork\'te yayımlayabileceğim bir hizmet ilanı hazırla (başlık, açıklama, paketler ve fiyatlar).',
      },
    }],
  },
  ledger: {
    name: 'Money tracking and pricing',
    jobs: [{
      id: 'ledger-money',
      schedule: { kind: 'weekly', day: 0, time: '18:00' },
      startNow: true,
      prompt: {
        en: "Money report: keep my income tracker up to date (income I told you about, costs including the agents' AI spending, profit by sector), compare it with my goal, and say where to put time and money next week and how to price what we sell. Note tax and platform-fee points for my country.",
        tr: 'Para raporu: gelir takibimi güncel tut (sana söylediğim gelirler, ajanların yapay zekâ harcaması dahil giderler, alana göre kâr), hedefimle karşılaştır ve gelecek hafta zamanı ve parayı nereye koymam gerektiğini, sattıklarımızı nasıl fiyatlamamız gerektiğini söyle. Ülkem için vergi ve platform komisyonu notlarını ekle.',
      },
    }],
  },
  sage: {
    name: 'Leading the money engine',
    jobs: [
      {
        id: 'sage-plan',
        schedule: { kind: 'weekly', day: 1, time: '08:45' },
        startNow: true,
        prompt: {
          en: "Weekly money plan: review what the team produced and earned (the agents' results and files, the team library, the income tracker), then set this week's plan: the 3 most promising income streams, a goal for each sector, and what to stop doing.",
          tr: 'Haftalık para planı: ekibin ürettiklerini ve kazandıklarını gözden geçir (ajanların sonuçları ve dosyaları, ekip kütüphanesi, gelir takibi), sonra bu haftanın planını yap: en umut verici 3 gelir kaynağı, her alan için bir hedef ve bırakılması gerekenler.',
        },
      },
      {
        id: 'sage-brief',
        schedule: { kind: 'daily', time: '08:15' },
        startNow: false,
        prompt: {
          en: "Today's to-do list: read what the team prepared since yesterday and give me a short list (at most 7 items, about an hour of work) of exactly what to do today to earn money: what to publish, post, send or set up, where, and in which order.",
          tr: 'Bugünün yapılacaklar listesi: ekibin dünden beri hazırladıklarını oku ve bugün para kazanmak için tam olarak ne yapmam gerektiğini kısa bir liste halinde ver (en fazla 7 madde, yaklaşık bir saatlik iş): neyi, nerede yayımlayacağım, paylaşacağım, göndereceğim ya da kuracağım ve hangi sırayla.',
        },
      },
    ],
  },
};

export const ENGINE_AGENTS = Object.keys(SECTORS);
export const ENGINE_JOBS = Object.entries(SECTORS).flatMap(([agentId, s]) => s.jobs.map((job) => ({ ...job, agentId })));
export const engineJob = (id) => ENGINE_JOBS.find((j) => j.id === id);

// The user's own settings of each Money engine job: on or off, who does it
// ('' = the agent's choice, 'local', 'claude', 'gemini'), its own schedule
// (null = the job's), and notes for the agent ("only Etsy", "in Turkish").
const KINDS = ['daily', 'weekdays', 'weekly'];
export function cleanEngineJobs(raw) {
  const out = {};
  for (const job of ENGINE_JOBS) {
    const r = raw?.[job.id];
    if (!r || typeof r !== 'object') continue;
    const s = {};
    if (r.on === false) s.on = false;
    if (['local', 'claude', 'gemini'].includes(r.brain)) s.brain = r.brain;
    const sc = r.schedule;
    if (sc && KINDS.includes(sc.kind) && /^([01]\d|2[0-3]):[0-5]\d$/.test(String(sc.time || ''))) s.schedule = { kind: sc.kind, time: sc.time, ...(sc.kind === 'weekly' ? { day: Math.max(0, Math.min(6, Math.round(Number(sc.day) || 0))) } : {}) };
    const notes = String(r.notes ?? '').trim().slice(0, 600);
    if (notes) s.notes = notes;
    if (Object.keys(s).length) out[job.id] = s;
  }
  return out;
}

// A job as the user set it: { on, brain, schedule, notes }.
export function engineJobSettings(jobs, job) {
  const s = jobs?.[job.id] || {};
  return { on: s.on !== false, brain: s.brain || '', schedule: s.schedule || job.schedule, custom: Boolean(s.schedule), notes: s.notes || '' };
}

// About the user, for every agent: [field, label in the prompt].
export const BUSINESS_FIELDS = [
  ['offer', 'Skills and what they can offer'],
  ['market', 'Country, languages and currency'],
  ['budget', 'Money they can invest'],
  ['hours', 'Time they have'],
  ['platforms', 'Platforms and accounts they have or will open'],
  ['goal', 'Their goal'],
  ['avoid', 'What to avoid'],
];

export function cleanBusiness(raw) {
  const out = {};
  for (const [key] of BUSINESS_FIELDS) {
    const value = String(raw?.[key] ?? '').trim().slice(0, 600);
    if (value) out[key] = value;
  }
  return out;
}

// The user's business, as told to every agent (empty when not filled in).
export function businessText(profile) {
  const lines = BUSINESS_FIELDS.filter(([key]) => profile?.[key]).map(([key, label]) => `- ${label}: ${profile[key]}`);
  if (!lines.length) return '';
  return `The user's online business (from the Money engine):\n${lines.join('\n')}`;
}

// How the agents do a Money engine job. `tools`: the server version, where
// agents can save files and use the team library; `web`: they can browse.
export function engineRules(job, { tools = true, web = tools } = {}) {
  const sector = SECTORS[job.agentId]?.name || '';
  return [
    `This is a job of the user's Money engine; your sector is: ${sector}. The goal is real, honest income for the user.`,
    '- Produce finished work the user can use right away, not advice about what could be done.',
    tools
      ? '- Save the main deliverable as a file with save_note (a descriptive name with the date). Put what teammates should reuse (chosen niches, products, prices, links, results) in the team library.'
      : '- Your answer is the deliverable: make it complete.',
    tools
      ? "- Build on your earlier runs, your memory and teammates' work in the library; never repeat earlier ideas."
      : '- Build on your earlier runs and your memory; never repeat earlier ideas.',
    web
      ? '- Check current facts on the web (prices, trends, competition) and say where numbers come from.'
      : "- You can't browse the web here: use what you know and mark the numbers the user should check.",
    '- Only legal, honest and platform-compliant work: no spam, fake reviews, copied content, impersonation or misleading claims; mark affiliate links and respect trademarks. Never promise or imply guaranteed income.',
    "- Don't spend the user's money, sign up for anything or contact anyone on their behalf, except through the publishing automation or an app of yours that the user connected for that.",
    "- Don't ask the user questions in this job and don't wait for answers: make sensible assumptions and list them. Put questions for the user at the end, under \"Questions for you\".",
    '- Start with "# " and a specific title of what you delivered today, then a 1–2 sentence summary of the outcome.',
    '- End with a "## ✅ Next steps" section: a short numbered checklist of what the user should do with this work today (where to publish or send it, step by step, and how long it takes).',
  ].join('\n');
}

// How many runs a schedule makes per day, on average.
export function runsPerDay(schedule) {
  if (!schedule) return 0;
  return { daily: 1, weekdays: 5 / 7, weekly: 1 / 7 }[schedule.kind] || 0;
}
