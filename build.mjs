// =============================================================================
// سكربت بناء موقع عمار للتعريب لـ Cloudflare Pages
// - يجلب الألعاب والإعدادات من Firebase Firestore (أو data.json كبديل)
// - يولّد صفحة HTML ثابتة لكل لعبة (SEO) مع صور حقيقية وبيانات Schema.org
// - يولّد sitemap.xml / sitemap.txt / robots.txt / 404.html
// التشغيل:  SITE_URL=https://your-domain.pages.dev bun build.mjs
// =============================================================================
import { readFileSync, writeFileSync, mkdirSync, cpSync, rmSync, existsSync, readdirSync } from "node:fs";
import { join } from "node:path";

const ROOT = import.meta.dir;
const DIST = join(ROOT, "dist");
const SITE = (process.env.SITE_URL || "https://ammar-arabzation.pages.dev").replace(/\/+$/, "");
const PROJECT_ID = "ammar-taareb";
const API_KEY = "AIzaSyBfd1cvHrQzFmugdEqTJljdLFlcpRW4PCo";
const SITE_NAME = "عمار للتعريب";
const DEFAULT_DESC = "عمار للتعريب (Ammar Arabic) – المنصة الرائدة في تعريب وترجمة ألعاب الفيديو للكمبيوتر والهواتف بأعلى جودة واحترافية. تصفح وحمّل باتشات وملفات التعريب مجاناً.";

