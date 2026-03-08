import express from "express";
import cors from "cors";
import Anthropic from "@anthropic-ai/sdk";
import { fileURLToPath } from "url";
import { dirname, join } from "path";

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

const app = express();
app.use(cors());
app.use(express.json({ limit: "5mb" }));
app.use(express.static(join(__dirname, "public")));

// ─── CONFIG ──────────────────────────────────────────────────

const PORT = process.env.PORT || 3000;
const ANTHROPIC_API_KEY = process.env.ANTHROPIC_API_KEY;

if (!ANTHROPIC_API_KEY) {
  console.error("❌ ANTHROPIC_API_KEY nicht gesetzt!");
  console.error("   Starte mit: ANTHROPIC_API_KEY=sk-... npm start");
  process.exit(1);
}

const anthropic = new Anthropic({ apiKey: ANTHROPIC_API_KEY });

// Marktguru API credentials (öffentlich bekannt, fest vorgegeben)
const MARKTGURU_BASE = "https://api.marktguru.de/api/v1/offers/search";
const MARKTGURU_HEADERS = {
  "x-clientkey": "WU/RH+PMGDi+gkZer3WbMelt6zcYHSTytNB7VpTia90=",
  "x-apikey": "8Kk+pmbf7TgJ9nVj2cXeA7P5zBGv8iuutVVMRfOfvNE=",
};

// Suchbegriffe pro Kategorie – breit gefächert für maximale Abdeckung
const SEARCH_TERMS = {
  Fleisch: [
    "Hähnchen", "Hähnchenbrust", "Hackfleisch", "Schweinefleisch", "Rindfleisch",
    "Würstchen", "Schinken", "Putenbrust", "Bratwurst", "Steak",
    "Schnitzel", "Gulasch", "Speck", "Salami", "Aufschnitt",
    "Schweinenacken", "Rouladen", "Braten", "Hähnchenkeule",
  ],
  Fisch: [
    "Lachs", "Fischstäbchen", "Thunfisch", "Garnelen", "Pangasius",
    "Forelle", "Kabeljau", "Shrimps", "Räucherlachs", "Matjes",
    "Seelachs", "Schlemmerfilet",
  ],
  Gemüse: [
    "Tomaten", "Paprika", "Zwiebeln", "Champignons", "Brokkoli",
    "Zucchini", "Salat", "Gurke", "Möhren", "Spinat",
    "Blumenkohl", "Aubergine", "Lauch", "Kohlrabi", "Bohnen",
    "Erbsen", "Mais", "Radieschen", "Knoblauch", "Ingwer",
    "Süßkartoffel", "Kürbis", "Avocado",
  ],
  Obst: [
    "Äpfel", "Bananen", "Erdbeeren", "Weintrauben", "Orangen",
    "Heidelbeeren", "Himbeeren", "Mango", "Ananas", "Birnen",
    "Kiwi", "Zitronen", "Mandarinen", "Melone", "Pfirsich",
  ],
  Milchprodukte: [
    "Käse", "Joghurt", "Butter", "Sahne", "Milch", "Quark",
    "Mozzarella", "Frischkäse", "Gouda", "Emmentaler", "Parmesan",
    "Schmand", "Skyr", "Crème fraîche", "Feta", "Mascarpone",
  ],
  Grundnahrungsmittel: [
    "Nudeln", "Reis", "Kartoffeln", "Brot", "Mehl", "Eier",
    "Olivenöl", "Sonnenblumenöl", "Zucker", "Spaghetti", "Penne",
    "Tortellini", "Couscous", "Linsen", "Kichererbsen", "Haferflocken",
    "Toastbrot", "Brötchen", "Passierte Tomaten", "Tomatenmark",
    "Kokosmilch", "Sojasoße", "Senf", "Essig",
  ],
  Tiefkühl: [
    "Pizza", "Tiefkühlgemüse", "Eis", "Pommes",
    "Fischstäbchen", "Spinat tiefgekühlt", "Beeren tiefgekühlt",
    "Kroketten", "Schlemmerfilet",
  ],
  Vegan: [
    "Tofu", "Sojamilch", "Hafermilch", "vegane Schnitzel",
    "Hummus", "veganer Käse", "Seitan", "Tempeh",
    "pflanzliche Butter", "veganes Hack",
  ],
  Getränke: [
    "Mineralwasser", "Apfelsaft", "Orangensaft",
  ],
};

// ─── DATENBEREINIGUNG ────────────────────────────────────────

