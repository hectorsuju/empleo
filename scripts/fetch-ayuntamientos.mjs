// Convocatorias de ayuntamientos y entes locales de la provincia de Barcelona con catalán B2 o inferior.
// Fuente oficial: API de datos abiertos del CIDO (Diputació de Barcelona). Sin scraping y sin claves.
// Uso: node scripts/fetch-ayuntamientos.mjs [fichero.json]   (con fichero, lee de disco para probar)
import { readFile, writeFile } from "node:fs/promises";

const API = "https://api.diba.cat/dadesobertes/cido/v1/oposicions";
const OUT = "ayuntamientos.json";
// 2 Pendent de termini, 3 Termini obert
const QUERY = "filter[idEstat]=2,3&page[limit]=2000&sort=-dataInici";

// Bandas orientativas por tipo de plaza (Generalitat y fuentes generales). No son el sueldo exacto.
const CATEGORIES = [
  { re: /policia local|gu[àa]rdia (urbana|municipal)|agent[es]? (de la )?polic/i, label: "Agente de Policía Local (C1)", min: 24000, max: 30000 },
  { re: /auxiliar administrati/i, label: "Auxiliar administrativo (C2)", min: 21551, max: 25902 },
  { re: /\badministrati|t[èe]cnic[a]? auxiliar|t[èe]cnic[a]? especialista/i, label: "Administrativo / técnico auxiliar (C1)", min: 24499, max: 31588 },
  { re: /subaltern|conserge|auxiliar de serveis|operari|\bpe[óo]\b|netejador|ordenan[çc]a|vigilant/i, label: "Subalterno, conserje y servicios (AP)", min: 20164, max: 22720 },
];

const LEVELS = { A2: 2, B1: 3, B2: 4, C1: 5, C2: 6 };
const LEVEL_NAME = Object.fromEntries(Object.entries(LEVELS).map(([k, v]) => [v, k]));
const clean = s => String(s ?? "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();

// Nivel de catalán exigido en el texto (0 si no consta)
function catalanLevel(text) {
  let best = 0, m;
  const re = /(?:nivell|nivel)\s+(A2|B1|B2|C1|C2)\b[^.]{0,30}catal|catal[^.]{0,40}\b(A2|B1|B2|C1|C2)\b/gi;
  while ((m = re.exec(text))) best = Math.max(best, LEVELS[(m[1] || m[2]).toUpperCase()] || 0);
  return best;
}

export function parse(json, now = new Date()) {
  const rows = (json.data || json || []).map(r => ({ id: r.id, ...(r.attributes || r) }));
  const stats = { total: rows.length, sampleKeys: rows[0] ? Object.keys(rows[0]) : [], ambits: {}, catalan: 0, reachable: 0 };
  const out = [];
  for (const r of rows) {
    const ambit = clean(r.ambit);
    stats.ambits[ambit] = (stats.ambits[ambit] || 0) + 1;
    if (!/Municipis prov[ií]ncia de Barcelona|[ÀA]rea Metropolitana|Diputaci[óo] de Barcelona|Consell Comarcal d.{0,3}(l')?(Alt Pened|Baix Llobregat|Anoia|Bag|Berguedà|Garraf|Maresme|Osona|Vall[èe]s|Moian)/i.test(ambit + " " + clean(r.institucioDesenvolupat))) continue;
    const title = clean(r.titol);
    const text = [title, r.altresRequisits, r.titulacioRequerida, r.observacions, r.observacionsTermini].map(clean).join(" ");
    const lvl = catalanLevel(text);
    if (lvl < 2 || lvl > 4) continue;
    stats.catalan++;
    if (/^\s*(A1|A2)\b/i.test(clean(r.grupTitulacio)) || /\b(grau|llicenciat|diplomat|universit)/i.test(clean(r.titulacioRequerida))) continue;
    stats.reachable++;
    const deadline = r.dataFinalitzacio ? new Date(`${r.dataFinalitzacio}T23:59:59Z`) : null;
    if (deadline && deadline < now) continue;
    const cat = CATEGORIES.find(c => c.re.test(title));
    out.push({
      id: String(r.id), title, company: clean(r.institucioDesenvolupat), group: clean(r.grupTitulacio),
      city: "", published: r.dataInici || null,
      url: r.urlCido || `https://cido.diba.cat/oposicions/${r.id}`,
      borsa: !!r.borsaTreball,
      deadline: deadline ? deadline.toISOString().slice(0, 10) : null,
      catalan: LEVEL_NAME[lvl],
      category: cat ? cat.label : "Otras",
      salaryMin: cat ? cat.min : null, salaryMax: cat ? cat.max : null,
    });
  }
  out.sort((a, b) => (b.salaryMax ?? -1) - (a.salaryMax ?? -1) || (a.deadline || "9").localeCompare(b.deadline || "9"));
  out.stats = stats;
  return out;
}

async function main() {
  const file = process.argv[2];
  const json = file ? JSON.parse(await readFile(file, "utf8"))
    : await fetch(`${API}?${QUERY}`, { headers: { Accept: "application/vnd.api+json, application/json" } }).then(r => {
        if (!r.ok) throw new Error(`${r.status} ${API}`);
        return r.json();
      });
  const offers = parse(json);
  await writeFile(OUT, JSON.stringify({ updated: new Date().toISOString(), source: API, stats: offers.stats, offers }, null, 1));
  console.log(`${offers.length} ofertas guardadas`, JSON.stringify(offers.stats));
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main().catch(e => { console.error("Aviso:", e.message); process.exit(0); });
}
