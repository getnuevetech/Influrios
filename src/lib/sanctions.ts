/**
 * Sanctions screening against the public UN, US (OFAC SDN), UK and EU consolidated lists.
 * Only listed people are kept; companies and vessels are not influencers. Lists refresh daily; a name
 * is a possible match when every word of the shorter name matches a word of the other (spelling
 * variants allowed) with at least two words in common, unless both dates of birth say otherwise.
 */
import { prisma } from "@/lib/db";

export type SanctionsSource = "un" | "ofac" | "uk" | "eu";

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
];

export type SanctionsRecord = {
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
    if (!id || !name || clean(row[2]).toLowerCase() !== "individual") continue;
    const remarks = clean(row[11]);
    const dobs = [...remarks.matchAll(/DOB ([^;.]+)/g)].map((match) => match[1]!.trim());
    const countries = [...remarks.matchAll(/(?:nationality|citizen) ([A-Za-z ]+?)(?:;|\.|$)/g)].map((match) => match[1]!.trim());
    people.set(id, { source: "ofac", sourceId: id, primaryName: flip(name), names: [flip(name)], dobs, countries, programme: clean(row[3]) });
  }
  for (const row of parseCsv(altCsv)) {
    const person = people.get(clean(row[0]));
    const alias = clean(row[3]);
    if (person && alias) pushUnique(person.names, flip(alias));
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
    if (!id || clean(row[typeCol!]).toLowerCase() !== "individual") continue;
    const name = nameCols.map((index) => clean(row[index])).filter(Boolean).join(" ");
    const person = addTo(people, id, () => ({ source: "uk", sourceId: id, primaryName: name, names: [], dobs: [], countries: [], programme: clean(row[regimeCol!]) }));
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
    if (!id || clean(row[typeCol!]) !== "P") continue;
    const name = clean(row[wholeCol!]);
    const person = addTo(people, id, () => ({ source: "eu", sourceId: id, primaryName: name, names: [], dobs: [], countries: [], programme: clean(row[programmeCol!]) }));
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

/** Screen one person. Returns possible matches, best first. */
export async function screenPerson(input: { name: string; dateOfBirth?: string }): Promise<SanctionsMatch[]> {
  const tokens = nameTokens(input.name);
  if (tokens.length === 0) return [];
  const candidates = await prisma.sanctionsName.findMany({
    where: { keys: { hasSome: nameKeys(tokens) } },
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
  return [...best.values()].sort((a, b) => b.score - a.score).slice(0, 10);
}

/** Lists are loaded when at least one source refreshed successfully. */
export async function sanctionsListsLoaded() {
  return (await prisma.sanctionsListRefresh.count({ where: { lastOkAt: { not: null } } })) > 0;
}
