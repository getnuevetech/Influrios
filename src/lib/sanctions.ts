/**
 * Sanctions screening against the public UN, US (OFAC SDN), UK, EU, Canadian, Swiss and Nigerian lists,
 * plus OpenSanctions (which aggregates many more national lists) when an API key is configured.
 * People and companies are kept (companies for business verification); vessels and aircraft are not. Lists refresh daily; a name
 * is a possible match when every word of the shorter name matches a word of the other (spelling
 * variants allowed) with at least two words in common, unless both dates of birth say otherwise.
 */
import { prisma } from "@/lib/db";

export type SanctionsSource = "un" | "ofac" | "uk" | "eu" | "ca" | "ch" | "ng";

export const SANCTIONS_SOURCES: { source: SanctionsSource; label: string; urls: string[] }[] = [
  { source: "un", label: "UN Security Council", urls: ["https://scsanctions.un.org/resources/xml/en/consolidated.xml"] },
  {
    source: "ofac",
    label: "US OFAC SDN",
    urls: [
      "https://sanctionslistservice.ofac.treas.gov/api/PublicationPreview/exports/SDN.CSV",
      "https://sanctionslistservice.ofac.treas.gov/api/PublicationPreview/exports/ALT.CSV",
    ],
  },
  { source: "uk", label: "UK Sanctions List", urls: ["https://sanctionslist.fcdo.gov.uk/docs/UK-Sanctions-List.csv"] },
  {
    source: "eu",
    label: "EU Financial Sanctions",
    urls: ["https://webgate.ec.europa.eu/fsd/fsf/public/files/csvFullSanctionsList_1_1/content?token=dG9rZW4tMjAxNw"],
  },
  {
    source: "ca",
    label: "Canada Autonomous Sanctions (SEMA)",
    urls: ["https://www.international.gc.ca/world-monde/assets/office_docs/international_relations-relations_internationales/sanctions/sema-lmes.xml"],
  },
  {
    source: "ch",
    label: "Switzerland SECO",
    urls: ["https://www.sesam.search.admin.ch/sesam-search-web/pages/downloadXmlGesamtliste.xhtml?lang=en&action=downloadXmlGesamtlisteAction"],
  },
  // Nigeria publishes its domestic list (beyond the UN list) only as a web page table.
  { source: "ng", label: "Nigeria Sanctions Committee (domestic)", urls: ["https://nigsac.gov.ng/IndSancList"] },
];

export type SanctionsRecord = {
  /** person (default) or entity (a company or organisation). */
  kind?: "person" | "entity";
  source: SanctionsSource;
  sourceId: string;
  primaryName: string;
  names: string[];
  dobs: string[];
  countries: string[];
  programme: string;
};

// ---------- names ----------

const PARTICLES = new Set(["al", "el", "bin", "ibn", "abu", "von", "van", "der", "de", "da", "del", "la", "le", "mr", "mrs", "ms", "dr"]);

