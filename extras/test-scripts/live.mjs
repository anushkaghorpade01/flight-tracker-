import { createDefaultApi } from '/Users/anushkaghorpade/Desktop/sky-game/server/create-default.mjs';
const api = createDefaultApi();
const [lat, lng] = process.argv.slice(2).map(Number);
const res = { status: 0, headers: {}, setHeader() {}, writeHead(s) { this.status = s; }, end(b) { this.body = b; } };
await api.handle({ url: `/api/flights/nearby?lat=${lat}&lng=${lng}&radiusKm=${process.argv[4]||150}`, method: 'GET', headers: {}, socket: { remoteAddress: '1.1.1.1' } }, res);
const j = JSON.parse(res.body); console.log(res.status, j.ok, j.error ?? '', j.candidates?.length);
for (const f of j.candidates ?? []) console.log(f.callsign, f.flightNumber, f.origin.iata, '->', f.destination.iata, f.aircraft.icaoType, f.altitudeFt, 'ft', f.groundSpeedKt, 'kt hdg', f.headingDeg, JSON.stringify(f.routeCheck));
