(() => {
const $ = i => document.getElementById(i);
const NOMS = { dechets: 'Déchets', pollution: 'Pollution', securite: 'Sécurité', attente: 'En attente', cours: 'En cours', resolu: 'Résolu' };
const opts = o => o.map(([v, t]) => `<option value="${v}">${t}</option>`).join('');
const uc = document.createElement('aside'); uc.id = 'uc';
uc.innerHTML = `<h2>Périmètre d'analyse</h2>
<select id="fp" aria-label="Période">${opts([['','Toute la période'],['jour',"Aujourd'hui"],['semaine','Cette semaine'],['mois','Ce mois'],['annee','Cette année'],['perso','Période personnalisée (dates ci-dessous)']])}</select>
<div class="g"><input type="date" id="fa" aria-label="Du"><input type="date" id="fb" aria-label="Au"></div>
<select id="fc" aria-label="Commune"><option value="">Toutes les communes</option></select>
<input id="fq" placeholder="Rechercher un quartier">
<div class="g"><select id="ft" aria-label="Catégorie">${opts([['','Toutes catégories'],['dechets','Déchets'],['pollution','Pollution'],['securite','Sécurité']])}</select>
<select id="fs" aria-label="Statut">${opts([['','Tous statuts'],['attente','En attente'],['cours','En cours'],['resolu','Résolu'],['anciens','Non résolus, plus de 7 jours'],['miens','Mes signalements']])}</select></div>
<select id="fr" aria-label="Proximité">${opts([['','Toute distance'],['500','À 500 m de moi'],['1000','À 1 km de moi'],['5000','À 5 km de moi']])}</select>
<div id="kpi" class="g"></div>
<h2>Évolution mensuelle (date déclarée)</h2><div class="chart-container"><canvas id="ct"></canvas></div>
<h2>Catégories et quartiers</h2><div id="gr"></div>
<h2>Communes (position du point dans les limites)</h2><div id="lc"></div>
<h2>Zones récurrentes (3 signalements ou plus par maille de 0,0025°)</h2><div id="lz"></div>
<h2>Signalements récents</h2><div id="lr"></div><p id="hi"></p>
<div class="g"><button id="x1">Exporter CSV</button><button id="x2">Exporter GeoJSON</button></div><button id="x3">Rapport PDF (impression)</button>`;
document.body.append(uc);
$('gr').append($('chartTypes').parentNode, $('chartQuartiers').parentNode);

const bouton = (texte, action) => { const b = document.createElement('button'); b.type = 'button'; b.textContent = texte; b.onclick = action; return b; };
const t = bouton('Tableau', () => uc.classList.toggle('on')); t.className = 'ui-btn'; t.id = 'uc-t';
document.querySelector('.ui-controls').prepend(t);

const topo = L.tileLayer('https://{s}.tile.opentopomap.org/{z}/{x}/{y}.png', { maxNativeZoom: 17, maxZoom: 22, attribution: '&copy; contributeurs OpenStreetMap, SRTM | OpenTopoMap (CC-BY-SA)' });
const chaleur = L.heatLayer([], { radius: 28, blur: 20 });
const couches = L.control.layers({ OpenStreetMap: window.osm, Topographique: topo }, { Signalements: markers, 'Carte de chaleur': chaleur }, { position: 'bottomright' }).addTo(map);

const cache = new Map();
function commune(d) {
  const k = d.lat + ',' + d.lng; if (cache.has(k)) return cache.get(k);
  let nom = 'Hors limites';
  for (const f of window.COMMUNES || []) {
    const g = f.geometry;
    for (const p of g.type === 'Polygon' ? [g.coordinates] : g.coordinates) {
      let dedans = false;
      for (const r of p) for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
        const [x1, y1] = r[i], [x2, y2] = r[j];
        if ((y1 > d.lat) !== (y2 > d.lat) && d.lng < (x2 - x1) * (d.lat - y1) / (y2 - y1) + x1) dedans = !dedans;
      }
      if (dedans) nom = f.properties['Noms des communes'];
    }
  }
  if (window.COMMUNES) cache.set(k, nom);
  return nom;
}
const iso = x => x.toLocaleDateString('sv');
function bornes() {
  const n = new Date(), p = $('fp').value;
  if (!p) return ['', '9999'];
  if (p === 'perso') return [$('fa').value, $('fb').value || '9999'];
  if (p === 'semaine') n.setDate(n.getDate() - (n.getDay() + 6) % 7);
  if (p === 'mois') n.setDate(1);
  if (p === 'annee') n.setMonth(0, 1);
  return [iso(n), iso(new Date())];
}
function filtrer(source) {
  const [a, b] = bornes(), c = $('fc').value, q = $('fq').value.trim().toLowerCase(), type = $('ft').value, s = $('fs').value, r = +$('fr').value;
  const vieux = iso(new Date(Date.now() - 7 * 864e5));
  return source.filter(d => {
    const st = d.status || 'attente', date = d.date || '';
    return date >= a && date <= b && (!c || commune(d) === c) && (!q || String(d.quartier).toLowerCase().includes(q)) && (!type || d.type === type)
      && (!s || (s === 'miens' ? currentUser && d.userId === currentUser.uid : s === 'anciens' ? st !== 'resolu' && date < vieux : st === s))
      && (!r || (userPos && map.distance(userPos, [d.lat, d.lng]) <= r));
  });
}
function voir(d) {
  uc.classList.remove('on');
  const m = markers.getLayers().find(x => x.getLatLng().lat === d.lat && x.getLatLng().lng === d.lng);
  if (m) markers.zoomToShowLayer(m, () => m.openPopup());
}
async function historique(id) {
  try {
    const s = await db.collection('signalements').doc(id).collection('historique').orderBy('le').get();
    $('hi').textContent = 'Historique : ' + (s.docs.map(x => { const h = x.data(); return `${h.le.toDate().toLocaleString('fr')}, ${NOMS[h.ancien]} → ${NOMS[h.nouveau]}`; }).join(' ; ') || 'aucun changement enregistré');
  } catch { $('hi').textContent = 'Historique inaccessible'; }
}

const base = refresh; let tendance, pret = false;
refresh = function () {
  const tout = data, liste = filtrer(tout);
  data = liste; try { base(); } finally { data = tout; }
  if (window.coucheCommunes && !pret) {
    pret = true; couches.addOverlay(window.coucheCommunes, 'Limites communales');
    $('fc').append(...window.COMMUNES.map(f => new Option(f.properties['Noms des communes'])));
  }
  const nb = s => liste.filter(d => (d.status || 'attente') === s).length;
  $('kpi').innerHTML = [['Total', liste.length], ['En attente', nb('attente')], ['En cours', nb('cours')], ['Résolus', nb('resolu')]]
    .map(([k, v]) => `<div class="k">${k}<b>${erreurData ? '?' : v}</b></div>`).join('') + (erreurData ? '<p>Erreur de chargement des données.</p>' : '');
  const points = liste.filter(d => Number.isFinite(d.lat) && Number.isFinite(d.lng));
  const xy = points.map(d => [d.lat, d.lng, 1]);
  if (chaleur._map) chaleur.setLatLngs(xy); else chaleur._latlngs = xy;

  const mois = {}, rang = {}, mailles = {};
  liste.forEach(d => { const m = String(d.date).slice(0, 7); mois[m] = (mois[m] || 0) + 1; });
  points.forEach(d => {
    const c = commune(d); rang[c] = (rang[c] || 0) + 1;
    (mailles[Math.floor(d.lat / .0025) + ',' + Math.floor(d.lng / .0025)] ??= []).push(d);
  });
  const cles = Object.keys(mois).sort();
  tendance?.destroy();
  tendance = new Chart($('ct'), { type: 'line', data: { labels: cles, datasets: [{ label: 'Signalements', data: cles.map(k => mois[k]), borderColor: '#C6A15B' }] }, options: { maintainAspectRatio: false, scales: { y: { beginAtZero: true, ticks: { precision: 0 } } } } });
  $('lc').innerHTML = Object.entries(rang).sort((a, b) => b[1] - a[1]).map(([c, v]) => `${escapeHtml(c)} : ${v}<div class="bar" style="width:${100 * v / points.length}%"></div>`).join('') || 'Aucun signalement';
  $('lz').replaceChildren(...Object.values(mailles).filter(z => z.length >= 3).sort((a, b) => b.length - a.length).slice(0, 5).map(z => bouton(`${z[0].quartier} : ${z.length} signalements`, () => voir(z[0]))));
  $('lr').replaceChildren(...[...liste].sort((a, b) => (b.date + b.heure).localeCompare(a.date + a.heure)).slice(0, 8)
    .map(d => bouton(`${d.date}, ${d.quartier}, ${NOMS[d.type]}, ${NOMS[d.status || 'attente']}`, () => { voir(d); if (['gestionnaire', 'admin'].includes(monRole)) historique(d.id); })));
};

uc.querySelectorAll('select,input').forEach(e => e.oninput = () => { if (e.id === 'fr' && e.value) { choisi = null; lancerLocalisation(); } refresh(); });
const exporte = f => { const tout = data; data = filtrer(tout); try { exporter(f); } finally { data = tout; } };
$('x1').onclick = () => exporte('csv'); $('x2').onclick = () => exporte('geojson'); $('x3').onclick = () => window.print();

// Parcours citoyen : position choisie sur la carte et vérification avant envoi
let choisi = null;
const placer = bouton('Placer le point sur la carte', () => {
  if ($('editId').value) return showFlash('La position d’un dossier existant ne change pas');
  $('modalForm').style.display = 'none'; showFlash('Touchez la carte à l’endroit du problème');
  map.once('click', e => { choisi = userPos = e.latlng; $('modalForm').style.display = 'flex'; });
});
$('descInput').before(placer);
map.on('locationfound', () => { if (choisi) userPos = choisi; refresh(); });
const ouvrir = ouvrirModal; ouvrirModal = () => { choisi = null; ouvrir(); };
const fermer = fermerModal; fermerModal = () => { choisi = null; fermer(); };
const envoyer = soumettreSignalement;
soumettreSignalement = () => {
  const q = $('quartierSelect').value === 'Autres' ? $('autreQuartier').value : $('quartierSelect').value;
  const ou = $('editId').value ? 'inchangée' : userPos ? `${userPos.lat.toFixed(5)}, ${userPos.lng.toFixed(5)}` : 'non définie';
  if (confirm(`Envoyer ce signalement ?\nCatégorie : ${NOMS[$('typeSelect').value]}\nQuartier : ${q}\nPosition : ${ou}`)) return envoyer();
};
map.invalidateSize(); refresh();
})();
map.attributionControl.addAttribution('Données géospatiales : Géoportail Togo');