/** Lower case, accents removed, only letters and spaces. */
export function normalizeName(name: string) {
  return name
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** Distinct words of two letters or more, without common particles. */
export function nameTokens(name: string) {
  return [...new Set(normalizeName(name).split(" ").filter((word) => word.length >= 2 && !PARTICLES.has(word)))];
}

export function jaroWinkler(a: string, b: string) {
  if (a === b) return 1;
  if (!a || !b) return 0;
  const range = Math.max(0, Math.floor(Math.max(a.length, b.length) / 2) - 1);
  const aMatch = new Array<boolean>(a.length).fill(false);
  const bMatch = new Array<boolean>(b.length).fill(false);
  let matches = 0;
  for (let i = 0; i < a.length; i += 1) {
    const start = Math.max(0, i - range);
    const end = Math.min(i + range + 1, b.length);
    for (let j = start; j < end; j += 1) {
      if (bMatch[j] || a[i] !== b[j]) continue;
      aMatch[i] = true;
      bMatch[j] = true;
      matches += 1;
      break;
    }
  }
  if (matches === 0) return 0;
  let transpositions = 0;
  let k = 0;
  for (let i = 0; i < a.length; i += 1) {
    if (!aMatch[i]) continue;
    while (!bMatch[k]) k += 1;
    if (a[i] !== b[k]) transpositions += 1;
    k += 1;
  }
  const jaro = (matches / a.length + matches / b.length + (matches - transpositions / 2) / matches) / 3;
  let prefix = 0;
  while (prefix < 4 && a[prefix] && a[prefix] === b[prefix]) prefix += 1;
  return jaro + prefix * 0.1 * (1 - jaro);
}

const WORD_MATCH = 0.92;

/** Edit distance, stopping early once it passes the limit. */
export function editDistance(a: string, b: string, limit = 2) {
  if (Math.abs(a.length - b.length) > limit) return limit + 1;
  let previous = Array.from({ length: b.length + 1 }, (_, index) => index);
  for (let i = 1; i <= a.length; i += 1) {
    const current = [i];
    let rowMin = i;
    for (let j = 1; j <= b.length; j += 1) {
      const value = Math.min(previous[j]! + 1, current[j - 1]! + 1, previous[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1));
      current.push(value);
      rowMin = Math.min(rowMin, value);
    }
    if (rowMin > limit) return limit + 1;
    previous = current;
  }
  return previous[b.length]!;
}

/** Same word, or a spelling variant: one letter different (four letters or more) or very close by Jaro-Winkler. */
export function wordsMatch(a: string, b: string) {
  if (a === b) return true;
  if (Math.min(a.length, b.length) < 4) return false;
  return editDistance(a, b, 1) <= 1 || jaroWinkler(a, b) >= WORD_MATCH;
}

/** Search keys: the first three letters of each word, so spelling variants are found too. */
export function nameKeys(tokens: string[]) {
  return [...new Set(tokens.map((token) => token.slice(0, 3)))];
}

/**
 * How closely two names match, 0 to 1. A possible match needs every word of the shorter name to match
 * a word of the longer one, with at least two words in common.
 */
export function nameMatch(query: string[], candidate: string[]) {
  if (query.length === 0 || candidate.length === 0) return { possible: false, score: 0 };
  const [short, long] = query.length <= candidate.length ? [query, candidate] : [candidate, query];
  let matched = 0;
  let total = 0;
  for (const word of short) {
    let best = 0;
    for (const other of long) best = Math.max(best, word === other ? 1 : jaroWinkler(word, other));
    if (long.some((other) => wordsMatch(word, other))) matched += 1;
    total += best;
  }
  const possible = matched === short.length && matched >= 2;
  return { possible, score: Math.round((total / short.length) * 1000) / 1000 };
}

/** Birth years found in a date text ("1960", "12/03/1960", "1960-03-12", "circa 1960"). */
export function birthYears(dates: string[]) {
  const years = new Set<number>();
  for (const date of dates) for (const match of date.matchAll(/(19|20)\d{2}/g)) years.add(Number(match[0]));
  return [...years];
}

/** Dates of birth rule a match out only when both sides have a year and none is within a year. */
export function birthYearsCompatible(query: string, listed: string[]) {
  const mine = birthYears([query]);
  const theirs = birthYears(listed);
  if (mine.length === 0 || theirs.length === 0) return true;
  return mine.some((year) => theirs.some((other) => Math.abs(other - year) <= 1));
}

// ---------- parsers ----------

/** RFC 4180 style CSV: quoted fields, doubled quotes, any delimiter. */
export function parseCsv(text: string, delimiter = ","): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  for (let i = 0; i < text.length; i += 1) {
    const char = text[i]!;
    if (quoted) {
      if (char === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i += 1;
        } else quoted = false;
      } else field += char;
      continue;
    }
    if (char === '"' && field.trim() === "") {
      field = "";
      quoted = true;
    } else if (char === delimiter) {
      row.push(field);
      field = "";
    } else if (char === "\n" || char === "\r") {
      if (char === "\r" && text[i + 1] === "\n") i += 1;
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
    } else field += char;
  }
  if (field || row.length) {
    row.push(field);
    rows.push(row);
  }
  return rows;
}

const clean = (value: string | undefined) => {
  const text = (value ?? "").replace(/^﻿/, "").trim();
  return text === "-0-" ? "" : text;
};

function addTo(map: Map<string, SanctionsRecord>, key: string, make: () => SanctionsRecord) {
  let record = map.get(key);
  if (!record) {
    record = make();
    map.set(key, record);
  }
  return record;
}

function pushUnique(list: string[], value: string) {
  const text = value.trim();
  if (text && !list.includes(text)) list.push(text);
}

