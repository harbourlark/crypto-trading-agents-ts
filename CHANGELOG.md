# Changelog

## 0.2.0 - 2026-12-22

- Added pure, zero-network `crypto-trading-agents-ts/analytics` subpath exporting `computeAnalystAgreement`, `summariseMultiVenueProposals`, `rankVenuesByRiskScore`, and `summariseRiskGateAudit`.
- Added `crypto-trading-agents compare <symbol> [--exchanges hyperliquid,okx,kraken] [--json]` CLI command for concurrent cross-venue analysis, consensus scoring, and venue cleanliness ranking.
- Added `npm run smoke` live keyless mainnet verification across Hyperliquid, OKX, and Kraken, plus deterministic unit tests for the analytics subpath and CLI parser.
- Wired `npm test` into `prepublishOnly`.

## 0.1.1 - 2026-12-20

- Switched to lazy per-exchange Siebly SDK client caching, fixed `npm start`, and aligned canonical docs links across all 10 active Siebly SDKs.

## 0.1.0 - 2026-12-19

- Initial release with 4 deterministic analysts, deterministic pre-trade risk gate, dry-run/testnet execution, and all 10 active Siebly exchange SDKs.