/* ---------- أدوات ---------- */
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const safeUrl = u => /^(https?:|data:image\/|tg:)/i.test(u || "") ? u : "";
const plain = s => String(s || "").replace(/\r/g, "").replace(/[#*_>`]/g, "").replace(/\s+/g, " ").trim();
const clamp = (s, n) => s.length > n ? s.slice(0, n - 1).trim() + "…" : s;
const linkify = t => esc(t).replace(/(https?:\/\/[^\s<]*[^\s<.,،)!؟])/g, u => `<a href="${u}" target="_blank" rel="noopener">${u}</a>`);
const iso = v => { const n = Number(v); if (!Number.isFinite(n) || n <= 0) return ""; try { return new Date(n).toISOString(); } catch { return ""; } };
const jsonLd = o => `<script type="application/ld+json">\n${JSON.stringify(o, null, 2).replace(/</g, "\\u003c")}\n</script>`;

function val(v) {
  if (!v) return undefined;
  if ("stringValue" in v) return v.stringValue;
  if ("integerValue" in v) return Number(v.integerValue);
  if ("doubleValue" in v) return v.doubleValue;
  if ("booleanValue" in v) return v.booleanValue;
  if ("timestampValue" in v) return v.timestampValue;
  if ("nullValue" in v) return null;
  if ("arrayValue" in v) return (v.arrayValue.values || []).map(val);
  if ("mapValue" in v) { const o = {}; for (const [k, x] of Object.entries(v.mapValue.fields || {})) o[k] = val(x); return o; }
  return v;
}

async function fetchFirestore(collection) {
  const url = `https://firestore.googleapis.com/v1/projects/${PROJECT_ID}/databases/(default)/documents/${collection}?key=${API_KEY}&pageSize=300`;
  const r = await fetch(url, { signal: AbortSignal.timeout(20000) });
  if (!r.ok) throw new Error(`Firestore ${collection}: HTTP ${r.status}`);
  const data = await r.json();
  return data.documents || [];
}

async function getData() {
  try {
    const [gameDocs, settingsDoc] = await Promise.all([
      fetchFirestore("games"),
      fetch(`https://firestore.googleapis.com/v1/projects/${PROJECT_ID}/databases/(default)/documents/settings/site?key=${API_KEY}`, { signal: AbortSignal.timeout(20000) }).then(r => r.ok ? r.json() : null).catch(() => null)
    ]);
    const games = gameDocs.map(d => {
      const g = { id: d.name.split("/").pop() };
      for (const [k, v] of Object.entries(d.fields || {})) g[k] = val(v);
      return g;
    }).filter(g => g.title);
    const settings = (settingsDoc && settingsDoc.fields) ? val({ mapValue: { fields: settingsDoc.fields } }) : {};
    if (games.length) {
      console.log(`✔ تم جلب ${games.length} لعبة من Firestore`);
      return { settings, games, source: "firestore" };
    }
  } catch (e) {
    console.warn("⚠ تعذر الجلب من Firestore، سيتم استخدام data.json:", e.message);
  }
  const d = JSON.parse(readFileSync(join(ROOT, "data.json"), "utf8"));
  console.log(`✔ تم استخدام data.json (${(d.games || []).length} لعبة)`);
  return { settings: d.settings || {}, games: d.games || [], source: "data.json" };
}

/* ---------- صور: تحويل data-URI إلى ملفات حقيقية ---------- */
function saveImage(dataUri, outRelPath) {
  const m = /^data:image\/([a-zA-Z0-9+.-]+);base64,([\s\S]+)$/.exec(dataUri || "");
  if (!m) return "";
  const ext = ({ jpeg: "jpg", "svg+xml": "svg" })[m[1].toLowerCase()] || m[1].toLowerCase();
  const file = outRelPath.replace(/\.[a-z0-9]+$/i, "." + ext);
  const full = join(DIST, file);
  mkdirSync(join(full, ".."), { recursive: true });
  writeFileSync(full, Buffer.from(m[2], "base64"));
  return "/" + file.split("\\").join("/");
}

/* ---------- قوالب ---------- */
function buildGamePage(g, allGames, settings, authModal, siteTitle) {
  const id = encodeURIComponent(g.id);
  const url = `${SITE}/games/${id}/`;
  const title = `${g.title} – تعريب عربي كامل | ${SITE_NAME}`;
  const descPlain = plain(g.desc) || `تحميل تعريب لعبة ${g.title} للغة العربية بأعلى جودة من ${SITE_NAME}.`;
  const descMeta = clamp(descPlain, 160);
  const cover = g.coverUrl || `${SITE}/og-image.jpg`;
  const shots = (g.shotUrls || []).filter(Boolean);
  const links = (g.links || []).filter(l => safeUrl(l.url));
  const status = g.status || "تعريب";
  const platform = (g.platform || "PC").trim();
  const platformLabel = /pc/i.test(platform) && !/android/i.test(platform) ? "الحاسوب (PC)" : /android/i.test(platform) && !/pc/i.test(platform) ? "أندرويد (Android)" : `الحاسوب والهاتف (${platform})`;
  const dateObj = g.created ? new Date(Number(g.created)) : null;
  const dateText = dateObj && !isNaN(dateObj) ? dateObj.toLocaleDateString("ar-EG", { year: "numeric", month: "long", day: "numeric" }) : "";
  const others = allGames.filter(x => x.id !== g.id);
  const paragraphs = String(g.desc || "").replace(/\r/g, "").split(/\n+/).map(s => s.trim()).filter(Boolean);

  const ld = {
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "VideoGame",
        "@id": url + "#game",
        name: g.title,
        url,
        description: descPlain,
        image: [cover, ...shots],
        inLanguage: "ar",
        applicationCategory: "Game",
        gamePlatform: platform,
        operatingSystem: platform,
        genre: "تعريب ألعاب",
        datePublished: iso(g.created) || undefined,
        publisher: { "@type": "Organization", name: SITE_NAME, url: SITE + "/", logo: { "@type": "ImageObject", url: SITE + "/android-chrome-512x512.png" } },
        offers: { "@type": "Offer", price: "0", priceCurrency: "SAR", availability: "https://schema.org/InStock", url }
      },
      {
        "@type": "BreadcrumbList",
        itemListElement: [
          { "@type": "ListItem", position: 1, name: "الرئيسية", item: SITE + "/" },
          { "@type": "ListItem", position: 2, name: "الألعاب المعربة", item: SITE + "/#gamesSection" },
          { "@type": "ListItem", position: 3, name: g.title, item: url }
        ]
      }
    ]
  };

  const othersHtml = others.length ? `
    <section style="margin-top:20px;">
      <div class="panel" style="margin-bottom:18px;"><h2 style="margin:0">تعريبات أخرى قد تعجبك</h2></div>
      <div class="grid" style="padding-bottom:10px;">
        ${others.map((o, i) => `<article class="card" style="--i:${i % 8}">
          <a class="stretch" href="/games/${encodeURIComponent(o.id)}/" aria-label="${esc(o.title)}"></a>
          <span class="card-badge cat-full">${esc(o.status || "تعريب")}</span>
          <div class="cover">${o.coverUrl ? `<img src="${esc(o.coverUrl)}" alt="تعريب ${esc(o.title)} - Ammar Arabic" loading="lazy" decoding="async">` : `<div class="ph">🎮</div>`}<span class="card-platform-chip"><span>${esc(o.platform || "PC")}</span></span></div>
          <div class="card-body"><h3>${esc(o.title)}</h3><p>${esc(clamp(plain(o.desc), 100) || "تعريب احترافي متكامل متوفر للتحميل المباشر.")}</p>
          <div class="card-footer"><span class="card-action-link">تحميل التعريب والتفاصيل ←</span></div></div>
        </article>`).join("")}
      </div>
    </section>` : "";

  return `<!DOCTYPE html>
<html lang="ar" dir="rtl">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=5">
<title>${esc(title)}</title>
<meta name="description" content="${esc(descMeta)}">
<meta name="keywords" content="تعريب ${esc(g.title)}, ${esc(g.title)} بالعربي, تحميل تعريب ${esc(g.title)}, باتش تعريب ${esc(g.title)}, ${esc(g.title)} Arabic, ${esc(SITE_NAME)}">
<meta name="author" content="${SITE_NAME}">
<link rel="canonical" href="${url}">
<meta name="robots" content="index, follow, max-image-preview:large, max-snippet:-1, max-video-preview:-1">
<meta property="og:type" content="article">
<meta property="og:url" content="${url}">
<meta property="og:site_name" content="${SITE_NAME}">
<meta property="og:title" content="${esc(title)}">
<meta property="og:description" content="${esc(descMeta)}">
<meta property="og:image" content="${esc(cover)}">
<meta property="og:image:alt" content="تعريب ${esc(g.title)} - ${SITE_NAME}">
<meta property="og:locale" content="ar_AR">
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:url" content="${url}">
<meta name="twitter:title" content="${esc(title)}">
<meta name="twitter:description" content="${esc(descMeta)}">
<meta name="twitter:image" content="${esc(cover)}">
<link rel="icon" type="image/png" sizes="48x48" href="/favicon-48x48.png">
<link rel="icon" type="image/png" sizes="96x96" href="/favicon-96x96.png">
<link rel="icon" type="image/png" sizes="192x192" href="/android-chrome-192x192.png">
<link rel="shortcut icon" href="/favicon.ico">
<link rel="apple-touch-icon" sizes="180x180" href="/apple-touch-icon.png">
<link rel="manifest" href="/site.webmanifest">
<meta name="theme-color" content="#0a0f1e">
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Cairo:wght@400;600;700;800;900&display=swap" rel="stylesheet">
<link rel="stylesheet" href="/style.css">
${jsonLd(ld)}
</head>
<body>
<header class="top-nav">
  <div class="nav-wrap">
    <div class="nav-brand">
      <a href="/" class="brand-link" id="navLogo">
        <div class="brand-icon"><img src="/logo-96.jpg" alt="شعار عمار للتعريب" width="96" height="96" decoding="async"></div>
        <div class="brand-text">
          <span class="brand-title" id="navTitle">${esc(siteTitle)}</span>
          <span class="brand-sub" id="navSub">${esc(settings.tagline || "نحو محتوى أوسع .. بلغتك")}</span>
        </div>
      </a>
    </div>
    <div class="nav-actions">
      <button class="admin-pill" id="accountBtn" onclick="openAuthModal()" title="حسابي"><span>حسابي</span></button>
    </div>
  </div>
</header>

<main id="game" class="view">
  <section class="gv-hero">
    <div class="gv-bg" style="background-image:url('${esc(cover)}')"></div>
    <div class="gv-shade"></div>
    <div class="wrap gv-top">
      <a class="back" href="/"><span>كل التعريبات</span></a>
      <div class="side" style="display:flex;gap:10px;align-items:center;">
        <button class="iconbtn" data-share="${esc(g.id)}"><span>مشاركة</span></button>
      </div>
    </div>
    <div class="wrap gv-main">
      <div class="gv-cover">
        <img src="${esc(cover)}" alt="تعريب لعبة ${esc(g.title)} - Ammar Arabic" decoding="async">
      </div>
      <div class="gv-info">
        <span class="chip">${esc(status)}</span>
        <h1>${esc(g.title)}</h1>
        <div class="gv-meta">${dateText ? `أُضيف التعريب في ${esc(dateText)} • ` : ""}متوفر لمنصة ${esc(platformLabel)}</div>
        ${links.length ? `<button class="cta" data-scroll="dl"><span>تحميل ملفات التعريب</span></button>` : ""}
      </div>
    </div>
  </section>

  <div class="wrap gv-body">
    ${paragraphs.length ? `<section class="panel">
      <h2>تفاصيل ومعلومات التعريب</h2>
      <div class="desc">${paragraphs.map(p => linkify(p)).join("<br>")}</div>
    </section>` : ""}

    ${shots.length ? `<section class="panel">
      <h2>صور ولقطات من داخل اللعبة بعد التعريب</h2>
      <div class="shots">
        ${shots.map((u, i) => `<button class="shot" data-shot="${i}" aria-label="لقطة ${i + 1}"><img src="${esc(u)}" alt="لقطة من تعريب ${esc(g.title)}" loading="lazy" decoding="async"></button>`).join("")}
      </div>
    </section>` : ""}

    ${links.length ? `<section class="panel" id="dl">
      <h2>روابط تحميل باتش وملفات التعريب المباشرة</h2>
      <div class="dl">
        ${links.map(l => `<a class="dlbtn" href="${esc(l.url)}" target="_blank" rel="noopener">
          <span class="t"><b>${esc(l.label || "تحميل التعريب")}</b><small>${esc((() => { try { return new URL(l.url).hostname.replace(/^www\./, ""); } catch { return "رابط مباشر"; } })())}</small></span>
          <span class="go">←</span>
        </a>`).join("")}
      </div>
    </section>` : ""}

    <section class="panel" id="commentsPanel">
      <h2>تعليقات اللاعبين</h2>
      <div id="commentsList"><p style="color:var(--mut)">جاري تحميل التعليقات…</p></div>
      <div id="commentFormWrap" style="margin-top:16px;"><button class="btn o" onclick="openAuthModal()">سجّل دخولك لكتابة تعليق</button></div>
    </section>

    ${othersHtml}
  </div>
</main>

${authModal}

<footer>
  <div class="wrap footer-wrap">
    <div class="footer-bottom">
      <div id="foot">${esc(settings.footer || "جميع الحقوق محفوظة © عمار للتعريب")}</div>
    </div>
  </div>
</footer>

<div id="toast"></div>

<script src="https://www.gstatic.com/firebasejs/10.12.0/firebase-app-compat.js"></script>
<script src="https://www.gstatic.com/firebasejs/10.12.0/firebase-auth-compat.js"></script>
<script src="https://www.gstatic.com/firebasejs/10.12.0/firebase-firestore-compat.js"></script>
<script src="/firebase-config.js"></script>
<script src="/script.js"></script>
</body>
</html>
`;
}