/** OFAC SDN.CSV (no header) plus ALT.CSV aliases. "LAST, First" names are turned round. */
export function parseOfac(sdnCsv: string, altCsv: string): SanctionsRecord[] {
  const flip = (name: string) => {
    const [last, first] = name.split(/,(.+)/);
    return first ? `${first.trim()} ${last!.trim()}` : name.trim();
  };
  const people = new Map<string, SanctionsRecord>();
  for (const row of parseCsv(sdnCsv)) {
    const id = clean(row[0]);
    const name = clean(row[1]);
    const type = clean(row[2]).toLowerCase();
    if (!id || !name) continue;
    if (type === "-0-" || type === "") {
      // OFAC marks companies and organisations with no type; vessels and aircraft are skipped.
      people.set(id, { kind: "entity", source: "ofac", sourceId: id, primaryName: name, names: [name], dobs: [], countries: [], programme: clean(row[3]) });
      continue;
    }
    if (type !== "individual") continue;
    const remarks = clean(row[11]);
    const dobs = [...remarks.matchAll(/DOB ([^;.]+)/g)].map((match) => match[1]!.trim());
    const countries = [...remarks.matchAll(/(?:nationality|citizen) ([A-Za-z ]+?)(?:;|\.|$)/g)].map((match) => match[1]!.trim());
    people.set(id, { source: "ofac", sourceId: id, primaryName: flip(name), names: [flip(name)], dobs, countries, programme: clean(row[3]) });
  }
  for (const row of parseCsv(altCsv)) {
    const person = people.get(clean(row[0]));
    const alias = clean(row[3]);
    if (person && alias) pushUnique(person.names, person.kind === "entity" ? alias : flip(alias));
  }
  return [...people.values()];
}

/** UK Sanctions List CSV: a report-date line, then one row per name; Name 6 is the surname. */
export function parseUk(csv: string): SanctionsRecord[] {
  const rows = parseCsv(csv);
  const headerAt = rows.findIndex((row) => row.includes("Unique ID") && row.includes("Name 6"));
  if (headerAt < 0) throw new Error("The UK list has no header row.");
  const header = rows[headerAt]!.map((cell) => clean(cell));
  const col = (name: string) => header.indexOf(name);
  const [idCol, typeCol, dobCol, natCol, regimeCol] = ["Unique ID", "Designation Type", "D.O.B", "Nationality(/ies)", "Regime Name"].map(col);
  const nameCols = ["Name 1", "Name 2", "Name 3", "Name 4", "Name 5", "Name 6"].map(col);
  const people = new Map<string, SanctionsRecord>();
  for (const row of rows.slice(headerAt + 1)) {
    const id = clean(row[idCol!]);
    const type = clean(row[typeCol!]).toLowerCase();
    if (!id || (type !== "individual" && type !== "entity")) continue;
    const name = nameCols.map((index) => clean(row[index])).filter(Boolean).join(" ");
    const kind = type === "entity" ? ("entity" as const) : ("person" as const);
    const person = addTo(people, id, () => ({ kind, source: "uk", sourceId: id, primaryName: name, names: [], dobs: [], countries: [], programme: clean(row[regimeCol!]) }));
    if (!person.primaryName || clean(row[col("Name type")]) === "Primary Name") person.primaryName = name || person.primaryName;
    pushUnique(person.names, name);
    pushUnique(person.dobs, clean(row[dobCol!]));
    for (const country of clean(row[natCol!]).split(/[,;]/)) pushUnique(person.countries, country.replace(/^\(\d+\)\s*/, ""));
  }
  return [...people.values()].filter((person) => person.names.length > 0 && person.primaryName);
}

/** EU consolidated CSV (semicolon separated): one row per entity × alias × address × birth date. */
export function parseEu(csv: string): SanctionsRecord[] {
  const rows = parseCsv(csv, ";");
  const header = (rows[0] ?? []).map((cell) => clean(cell));
  const col = (name: string) => header.indexOf(name);
  const [idCol, typeCol, wholeCol, dobCol, citizenCol, programmeCol] = [
    "Entity_LogicalId",
    "Entity_SubjectType",
    "NameAlias_WholeName",
    "BirthDate_BirthDate",
    "Citizenship_CountryDescription",
    "Entity_Regulation_Programme",
  ].map(col);
  if (idCol! < 0 || wholeCol! < 0) throw new Error("The EU list header changed.");
  const people = new Map<string, SanctionsRecord>();
  for (const row of rows.slice(1)) {
    const id = clean(row[idCol!]);
    const type = clean(row[typeCol!]);
    if (!id || (type !== "P" && type !== "E")) continue;
    const name = clean(row[wholeCol!]);
    const kind = type === "E" ? ("entity" as const) : ("person" as const);
    const person = addTo(people, id, () => ({ kind, source: "eu", sourceId: id, primaryName: name, names: [], dobs: [], countries: [], programme: clean(row[programmeCol!]) }));
    if (!person.primaryName) person.primaryName = name;
    pushUnique(person.names, name);
    if (dobCol! >= 0) pushUnique(person.dobs, clean(row[dobCol!]));
    if (citizenCol! >= 0) pushUnique(person.countries, clean(row[citizenCol!]));
  }
  return [...people.values()].filter((person) => person.names.length > 0);
}

