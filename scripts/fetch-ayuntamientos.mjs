// Ofertas de ayuntamientos y entes locales con catalán B2 o inferior.
// Fuente oficial: feed XML de Feina Activa (Generalitat), que incluye ofertas de CIDO. Sin scraping.
// Uso: node scripts/fetch-ayuntamientos.mjs [fichero.xml]   (con fichero, lee de disco para probar)
import { readFile, writeFile } from "node:fs/promises";

const FEED = "https://feinaactiva.gencat.cat/api/offers/offers-xml";
const OUT = "ayuntamientos.json";
const MAX_AGE_DAYS = 45; // si la oferta no indica plazo, se descarta pasado este tiempo

const ENTITY = /^(ajuntament|consell comarcal|àrea metropolitana|area metropolitana|diputació|mancomunitat|institut municipal|patronat|organisme autònom|entitat metropolitana)/i;
const PROVINCE = /barcelona/i;

// Bandas orientativas por tipo de plaza (Generalitat y fuentes generales). No son el sueldo exacto.
const CATEGORIES = [
  { id: "policia", re: /policia local|gu[àa]rdia (urbana|municipal)|agent[es]? (de la )?polic/i, label: "Agente de Policía Local (C1)", min: 24000, max: 30000 },
  { id: "auxadmin", re: /auxiliar administratiu|auxiliar administrativ/i, label: "Auxiliar administrativo (C2)", min: 21551, max: 25902 },
  { id: "admin", re: /\badministratiu|t[èe]cnic[a]? auxiliar|t[èe]cnic[a]? especialista/i, label: "Administrativo / técnico auxiliar (C1)", min: 24499, max: 31588 },
  { id: "subaltern", re: /subaltern|conserge|auxiliar de serveis|operari|pe[óo]\b|netejador|ordenan[çc]a|vigilant/i, label: "Subalterno, conserje y servicios (AP)", min: 20164, max: 22720 },
];

const DEGREE = /\b(grau|llicenciat|diplomat|universit|m[àa]ster|enginyer|arquitect)/i;

function tag(block, name) {
  const m = block.match(new RegExp(`<${name}>([\\s\\S]*?)</${name}>`, "i"));
  if (!m) return "";
  return m[1].replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1").replace(/<[^>]+>/g, " ")
    .replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'")
    .replace(/\s+/g, " ").trim();
}

function parseDate(s) {
  const m = (s || "").match(/(\d{2})\/(\d{2})\/(\d{4})/);
  return m ? new Date(`${m[3]}-${m[2]}-${m[1]}T00:00:00Z`) : null;
}

// Nivel de catalán más alto que se exige en el texto: 0 si no consta
function catalanLevel(text) {
  const order = { A2: 2, B1: 3, B2: 4, C1: 5, C2: 6 };
  let best = 0;
  const re = /(?:nivell|nivel)\s+(A2|B1|B2|C1|C2)\b[^.]{0,30}catal|catal[^.]{0,40}\b(A2|B1|B2|C1|C2)\b/gi;
  let m;
  while ((m = re.exec(text))) {
    const lv = (m[1] || m[2]).toUpperCase();
    best = Math.max(best, order[lv] || 0);
  }
  return best;
}
const LEVEL_NAME = { 2: "A2", 3: "B1", 4: "B2", 5: "C1", 6: "C2" };

function deadlineOf(text) {
  const iso = text.match(/(\d{4})-(\d{2})-(\d{2})\.?\s*Termini obert/i);
  if (iso) return new Date(`${iso[1]}-${iso[2]}-${iso[3]}T23:59:59Z`);
  const fin = text.match(/finalitz[^\d]{0,40}(\d{2})\/(\d{2})\/(\d{4})/i);
  if (fin) return new Date(`${fin[3]}-${fin[2]}-${fin[1]}T23:59:59Z`);
  return null;
}

export function parse(xml, now = new Date()) {
  const ads = xml.match(/<ad>[\s\S]*?<\/ad>/g) || [];
  const out = [];
  const stats = { total: ads.length, entity: 0, province: 0, sampleCompanies: {} };
  for (const ad of ads) {
    const company = tag(ad, "company");
    const region = tag(ad, "region");
    if (/ajuntament|consell|diputaci|[àa]rea metropolitana|mancomunitat/i.test(company)) {
      stats.entity++;
      stats.sampleCompanies[company] = (stats.sampleCompanies[company] || 0) + 1;
    }
    if (!ENTITY.test(company) || !PROVINCE.test(region)) continue;
    stats.province++;
    const title = tag(ad, "title");
    const text = [title, tag(ad, "content"), tag(ad, "requirements"), tag(ad, "experience"), tag(ad, "studies")].join(" ");
    const lvl = catalanLevel(text);
    if (lvl < 2 || lvl > 4) continue; // solo se muestran las que piden A2, B1 o B2
    if (DEGREE.test(tag(ad, "studies"))) continue; // piden carrera universitaria
    const published = parseDate(tag(ad, "date"));
    const deadline = deadlineOf(text);
    if (deadline ? deadline < now : published && (now - published) / 864e5 > MAX_AGE_DAYS) continue;
    const cat = CATEGORIES.find(c => c.re.test(title));
    out.push({
      id: tag(ad, "id"), title, company, city: tag(ad, "city"), url: tag(ad, "url"),
      published: published ? published.toISOString().slice(0, 10) : null,
      deadline: deadline ? deadline.toISOString().slice(0, 10) : null,
      catalan: LEVEL_NAME[lvl],
      category: cat ? cat.label : "Otras",
      salaryMin: cat ? cat.min : null, salaryMax: cat ? cat.max : null,
    });
  }
  out.stats = stats;
  out.sort((a, b) => (b.salaryMax ?? -1) - (a.salaryMax ?? -1) || (b.published || "").localeCompare(a.published || ""));
  return out;
}

async function main() {
  const file = process.argv[2];
  const xml = file ? await readFile(file, "utf8")
    : await fetch(FEED, { headers: { Accept: "application/xml" } }).then(r => {
        if (!r.ok) throw new Error(`${r.status} ${FEED}`);
        return r.text();
      });
  const offers = parse(xml);
  await writeFile(OUT, JSON.stringify({ updated: new Date().toISOString(), source: FEED, stats: offers.stats, offers }, null, 1));
  console.log(`${offers.length} ofertas guardadas`);
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main().catch(e => { console.error("Aviso:", e.message); process.exit(0); }); // no rompe la Action
}