function buildSitemap(games) {
  const today = new Date().toISOString().slice(0, 10);
  const urls = [{
    loc: SITE + "/",
    lastmod: today,
    cf: "daily",
    pr: "1.0",
    image: { loc: `${SITE}/og-image.jpg`, title: "Ammar Arabic | عمار للتعريب – تعريب الألعاب", caption: "المنصة الرائدة في تعريب وترجمة ألعاب الفيديو للكمبيوتر والهواتف" }
  }, ...games.map(g => ({
    loc: `${SITE}/games/${encodeURIComponent(g.id)}/`,
    lastmod: (iso(g.created) || today + "T00:00:00.000Z").slice(0, 10),
    cf: "weekly",
    pr: "0.8",
    image: g.coverUrl ? { loc: g.coverUrl.startsWith("http") ? g.coverUrl : SITE + g.coverUrl, title: `تعريب لعبة ${g.title}`, caption: clamp(plain(g.desc), 120) } : null
  }))];
  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:image="http://www.google.com/schemas/sitemap-image/1.1">
${urls.map(u => `  <url>
    <loc>${esc(u.loc)}</loc>
    <lastmod>${u.lastmod}</lastmod>
    <changefreq>${u.cf}</changefreq>
    <priority>${u.pr}</priority>${u.image ? `
    <image:image>
      <image:loc>${esc(u.image.loc)}</image:loc>
      <image:title>${esc(u.image.title)}</image:title>
      <image:caption>${esc(u.image.caption)}</image:caption>
    </image:image>` : ""}
  </url>`).join("\n")}
</urlset>
`;
  const txt = urls.map(u => u.loc).join("\n") + "\n";
  const robots = `User-agent: *
Allow: /
Disallow: /admin.html

User-agent: Googlebot
Allow: /
Disallow: /admin.html

User-agent: Googlebot-Image
Allow: /

User-agent: Bingbot
Allow: /
Disallow: /admin.html

Sitemap: ${SITE}/sitemap.xml
`;
  return { xml, txt, robots };
}

/* ---------- البناء ---------- */
async function main() {
  const data = await getData();
  const settings = data.settings || {};
  const siteTitle = ((settings.name || "عمار") + " " + (settings.sub || "للتعريب")).trim();

  rmSync(DIST, { recursive: true, force: true });
  mkdirSync(DIST, { recursive: true });

  // 1) نسخ الملفات الثابتة (كل ملفات الجذر ما عدا ملفات المصدر/البناء)
  const SKIP = new Set(["dist", ".git", "node_modules", ".freebuff", "functions", "render.yaml", "build.mjs", "package.json", "bun.lock", "bun.lockb", "package-lock.json", "README-FIREBASE.md", "index.html", "sitemap.xml", "sitemap.txt", "robots.txt", "404.html", ".gitignore"]);
  for (const name of readdirSync(ROOT)) {
    if (SKIP.has(name)) continue;
    const src = join(ROOT, name);
    try {
      cpSync(src, join(DIST, name), { recursive: true });
    } catch (e) { console.warn("تخطي", name, e.message); }
  }

  // 2) استخراج نافذة الدخول من index.html لإعادة استخدامها في صفحات الألعاب
  const rootIndex = readFileSync(join(ROOT, "index.html"), "utf8");
  const authStart = rootIndex.indexOf("<!-- نافذة حساب المستخدمين");
  const guideStart = rootIndex.indexOf("<!-- نافذة دليل التثبيت");
  const authModal = (authStart >= 0 && guideStart > authStart) ? rootIndex.slice(authStart, guideStart).trim() : "";

  // 3) تجهيز صور الألعاب كملفات حقيقية + روابط الصفحات
  const games = data.games.map(g => {
    const out = { ...g };
    if (/^data:image\//i.test(g.cover || "")) {
      const p = saveImage(g.cover, `images/games/${g.id}-cover.jpg`);
      out.coverUrl = p ? SITE + p : "";
    } else out.coverUrl = safeUrl(g.cover) && /^https?:/i.test(g.cover) ? g.cover : "";
    const shots = (g.shots || []).slice(0, 6);
    out.shotUrls = shots.map((s, i) => {
      if (/^data:image\//i.test(s)) { const p = saveImage(s, `images/games/${g.id}-shot-${i + 1}.jpg`); return p ? SITE + p : ""; }
      return /^https?:/i.test(s) ? s : "";
    }).filter(Boolean);
    return out;
  });

  // 4) الصفحة الرئيسية
  let home = rootIndex.replace(/https:\/\/ammararabic\.onrender\.com/g, SITE);
  const listHtml = `<noscript><div class="wrap" style="padding:24px 0"><h2>قائمة الألعاب المعربة</h2><ul>${games.map(g => `<li><a href="/games/${encodeURIComponent(g.id)}/">${esc(g.title)}</a> — ${esc(clamp(plain(g.desc), 100))}</li>`).join("")}</ul></div></noscript>`;
  home = home.replace('<div class="grid" id="grid"></div>', `<div class="grid" id="grid"></div>\n        ${listHtml}`);
  const itemList = jsonLd({
    "@context": "https://schema.org",
    "@type": "ItemList",
    name: "الألعاب المعربة - عمار للتعريب",
    numberOfItems: games.length,
    itemListElement: games.map((g, i) => ({ "@type": "ListItem", position: i + 1, name: g.title, url: `${SITE}/games/${encodeURIComponent(g.id)}/` }))
  });
  home = home.replace("</head>", `${itemList}\n</head>`);
  writeFileSync(join(DIST, "index.html"), home);
  writeFileSync(join(ROOT, "index.html"), home.replace(`\n        ${listHtml}`, "").replace(`${itemList}\n`, ""));

  // 5) صفحة ثابتة لكل لعبة
  for (const g of games) {
    const dir = join(DIST, "games", g.id);
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "index.html"), buildGamePage(g, games, settings, authModal, siteTitle));
  }

  // 6) data.json محدّث داخل dist (نسخة احتياطية مطابقة)
  const exportGames = games.map(g => { const c = { ...g }; delete c.coverUrl; delete c.shotUrls; return c; });
  writeFileSync(join(DIST, "data.json"), JSON.stringify({ settings, games: exportGames }, null, 2));

  // 7) sitemap / robots / 404
  const sm = buildSitemap(games);
  writeFileSync(join(DIST, "sitemap.xml"), sm.xml);
  writeFileSync(join(DIST, "sitemap.txt"), sm.txt);
  writeFileSync(join(DIST, "robots.txt"), sm.robots);
  writeFileSync(join(ROOT, "sitemap.xml"), sm.xml);
  writeFileSync(join(ROOT, "sitemap.txt"), sm.txt);
  writeFileSync(join(ROOT, "robots.txt"), sm.robots);
  writeFileSync(join(DIST, "404.html"), `<!DOCTYPE html>
<html lang="ar" dir="rtl"><head><meta charset="UTF-8"><meta name="robots" content="noindex">
<title>جاري التحويل… | ${SITE_NAME}</title>
<script>(function(){var m=location.pathname.match(/^\\/games\\/([^\\/]+)\\/?$/);location.replace(m?"/#/game/"+encodeURIComponent(decodeURIComponent(m[1])):"/");})();</script>
</head><body><p><a href="/">الرجوع إلى الصفحة الرئيسية — ${SITE_NAME}</a></p></body></html>
`);

  console.log(`✔ تم البناء في dist/ — ${games.length} صفحة لعبة + الرئيسية`);
  console.log(`  الموقع: ${SITE}`);
  for (const g of games) console.log(`  - ${SITE}/games/${g.id}/  (${g.title})`);
}

main().catch(e => { console.error("✖ فشل البناء:", e); process.exit(1); });
