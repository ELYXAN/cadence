// Baut eine Grafik-Einblendung aus JSON und ihre Animation. Dieselbe Datei läuft beim Rendern (HyperFrames springt
// Bild für Bild durch die pausierte Timeline) und als Live-Vorschau in der Oberfläche (dort läuft sie in Schleife).
const G = JSON.parse(document.getElementById("daten").textContent);
const buehne = document.getElementById("inhalt");
const el = (cls, parent = buehne, text = null) => {
  const e = document.createElement("div");
  e.className = cls;
  if (text !== null) e.textContent = text;
  parent.appendChild(e);
  return e;
};
const maske = (cls, parent, text) => el(cls, el("maske", parent), text);
// Schriftgröße nach Zeichenzahl: messen ginge erst nach dem Laden der Schrift, das wäre beim Rendern nicht verlässlich
const passend = (e, text, max, breite, faktor = 0.64) => { e.style.fontSize = `${Math.min(max, Math.floor(breite / (Math.max(1, text.length) * faktor)))}px`; };

const tl = gsap.timeline({ paused: true });
const rein = (e, t, d = 0.6) => tl.fromTo(e, { yPercent: 130 }, { yPercent: 0, duration: d, ease: "power4.out" }, t);
const raus = (e, t) => tl.to(e, { yPercent: -130, duration: 0.4, ease: "power3.in" }, t);
const ende = G.dauer - 0.65;

// Zahl hochzählen: über textContent, denn beim Springen in der Timeline laufen keine onUpdate-Funktionen
const zaehlen = (e, ziel, t, d) => {
  const stellen = Number.isInteger(ziel) ? 0 : 1;
  const text = (v) => Number(v).toLocaleString("de-DE", { minimumFractionDigits: stellen, maximumFractionDigits: stellen });
  e.style.minWidth = `${text(ziel).length * 0.62}em`;
  tl.fromTo(e, { textContent: 0 }, { textContent: ziel, duration: d, ease: "power2.out", modifiers: { textContent: text } }, t);
};

function linksUnten() {
  const schatten = el("schatten"), block = el("block"), linie = el("linie", block), spalte = el("spalte", block);
  tl.fromTo(schatten, { opacity: 0 }, { opacity: 1, duration: 0.5, ease: "power2.out" }, 0)
    .fromTo(linie, { scaleY: 0 }, { scaleY: 1, duration: 0.5, ease: "power3.out" }, 0.1)
    .to(linie, { scaleY: 0, duration: 0.35, ease: "power3.in" }, ende + 0.15)
    .to(schatten, { opacity: 0, duration: 0.35 }, ende + 0.25);
  return { block, spalte };
}

