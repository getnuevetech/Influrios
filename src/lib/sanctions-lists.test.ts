import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { parseCanada, parseNigeria, parseSwiss, screenOpenSanctions, SANCTIONS_SOURCES } from "./sanctions";

const canada = `<?xml version="1.0" encoding="UTF-8"?><data-set>
<record><Country-Pays>Belarus / Bélarus</Country-Pays><LastName-NomDeFamille>Balaba</LastName-NomDeFamille><GivenName-Prenom>Dmitry Vladimirovich</GivenName-Prenom><DateOfBirthOrShipBuildDate-DateDeNaissanceOuDateDeConstructionDuNavire>1972</DateOfBirthOrShipBuildDate-DateDeNaissanceOuDateDeConstructionDuNavire><Aliases-Alias>Dzmitry Balaba</Aliases-Alias><Schedule-Annexe>1, Part 1</Schedule-Annexe><Item-NumeroDarticle>2</Item-NumeroDarticle></record>
<record><Country-Pays>Belarus / Bélarus</Country-Pays><EntityOrShip-EntiteOuNavire>BelAZ</EntityOrShip-EntiteOuNavire><Schedule-Annexe>1, Part 2</Schedule-Annexe><Item-NumeroDarticle>2</Item-NumeroDarticle></record>
</data-set>`;

const swiss = `<swiss-sanctions-list>
<target ssid="1"><sanctions-set-id>1</sanctions-set-id><individual><identity ssid="2" main="true"><name ssid="3" name-type="primary-name"><name-part order="1" name-part-type="family-name"><value>Navumau</value><spelling-variant lang="RUS" script="LATN" spelling-variant-type="not-defined">Naumov</spelling-variant><spelling-variant lang="RUS" script="CYRL" spelling-variant-type="not-defined">НАУМОВ</spelling-variant></name-part><name-part order="2" name-part-type="given-name"><value>Uladzimir</value><spelling-variant lang="RUS" script="LATN" spelling-variant-type="not-defined">Vladimir</spelling-variant></name-part></name><name ssid="4" name-type="alias"><name-part order="1" name-part-type="whole-name"><value>Vova N</value></name-part></name><day-month-year ssid="5" day="7" month="2" year="1956" calendar="Gregorian" quality="good"/></identity></individual><modification modification-type="listed" effective-date="2011-01-01"/></target>
<target ssid="1"><sanctions-set-id>9</sanctions-set-id><individual><identity ssid="2" main="true"><name ssid="3" name-type="primary-name"><name-part order="1" name-part-type="family-name"><value>Navumau</value></name-part></name><day-month-year ssid="6" year="1957" calendar="Gregorian" quality="good"/></identity></individual><modification modification-type="listed"/></target>
<target ssid="7"><sanctions-set-id>1</sanctions-set-id><individual><identity ssid="8" main="true"><name ssid="9" name-type="primary-name"><name-part order="1" name-part-type="family-name"><value>Lukashenka</value></name-part><name-part order="2" name-part-type="given-name"><value>Dzmitry</value></name-part></name></identity></individual><modification modification-type="listed"/><modification modification-type="de-listed" effective-date="2016-03-01"/></target>
<target ssid="10"><sanctions-set-id>1</sanctions-set-id><entity><identity ssid="11" main="true"><name ssid="12" name-type="primary-name"><name-part order="1" name-part-type="whole-name"><value>Some Company</value></name-part></name></identity></entity><modification modification-type="listed"/></target>
</swiss-sanctions-list>`;

const nigeria = `<table><thead><tr><th>S/N</th><th>Full Name</th><th>Reference Number</th><th>Record Date</th><th></th></tr></thead><tbody>
<tr><td>1</td><td> BABANGIDA   MUHAMMED ADAMU </td><td>NLISWi.24</td><td>18/ 06 Jun/ 2026</td><td><a class="btn" href="/IndSancDetails?id=1040">Details</a></td></tr>
<tr><td>2</td><td>RABIU IDRIS</td><td>NLISWi.24</td><td>14/ 11 Nov/ 2024</td><td><a class="btn" href="/IndSancDetails?id=2001">Details</a></td></tr>
<tr><td>3</td><td>YAN TA&#xC1;DDA GROUP</td><td>NLTAD</td><td>22/ 03 Mar/ 2024</td><td><a class="btn" href="/IndSancDetails?id=7">Details</a></td></tr>
<tr><td>4</td><td>WEST AND EAST AFRICA GENERAL TRADING CO. LTD</td><td></td><td>18/ 03 Mar/ 2024</td><td><a class="btn" href="/EntSancDetails?id=1">Details</a></td></tr>
</tbody></table>`;