// Junk-Markennamen filtern
function cleanBrand(name) {
  if (!name) return "";
  const trimmed = name.trim();
  const junkPatterns = [
    /^thisisnobrand/i,
    /^nobrand/i,
    /^unknown/i,
    /^n[\/.]?a$/i,
    /^brand$/i,
    /^test/i,
    /^\d+$/,
    /^[-_]+$/,
    /^[a-z0-9]{15,}$/i,   // lange zufällige Strings
    /^x{2,}$/i,            // xx, xxx etc.
    /^(null|undefined|none)$/i,
    /^eigenmarke$/i,
    /^handelsmarke$/i,
    /^marke$/i,
  ];
  if (junkPatterns.some((p) => p.test(trimmed))) return "";
  return trimmed;
}

// Interne Tags und Codes aus Beschreibungen entfernen
function cleanDescription(desc) {
  if (!desc) return "";
  return desc
    .replace(/~[a-z0-9_]+~/gi, "")   // ~twxde~ ~twxwde~ etc.
    .replace(/\s{2,}/g, " ")          // mehrere Leerzeichen
    .replace(/^\s*[,;.]\s*/, "")      // führende Satzzeichen
    .trim();
}

function cleanProduktName(brand, description) {
  const cleanedBrand = cleanBrand(brand);
  const desc = cleanDescription(description);
  if (!cleanedBrand) return desc;
  if (!desc) return cleanedBrand;
  // Vermeide Dopplung wenn Brand schon in Description steht
  if (desc.toLowerCase().includes(cleanedBrand.toLowerCase())) return desc;
  return `${cleanedBrand} ${desc}`;
}

// Prüfe ob ein Angebot aktuell gültig ist
function isCurrentlyValid(offer) {
  if (!offer.gueltigBis) return true; // Kein Enddatum → zeigen
  const now = new Date();
  const bis = new Date(offer.gueltigBis);
  return bis >= now;
}

// Qualitätsscore: Echte Rabatte und saubere Daten bevorzugen
function qualityScore(offer) {
  let score = 0;
  // Hat einen echten Streichpreis → wahrscheinlich ein echtes Angebot
  if (offer.originalPreis && parseFloat(offer.originalPreis) > parseFloat(offer.preis)) {
    score += 10;
  }
  // Produktname ist aussagekräftig (> 5 Zeichen)
  if (offer.produkt.length > 5) score += 3;
  // Bekannter Händler
  const bekannteHaendler = ["aldi", "lidl", "penny", "netto", "rewe", "edeka", "kaufland", "norma", "real"];
  if (bekannteHaendler.some(h => offer.haendler.toLowerCase().includes(h))) score += 2;
  // Hat Gültigkeitsdaten
  if (offer.gueltigVon && offer.gueltigBis) score += 2;
  return score;
}

// ─── PRODUKTNAME-ANREICHERUNG ────────────────────────────────

function hasUnclearName(offer) {
  const name = offer.produkt.trim();
  // Zu kurz um aussagekräftig zu sein
  if (name.length < 5) return true;
  // Enthält nur Zahlen, Einheiten und Sonderzeichen
  if (/^[\d\s.,\-+/()%×x]+([gGkKmMlLcCeEnNsSrRtT]{1,3})?$/.test(name)) return true;
  // Generische Füllwörter ohne Produktbezug
  if (/^(angebot|sonderangebot|artikel|produkt|ware|aktion|verschiedene sorten|je packung|je stück|je stk\.?)$/i.test(name)) return true;
  // "Marke Je X g" — Einheitspreisangabe ohne Produkttyp (z.B. "Combino Je 500 g")
  if (/\bje\s+\d+\s*[gGkKmMlL]/i.test(name)) return true;
  // "Marke Xg-Packung / Xg-Beutel" — Verpackungshinweis ohne Produkttyp (z.B. "Meine Metzgerei 500-g Packung")
  if (/\b\d+[\s-][gGkK]\s*[-]?\s*(packung|beutel|dose|becher|karton)\b/i.test(name)) return true;
  // "Marke X% Fett" — nur Fettgehalt ohne Produkttyp (z.B. "Milbona 12% Fett. Je 200 g")
  if (/\b\d+[,.]?\d*\s*%\s*fett\b/i.test(name)) return true;
  return false;
}

