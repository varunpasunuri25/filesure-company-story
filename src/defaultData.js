/**
 * Embedded default dataset (exact copy of filings_(1).json) plus edge-case test presets
 * so reviewers can test empty, invalid, wrong-schema, and very-long inputs directly in the UI.
 */

export const DEFAULT_FILINGS_DATA = {
  note: 'This company and every figure are made up.',
  company: 'Tarangini Packaging Private Limited',
  filings: [
    {
      id: 'S1001',
      form: 'Incorporation',
      filed: '2016-07-11',
      financial_year: null,
      directors: ['Meera Joshi', 'Arvind Rao'],
      capital_inr: 100000,
    },
    {
      id: 'S1014',
      form: 'Accounts',
      filed: '2017-10-28',
      financial_year: '2016-17',
      unit: 'rupees',
      revenue: 1840000,
      profit: -310000,
    },
    {
      id: 'S1015',
      form: 'Annual return',
      filed: '2017-11-26',
      financial_year: '2016-17',
      shareholders: 2,
    },
    {
      id: 'S1042',
      form: 'Accounts',
      filed: '2018-10-30',
      financial_year: '2017-18',
      unit: 'lakhs',
      revenue: 96.4,
      profit: 4.1,
    },
    {
      id: 'S1043',
      form: 'Annual return',
      filed: '2018-11-29',
      financial_year: '2017-18',
      shareholders: 2,
    },
    {
      id: 'S1077',
      form: 'Share allotment',
      filed: '2019-02-15',
      financial_year: null,
      shares: 15000,
      raised_inr: 4500000,
    },
    {
      id: 'S1081',
      form: 'Accounts',
      filed: '29/10/2019',
      financial_year: '2018-19',
      unit: 'lakhs',
      revenue: 214.7,
      profit: 18.2,
    },
    {
      id: 'S1081',
      form: 'Accounts',
      filed: '2019-10-29',
      financial_year: '2018-19',
      unit: 'lakhs',
      revenue: 214.7,
      profit: 18.2,
    },
    {
      id: 'S1102',
      form: 'Loan registered',
      filed: '2020-01-20',
      financial_year: null,
      lender: 'Sample Bank',
      amount_inr: 12000000,
    },
    {
      id: 'S1129',
      form: 'Accounts',
      filed: '2021-01-12',
      financial_year: '2019-20',
      unit: 'lakhs',
      revenue: 198.3,
      profit: -22.6,
    },
    {
      id: 'S1130',
      form: 'Director left',
      filed: '2020-12-02',
      financial_year: null,
      name: 'Arvind Rao',
    },
    {
      id: 'S1131',
      form: 'Director joined',
      filed: '2020-12-02',
      financial_year: null,
      name: 'Farah Khan',
    },
    {
      id: 'S1166',
      form: 'Accounts',
      filed: '2022-10-27',
      financial_year: '2021-22',
      unit: 'lakhs',
      revenue: 402.9,
      profit: 31.5,
    },
    {
      id: 'S1171',
      form: 'Accounts',
      filed: '2022-12-15',
      financial_year: '2021-22',
      unit: 'lakhs',
      revenue: 412.9,
      profit: 29.8,
      note: 'Revised',
    },
    {
      id: 'S1190',
      form: 'Loan repaid',
      filed: '2019-06-30',
      financial_year: null,
      lender: 'Sample Bank',
      amount_inr: 12000000,
    },
    {
      id: 'S1204',
      form: 'Accounts',
      filed: '2023-10-29',
      financial_year: '2022-23',
      unit: 'crores',
      revenue: 6.38,
      profit: 0.54,
    },
    {
      id: 'S1205',
      form: 'Annual return',
      filed: '2023-11-28',
      financial_year: '2022-23',
      shareholders: 5,
    },
    {
      id: 'S1239',
      form: 'Accounts',
      filed: '2024-10-30',
      financial_year: '2023-24',
      unit: 'lakhs',
      revenue: 8.91,
      profit: 0.77,
    },
    {
      id: 'S1266',
      form: 'Accounts',
      filed: '2025-10-30',
      financial_year: '2024-25',
      unit: 'lakhs',
      revenue: 1124.6,
      profit: 102.3,
    },
  ],
};

/**
 * Generates a stress-test dataset with a very long company name, 20 years of accounts,
 * long director/lender names, and >120 filings to verify layout resilience & responsiveness.
 */