describe("more official sanctions lists", () => {
  it("lists Canada, Switzerland and Nigeria alongside UN, US, UK and EU", () => {
    assert.deepEqual(SANCTIONS_SOURCES.map((row) => row.source), ["un", "ofac", "uk", "eu", "ca", "ch", "ng"]);
  });

  it("reads Canada's SEMA list: people with aliases and birth year; companies kept separately", () => {
    const rows = parseCanada(canada);
    assert.deepEqual(rows.filter((row) => row.kind === "entity").map((row) => row.primaryName), ["BelAZ"]);
    const people = rows.filter((row) => row.kind !== "entity");
    assert.equal(people.length, 1);
    assert.equal(people[0]!.primaryName, "Dmitry Vladimirovich Balaba");
    assert.deepEqual(people[0]!.names, ["Dmitry Vladimirovich Balaba", "Dzmitry Balaba"]);
    assert.deepEqual(people[0]!.dobs, ["1972"]);
    assert.equal(people[0]!.sourceId, "Belarus-1,Part1-2");
  });

  it("reads Switzerland's SECO list: Latin spellings and aliases, one entry per target, de-listed dropped, companies separate", () => {
    const rows = parseSwiss(swiss);
    assert.deepEqual(rows.filter((row) => row.kind === "entity").map((row) => row.primaryName), ["Some Company"]);
    const people = rows.filter((row) => row.kind !== "entity");
    assert.equal(people.length, 1);
    const [person] = people;
    assert.equal(person!.primaryName, "Navumau Uladzimir");
    assert.deepEqual(person!.names, ["Navumau Uladzimir", "Naumov Vladimir", "Vova N", "Navumau"]);
    assert.deepEqual(person!.dobs, ["1956-02-07", "1957"]);
  });

  it("reads Nigeria's domestic list: individuals distinct when reference numbers repeat; groups and entities as companies", () => {
    const rows = parseNigeria(nigeria);
    assert.deepEqual(rows.filter((row) => row.kind === "entity").map((row) => row.primaryName), ["YAN TAÁDDA GROUP", "WEST AND EAST AFRICA GENERAL TRADING CO. LTD"]);
    const people = rows.filter((row) => row.kind !== "entity");
    assert.deepEqual(people.map((row) => [row.primaryName, row.sourceId]), [
      ["BABANGIDA MUHAMMED ADAMU", "NLISWi.24-1040"],
      ["RABIU IDRIS", "NLISWi.24-2001"],
    ]);
    assert.deepEqual(people[0]!.countries, ["NG"]);
  });
});

describe("OpenSanctions", () => {
  it("is off without an API key", async () => {
    const saved = process.env.OPENSANCTIONS_API_KEY;
    delete process.env.OPENSANCTIONS_API_KEY;
    try {
      let called = false;
      const result = await screenOpenSanctions({ name: "Anyone" }, (async () => {
        called = true;
        return new Response("{}");
      }) as typeof fetch);
      assert.deepEqual(result, []);
      assert.equal(called, false);
    } finally {
      if (saved !== undefined) process.env.OPENSANCTIONS_API_KEY = saved;
    }
  });

  it("asks the sanctions collection with the key, keeps strong matches, and fails loudly", async () => {
    const saved = process.env.OPENSANCTIONS_API_KEY;
    process.env.OPENSANCTIONS_API_KEY = "test-key";
    try {
      let seen: { url: string; auth: string; body: { queries: { person: { schema: string; properties: Record<string, string[]> } } } } | null = null;
      const result = await screenOpenSanctions({ name: "Amina Okafor", dateOfBirth: "1995-06-01" }, (async (url: string | URL, init?: RequestInit) => {
        seen = { url: String(url), auth: String((init?.headers as Record<string, string>).authorization), body: JSON.parse(String(init?.body)) };
        return new Response(
          JSON.stringify({
            responses: {
              person: {
                results: [
                  { id: "ng-nigsac-1", caption: "Amina Okafor", score: 0.91, match: true, datasets: ["ng_nigsac_sanctions"], properties: { birthDate: ["1995"], nationality: ["ng"] } },
                  { id: "weak", caption: "Amina O.", score: 0.4, match: false },
                ],
              },
            },
          }),
          { status: 200 },
        );
      }) as typeof fetch);
      assert.ok(seen);
      const request = seen as unknown as { url: string; auth: string; body: { queries: { person: { schema: string; properties: Record<string, string[]> } } } };
      assert.match(request.url, /\/match\/sanctions/);
      assert.equal(request.auth, "ApiKey test-key");
      assert.equal(request.body.queries.person.schema, "Person");
      assert.deepEqual(request.body.queries.person.properties.birthDate, ["1995-06-01"]);
      assert.equal(result.length, 1);
      assert.equal(result[0]!.source, "opensanctions");
      assert.equal(result[0]!.programme, "ng_nigsac_sanctions");
      await assert.rejects(screenOpenSanctions({ name: "X" }, (async () => new Response("no", { status: 401 })) as typeof fetch), /401/);
    } finally {
      if (saved === undefined) delete process.env.OPENSANCTIONS_API_KEY;
      else process.env.OPENSANCTIONS_API_KEY = saved;
    }
  });
});