const xmlText = (block: string, tag: string) =>
  [...block.matchAll(new RegExp(`<${tag}>([^<]*)</${tag}>`, "g"))].map((match) =>
    match[1]!.replace(/&amp;/g, "&").replace(/&apos;/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, "<").replace(/&gt;/g, ">").trim(),
  );

/** UN consolidated list XML: INDIVIDUALS / INDIVIDUAL blocks. */
export function parseUn(xml: string): SanctionsRecord[] {
  const people: SanctionsRecord[] = [];
  for (const match of xml.matchAll(/<INDIVIDUAL>([\s\S]*?)<\/INDIVIDUAL>/g)) {
    const block = match[1]!;
    const id = xmlText(block, "REFERENCE_NUMBER")[0] || xmlText(block, "DATAID")[0] || "";
    const name = ["FIRST_NAME", "SECOND_NAME", "THIRD_NAME", "FOURTH_NAME"].map((tag) => xmlText(block, tag)[0] ?? "").filter(Boolean).join(" ");
    if (!id || !name) continue;
    const names = [name];
    for (const alias of xmlText(block, "ALIAS_NAME")) pushUnique(names, alias);
    const dobs: string[] = [];
    for (const dob of block.matchAll(/<INDIVIDUAL_DATE_OF_BIRTH>([\s\S]*?)<\/INDIVIDUAL_DATE_OF_BIRTH>/g)) {
      for (const value of [...xmlText(dob[1]!, "DATE"), ...xmlText(dob[1]!, "YEAR"), ...xmlText(dob[1]!, "FROM_YEAR")]) pushUnique(dobs, value);
    }
    const countries: string[] = [];
    for (const nat of block.matchAll(/<NATIONALITY>([\s\S]*?)<\/NATIONALITY>/g)) for (const value of xmlText(nat[1]!, "VALUE")) pushUnique(countries, value);
    people.push({ source: "un", sourceId: id, primaryName: name, names, dobs, countries, programme: xmlText(block, "UN_LIST_TYPE")[0] ?? "" });
  }
  for (const match of xml.matchAll(/<ENTITY>([\s\S]*?)<\/ENTITY>/g)) {
    const block = match[1]!;
    const id = xmlText(block, "REFERENCE_NUMBER")[0] || xmlText(block, "DATAID")[0] || "";
    const name = xmlText(block, "FIRST_NAME")[0] ?? "";
    if (!id || !name) continue;
    const names = [name];
    for (const alias of xmlText(block, "ALIAS_NAME")) pushUnique(names, alias);
    people.push({ kind: "entity", source: "un", sourceId: id, primaryName: name, names, dobs: [], countries: [], programme: xmlText(block, "UN_LIST_TYPE")[0] ?? "" });
  }
  return people;
}

