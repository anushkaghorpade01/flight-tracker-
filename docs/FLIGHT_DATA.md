# Flight data: sources, licences, decisions

Tested 2026-12-10 (UTC) with the User-Agent `sky-game-prototype/1.0 (educational project)`. Requests were few and spaced; no key was used for anything.
Anything marked "unverified" could not be confirmed from the provider's own pages. This is engineering research, not legal advice.

## Verdict table

| Source | What we use it for | Limits (free, no key) | Licence / redistribution | Coverage | Decision |
|---|---|---|---|---|---|
| **adsb.lol** `GET https://api.adsb.lol/v2/point/{lat}/{lon}/{radius_nm}` | Live aircraft positions | 500 req/day/IP unkeyed (per openapi.json); radius max 250 nm; 429 + `Retry-After` when exceeded. We also hit short burst limits (a 429 after ~25 calls at 1.5 s spacing), so the recorder runs at 4 s spacing. Free keys exist (1,000/day on request; 7,200/day for feeders) | ODbL 1.0 ("The license for the API as well as all data adsb.lol makes public is ODbL", openapi.json). Caching and storing allowed; a derived database must be shared under ODbL and credit the source. No CORS headers (verified) so a server proxy is required | Community receivers: dense in N. America, Europe, parts of Asia/Australia; none over open ocean (a query at 50N 30W returned 0 aircraft) | **USE** (server-side only) |
| **adsb.lol** `POST /api/0/routeset` | Optional corroboration | Marked `x-quota: free` in openapi.json. Body `{"planes":[{"callsign","lat","lng"}]}` | Same ODbL | n/a | **OPTIONAL**. Tested 4 times (BAW117, EIN76H, RYR2FH, RYR83KE): always HTTP 201 with an EMPTY body, so in practice it adds nothing today. Pipeline parses defensively (response shape `airport_codes`/`plausible` is from the schema's descriptions and is UNVERIFIED), backs off after 3 empty answers, and never blocks a flight on it |
| **adsbdb** `GET https://api.adsbdb.com/v0/callsign/{callsign}` | Callsign -> route, airline name/IATA, IATA flight number (live lookup only) | No published limit found (none in README or site). We cap ourselves at 90 lookups/min, 4 concurrent, 120 ms gap, cache 6 h (negatives 30 min). Sends `access-control-allow-origin: *` | Code is MIT, but the README states the flight route data "may not be copied, published, or incorporated into other databases without the explicit permission of David J Taylor, Edinburgh" (route data by D. J. Taylor and J. Mason). Aircraft data credited to PlaneBase; photos to airport-data.com. No terms page and no caching policy found | Worldwide scheduled routes; accuracy is "what the callsign normally flies", wrong for re-routed/ad-hoc flights | **USE for live lookups only** (transient in-memory cache, nothing persisted). **REJECT for bundling**: no adsbdb route/airline/aircraft data is written into any shipped file. Its aircraft endpoint is not used either (PlaneBase licence unclear); aircraft descriptions come from our own ICAO type table |
| **VRS Standing Data** `https://vrs-standing-data.adsb.lol/routes.csv.gz` (repo vradarserver/standing-data) | Route source for the recorded set (and optional live source / corroboration) | Static file (~4.4 MB gz, 631k routes), refreshed daily; downloaded once and cached in `.cache/` | **CC0-1.0** (LICENSE file in the repo). Built from data submitted by Virtual Radar Server users. Provenance of individual rows beyond that is not documented (unverified) | Worldwide scheduled routes | **USE** (recorded set; live opt-in via `FLIGHT_ROUTE_SOURCES=adsbdb,vrs` or `vrs`) |
| **OurAirports** `https://davidmegginson.github.io/ourairports-data/airports.csv` | Local airport table | Static CSV on GitHub Pages | "All data is released to the Public Domain", no warranty | Worldwide | **USE** (bundled: `public/data/airports.json`) |
| **OpenFlights** airlines.dat (raw GitHub) | Airline names for recorded flights only | Static | ODbL for the databases, DbCL for contents; requires attribution and share-alike. Their routes.dat is "of historical value only" (updates ceased June 2014) | Airline names stable | airlines.dat: **USE** (recorded set only, ODbL notice included). routes.dat: **REJECT** (stale) |
| **OpenSky Network** | none | Anonymous: 400 credits/day per bucket, latest state vectors only; no route endpoint ("Routes ... are currently not available through the REST API"); flights endpoints are batch-updated nightly and only for past days | Documented as for research / non-commercial use; third-party excerpts of the licence say non-profit research/education only and non-transferable, so bundling is not OK. Authoritative terms page not retrieved (unverified) | Europe/N. America best | **REJECT** (no routes, restrictive licence, would be a second positions source with worse terms) |
| **AirLabs** | none | Requires an `api_key` (signup). Monthly cap exists (`month_limit_exceeded` error) but the free allowance and redistribution terms were NOT retrievable (pricing page 404) | Unverified | n/a | **REJECT** for now. If wanted later it must be an optional server-side env key; nothing is wired up |
| **airplanes.live** API | none | Per their API guide (via search snippet; page itself returned 403 to us): 1 req/s, non-commercial use, no SLA | Non-commercial only; redistribution terms unverified | Good worldwide | **OPTIONAL / not integrated**: possible second position provider for a non-commercial game, but we could not read its terms page, and adsb.lol is sufficient |
| **ADSBexchange / adsb.fi opendata** | none | not tested | not verified | | Not integrated (not needed) |

## Consequences for the design

- Browser never calls adsb.lol (no CORS). `server/flight-api.mjs` does, and exposes `/api/flights/nearby`.
- **Bundled data**: `public/data/airports.json` (OurAirports, public domain) and `public/data/recorded-flights.json`: positions from adsb.lol (ODbL), routes from CC0 standing data, airline names from OpenFlights (ODbL). The recorded file is therefore a derived database offered under **ODbL 1.0** and says so (share-alike: if you redistribute or publicly use it, keep the attribution and licence). `public/data/demo-flights.json` is synthetic.
- **adsbdb is live-only** because of the "may not be copied ... incorporated into other databases" clause. Live responses are not persisted; in-memory cache entries expire (6 h / 30 min).
- Required attribution is carried in every API response (`attribution[]`) and in the recorded file. Show it in the game's credits/about UI:
  - Aircraft positions: adsb.lol (https://adsb.lol), ODbL 1.0.
  - Airport data: OurAirports, public domain (https://ourairports.com/).
  - Routes: adsbdb (live) / Virtual Radar Server standing data, CC0.
  - Airline names (recorded): OpenFlights, ODbL.

## Why routes are validated

Callsign -> route tables describe what a callsign usually flies. Codeshares, re-use of callsigns, diversions and charters make them wrong sometimes. Every flight must pass `validateRoute` (server/flight-api.mjs) against its own live state:

- both airports exist in the local dataset, origin differs from destination, route >= 80 km;
- airborne: numeric barometric altitude >= 3000 ft (the candidate filter already requires > 5000 ft) and not "ground";
- fraction along the great circle in [-0.02, 1.02];
- cross-track distance <= clamp(15 % of route length, 50 km, 500 km);
- track within 50 degrees of the bearing to the destination (up to 100 degrees only when within 200 km of an airport and cross-track <= max(10, min(30, 4 % of route)) km: mid-turn on departure/approach);
- missing heading -> rejected (cannot be verified); within 10 km of the destination -> rejected;
- if adsbdb and VRS (or adsb.lol routeset, when it answers) are both consulted and disagree -> rejected.

Metrics are returned as `routeCheck` on every flight. `track` is the heading (falls back to `true_heading`).

## Candidate filter (before any route lookup)

Callsign must match `^[A-Z]{3}\d{1,4}[A-Z]{0,2}$` (3-letter ICAO airline designator + flight id; this drops registrations such as `G-ABCD`/`N123AB` and most GA). Dropped: military flag (`dbFlags & 1`), numeric altitude <= 5000 ft or "ground", ground speed < 100 kt, emitter category not A3/A4/A5 unless the ICAO type is in the local airliner table (`server/aircraft-types.mjs`, includes turboprops like ATR72/Dash 8), and these prefixes:

- Cargo/package operators: FDX UPS GTI CLX ABX ATN BOX DHK DHL PAC CKS QAC TAY MPH CAO CKK CSS SQC BCS EAT SWN NCA LCO AJT ICL GEC ABW CJT KFS SRR MTN NPT SOO RCF ADB FHY. (AIC = Air India is passenger, so it is not excluded.)
- Military/government/business-jet look-alikes: RCH CNV PAT SAM RRR HAF GAF AIO BAF IAM FAF NAF ASY CFC MMF PLF EJA LXJ XAA VJT EJM TVJ JTL NJE LEE KNIGHT.

Limitations: some cargo operators fly under passenger-airline callsigns (e.g. freighter flights of passenger airlines) and cannot be told apart from position data alone; this list is not exhaustive.

## Operations notes

- adsb.lol unkeyed budget is 500/day/IP. The API keeps an in-process daily budget (450), caches each nearby response 45 s (rounded centre 0.1 deg, radius 10 km), coalesces in-flight duplicates, and limits each client IP to 30 requests/min.
- Optional key: adsb.lol supports `x-api-key` but this code does not need or send one. (Not implemented to keep the key-less path simple; add via env on the server if the daily limit becomes a problem.)
- Flight ids for live flights are `live:{callsign}:{icao24 hex}:{origin ICAO}-{dest ICAO}:{UTC date}`: stable across refetches so the client `exclude` set works.

## Attribution text (OurAirports)

Airport data: OurAirports (https://ourairports.com/data/), released to the Public Domain. Provided without warranty. Regenerate with `node scripts/build-airports.mjs`.
