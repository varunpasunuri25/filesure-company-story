import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  analyzeFilings,
  parseFlexibleDate,
  deriveIndianFY,
  buildExecutiveNarrative,
} from '../src/pipeline.js';
import { INPUT_PRESETS } from '../src/defaultData.js';

const rawJson = readFileSync(new URL('../data/filings.json', import.meta.url), 'utf8');

test('parseFlexibleDate parses ISO and DD/MM/YYYY strictly and rejects invalid dates', () => {
  assert.equal(parseFlexibleDate('2019-10-29').iso, '2019-10-29');
  assert.equal(parseFlexibleDate('29/10/2019').iso, '2019-10-29');
  assert.equal(parseFlexibleDate('29/10/2019').format, 'dmy');
  assert.equal(parseFlexibleDate('2023-02-30').valid, false);
  assert.equal(parseFlexibleDate('not-a-date').valid, false);
  assert.equal(parseFlexibleDate('').valid, false);
});

test('deriveIndianFY maps dates to April-March Indian financial year', () => {
  assert.equal(deriveIndianFY('2019-02-15'), '2018-19');
  assert.equal(deriveIndianFY('2019-03-31'), '2018-19');
  assert.equal(deriveIndianFY('2019-04-01'), '2019-20');
  assert.equal(deriveIndianFY('2020-12-02'), '2020-21');
});

test('Tarangini filings audit detects every embedded data issue', () => {
  const model = analyzeFilings(rawJson);
  assert.equal(model.ok, true);
  assert.equal(model.company, 'Tarangini Packaging Private Limited');
  assert.equal(model.summary.rawCount, 19);
  assert.equal(model.summary.duplicateCount, 1);
  assert.equal(model.summary.supersededCount, 1);
  // 19 raw - 1 duplicate (S1081) - 1 superseded (S1166) = 17 active
  assert.equal(model.summary.uniqueCount, 17);

  // Duplicate S1081 caught & mixed date format caught
  const categories = model.issues.map((i) => i.category);
  assert.ok(categories.includes('Duplicate filing'));
  assert.ok(categories.includes('Date format'));
  assert.ok(categories.includes('Mixed units'));
  assert.ok(categories.includes('Revised filing'));
  assert.ok(categories.includes('Suspected unit error'));
  assert.ok(categories.includes('Date conflict'));
  assert.ok(categories.includes('Missing accounts'));
  assert.ok(categories.includes('Missing returns'));

  // FY 2016-17 rupees normalized to 18.4 L / -3.1 L
  const fy1617 = model.years.find((y) => y.fy === '2016-17');
  assert.equal(fy1617.revenueInr, 1840000);
  assert.equal(fy1617.profitInr, -310000);

  // FY 2020-21 flagged as missing accounts
  assert.deepEqual(model.summary.missingAccountFYs, ['2020-21']);
  const fy2021 = model.years.find((y) => y.fy === '2020-21');
  assert.equal(fy2021.isMissingAccounts, true);

  // FY 2021-22 picks revised S1171 over S1166
  const fy2122 = model.years.find((y) => y.fy === '2021-22');
  assert.equal(fy2122.account.id, 'S1171');
  assert.equal(fy2122.revenueInr, 41290000);
  assert.equal(fy2122.superseded[0].id, 'S1166');

  // FY 2022-23 crores normalized to 638 L
  const fy2223 = model.years.find((y) => y.fy === '2022-23');
  assert.equal(fy2223.revenueInr, 63800000);

  // FY 2023-24 suspect 100x unit typo flagged with crores preview available
  const fy2324 = model.years.find((y) => y.fy === '2023-24');
  assert.equal(fy2324.suspect.recordId, 'S1239');
  assert.equal(fy2324.revenueInr, 891000); // raw reported 8.91 lakhs
  assert.equal(fy2324.altRevenueInr, 89100000); // if crores: 891 lakhs

  // Loan repayment S1190 isolated as date conflict (204 days earlier than S1102)
  assert.equal(model.unverifiedEvents.length, 1);
  assert.equal(model.unverifiedEvents[0].id, 'S1190');
  assert.equal(model.unverifiedEvents[0].conflictDays, 204);

  // Active directors after 2020 swap
  assert.deepEqual(
    model.governance.activeDirectors.map((d) => d.name).sort(),
    ['Farah Khan', 'Meera Joshi']
  );

  // Missing annual returns count = 6
  assert.equal(model.summary.missingReturnFYs.length, 6);

  // Executive narrative renders cleanly
  const narrative = buildExecutiveNarrative(model);
  assert.ok(narrative.includes('Tarangini Packaging Private Limited'));
  assert.ok(narrative.includes('1,124.6 L'));
});

test('Edge cases: empty, malformed JSON, wrong schema, and 100+ stress test', () => {
  const emptyRes = analyzeFilings(INPUT_PRESETS.empty.raw());
  assert.equal(emptyRes.ok, false);
  assert.equal(emptyRes.error.errorType, 'empty');

  const badSyntax = analyzeFilings(INPUT_PRESETS.malformed.raw());
  assert.equal(badSyntax.ok, false);
  assert.equal(badSyntax.error.errorType, 'syntax');

  const wrongSchema = analyzeFilings(INPUT_PRESETS.wrongSchema.raw());
  assert.equal(wrongSchema.ok, false);
  assert.equal(wrongSchema.error.errorType, 'schema');

  const stress = analyzeFilings(INPUT_PRESETS.stress.raw());
  assert.equal(stress.ok, true);
  assert.ok(stress.summary.rawCount > 100);
  assert.ok(stress.company.length > 100);
});
