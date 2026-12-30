/**
 * Stage 6 & Stage 7 Tests — CSV Formula-Injection Protection, Two-Tab Master Sheet
 * Header Mapping, BD +880 / International E.164 Normalization, and Passport-First Deduplication.
 */
import assert from 'node:assert/strict';
import {
  DEFAULT_MASTER_CRM_SHEET_ID,
  LEADS_MASTER_RANGE,
  STUDENTS_PIPELINE_RANGE,
  findDedupeMatch,
  mapMasterSheetRow,
  normalizePassportLookupKey,
  normalizePhoneDedupeKey,
  normalizePhoneE164,
  parseCsvRecords,
  sanitizeCsvCell,
  type DedupeIndex,
} from '../routes/importExport.ts';

// 0. Default spreadsheet & exact two-tab ranges
assert.equal(DEFAULT_MASTER_CRM_SHEET_ID, '1wo4sNInHoWQ8HS3QwvKvRlaM8CqA2_kYgp7eSDYatAY');
assert.equal(STUDENTS_PIPELINE_RANGE, 'Students_Pipeline!A1:R500');
assert.equal(LEADS_MASTER_RANGE, 'Leads_Master!A1:M2000');

// 1. Formula-injection neutralization checks (RFC-4180 quoted cells)
assert.equal(sanitizeCsvCell("=CMD|' /C calc'!A0"), `"'=CMD|' /C calc'!A0"`);
assert.equal(sanitizeCsvCell('+8801712345678'), `"'+8801712345678"`);
assert.equal(sanitizeCsvCell('-1+2'), `"'-1+2"`);
assert.equal(sanitizeCsvCell('@SUM(A1:A2)'), `"'@SUM(A1:A2)"`);
assert.equal(sanitizeCsvCell('  =1+1'), `"'  =1+1"`);
assert.equal(sanitizeCsvCell('Normal Name, Jr.'), '"Normal Name, Jr."');
assert.equal(sanitizeCsvCell('He said "hi"'), '"He said ""hi"""');
assert.equal(sanitizeCsvCell(3.85), '"3.85"');
assert.equal(sanitizeCsvCell(5500), '"5500"');

// 2. E.164 phone normalization (BD local 01x -> +880; preserve +60/other prefixes)
assert.equal(normalizePhoneE164('01712345678'), '+8801712345678');
assert.equal(normalizePhoneE164('1712345678'), '+8801712345678');
assert.equal(normalizePhoneE164('8801712345678'), '+8801712345678');
assert.equal(normalizePhoneE164('+880 1712-345678'), '+8801712345678');
assert.equal(normalizePhoneE164('+60 12-345 6789'), '+60123456789');
assert.equal(normalizePhoneE164('+447911123456'), '+447911123456');
assert.equal(normalizePhoneE164('0060123456789'), '+60123456789');
assert.equal(normalizePhoneE164('123'), '');

// 3. Dedupe keys stay consistent across local BD formats while separating +60 vs +880
assert.equal(normalizePhoneDedupeKey('+880 1712-345678'), '8801712345678');
assert.equal(normalizePhoneDedupeKey('8801712345678'), '8801712345678');
assert.equal(normalizePhoneDedupeKey('01712345678'), '8801712345678');
assert.equal(normalizePhoneDedupeKey('+60 12-345 6789'), '60123456789');
assert.equal(normalizePhoneDedupeKey('123'), '');

// 4. Passport lookup normalization
assert.equal(normalizePassportLookupKey('a 1234-5678'), 'A12345678');
assert.equal(normalizePassportLookupKey('ab'), '');

// 5. Deduplication priority: passport_no first, then phone, then email
const idx: DedupeIndex = {
  byPassport: new Map([['A12345678', 'LD-PASS']]),
  byPhone: new Map([['8801712345678', 'LD-PHONE']]),
  byEmail: new Map([['nadia@example.com', 'LD-EMAIL']]),
};
assert.equal(
  findDedupeMatch(idx, {
    passportKey: 'A12345678',
    phoneKey: '8801712345678',
    emailKey: 'nadia@example.com',
  }),
  'LD-PASS'
);
assert.equal(
  findDedupeMatch(idx, {
    passportKey: 'Z99999999',
    phoneKey: '8801712345678',
    emailKey: 'nadia@example.com',
  }),
  'LD-PHONE'
);
assert.equal(
  findDedupeMatch(idx, {
    phoneKey: '8801999999999',
    emailKey: 'nadia@example.com',
  }),
  'LD-EMAIL'
);
assert.equal(
  findDedupeMatch(idx, {
    passportKey: 'Z99999999',
    phoneKey: '8801999999999',
    emailKey: 'new@example.com',
  }),
  null
);