const decodeEntities = (value: string) =>
  value
    .replace(/&#x([0-9a-f]+);/gi, (_, hex: string) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec: string) => String.fromCodePoint(Number(dec)))
    .replace(/&amp;/g, "&")
    .replace(/&apos;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">");

/** Canada SEMA XML: one <record> per listing; people have given and last names, entities and ships do not. */
export function parseCanada(xml: string): SanctionsRecord[] {
  const people: SanctionsRecord[] = [];
  for (const match of xml.matchAll(/<record>([\s\S]*?)<\/record>/g)) {
    const block = match[1]!;
    const entity = xmlText(block, "EntityOrShip-EntiteOuNavire")[0];
    if (entity) {
      // Ships carry an IMO number; anything else listed by name is a company or organisation.
      if (xmlText(block, "ShipIMONumber-NumeroOMIDuNavire")[0]) continue;
      const country = xmlText(block, "Country-Pays")[0] ?? "";
      const names = [entity];
      for (const alias of xmlText(block, "Aliases-Alias")) for (const part of alias.split(/[;]/)) if (part.trim()) pushUnique(names, part.trim());
      people.push({
        kind: "entity",
        source: "ca",
        sourceId: `${country.split("/")[0]!.trim()}-${xmlText(block, "Schedule-Annexe")[0] ?? ""}-${xmlText(block, "Item-NumeroDarticle")[0] ?? ""}`.replace(/\s+/g, ""),
        primaryName: entity,
        names,
        dobs: [],
        countries: [],
        programme: country,
      });
      continue;
    }
    const given = xmlText(block, "GivenName-Prenom")[0] ?? "";
    const last = xmlText(block, "LastName-NomDeFamille")[0] ?? "";
    const name = `${given} ${last}`.trim();
    if (!name) continue;
    const country = xmlText(block, "Country-Pays")[0] ?? "";
    const schedule = xmlText(block, "Schedule-Annexe")[0] ?? "";
    const item = xmlText(block, "Item-NumeroDarticle")[0] ?? "";
    const names = [name];
    for (const alias of xmlText(block, "Aliases-Alias")) for (const part of alias.split(/[;,]/)) if (part.trim()) pushUnique(names, part.trim());
    const dobs = xmlText(block, "DateOfBirthOrShipBuildDate-DateDeNaissanceOuDateDeConstructionDuNavire").filter(Boolean);
    people.push({
      source: "ca",
      sourceId: `${country.split("/")[0]!.trim()}-${schedule}-${item}`.replace(/\s+/g, ""),
      primaryName: name,
      names,
      dobs,
      countries: [],
      programme: country,
    });
  }
  return people;
}

const attr = (tag: string, name: string) => tag.match(new RegExp(`${name}="([^"]*)"`))?.[1] ?? "";

/** One <name> element: its parts in order, plus the same name with Latin-script spelling variants. */
function swissNames(nameBlock: string) {
  const parts = [...nameBlock.matchAll(/<name-part ([^>]*)>([\s\S]*?)<\/name-part>/g)]
    .map((part) => ({
      order: Number(attr(part[1]!, "order")) || 0,
      value: decodeEntities(part[2]!.match(/<value>([^<]*)<\/value>/)?.[1] ?? "").trim(),
      latin: [...part[2]!.matchAll(/<spelling-variant ([^>]*)>([^<]*)<\/spelling-variant>/g)]
        .filter((variant) => attr(variant[1]!, "script") === "LATN")
        .map((variant) => decodeEntities(variant[2]!).trim()),
    }))
    .sort((a, b) => a.order - b.order);
  const main = parts.map((part) => part.value).filter(Boolean).join(" ");
  const variant = parts.map((part) => part.latin[0] || part.value).filter(Boolean).join(" ");
  return [main, variant].filter(Boolean);
}

/** Switzerland SECO XML: <target> per listing; people are <individual>; de-listed targets are dropped. */
export function parseSwiss(xml: string): SanctionsRecord[] {
  const people: SanctionsRecord[] = [];
  for (const match of xml.matchAll(/<target ssid="(\d+)">([\s\S]*?)<\/target>/g)) {
    const block = match[2]!;
    if (/modification-type="de-listed"/.test(block)) continue;
    const individual = block.match(/<individual[^>]*>([\s\S]*?)<\/individual>/)?.[1];
    const entityBlock = individual ? undefined : block.match(/<entity[^>]*>([\s\S]*?)<\/entity>/)?.[1];
    if (entityBlock) {
      const names: string[] = [];
      for (const nameMatch of entityBlock.matchAll(/<name ([^>]*)>([\s\S]*?)<\/name>/g)) for (const name of swissNames(nameMatch[2]!)) pushUnique(names, name);
      if (!names.length) continue;
      const prior = people.find((row) => row.sourceId === match[1]!);
      if (prior) for (const name of names) pushUnique(prior.names, name);
      else people.push({ kind: "entity", source: "ch", sourceId: match[1]!, primaryName: names[0]!, names, dobs: [], countries: [], programme: "" });
      continue;
    }
    if (!individual) continue;
    const names: string[] = [];
    let primary = "";
    for (const nameMatch of individual.matchAll(/<name ([^>]*)>([\s\S]*?)<\/name>/g)) {
      const found = swissNames(nameMatch[2]!);
      if (!primary && attr(nameMatch[1]!, "name-type") === "primary-name") primary = found[0] ?? "";
      for (const name of found) pushUnique(names, name);
    }
    primary ||= names[0] ?? "";
    if (!primary) continue;
    const dobs: string[] = [];
    for (const dob of individual.matchAll(/<day-month-year ([^>]*)\/>/g)) {
      const year = attr(dob[1]!, "year");
      const month = attr(dob[1]!, "month");
      const day = attr(dob[1]!, "day");
      if (year) pushUnique(dobs, month && day ? `${year}-${month.padStart(2, "0")}-${day.padStart(2, "0")}` : year);
    }
    const prior = people.find((row) => row.sourceId === match[1]!);
    if (prior) {
      // The same target can appear under more than one programme: one entry, all its names and dates.
      for (const name of names) pushUnique(prior.names, name);
      for (const dob of dobs) pushUnique(prior.dobs, dob);
      continue;
    }
    people.push({ source: "ch", sourceId: match[1]!, primaryName: primary, names, dobs, countries: [], programme: "" });
  }
  return people;
}

/** Nigeria Sanctions Committee list page: table rows of name, reference and date; people link to IndSancDetails. */
export function parseNigeria(html: string): SanctionsRecord[] {
  const people: SanctionsRecord[] = [];
  for (const row of html.matchAll(/<tr>([\s\S]*?)<\/tr>/g)) {
    const block = row[1]!;
    const entityLink = block.match(/href="\/EntSancDetails\?id=(\d+)"/);
    const link = block.match(/href="\/IndSancDetails\?id=(\d+)"/);
    if (!link && !entityLink) continue;
    const cells = [...block.matchAll(/<td[^>]*>([\s\S]*?)<\/td>/g)].map((cell) => decodeEntities(cell[1]!.replace(/<[^>]+>/g, " ")).replace(/\s+/g, " ").trim());
    const name = cells[1] ?? "";
    const reference = (cells[2] ?? "").replace(/[\s-]+$/, "");
    if (!name) continue;
    // Individual references carry "i." (NLISWi.24); group listings (NLBDG, NLIPB) sit in the same table
    // and, like the entity table, are kept as organisations.
    const isGroup = Boolean(entityLink) || (reference !== "" && !/i\.\s*\d+/i.test(reference));
    const siteId = entityLink ? `ENT-${entityLink[1]}` : link![1];
    // Reference numbers repeat across listing rounds; the site's own id keeps each row distinct.
    people.push({
      ...(isGroup ? { kind: "entity" as const } : {}),
      source: "ng",
      sourceId: `${reference || (entityLink ? "ENT" : "IND")}-${siteId}`,
      primaryName: name,
      names: [name],
      dobs: [],
      countries: ["NG"],
      programme: `Nigeria domestic ${reference}`.trim(),
    });
  }
  return people;
}

// ---------- refresh ----------

export type Fetcher = (url: string) => Promise<string>;

const defaultFetcher: Fetcher = async (url) => {
  const response = await fetch(url, { redirect: "follow", signal: AbortSignal.timeout(120_000) });
  if (!response.ok) throw new Error(`${new URL(url).host} answered ${response.status}.`);
  return response.text();
};

async function parseSource(source: SanctionsSource, fetcher: Fetcher): Promise<SanctionsRecord[]> {
  const urls = SANCTIONS_SOURCES.find((row) => row.source === source)!.urls;
  const texts = await Promise.all(urls.map((url) => fetcher(url)));
  if (source === "ofac") return parseOfac(texts[0]!, texts[1] ?? "");
  if (source === "uk") return parseUk(texts[0]!);
  if (source === "eu") return parseEu(texts[0]!);
  if (source === "ca") return parseCanada(texts[0]!);
  if (source === "ch") return parseSwiss(texts[0]!);
  if (source === "ng") return parseNigeria(texts[0]!);
  return parseUn(texts[0]!);
}

/** Replace one source's entries. A failed download or a suspiciously short list keeps the previous copy. */
export async function refreshSanctionsSource(source: SanctionsSource, fetcher: Fetcher = defaultFetcher) {
  const now = new Date();
  try {
    const records = await parseSource(source, fetcher);
    const previous = await prisma.sanctionsEntry.count({ where: { source } });
    if (records.length === 0 || (previous > 100 && records.length < previous * 0.5)) {
      throw new Error(`The downloaded ${source} list has ${records.length} people (was ${previous}); the previous list was kept.`);
    }
    await prisma.$transaction(
      async (tx) => {
        await tx.sanctionsEntry.deleteMany({ where: { source } });
        for (let i = 0; i < records.length; i += 500) {
          const batch = records.slice(i, i + 500);
          const ids = batch.map((record) => `${source}_${record.sourceId}`.replace(/[^A-Za-z0-9_.-]/g, "_").slice(0, 120));
          await tx.sanctionsEntry.createMany({
            data: batch.map((record, index) => ({
              id: ids[index]!,
              source,
              kind: record.kind ?? "person",
              sourceId: record.sourceId,
              primaryName: record.primaryName.slice(0, 500),
              dobs: record.dobs.slice(0, 20),
              countries: record.countries.slice(0, 20),
              programme: record.programme.slice(0, 300),
            })),
            skipDuplicates: true,
          });
          await tx.sanctionsName.createMany({
            data: batch.flatMap((record, index) =>
              record.names.slice(0, 50).map((name) => ({
                entryId: ids[index]!,
                name: name.slice(0, 500),
                normalized: normalizeName(name).slice(0, 500),
                tokens: nameTokens(name).slice(0, 20),
                keys: nameKeys(nameTokens(name)).slice(0, 20),
              })),
            ),
          });
        }
      },
      { timeout: 300_000, maxWait: 30_000 },
    );
    await prisma.sanctionsListRefresh.upsert({
      where: { source },
      create: { source, status: "ok", entryCount: records.length, fetchedAt: now, lastOkAt: now },
      update: { status: "ok", entryCount: records.length, fetchedAt: now, lastOkAt: now, error: "" },
    });
    return { source, ok: true as const, count: records.length };
  } catch (error) {
    const message = (error instanceof Error ? error.message : "The list could not be downloaded.").slice(0, 500);
    await prisma.sanctionsListRefresh.upsert({
      where: { source },
      create: { source, status: "failed", fetchedAt: now, error: message },
      update: { status: "failed", fetchedAt: now, error: message },
    });
    return { source, ok: false as const, error: message };
  }
}

export async function refreshSanctionsLists(fetcher: Fetcher = defaultFetcher) {
  const results = [];
  for (const { source } of SANCTIONS_SOURCES) results.push(await refreshSanctionsSource(source, fetcher));
  return results;
}

/** Lists that loaded at least once, and whether any is more than a week old. */
export async function sanctionsListHealth() {
  const rows = await prisma.sanctionsListRefresh.findMany();
  const weekAgo = Date.now() - 7 * 86_400_000;
  return SANCTIONS_SOURCES.map(({ source, label }) => {
    const row = rows.find((item) => item.source === source);
    return {
      source,
      label,
      status: row?.status ?? "never",
      entryCount: row?.entryCount ?? 0,
      fetchedAt: row?.fetchedAt ?? null,
      lastOkAt: row?.lastOkAt ?? null,
      error: row?.error ?? "",
      stale: !row?.lastOkAt || row.lastOkAt.getTime() < weekAgo,
    };
  });
}

// ---------- screening ----------

export type SanctionsMatch = {
  source: string;
  sourceId: string;
  listedName: string;
  matchedName: string;
  score: number;
  dobs: string[];
  countries: string[];
  programme: string;
};

/** OpenSanctions is used only with an API key (a commercial licence; free keys are for non-profit use). */
export function openSanctionsKey() {
  return (process.env.OPENSANCTIONS_API_KEY ?? "").trim();
}

/**
 * OpenSanctions /match against its "sanctions" collection (hundreds of national lists, African ones
 * included). Its own matcher scores the result; only results it calls a match, or that score 0.7 or more,
 * are kept. Throws when the service cannot answer, so a screening never passes silently.
 */
export async function screenOpenSanctions(
  input: { name: string; dateOfBirth?: string; nationality?: string },
  fetchImpl: typeof fetch = fetch,
): Promise<SanctionsMatch[]> {
  const key = openSanctionsKey();
  if (!key) return [];
  const properties: Record<string, string[]> = { name: [input.name] };
  if (input.dateOfBirth) properties.birthDate = [input.dateOfBirth];
  if (input.nationality) properties.nationality = [input.nationality];
  const response = await fetchImpl("https://api.opensanctions.org/match/sanctions?limit=10", {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `ApiKey ${key}` },
    body: JSON.stringify({ queries: { person: { schema: "Person", properties } } }),
    signal: AbortSignal.timeout(20_000),
  });
  if (!response.ok) throw new Error(`OpenSanctions answered ${response.status}.`);
  const payload = (await response.json()) as {
    responses?: Record<string, { results?: { id: string; caption: string; score?: number; match?: boolean; datasets?: string[]; properties?: Record<string, string[]> }[] }>;
  };
  return (payload.responses?.person?.results ?? [])
    .filter((row) => row.match === true || (row.score ?? 0) >= 0.7)
    .map((row) => ({
      source: "opensanctions",
      sourceId: row.id,
      listedName: row.caption,
      matchedName: row.properties?.name?.[0] ?? row.caption,
      score: Math.round((row.score ?? 0) * 100) / 100,
      dobs: row.properties?.birthDate ?? [],
      countries: row.properties?.nationality ?? row.properties?.country ?? [],
      programme: (row.datasets ?? []).join(", ").slice(0, 300),
    }));
}