const VORLAGEN = {
  kapitel() {
    const { block, spalte } = linksUnten();
    const m = document.createElement("div");
    m.className = "maske";
    block.prepend(m);
    const nr = el("nr", m, G.nr), label = maske("label", spalte, "Kapitel"), titel = maske("titel", spalte, G.titel);
    passend(titel, G.titel, 88, 1350);
    rein(nr, 0.2); rein(label, 0.35, 0.5); rein(titel, 0.42);
    [titel, label, nr].forEach((e) => raus(e, ende));
  },
  spiel() {
    const { spalte } = linksUnten();
    const titel = maske("titel", spalte, G.titel);
    passend(titel, G.titel, 104, 1500);
    rein(titel, 0.25); raus(titel, ende);
    if (G.zeile) { const z = maske("label", spalte, G.zeile); rein(z, 0.42, 0.5); raus(z, ende); }
  },
  zaehler() {
    const { spalte } = linksUnten();
    const label = maske("label", spalte, G.titel), reihe = el("reihe", el("maske", spalte));
    const zahl = el("zahl", reihe, "0");
    if (G.einheit) el("einheit", reihe, G.einheit);
    rein(label, 0.25, 0.5); rein(reihe, 0.35); zaehlen(zahl, G.wert, 0.4, 1.4);
    raus(label, ende); raus(reihe, ende);
  },
  fortschritt() {
    const { spalte } = linksUnten();
    const label = maske("label", spalte, G.titel), reihe = el("reihe", el("maske", spalte));
    const zahl = el("zahl", reihe, "0");
    zahl.style.fontSize = "150px";
    el("einheit", reihe, `von ${G.ziel.toLocaleString("de-DE")}${G.einheit ? ` ${G.einheit}` : ""}`).style.fontSize = "60px";
    const schiene = el("schiene", spalte), f = el("fuellung", schiene);
    rein(label, 0.25, 0.5); rein(reihe, 0.35); zaehlen(zahl, G.wert, 0.5, 1.6);
    tl.fromTo(schiene, { opacity: 0 }, { opacity: 1, duration: 0.4 }, 0.4)
      .fromTo(f, { scaleX: 0 }, { scaleX: Math.min(1, G.wert / G.ziel), duration: 1.6, ease: "power2.out" }, 0.5)
      .to(schiene, { opacity: 0, duration: 0.3 }, ende);
    raus(label, ende); raus(reihe, ende);
  },
  liste() {
    const schatten = el("schatten links"), block = el("block"), spalte = el("spalte", block);
    tl.fromTo(schatten, { opacity: 0 }, { opacity: 1, duration: 0.5 }, 0).to(schatten, { opacity: 0, duration: 0.4 }, ende + 0.2);
    const titel = maske("titel", spalte, G.titel);
    passend(titel, G.titel, 80, 1150);
    titel.parentElement.style.marginBottom = "22px";
    rein(titel, 0.2); raus(titel, ende);
    G.punkte.forEach((p, i) => {
      const zeile = maske("punkt", spalte, null);
      zeile.append(Object.assign(document.createElement("b"), { textContent: i + 1 }), Object.assign(document.createElement("span"), { textContent: p }));
      passend(zeile.lastChild, p, 54, 1050, 0.56);
      rein(zeile, 0.6 + i * 0.8, 0.55); raus(zeile, ende);
    });
  },
  trophaee() {
    const dunkel = el("dunkel"), schein = el("schein"), pokal = el("pokal"), text = el("mitte");
    pokal.innerHTML = document.getElementById("pokal").innerHTML;
    const titel = maske("titel", text, G.titel);
    passend(titel, G.titel, 112, 1600);
    tl.fromTo(dunkel, { opacity: 0 }, { opacity: 1, duration: 0.4 }, 0)
      .fromTo(pokal, { y: 90, scale: 0.82, opacity: 0, transformOrigin: "50% 100%" }, { y: 0, scale: 1, opacity: 1, duration: 0.7, ease: "back.out(1.5)" }, 0.2)
      .fromTo(schein, { scale: 0.3, opacity: 0 }, { scale: 1, opacity: 1, duration: 0.9, ease: "power3.out" }, 0.35)
      .fromTo(pokal.querySelector(".glanz"), { attr: { x: -60 } }, { attr: { x: 370 }, duration: 0.9, ease: "power1.inOut" }, 0.85)
      .to(schein, { scale: 1.12, duration: 2.3, ease: "sine.inOut" }, 1.3);
    rein(titel, 0.75);
    if (G.zeile) rein(maske("label", text, G.zeile), 0.95, 0.55);
    tl.to([pokal, schein, text], { opacity: 0, y: -30, duration: 0.35, ease: "power2.in" }, G.dauer - 0.5)
      .to(dunkel, { opacity: 0, duration: 0.4 }, G.dauer - 0.4);
  },
};
VORLAGEN[G.vorlage]();
window.__timelines = window.__timelines || {};
window.__timelines.grafik = tl;

if (G.vorschau) {
  const stage = document.getElementById("stage");
  const fit = () => { stage.style.transform = `scale(${innerWidth / 1920})`; };
  addEventListener("resize", fit);
  fit();
  tl.repeat(-1).repeatDelay(0.6).play();
}