// 6. Exact Students_Pipeline & Leads_Master header mapping
const pipelineMapped = mapMasterSheetRow({
  student_name: 'Nadia Rahman',
  phone: '01711223344',
  email: 'nadia@example.com',
  passport_no: 'A12345678',
  country: 'Malaysia',
  university: 'UNITAR',
  programme: 'Bachelor of IT',
  intake: 'September 2026',
  lead_stage: 'Fly to MY',
  lead_status: 'Fly',
  emgs_status: 'VAL Approved',
  emgs_percent: '70',
  fees_paid_rm: '15000',
  arrival_status: 'Arrived',
  arrival_datetime: '2026-09-10T08:00:00Z',
  counselor: 'Farha',
  lead_source: 'Meta Ad',
  remarks: 'Airport pickup confirmed',
});
assert.equal(pipelineMapped.mapped.full_name, 'Nadia Rahman');
assert.equal(pipelineMapped.mapped.whatsapp, '01711223344');
assert.equal(pipelineMapped.mapped.passport_no, 'A12345678');
assert.equal(pipelineMapped.mapped.target_country, 'Malaysia');
assert.equal(pipelineMapped.mapped.university, 'UNITAR');
assert.equal(pipelineMapped.mapped.programme, 'Bachelor of IT');
assert.equal(pipelineMapped.mapped.emgs_percent, '70');
assert.equal(pipelineMapped.mapped.fees_paid_rm, '15000');
assert.equal(pipelineMapped.mapped.arrival_status, 'Arrived');
assert.equal(pipelineMapped.mapped.counselor, 'Farha');
assert.equal(pipelineMapped.unmappedKeys.length, 0);

const masterMapped = mapMasterSheetRow({
  student_name: 'Tariq Hasan',
  phone: '+60123456789',
  email: 'tariq@example.com',
  last_education: 'HSC 2025',
  interested_level: 'Bachelor',
  preferred_country: 'UK',
  location: 'Khulna',
  lead_stage: 'New Application',
  lead_status: 'Need Followup',
  counselor: 'Ahona',
  lead_source: 'Walk-in',
  follow_up_date: '2026-12-30',
  remarks: 'Asked about UK scholarships',
});
assert.equal(masterMapped.mapped.last_education, 'HSC 2025');
assert.equal(masterMapped.mapped.interested_level, 'Bachelor');
assert.equal(masterMapped.mapped.preferred_country, 'UK');
assert.equal(masterMapped.mapped.location, 'Khulna');
assert.equal(masterMapped.mapped.follow_up_date, '2026-12-30');
assert.equal(masterMapped.mapped.remarks, 'Asked about UK scholarships');
assert.equal(masterMapped.unmappedKeys.length, 0);

// 7. RFC-4180 CSV parser (quoted commas, escaped quotes, BOM)
const parsed = parseCsvRecords(
  '\uFEFFFull Name,WhatsApp,Notes,Custom Col\r\n"Rahman, Nadia",+8801711002233,"Wants ""CS"" in Malaysia",Ref-A\r\n'
);
assert.deepEqual(parsed.headers, ['Full Name', 'WhatsApp', 'Notes', 'Custom Col']);
assert.equal(parsed.rows.length, 1);
assert.equal(parsed.rows[0]['Full Name'], 'Rahman, Nadia');
assert.equal(parsed.rows[0]['Notes'], 'Wants "CS" in Malaysia');
assert.equal(parsed.rows[0]['Custom Col'], 'Ref-A');

console.log('Stage 6/7 CSV, Master Sheet, E.164 & Dedupe unit checks PASSED.');