/** Screen one person. Returns possible matches, best first. */
export async function screenPerson(input: { name: string; dateOfBirth?: string }): Promise<SanctionsMatch[]> {
  const tokens = nameTokens(input.name);
  if (tokens.length === 0) return [];
  const external = await screenOpenSanctions(input);
  const candidates = await prisma.sanctionsName.findMany({
    where: { keys: { hasSome: nameKeys(tokens) }, entry: { kind: "person" } },
    include: { entry: true },
    take: 5000,
  });
  const best = new Map<string, SanctionsMatch>();
  for (const row of candidates) {
    const result = nameMatch(tokens, row.tokens);
    if (!result.possible) continue;
    if (!birthYearsCompatible(input.dateOfBirth ?? "", row.entry.dobs)) continue;
    const prior = best.get(row.entryId);
    if (prior && prior.score >= result.score) continue;
    best.set(row.entryId, {
      source: row.entry.source,
      sourceId: row.entry.sourceId,
      listedName: row.entry.primaryName,
      matchedName: row.name,
      score: result.score,
      dobs: row.entry.dobs,
      countries: row.entry.countries,
      programme: row.entry.programme,
    });
  }
  return [...best.values(), ...external].sort((a, b) => b.score - a.score).slice(0, 10);
}

/** Lists are loaded when at least one source refreshed successfully. */
export async function sanctionsListsLoaded() {
  return (await prisma.sanctionsListRefresh.count({ where: { lastOkAt: { not: null } } })) > 0;
}

