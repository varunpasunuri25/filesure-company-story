# FileSure — A Company’s Story

**Live site:** https://varunpasunuri25.github.io/filesure-company-story/  
**Repository:** https://github.com/varunpasunuri25/filesure-company-story

Interactive web page that turns raw Indian company filings JSON (`Tarangini Packaging Private Limited` sample extract, or any uploaded/pasted JSON) into a clear, audited story for business owners, CAs, and lawyers.

## Architecture

Zero build step and zero runtime dependencies — clean ES modules separated into data logic and presentation:

```
company-story/
├── index.html              # Semantic layout, header controls, JSON edge-case modal
├── styles.css              # Responsive editorial design system (mobile + desktop)
├── data/
│   └── filings.json        # Original sample filings JSON
├── src/
│   ├── formatters.js       # Indian currency/date formatting & HTML escaping
│   ├── defaultData.js      # Embedded sample + edge-case presets (empty, broken, wrong schema, 114 filings)
│   ├── pipeline.js         # Pure parsing, normalization, deduplication, revision & anomaly engine
│   ├── charts.js           # Pure SVG interactive Revenue/Profit & Net Margin % charts
│   └── app.js              # Lightweight UI state controller & event delegation
├── tests/
│   └── pipeline.test.mjs   # Node built-in unit tests for all anomalies & edge cases
└── ai-chats/               # Add your unedited AI chat Markdown (.md) exports here before submitting
```

## Key Data Issues Detected Automatically

1. **Suspected 100× unit typo (`S1239`, FY 2023-24):** Labeled `lakhs` (`8.91` rev / `0.77` profit) despite consistent `8.6%` margin with neighboring years. Never silently rewritten — shown as filed by default with a one-click preview toggle for crores scale.
2. **Impossible loan repayment date (`S1190` vs `S1102`):** Repayment recorded `30 Jun 2019` — 204 days *before* the ₹1.20 Cr loan was registered (`20 Jan 2020`). Isolated in an Unverified Date callout.
3. **Duplicate filing (`S1081` ×2):** Identical FY 2018-19 figures submitted twice with different date formats (`29/10/2019` and `2019-10-29`). Deduplicated while retaining audit trail.
4. **Mixed monetary units:** Normalized `rupees`, `lakhs`, and `crores` into canonical INR with live `₹ Lakhs` / `₹ Crores` toggle.
5. **Revised accounts (`S1166` → `S1171`, FY 2021-22):** Uses revised figures in headline metrics and charts while preserving the superseded original.
6. **Missing financial years:** FY `2020-21` accounts left visibly blank (line breaks, zero interpolation); 6 missing Annual returns listed clearly.
7. **Mixed date format (`29/10/2019` vs ISO `YYYY-MM-DD`)**: Parsed strictly with real calendar validation and normalized.
8. **Unsorted array & `financial_year: null` on event forms:** Sorted chronologically and mapped via India's April–March FY.

## Run Locally & Test

```bash
# Run unit tests (Node 18+)
node --test tests/pipeline.test.mjs

# Serve locally
python3 -m http.server 8080
```

## Deploy for Free

Since there is no build step, push this folder to a public GitHub repo and enable **GitHub Pages** (Settings → Pages → Deploy from branch `main`, root `/`), or import directly into **Vercel** or **Netlify** with empty build command and output directory `.`.