async function enrichUnclearOffers(offers) {
  const unclearIndices = offers.reduce((acc, o, i) => {
    if (hasUnclearName(o)) acc.push(i);
    return acc;
  }, []);

  if (unclearIndices.length === 0) return;

  // Batch auf max. 40 begrenzen
  const batch = unclearIndices.slice(0, 40);
  console.log(`🔍 Verifiziere ${batch.length} unklare Produktbezeichnungen via Claude...`);

  const items = batch.map((idx, i) => {
    const o = offers[idx];
    const preisInfo = o.originalPreis
      ? `${o.preis}€ (war ${o.originalPreis}€)`
      : `${o.preis}€`;
    return `${i + 1}. Suchbegriff: "${o.suchbegriff || o.kategorie}", Kategorie: ${o.kategorie}, Händler: ${o.haendler}, Preis: ${preisInfo}, Rohbezeichnung: "${o.produkt}"`;
  }).join("\n");

  try {
    const msg = await anthropic.messages.create({
      model: "claude-haiku-4-5-20251001",
      max_tokens: 1000,
      system:
        "Du bist Experte für deutsche Discounter-Lebensmittelangebote. Antworte ausschließlich mit validem JSON-Array, kein Markdown.",
      messages: [
        {
          role: "user",
          content: `Folgende Produkte haben unklare oder unvollständige Bezeichnungen. Leite aus Suchbegriff, Kategorie, Händler und Preis eine konkrete, konsumentenfreundliche Produktbezeichnung auf Deutsch ab (max. 45 Zeichen, keine Wiederholung des Händlernamens):

${items}

Antworte nur mit: [{"nr": 1, "name": "Konkrete Bezeichnung"}, ...]`,
        },
      ],
    });

    const text = msg.content.filter((b) => b.type === "text").map((b) => b.text).join("");
    const arrMatch = text.match(/\[[\s\S]*\]/);
    if (!arrMatch) return;

    const enriched = JSON.parse(arrMatch[0]);
    let count = 0;
    enriched.forEach(({ nr, name }) => {
      const offerIdx = batch[nr - 1];
      if (offerIdx !== undefined && name && name.trim().length > 2) {
        offers[offerIdx].produkt = name.trim();
        count++;
      }
    });
    console.log(`✅ ${count} Produktbezeichnungen verbessert`);
  } catch (err) {
    console.warn("⚠️ Produktanreicherung fehlgeschlagen (nicht kritisch):", err.message);
  }
}

// ─── MARKTGURU API ───────────────────────────────────────────

let _rawFieldsLogged = false; // Einmalige Feldinspektion

async function searchMarktguru(query, zipCode, limit = 10) {
  const url = `${MARKTGURU_BASE}?as=web&limit=${limit}&offset=0&q=${encodeURIComponent(query)}&zipCode=${zipCode}`;
  try {
    const res = await fetch(url, { headers: MARKTGURU_HEADERS });
    if (!res.ok) return [];
    const data = await res.json();

    // Einmalig alle verfügbaren Felder eines Roheintrags loggen
    if (!_rawFieldsLogged && data.results?.length > 0) {
      _rawFieldsLogged = true;
      const sample = data.results[0];
      console.log("🔬 Marktguru Rohfelder:", JSON.stringify(sample, null, 2));
    }

    return (data.results || [])
      .map((item) => {
        const preis = parseFloat(item.price) || 0;
        const originalPreis = item.oldPrice ? parseFloat(item.oldPrice) : null;
        const istReduziert = originalPreis !== null && originalPreis > preis;
        const rabattProzent = istReduziert ? Math.round((1 - preis / originalPreis) * 100) : 0;

        return {
          produkt: cleanProduktName(item.brand?.name, item.description),
          preis: preis.toFixed(2),
          originalPreis: originalPreis ? originalPreis.toFixed(2) : null,
          typ: istReduziert ? "reduziert" : "beworben",
          rabattProzent,
          haendler: item.advertisers?.[0]?.name || "Unbekannt",
          kategorie: query,
          gueltigVon: item.validityDates?.[0]?.from || null,
          gueltigBis: item.validityDates?.[0]?.to || null,
        };
      })
      .filter((o) => o.produkt.length > 2)
      .filter((o) => parseFloat(o.preis) > 0)
      .filter(isCurrentlyValid);
  } catch (err) {
    console.error(`Marktguru-Fehler für "${query}":`, err.message);
    return [];
  }
}