export function buildStressTestDataset() {
  const filings = [
    {
      id: 'L1000',
      form: 'Incorporation',
      filed: '2006-05-14',
      financial_year: null,
      directors: [
        'Dr. Subramanian Venkatachalam Krishnamurthy-Iyer',
        'Ananya Deshmukh-Chatterjee',
        'Harshadbhai Patel',
      ],
      capital_inr: 500000,
    },
  ];

  let idCounter = 1001;
  let revenueLakhs = 42.5;

  for (let startYear = 2006; startYear <= 2024; startYear++) {
    const endShort = String((startYear + 1) % 100).padStart(2, '0');
    const fy = `${startYear}-${endShort}`;
    const isDip = startYear === 2009 || startYear === 2020;
    revenueLakhs = isDip
      ? revenueLakhs * 0.86
      : revenueLakhs * (1.16 + ((startYear * 7) % 10) / 100);
    const profitMargin = isDip ? -0.045 : 0.065 + ((startYear * 3) % 5) / 100;
    const profitLakhs = revenueLakhs * profitMargin;

    filings.push({
      id: `L${idCounter++}`,
      form: 'Accounts',
      filed: `${startYear + 1}-10-${String(12 + (startYear % 16)).padStart(2, '0')}`,
      financial_year: fy,
      unit: startYear % 4 === 0 ? 'crores' : 'lakhs',
      revenue:
        startYear % 4 === 0
          ? Number((revenueLakhs / 100).toFixed(2))
          : Number(revenueLakhs.toFixed(1)),
      profit:
        startYear % 4 === 0
          ? Number((profitLakhs / 100).toFixed(2))
          : Number(profitLakhs.toFixed(1)),
    });

    if (startYear !== 2013) {
      filings.push({
        id: `L${idCounter++}`,
        form: 'Annual return',
        filed: `${startYear + 1}-11-${String(10 + (startYear % 18)).padStart(2, '0')}`,
        financial_year: fy,
        shareholders: 3 + Math.floor((startYear - 2006) / 3),
      });
    }

    // Add realistic extra event records to push count past 120 filings.
    for (let k = 0; k < 4; k++) {
      if (k === 0) {
        filings.push({
          id: `L${idCounter++}`,
          form: 'Share allotment',
          filed: `${startYear}-0${5 + k}-18`,
          financial_year: null,
          shares: 1000 * (k + 2),
          raised_inr: 2500000 + startYear * 1000,
        });
      } else if (k === 1) {
        filings.push({
          id: `L${idCounter++}`,
          form: 'Loan registered',
          filed: `${startYear}-08-12`,
          financial_year: null,
          lender:
            'National Cooperative Industrial Infrastructure Development Bank of India Limited (Pune Regional Branch)',
          amount_inr: 15000000 + (startYear - 2006) * 1000000,
        });
      } else if (k === 2 && startYear % 2 === 0) {
        filings.push({
          id: `L${idCounter++}`,
          form: 'Director joined',
          filed: `${startYear}-09-03`,
          financial_year: null,
          name: `Executive Director Batch-${startYear} With A Very Long Registered Legal Name`,
        });
      } else {
        filings.push({
          id: `L${idCounter++}`,
          form: 'Loan repaid',
          filed: `${startYear}-12-21`,
          financial_year: null,
          lender:
            'National Cooperative Industrial Infrastructure Development Bank of India Limited (Pune Regional Branch)',
          amount_inr: 15000000 + (startYear - 2006) * 1000000,
        });
      }
    }
  }

  return {
    note: 'Synthetic stress-test dataset with a long legal name and 115+ corporate filings.',
    company:
      'Shri Mahalakshmi Agro-Industrial Corrugated Packaging & Sustainable Logistics Engineering Solutions India Private Limited (formerly Western Ghats Containers Pvt. Ltd.)',
    filings,
  };
}

export const INPUT_PRESETS = {
  default: {
    label: 'Tarangini (Sample)',
    description: '19 raw filings with 8 real data-quality issues',
    raw: () => JSON.stringify(DEFAULT_FILINGS_DATA, null, 2),
  },
  empty: {
    label: 'Empty input',
    description: 'Shows graceful empty state with guidance',
    raw: () => '',
  },
  malformed: {
    label: 'Broken JSON',
    description: 'Tests syntax error handling with helpful feedback',
    raw: () => '{\n  "company": "Acme Traders",\n  "filings": [ { "id": "S1", "form": "Accounts", ]\n}',
  },
  wrongSchema: {
    label: 'Wrong structure',
    description: 'Valid JSON, but missing filings array',
    raw: () => JSON.stringify({ title: 'Invoice #402', total: 4200, paid: true }, null, 2),
  },
  stress: {
    label: 'Very long (114 filings)',
    description: 'Long legal name, 19 years of accounts, mixed units',
    raw: () => JSON.stringify(buildStressTestDataset(), null, 2),
  },
};
