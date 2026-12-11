// Coverage probe: node scripts/coverage.mjs [panoramax|mapillary]   (mapillary needs MAPILLARY_TOKEN, a free client token)
const which = process.argv[2] ?? 'panoramax', token = process.env.MAPILLARY_TOKEN;
const cities = { Pune: [18.5204, 73.8567], Mumbai: [19.076, 72.8777], Bangalore: [12.9716, 77.5946], Delhi: [28.6139, 77.209], Paris: [48.8566, 2.3522] };
for (const [name, [lat, lng]] of Object.entries(cities)) {
  const out = [];
  for (const r of [200, 1000, 3000]) {
    let items = [];
    if (which === 'panoramax') {
      const d = await (await fetch(`https://api.panoramax.xyz/api/search?limit=100&place_position=${lng},${lat}&place_distance=0-${r}`)).json();
      items = d.features.map((f) => ({ pano: f.properties['pers:interior_orientation']?.field_of_view === 360 }));
    } else {
      const dl = r / 111320, dn = r / (111320 * Math.cos((lat * Math.PI) / 180));
      const bbox = [lng - dn, lat - dl, lng + dn, lat + dl].join(',');
      const d = await (await fetch(`https://graph.mapillary.com/images?fields=id,is_pano&bbox=${bbox}&limit=2000`, { headers: { Authorization: `OAuth ${token}` } })).json();
      items = d.data ?? [];
      items = items.map((i) => ({ pano: i.is_pano }));
    }
    out.push(`${r}m: ${items.length} (${items.filter((i) => i.pano).length} 360)`);
  }
  console.log(name.padEnd(10), out.join('   '));
}