async function fetchAllOffers(zipCode) {
  const allSearches = [];

  for (const [kategorie, terms] of Object.entries(SEARCH_TERMS)) {
    for (const term of terms) {
      allSearches.push(
        searchMarktguru(term, zipCode, 8).then((results) =>
          results.map((r) => ({ ...r, suchbegriff: r.kategorie, kategorie }))
        )
      );
    }
  }

  const results = await Promise.all(allSearches);
  const allOffers = results.flat();

  // Deduplizierung nach Produkt + Händler (normalisiert)
  const seen = new Set();
  const unique = allOffers.filter((o) => {
    const key = `${o.produkt.toLowerCase().replace(/\s+/g, " ")}_${o.haendler.toLowerCase()}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });

  // ─── PREISVERGLEICH ──────────────────────────────────────
  // Gruppiere ähnliche Produkte für händlerübergreifenden Vergleich
  const produktGruppen = {};
  unique.forEach((o) => {
    // Normalisiere den Produktnamen für Vergleich
    const normName = o.produkt
      .toLowerCase()
      .replace(/\d+(g|kg|ml|l|stück|er)\b/gi, "") // Mengenangaben entfernen
      .replace(/[^a-zäöüß\s]/gi, "")
      .replace(/\s+/g, " ")
      .trim();
    
    // Finde die passende Gruppe (Fuzzy: erste 2 Wörter matchen)
    const words = normName.split(" ").filter(w => w.length > 2).slice(0, 2).join(" ");
    if (!words) return;
    
    if (!produktGruppen[words]) produktGruppen[words] = [];
    produktGruppen[words].push(o);
  });

  // Füge Preisvergleichs-Info hinzu
  unique.forEach((o) => {
    const normName = o.produkt
      .toLowerCase()
      .replace(/\d+(g|kg|ml|l|stück|er)\b/gi, "")
      .replace(/[^a-zäöüß\s]/gi, "")
      .replace(/\s+/g, " ")
      .trim();
    const words = normName.split(" ").filter(w => w.length > 2).slice(0, 2).join(" ");
    
    const gruppe = produktGruppen[words] || [];
    const andereHaendler = gruppe.filter(g => g.haendler !== o.haendler);
    
    if (andereHaendler.length > 0) {
      const preise = gruppe.map(g => ({ haendler: g.haendler, preis: g.preis }));
      const guenstigster = preise.reduce((a, b) => parseFloat(a.preis) < parseFloat(b.preis) ? a : b);
      o.preisvergleich = preise.sort((a, b) => parseFloat(a.preis) - parseFloat(b.preis));
      o.istGuenstigster = guenstigster.haendler === o.haendler;
      o.vergleichbareAngebote = andereHaendler.length;
    } else {
      o.preisvergleich = null;
      o.istGuenstigster = null;
      o.vergleichbareAngebote = 0;
    }
  });

  // Sortierung: beste Qualität zuerst, dann günstigste
  unique.sort((a, b) => {
    const scoreDiff = qualityScore(b) - qualityScore(a);
    if (scoreDiff !== 0) return scoreDiff;
    return parseFloat(a.preis) - parseFloat(b.preis);
  });

  // Statistik loggen
  const kategorien = {};
  unique.forEach(o => { kategorien[o.kategorie] = (kategorien[o.kategorie] || 0) + 1; });
  const reduziert = unique.filter(o => o.typ === "reduziert").length;
  const beworben = unique.filter(o => o.typ === "beworben").length;
  const mitVergleich = unique.filter(o => o.vergleichbareAngebote > 0).length;
  console.log(`📊 Angebots-Statistik:`, kategorien);
  console.log(`   🏷️  Reduziert: ${reduziert} | 📋 Beworben: ${beworben} | 🔄 Mit Preisvergleich: ${mitVergleich}`);

  // Unklare Produktbezeichnungen vor Auslieferung anreichern
  await enrichUnclearOffers(unique);

  return unique;
}

// ─── REZEPT-VALIDIERUNG ──────────────────────────────────────

// Normalisiert einen Produktnamen für Fuzzy-Vergleich
function normalizeForMatch(str) {
  return str
    .toLowerCase()
    .replace(/\d+(g|kg|ml|l|stück|er|x)\b/gi, "")   // Mengenangaben raus
    .replace(/[^a-zäöüß\s]/gi, "")
    .replace(/\s+/g, " ")
    .trim();
}

// Findet das beste passende echte Angebot für eine Claude-Zutat (Fuzzy-Match)
function findMatchingOffer(zutatName, realOffers) {
  const needle = normalizeForMatch(zutatName);
  const needleWords = needle.split(" ").filter((w) => w.length > 2);
  if (needleWords.length === 0) return null;

  let bestMatch = null;
  let bestScore = 0;

  for (const offer of realOffers) {
    const haystack = normalizeForMatch(offer.produkt);
    const haystackWords = haystack.split(" ").filter((w) => w.length > 2);

    // Zähle übereinstimmende Wörter in beide Richtungen
    const matchedNeedle = needleWords.filter((w) => haystack.includes(w)).length;
    const matchedHay = haystackWords.filter((w) => needle.includes(w)).length;

    // Score: Anteil der übereinstimmenden Wörter
    const score =
      needleWords.length > 0
        ? (matchedNeedle / needleWords.length) * 0.6 +
          (haystackWords.length > 0 ? matchedHay / haystackWords.length : 0) * 0.4
        : 0;

    if (score > bestScore) {
      bestScore = score;
      bestMatch = offer;
    }
  }

  // Mindest-Schwellwert: >50% der Wörter müssen übereinstimmen
  return bestScore >= 0.5 ? bestMatch : null;
}

// Validiert Rezeptzutaten gegen echte Angebote.
// Nicht verifizierbare "Angebotszutaten" werden zu weiteren Zutaten degradiert.
function validateRecipes(recipes, realOffers) {
  let halluziniert = 0;
  let verifiziert = 0;

  for (const recipe of recipes) {
    const verifizierteAngebote = [];
    const extra = recipe.weitere_zutaten || [];

    for (const zutat of recipe.angebots_zutaten || []) {
      const match = findMatchingOffer(zutat.name, realOffers);
      if (match) {
        // Echte Daten aus dem Marktguru-Datensatz übernehmen
        verifizierteAngebote.push({
          name: match.produkt,
          menge: zutat.menge,
          preis: match.preis,
          originalPreis: match.originalPreis || null,
          haendler: match.haendler,
          typ: match.typ,
        });
        verifiziert++;
      } else {
        // Halluziniert → als einfache Zutat ohne Preis einordnen
        extra.unshift({ name: zutat.name, menge: zutat.menge });
        halluziniert++;
      }
    }

    recipe.angebots_zutaten = verifizierteAngebote;
    recipe.weitere_zutaten = extra;
  }

  if (halluziniert > 0) {
    console.warn(`⚠️  ${halluziniert} halluzinierte Angebotszutaten entfernt, ${verifiziert} verifiziert`);
  } else {
    console.log(`✅ Alle ${verifiziert} Angebotszutaten verifiziert`);
  }

  return recipes;
}

// ─── API ENDPOINTS ───────────────────────────────────────────

// GET /api/offers?plz=10115
app.get("/api/offers", async (req, res) => {
  const { plz } = req.query;
  if (!plz || !/^\d{5}$/.test(plz)) {
    return res.status(400).json({ error: "Ungültige PLZ (5 Ziffern erforderlich)" });
  }

  try {
    console.log(`🔍 Suche Angebote für PLZ ${plz}...`);
    const offers = await fetchAllOffers(plz);
    console.log(`✅ ${offers.length} Angebote gefunden`);
    res.json({ offers, count: offers.length, plz });
  } catch (err) {
    console.error("Fehler bei Angebotssuche:", err);
    res.status(500).json({ error: "Fehler bei der Angebotssuche" });
  }
});

// GET /api/offers/search?plz=10115&q=Hähnchen
app.get("/api/offers/search", async (req, res) => {
  const { plz, q } = req.query;
  if (!plz || !q) {
    return res.status(400).json({ error: "plz und q Parameter erforderlich" });
  }

  try {
    const results = await searchMarktguru(q, plz, 20);
    res.json({ results, count: results.length });
  } catch (err) {
    res.status(500).json({ error: "Suchfehler" });
  }
});

// POST /api/recipes
app.post("/api/recipes", async (req, res) => {
  const { offers, diet, personCount = 2 } = req.body;

  if (!offers || !Array.isArray(offers) || offers.length === 0) {
    return res.status(400).json({ error: "Keine Angebote übergeben" });
  }

  const dietLabel =
    diet === "fleisch"
      ? "omnivor (alles erlaubt)"
      : diet === "vegetarisch"
      ? "vegetarisch (kein Fleisch, kein Fisch)"
      : "vegan (rein pflanzlich)";

  const offerList = offers
    .slice(0, 40)
    .map((o) => {
      const label = o.typ === "reduziert" ? `REDUZIERT -${o.rabattProzent}%` : "Im Prospekt";
      const vergleich = o.istGuenstigster === true ? " ★ günstigster Preis" : "";
      return `- ${o.produkt} → ${o.preis}€ bei ${o.haendler} [${label}]${vergleich}`;
    })
    .join("\n");

  try {
    console.log(`👨‍🍳 Generiere Rezepte (${dietLabel}, ${offers.length} Angebote)...`);

    const message = await anthropic.messages.create({
      model: "claude-sonnet-4-20250514",
      max_tokens: 4000,
      system:
        "Du bist ein kreativer, deutschsprachiger Koch-Assistent. Antworte AUSSCHLIESSLICH mit validem JSON. Kein Markdown, keine Erklärungen, keine Backticks. Nur das reine JSON-Array.",
      messages: [
        {
          role: "user",
          content: `Erstelle genau 5 Rezeptvorschläge basierend auf diesen aktuellen Discounter-Angeboten:

${offerList}

Ernährungsform: ${dietLabel}
Personenanzahl: ${personCount}
Ziel: Günstige, alltagstaugliche Gerichte.

Antworte AUSSCHLIESSLICH mit dem JSON-Array:
[{
  "name": "Rezeptname",
  "emoji": "🍝",
  "kochzeit": "25 Min.",
  "kosten": "4.50",
  "schwierigkeit": "Einfach",
  "beschreibung": "Kurze appetitliche Beschreibung in 1 Satz.",
  "angebots_zutaten": [{"name": "Hähnchenbrust 500g", "menge": "500g", "preis": "3.49", "originalPreis": "4.99", "haendler": "Aldi", "typ": "reduziert"}],
  "weitere_zutaten": [{"name": "Olivenöl", "menge": "2 EL"}, {"name": "Salz", "menge": "1 Prise"}],
  "schritte": ["Schritt 1...", "Schritt 2...", "Schritt 3...", "Schritt 4..."],
  "tipp": "Ein hilfreicher Kochtipp."
}]

Regeln:
- Jedes Rezept MUSS mindestens 2-3 Produkte aus den Angeboten verwenden
- Bevorzuge Produkte die als REDUZIERT markiert sind
- "angebots_zutaten.typ" MUSS "reduziert" sein wenn das Produkt in der Liste als REDUZIERT markiert ist, ansonsten "beworben"
- "angebots_zutaten.originalPreis" nur setzen wenn REDUZIERT, sonst null
- "kosten" = geschätzte Gesamtkosten für ${personCount} Portionen (nur die Angebotsprodukte + Schätzung für Basics)
- 4-6 klare, nachvollziehbare Schritte
- Realistische Kochzeiten
- Schwierigkeit: Einfach, Mittel oder Anspruchsvoll
- Abwechslung: verschiedene Küchenstile und Zubereitungsarten`,
        },
      ],
    });

    const text = message.content
      .filter((b) => b.type === "text")
      .map((b) => b.text)
      .join("");

    // Parse JSON robust
    const clean = text.replace(/```json\s*/gi, "").replace(/```\s*/g, "");
    const arrMatch = clean.match(/\[[\s\S]*\]/);
    if (!arrMatch) {
      throw new Error("Kein JSON-Array in der Antwort gefunden");
    }

    const recipes = JSON.parse(arrMatch[0]);
    console.log(`✅ ${recipes.length} Rezepte generiert`);

    // Angebotszutaten gegen echte Marktguru-Daten validieren
    validateRecipes(recipes, offers);

    res.json({ recipes });
  } catch (err) {
    console.error("Fehler bei Rezeptgenerierung:", err);
    res.status(500).json({ error: "Fehler bei der Rezeptgenerierung: " + err.message });
  }
});

// Health check
app.get("/api/health", (req, res) => {
  res.json({ status: "ok", timestamp: new Date().toISOString() });
});

// Catch-all: serve frontend
app.get("*", (req, res) => {
  res.sendFile(join(__dirname, "public", "index.html"));
});

// ─── START ───────────────────────────────────────────────────

app.listen(PORT, () => {
  console.log(`
  🛒 SparRezept Backend läuft!
  📍 http://localhost:${PORT}
  
  Endpoints:
    GET  /api/offers?plz=10115          → Alle Angebote für PLZ
    GET  /api/offers/search?plz=10115&q=Lachs  → Einzelsuche
    POST /api/recipes                   → Rezepte generieren
  `);
});