// ---------- companies ----------

/** Legal-form words that say nothing about which company it is. */
const LEGAL_FORMS = new Set([
  "ltd", "limited", "llc", "inc", "incorporated", "corp", "corporation", "co", "company", "plc", "gmbh", "ag", "sa", "sas", "sarl",
  "srl", "spa", "bv", "nv", "llp", "lp", "pte", "pty", "jsc", "ojsc", "pjsc", "cjsc", "oao", "ooo", "zao", "pao", "ao", "fze", "fzco",
  "fzc", "kft", "sro", "as", "ab", "oy", "the", "and", "of",
]);

export function companyTokens(name: string) {
  return nameTokens(name).filter((token) => !LEGAL_FORMS.has(token));
}

/** A company name matches when every distinctive word matches; a one-word name must match exactly. */
export function companyMatch(query: string[], candidate: string[]) {
  if (query.length === 0 || candidate.length === 0) return { possible: false, score: 0 };
  if (query.length === 1 || candidate.length === 1) {
    const exact = query.length === candidate.length && query[0] === candidate[0];
    return { possible: exact, score: exact ? 1 : 0 };
  }
  return nameMatch(query, candidate);
}

/** Screen a company against the listed companies and organisations. Returns possible matches, best first. */
export async function screenCompany(input: { name: string }): Promise<SanctionsMatch[]> {
  const tokens = companyTokens(input.name);
  if (tokens.length === 0) return [];
  const candidates = await prisma.sanctionsName.findMany({
    where: { keys: { hasSome: nameKeys(tokens) }, entry: { kind: "entity" } },
    include: { entry: true },
    take: 5000,
  });
  const best = new Map<string, SanctionsMatch>();
  for (const row of candidates) {
    const result = companyMatch(tokens, companyTokens(row.name));
    if (!result.possible) continue;
    const prior = best.get(row.entryId);
    if (prior && prior.score >= result.score) continue;
    best.set(row.entryId, {
      source: row.entry.source,
      sourceId: row.entry.sourceId,
      listedName: row.entry.primaryName,
      matchedName: row.name,
      score: result.score,
      dobs: [],
      countries: row.entry.countries,
      programme: row.entry.programme,
    });
  }
  const key = openSanctionsKey();
  const external: SanctionsMatch[] = [];
  if (key) {
    const response = await fetch("https://api.opensanctions.org/match/sanctions?limit=10", {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `ApiKey ${key}` },
      body: JSON.stringify({ queries: { company: { schema: "Company", properties: { name: [input.name] } } } }),
      signal: AbortSignal.timeout(20_000),
    });
    if (!response.ok) throw new Error(`OpenSanctions answered ${response.status}.`);
    const payload = (await response.json()) as { responses?: Record<string, { results?: { id: string; caption: string; score?: number; match?: boolean; datasets?: string[] }[] }> };
    for (const row of payload.responses?.company?.results ?? []) {
      if (row.match !== true && (row.score ?? 0) < 0.7) continue;
      external.push({ source: "opensanctions", sourceId: row.id, listedName: row.caption, matchedName: row.caption, score: Math.round((row.score ?? 0) * 100) / 100, dobs: [], countries: [], programme: (row.datasets ?? []).join(", ").slice(0, 300) });
    }
  }
  return [...best.values(), ...external].sort((a, b) => b.score - a.score).slice(0, 10);
}
