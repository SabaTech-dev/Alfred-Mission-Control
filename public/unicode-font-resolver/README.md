# Vendored unicode-font-resolver data

Self-hosted copy of [lojjic/unicode-font-resolver@v1.0.1](https://github.com/lojjic/unicode-font-resolver)
packages/data (originally served from cdn.jsdelivr.net, which the app CSP `connect-src 'self'` blocks).

Structure mirrors the upstream `packages/data` root so troika-three-text's resolver can use it via
`configureTextBuilder({ unicodeFontsURL })` — see `src/components/Office3D/officeFonts.ts`.

Contents (audit b7cc4088 mejora #4, 14-dic-2026): **complete coverage** of the subsets the app can
render — `codepoint-index/plane0` + `plane1` (all buckets), `font-meta` and `font-files` for
`latin`, `latin-ext`, `symbols`, `symbols-2` and `emoji-0..9` (all typeforms/styles/weights).
~8.3 MB total. Every fetch resolves same-origin; the CDN is never contacted, so /office and
/pipeline-governance render with 0 console NetworkErrors.

Licenses:
- `font-files/**` — Google Fonts binaries under SIL Open Font License 1.1
- `codepoint-index/**`, `font-meta/**` — unicode-font-resolver (MIT)

Completeness is enforced by `src/components/Office3D/officeFonts.test.ts`
(vendored-dataset regression test). To extend coverage to other scripts, add the subset to
`COVERED_SUBSETS` in that test and vendor its `font-meta/<script>.json` + `font-files/<script>/`
from upstream `packages/data`.
