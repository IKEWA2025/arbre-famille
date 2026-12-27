import * as Coffre from "./coffre.js?v=7";

// ---------- Outils ----------
const $ = s => document.querySelector(s);
const SVG = "http://www.w3.org/2000/svg";
function poser(e, attrs, enfants) {
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k.startsWith("on")) e.addEventListener(k.slice(2), v);
    else if (k === "value") e.value = v;
    else e.setAttribute(k, v === true ? "" : v);
  }
  e.append(...enfants.flat(9).filter(x => x != null && x !== false));
  return e;
}
const h = (n, a, ...c) => poser(document.createElement(n), a, c);
const s = (n, a, ...c) => poser(document.createElementNS(SVG, n), a, c);
const simple = t => (t || "").normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
const an = d => (/\d{4}/.exec(d || "") || [""])[0];
const pluriel = (n, m) => `${n} ${m}${n > 1 ? "s" : ""}`;
let minuterie;
function dire(t) {
  const m = $("#message"); m.textContent = t; m.classList.add("vu");
  clearTimeout(minuterie); minuterie = setTimeout(() => m.classList.remove("vu"), 4500);
}
const memoire = {
  lire(k, l = localStorage) { try { return l.getItem("arbre-" + k); } catch { return null; } },
  ecrire(k, v, l = localStorage) { try { v == null ? l.removeItem("arbre-" + k) : l.setItem("arbre-" + k, v); } catch { /* navigation privée */ } },
};

// ---------- GitHub : lecture et enregistrement ----------
const surGithub = location.hostname.endsWith(".github.io");
const DEPOT = surGithub ? `${location.hostname.split(".")[0]}/${location.pathname.split("/")[1]}` : "IKEWA2025/arbre-famille";
const API = `https://api.github.com/repos/${DEPOT}/contents/donnees.json`;

const demander = (u, o) => fetch(u, o).catch(() => { throw new Error("HORS_LIGNE"); });

async function charger(jeton) {
  if (jeton || surGithub) {
    try {
      const r = await demander(`${API}?t=${Date.now()}`, { cache: "no-store", headers: { Accept: "application/vnd.github+json", ...(jeton && { Authorization: `Bearer ${jeton}` }) } });
      if (r.ok) { const j = await r.json(); return { coffre: JSON.parse(new TextDecoder().decode(Coffre.deb64(j.content))), sha: j.sha }; }
      if (jeton) throw new Error(r.status === 401 ? "JETON_REFUSE" : "GITHUB_" + r.status);
    } catch (e) { if (jeton) throw e; }
  }
  const r = await demander(`donnees.json?t=${Date.now()}`, { cache: "no-store" });
  if (!r.ok) throw new Error("LECTURE");
  return { coffre: await r.json(), sha: null };
}

const situation = Coffre.situation;
const SITUATIONS = { V: "En vie", D: "Décédé", P: "Perdu de vue", "?": "Non indiqué" };
const motSituation = p => situation(p) === "D" && p.sexe === "F" ? "Décédée" : situation(p) === "P" && p.sexe === "F" ? "Perdue de vue" : SITUATIONS[situation(p)];
const E = { session: null, jeton: null, d: null, par: new Map(), enfants: new Map() };
const moi = () => (E.session && E.d.acces[E.session.id]) || { nom: "", role: "visiteur" };
/** Nom affiché et noté dans l'historique : avec un code partagé, chacun donne son prénom. */
const quiSuisJe = () => (moi().partage && memoire.lire("prenom")) || (moi().role === "lecture" ? "" : moi().nom);
const toutVoir = () => !!E.session;
const peutModifier = () => ["modif", "admin"].includes(moi().role);
const estAdmin = () => moi().role === "admin";

function indexer() {
  E.par = new Map(E.d.personnes.map(p => [p.id, p]));
  E.enfants = new Map();
  for (const p of E.d.personnes) if (E.par.has(p.parent)) E.enfants.set(p.parent, [...(E.enfants.get(p.parent) || []), p]);
}
const enfants = p => E.enfants.get(p.id) || [];
const parent = p => E.par.get(p.parent);
const lignee = p => { const l = []; for (let q = p; q && !l.includes(q); q = parent(q)) l.unshift(q); return l; };
const descendDe = (p, a) => lignee(p).includes(a);

const envoyer = (coffre, sha, jeton) => demander(API, {
  method: "PUT", headers: { Authorization: `Bearer ${jeton}`, Accept: "application/vnd.github+json" },
  body: JSON.stringify({ message: "Mise à jour de l'arbre", sha, content: Coffre.b64(new TextEncoder().encode(JSON.stringify(coffre))) }),
});

/** Applique un changement à la dernière version en ligne, puis l'enregistre. */
async function enregistrer(changement, jeton = E.jeton) {
  if (!peutModifier()) throw new Error("LECTURE_SEULE");
  if (!jeton) throw new Error("NON_ACTIVE");
  for (let essai = 0; essai < 4; essai++) {
    const { coffre, sha } = await charger(jeton);
    const { donnees } = await Coffre.lire(coffre, E.session);
    await changement(donnees, coffre);
    donnees.journal = donnees.journal.slice(0, 300);
    await Coffre.ecrire(coffre, donnees, jeton);
    const r = await envoyer(coffre, sha, jeton);
    if (r.ok) { E.d = donnees; E.jeton = jeton; indexer(); return; }
    if (r.status !== 409) throw new Error(r.status === 401 ? "JETON_REFUSE" : "GITHUB_" + r.status);
    await new Promise(f => setTimeout(f, 400 + 600 * essai));   // quelqu'un d'autre vient d'enregistrer
  }
  throw new Error("OCCUPE");
}
const ERREURS = {
  HORS_LIGNE: "Pas de connexion à Internet. Rien n'a été enregistré.",
  NON_ACTIVE: "L'enregistrement n'est pas encore activé. Ouvrez Administration pour l'activer.",
  JETON_REFUSE: "GitHub refuse la clé d'enregistrement : elle est fausse ou expirée. Remplacez-la dans Administration.",
  GITHUB_403: "La clé n'a pas le droit d'écrire. Elle doit avoir « Contents : Read and write ».",
  GITHUB_404: "La clé ne donne pas accès au dépôt du site. Vérifiez le dépôt choisi en la créant.",
  ACCES_RETIRE: "Votre code a été retiré. Demandez-en un nouveau.",
  OCCUPE: "Quelqu'un d'autre enregistre en ce moment. Réessayez dans une minute.",
  LECTURE_SEULE: "Votre code permet seulement de regarder l'arbre.",
};
const expliquer = e => ERREURS[e.message] || (e.message.startsWith("!") ? e.message.slice(1) : "Le changement n'a pas pu être enregistré. Réessayez.");
const noter = (d, quoi, p, avant, apres) => d.journal.unshift({ n: crypto.randomUUID(), quand: new Date().toISOString(), qui: quiSuisJe(), quoi, id: p.id, nom: p.nom, avant, apres });

// ---------- Cernes : un anneau par génération, un point par personne ----------
const onde = a => 1 + .03 * Math.sin(2 * a + 1) + .018 * Math.sin(3 * a + .4) + .01 * Math.sin(5 * a);
function cernes(svg, noeuds, { surPoint, surVol, classe = () => "", chemin = new Set() } = {}) {
  const fils = noeuds.map(() => []), racines = [];
  noeuds.forEach((n, i) => (n.p >= 0 ? fils[n.p] : racines).push(i));
  const poids = i => fils[i].length ? fils[i].reduce((t, j) => t + poids(j), 0) : 1;
  const total = racines.reduce((t, i) => t + poids(i), 0), max = Math.max(...noeuds.map(n => n.g));
  const R = g => max < 2 ? 0 : 490 * ((g - 1) / (max - 1)) ** .85, pos = [];
  const xy = (a, r) => [500 + Math.cos(a) * r * onde(a), 500 + Math.sin(a) * r * onde(a)];
  (function placer(l, debut, prof) {
    for (const i of l) { const w = poids(i) / total * 2 * Math.PI; pos[i] = { a: debut + w / 2, r: R(noeuds[i].g) }; placer(fils[i], debut, prof + 1); debut += w; }
  })(racines, -2.4, 0);
  svg.setAttribute("viewBox", "-30 -30 1060 1060");
  const anneaux = [];
  for (let g = 2; g <= max; g++) {
    let d = ""; for (let k = 0; k < 120; k++) d += (k ? "L" : "M") + xy(k / 120 * 2 * Math.PI, R(g)).map(v => v.toFixed(1)).join(" ");
    anneaux.push(s("path", { class: `cerne d${g - 1}`, d: d + "Z" }));
  }
  const traits = noeuds.map((n, i) => {
    if (n.p < 0) return null;
    const a = pos[n.p], b = pos[i], m = (a.r + b.r) / 2;
    const c = [xy(a.a, a.r), xy(a.a, m), xy(b.a, m), xy(b.a, b.r)].map(v => v.map(x => x.toFixed(1)).join(" "));
    return { l: chemin.has(i), e: s("path", { class: "branche" + (chemin.has(i) ? " lignee" : ""), d: `M${c[0]}C${c[1]} ${c[2]} ${c[3]}` }) };
  }).filter(Boolean).sort((a, b) => a.l - b.l).map(x => x.e);
  const points = noeuds.map((n, i) => {
    const [cx, cy] = xy(pos[i].a, pos[i].r);
    return s("circle", { class: "point" + classe(i) + (n.g === 1 ? " centre" : "") + (chemin.has(i) ? " lignee" : ""), cx: cx.toFixed(1), cy: cy.toFixed(1), r: n.g === 1 ? 13 : chemin.has(i) ? 9 : 6,
      ...(surPoint && { onclick: () => surPoint(i), onpointerenter: () => surVol(i), onpointerleave: () => surVol(-1) }) });
  });
  svg.replaceChildren(s("g", {}, anneaux), s("g", { class: "branches" }, traits), s("g", { class: "points" }, points));
}

// ---------- Textes sur les personnes ----------
function dates(p) {
  const n = p.naissance.startsWith("vers") ? p.naissance : an(p.naissance), d = an(p.deces), e = p.sexe === "F" ? "e" : "";
  if (d) return `${n || "?"} – ${d}, décédé${e}`;
  const mort = { D: "décédé" + e, V: "en vie", P: "perdu" + e + " de vue", "?": "" }[situation(p)];
  if (!n) return mort;
  const ne = `né${p.sexe ? e : "(e)"} ${n.startsWith("vers") ? "" : "en "}${n}`;
  return mort ? `${ne}, ${mort}` : ne;
}
const sous = p => `Génération ${p.generation}${dates(p) ? ", " + dates(p) : ""}`;
function chercher(texte, liste = E.d.personnes) {
  const mots = simple(texte).split(/\s+/).filter(Boolean);
  return liste.filter(p => { const t = simple(`${p.nom} ${p.code} ${p.conjoint}`); return mots.every(m => t.includes(m)); });
}
const ligneePreferee = () => E.par.get(memoire.lire("moi")) || E.par.get(moi().personne);

// ---------- Pages ----------
const vue = { arbre: null, choisie: null, seule: true, ouverts: new Set(), z: 1, x: 0, y: 0 };
const PAGES = {
  accueil: ["Accueil", pageAccueil], arbre: ["Arbre", pageArbre], liste: ["Liste", pageListe],
  verifier: ["À vérifier", pageVerifier, peutModifier], admin: ["Administration", pageAdmin, peutModifier],
};
function afficher() {
  if (!E.d) return;
  let nom = location.hash.slice(1);
  if (!PAGES[nom] || (PAGES[nom][2] && !PAGES[nom][2]())) nom = "accueil";
  $("#entree").hidden = nom !== "accueil";
  $("footer").hidden = nom === "arbre";
  $("#sortir").hidden = !peutModifier();
  $("#gerer").hidden = peutModifier();
  $("#menu").replaceChildren(...Object.entries(PAGES).filter(([, p]) => !p[2] || p[2]()).map(([k, p]) => h("a", { href: "#" + k, "aria-current": k === nom && "page" }, p[0])));
  $("#page").replaceChildren(...[PAGES[nom][1]()].flat());
  if (nom === "arbre") vue.demarrer();
}
const avisActivation = () => peutModifier() && !E.jeton && h("div", { class: "avis" }, h("span", {}, "On ne peut pas encore enregistrer de changement sur ce site."), estAdmin() ? h("a", { href: "#admin" }, "Activer l'enregistrement") : "La personne qui gère le site doit l'activer.");

function pageAccueil() {
  const clan = E.d.personnes.filter(p => p.arbre === E.d.arbres[0]), rang = new Map(clan.map((p, i) => [p.id, i]));
  const pref = ligneePreferee(), chemin = new Set(pref ? lignee(pref).map(p => rang.get(p.id)) : []);
  const legende = h("p", { class: "sous-cernes" });
  const normal = () => legende.textContent = pref && pref.arbre === E.d.arbres[0] ? `En jaune, la lignée de ${pref.nom}.` : "Touchez un point pour voir la personne.";
  normal();
  const dessin = s("svg", { class: "cernes", role: "img", "aria-label": `Les ${clan.length} personnes du clan, un cerne par génération` });
  if (clan.length) cernes(dessin, clan.map(p => ({ p: rang.get(p.parent) ?? -1, g: p.generation })), {
    chemin, classe: i => " s" + situation(clan[i]).replace("?", "N"), surPoint: i => ouvrirFiche(clan[i]), surVol: i => i < 0 ? normal() : legende.textContent = `${clan[i].nom}. ${sous(clan[i])}` });
  const res = h("div", { class: "resultats", hidden: true });
  const champ = h("input", { id: "chercher", type: "search", placeholder: "Un nom ou un prénom", autocomplete: "off", oninput: () => {
    const l = champ.value.trim() ? chercher(champ.value).slice(0, 12) : null;
    res.hidden = !l;
    if (l) res.replaceChildren(...(l.length ? l.map(p => h("button", { type: "button", onclick: () => { res.hidden = true; ouvrirFiche(p); } }, p.nom, h("span", {}, sous(p)))) : [h("p", { class: "vide" }, "Personne ne porte ce nom dans l'arbre.")]));
  } });
  const explorer = () => { vue.choisie = null; vue.arbre = null; location.hash = "arbre"; };
  $("#recherche").replaceChildren(h("h2", {}, quiSuisJe() ? `Mbolo ${quiSuisJe()}` : "Mbolo, bienvenue"), h("label", { for: "chercher" }, "Chercher une personne"), h("div", { class: "recherche" }, champ, res),
    h("button", { class: "principal", onclick: explorer }, "Voir tout l'arbre"), ...(peutModifier() ? [h("button", { onclick: () => formulaire(null, null) }, "Ajouter une personne")] : []), ...(pref ? [h("button", { onclick: () => montrer(pref) }, "Voir ma lignée")] : []));
  const tous = E.d.personnes, nb = k => tous.filter(p => situation(p) === k).length;
  const compte = (k, mot) => nb(k) > 0 && h("li", {}, h("button", { class: "texte", onclick: () => { filtres.vie = k; location.hash = "liste"; } }, h("i", { class: "pastille s" + (k === "?" ? "N" : k) }), h("strong", {}, String(nb(k))), " " + mot));
  return [
    h("section", { class: "accueil" }, h("div", { class: "accueil-grille" },
      h("div", {}, h("h2", { class: "grand" }, `${tous.length} personnes, de l'ancêtre aux enfants d'aujourd'hui`),
        h("p", { class: "intro" }, "Chaque cercle est une génération, chaque point une personne. Au centre, Eliré, né vers 1654."),
        h("ul", { class: "comptes" }, compte("V", "en vie"), compte("D", "décédés"), compte("?", "sans indication"), compte("P", "perdu de vue"))),
      h("div", {}, dessin, legende))),
    h("div", { class: "contenu" }, avisActivation(),
      h("section", { class: "bloc" }, h("h2", {}, "D'Eliré aux arrière-petits-enfants"), frise()),
      h("div", { class: "deux bloc" },
        h("section", {}, h("h2", {}, "Les branches de la famille"), h("ul", { class: "lignes" }, E.d.arbres.map(a => {
          const l = tous.filter(p => p.arbre === a), v = l.filter(p => situation(p) === "V").length;
          return h("li", {}, h("div", {}, h("h3", {}, a), h("p", { class: "gris" }, l.length ? `${pluriel(l.length, "personne")}, ${pluriel(Math.max(...l.map(p => p.generation)), "génération")}${v ? `, dont ${v} en vie` : ""}` : "Encore personne dans cette branche")),
            l.length || peutModifier() ? h("button", { onclick: () => { vue.arbre = a; vue.choisie = null; location.hash = "arbre"; } }, "Ouvrir") : null);
        }))),
        blocParente()),
      h("div", { class: "deux bloc" }, toutVoir() ? blocAnniversaires() : null, blocMemoire())),
    h("section", { class: "peuple" }, h("div", {}, h("h2", { class: "grand" }, "Les Myènè, un peuple d'eau"),
      h("p", {}, "Six peuples partagent la langue myènè : les Mpongwè, les Orungu, les Nkomi, les Galwa, les Adyumba et les Enenga. Pêcheurs, navigateurs et commerçants, ils vivent entre l'océan, l'Estuaire, les lagunes et l'Ogooué."),
      h("p", {}, "Notre clan, Agwénkowa, est mpongwè, le peuple de l'Estuaire et de Libreville. Par ses mariages, la famille est aussi liée aux Enenga, aux Orungu, aux Nkomi et aux Galwa."))),
    h("section", { class: "contenu admin-accueil", id: "administrateur" }, h("div", {}, h("h2", {}, "Espace administrateur"),
      h("p", { class: "gris" }, peutModifier() ? "Vous pouvez modifier l'arbre : ouvrez une personne, puis « Modifier » ou « Ajouter un enfant »." : "Pour les membres de la famille qui corrigent un nom, ajoutent une naissance ou complètent une fiche. Il faut le code administrateur."),
      E.session && E.d.journal.length > 0 && h("div", {}, h("h3", {}, "Derniers changements"), listeJournal(E.d.journal.slice(0, 5), false))),
      peutModifier() ? h("div", { class: "actions" }, h("button", { class: "principal", onclick: () => { location.hash = "admin"; } }, "Ouvrir l'administration"), h("button", { onclick: () => formulaire(null, null) }, "Ajouter une personne")) : h("button", { class: "principal", onclick: demanderCode }, "Entrer le code administrateur")),
  ];
}

/** La lignée la plus longue du clan, une étape par génération. */
function frise() {
  const pref = ligneePreferee(), clan = E.d.personnes.filter(p => p.arbre === E.d.arbres[0]);
  const bout = pref && pref.arbre === E.d.arbres[0] ? pref : clan.filter(p => p.generation === Math.max(...clan.map(q => q.generation)))[0];
  if (!bout) return null;
  return h("ol", { class: "frise", tabindex: 0, "aria-label": "Une lignée, génération par génération" }, lignee(bout).map(p => h("li", { class: "s" + situation(p).replace("?", "N") }, lienP(p), h("span", { class: "gris" }, dates(p)))));
}
const MOIS = ["janvier", "février", "mars", "avril", "mai", "juin", "juillet", "août", "septembre", "octobre", "novembre", "décembre"];
const jourMois = d => { const m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(d || ""); return m && { j: +m[1], m: +m[2], a: +m[3] }; };
function blocAnniversaires() {
  const auj = new Date(), an0 = auj.getFullYear();
  const l = E.d.personnes.filter(p => situation(p) === "V" && jourMois(p.naissance)).map(p => {
    const n = jourMois(p.naissance); let d = new Date(an0, n.m - 1, n.j);
    if (d < new Date(an0, auj.getMonth(), auj.getDate())) d = new Date(an0 + 1, n.m - 1, n.j);
    return { p, d, age: d.getFullYear() - n.a, n };
  }).sort((a, b) => a.d - b.d).slice(0, 6);
  return h("section", {}, h("h2", {}, "Prochains anniversaires"), h("ul", { class: "lignes" }, l.map(x => h("li", {}, h("div", {}, lienP(x.p), h("p", { class: "gris" }, `${x.n.j === 1 ? "1er" : x.n.j} ${MOIS[x.n.m - 1]}, ${x.age} ans`))))));
}
function blocMemoire() {
  const cle = p => { const n = jourMois(p.deces); return n ? n.a * 400 + n.m * 32 + n.j : +an(p.deces) * 400; };
  const l = E.d.personnes.filter(p => p.deces).sort((a, b) => cle(b) - cle(a));
  return h("section", {}, h("h2", {}, "En mémoire"), h("ul", { class: "lignes" }, l.slice(0, 6).map(p => h("li", {}, h("div", {}, lienP(p), h("p", { class: "gris" }, [p.naissance, p.deces].filter(Boolean).join(" – ")))))),
    h("div", { class: "actions" }, h("button", { onclick: () => { filtres.vie = "D"; location.hash = "liste"; } }, "Voir tous les défunts")));
}
const parente = { a: "", b: "" };
function lienEntre(a, b) {
  if (a === b) return "C'est la même personne.";
  const la = lignee(a), lb = lignee(b), commun = la.filter(p => lb.includes(p)).at(-1);
  if (!commun) return "Aucun ancêtre commun n'est connu dans l'arbre.";
  const x = la.length - 1 - la.indexOf(commun), y = lb.length - 1 - lb.indexOf(commun);   // x : de a vers l'ancêtre, y : de b
  const g = (m, f) => a.sexe === "F" ? f : a.sexe === "H" ? m : `${m} ou ${f}`;
  const arr = n => "arrière-".repeat(n);
  const de = n => /^[AEIOUYÀÂÉÈÊÎÔÛH]/i.test(n) ? `d'${n}` : `de ${n}`;
  if (!x && y > 4) return `${a.nom} est l'ancêtre ${de(b.nom)}, ${y} générations plus tôt.`;
  if (!y && x > 4) return `${a.nom} descend ${de(b.nom)}, ${x} générations plus tard.`;
  let t;
  if (x === 0) t = y === 1 ? g("père", "mère") : arr(y - 2) + g("grand-père", "grand-mère");
  else if (y === 0) t = x === 1 ? g("fils", "fille") : arr(x - 2) + g("petit-fils", "petite-fille");
  else if (x === 1 && y === 1) t = g("frère", "sœur");
  else if (x === 1) t = y === 2 ? g("oncle", "tante") : arr(y - 3) + g("grand-oncle", "grand-tante");
  else if (y === 1) t = x === 2 ? g("neveu", "nièce") : arr(x - 3) + g("petit-neveu", "petite-nièce");
  else if (x === 2 && y === 2) t = g("cousin germain", "cousine germaine");
  else t = g("cousin", "cousine");
  return `${a.nom} : ${t} ${de(b.nom)}.${x && y ? ` Leur ancêtre commun est ${commun.nom}, à la génération ${commun.generation}.` : ""}`;
}
function blocParente() {
  const rep = h("p", { class: "reponse", role: "status" }), tous = [...E.d.personnes].sort((a, b) => a.nom.localeCompare(b.nom, "fr"));
  const choix = (k, titre) => {
    const id = "par-" + k, c = h("select", { id, onchange: () => { parente[k] = c.value; calculer(); } }, h("option", { value: "" }, "Choisir…"), tous.map(p => h("option", { value: p.id, selected: p.id === parente[k] }, `${p.nom} (génération ${p.generation})`)));
    return h("div", {}, h("label", { for: id }, titre), c);
  };
  const calculer = () => { const a = E.par.get(parente.a), b = E.par.get(parente.b); rep.textContent = a && b ? lienEntre(a, b) : "Choisissez deux personnes pour voir leur lien de parenté."; };
  calculer();
  return h("section", { id: "parente" }, h("h2", {}, "Quel lien entre nous ?"), h("div", { class: "parente" }, choix("a", "Première personne"), choix("b", "Deuxième personne")), rep);
}

const VERBES = { modif: "a modifié", ajout: "a ajouté", suppr: "a supprimé" };
const quand = d => new Date(d).toLocaleString("fr-FR", { day: "numeric", month: "long", hour: "2-digit", minute: "2-digit" });
function listeJournal(l, annulable) {
  if (!l.length) return h("p", { class: "gris" }, "Aucun changement pour l'instant. Les ajouts et corrections de la famille apparaîtront ici.");
  return h("ul", { class: "lignes" }, l.map(j => h("li", {}, h("div", {}, h("p", {}, `${j.qui} ${VERBES[j.quoi]} ${j.nom}`), annulable && j.quoi === "modif" && h("p", { class: "gris" }, Object.keys(j.avant).map(k => `${NOMS[k] || k} : ${montrerValeur(k, j.avant[k])} devient ${montrerValeur(k, j.apres[k])}`).join(" ; ")), h("p", { class: "gris" }, quand(j.quand))),
    annulable && h("button", { onclick: e => agir(e.target, d => annuler(d, j), "Changement annulé.") }, "Annuler"))));
}
const montrerValeur = (k, v) => k === "parent" ? (E.par.get(v)?.nom || "aucun") : v ? `« ${v} »` : "vide";

function annuler(d, j) {
  const p = d.personnes.find(x => x.id === j.id);
  if (j.quoi === "ajout") {
    if (!p) throw new Error("!Cette personne a déjà été supprimée.");
    if (d.personnes.some(x => x.parent === p.id)) throw new Error("!Cette personne a maintenant des enfants : supprimez-les d'abord.");
    d.personnes.splice(d.personnes.indexOf(p), 1);
  } else if (j.quoi === "suppr") {
    if (p) throw new Error("!Cette personne est déjà dans l'arbre.");
    d.personnes.push({ ...j.avant });
  } else {
    if (!p) throw new Error("!Cette personne a été supprimée entre-temps.");
    if ("parent" in j.avant && j.avant.parent && creeBoucle(d, p.id, j.avant.parent)) throw new Error("!Impossible : cela créerait une boucle dans l'arbre.");
    Object.assign(p, j.avant);
    generations(d, p);
  }
  d.journal = d.journal.filter(x => x.n !== j.n);
}
function creeBoucle(d, id, parentId) {
  for (let q = d.personnes.find(p => p.id === parentId), n = 0; q && n < 99; q = d.personnes.find(p => p.id === q.parent), n++) if (q.id === id) return true;
  return false;
}
function generations(d, p) {
  const q = d.personnes.find(x => x.id === p.parent);
  if (q) { p.generation = q.generation + 1; p.arbre = q.arbre; }
  for (const e of d.personnes) if (e.parent === p.id) generations(d, e);
}
/** Lance un enregistrement en bloquant le bouton, puis rafraîchit la page. */
async function agir(bouton, changement, succes) {
  if (bouton) bouton.disabled = true;
  try { await enregistrer(changement); afficher(); if (!$("#fiche").hidden) rafraichirFiche(); dire(succes); return true; }
  catch (e) { dire(expliquer(e)); return false; }
  finally { if (bouton) bouton.disabled = false; }
}

// ---------- Arbre ----------
const L = 190, H = 68, EX = 16, EY = 48;
function montrer(p) { vue.choisie = p.id; vue.arbre = p.arbre; vue.seule = true; if (location.hash === "#arbre") afficher(); else location.hash = "arbre"; }
const mesure = document.createElement("canvas").getContext("2d");
function couper(nom) {
  mesure.font = "600 13px Texte, sans-serif";
  const l = [""], tient = t => mesure.measureText(t).width <= L - 36;
  for (const mot of nom.split(" ")) { const t = (l.at(-1) + " " + mot).trim(); if (!l.at(-1) || l.length === 2 || tient(t)) l[l.length - 1] = t; else l.push(mot); }
  let f = l.at(-1);
  if (!tient(f)) { while (f && !tient(f + "…")) f = f.slice(0, -1); l[l.length - 1] = f.trim() + "…"; }
  return l;
}
function pageArbre() {
  if (!vue.arbre) { const p = E.par.get(vue.choisie); vue.arbre = p ? p.arbre : E.d.arbres[0]; }
  if (vue.choisie && !E.par.has(vue.choisie)) vue.choisie = null;
  const racines = () => E.d.personnes.filter(p => p.arbre === vue.arbre && !parent(p));
  const choisie = () => E.par.get(vue.choisie);
  let places = new Map(), taille = [1, 1];
  const monde = s("g"), svg = s("svg", { "aria-label": "Arbre généalogique" }, monde), toile = h("div", { class: "toile" }, svg);
  const caseSeule = h("input", { type: "checkbox", id: "seule", onchange: () => { vue.seule = caseSeule.checked; ouvrirChemin(); dessiner(); lisible(); } });

  const enLignee = p => vue.seule && choisie() && p !== choisie() && descendDe(choisie(), p);
  const visibles = p => enLignee(p) ? enfants(p).filter(e => descendDe(choisie(), e)) : vue.ouverts.has(p.id) ? enfants(p) : [];
  const ouvrirChemin = () => { if (choisie()) lignee(choisie()).slice(0, -1).forEach(p => vue.ouverts.add(p.id)); };
  function placer() {
    places = new Map(); let x = 30;
    const c = choisie(), r = vue.seule && c ? [lignee(c)[0]] : racines(), base = Math.min(...r.map(p => p.generation));
    const poserP = p => {
      const v = visibles(p); let m;
      if (v.length) { const cs = v.map(poserP); m = (cs[0] + cs.at(-1)) / 2; } else { m = x + L / 2; x += L + EX; }
      places.set(p.id, { p, x: m - L / 2, y: 30 + (p.generation - base) * (H + EY) }); return m;
    };
    r.forEach(p => { poserP(p); x += EX; });
    taille = [x + 14, Math.max(0, ...[...places.values()].map(o => o.y)) + H + 40];
  }
  function dessiner() {
    placer(); caseSeule.checked = vue.seule; caseSeule.disabled = !vue.choisie;
    const chemin = new Set(choisie() ? lignee(choisie()).map(p => p.id) : []), traits = [], cartes = [];
    for (const { p, x, y } of places.values()) {
      const a = places.get(p.parent), l = chemin.has(p.id);
      if (a) traits.push([l, s("path", { class: "lien" + (l ? " l" : ""), d: `M${a.x + L / 2} ${a.y + H}V${a.y + H + 25}H${x + L / 2}V${y}` })]);
      const nom = couper(p.nom);
      cartes.push(s("g", { class: `carte s${situation(p).replace("?", "N")}${l ? " l" : ""}${p.id === vue.choisie ? " c" : ""}`, transform: `translate(${x} ${y})`, tabindex: 0, role: "button", "aria-label": `${p.nom}, ${sous(p)}`, "data-id": p.id },
        s("rect", { width: L, height: H, rx: 6 }), situation(p) === "V" && s("path", { class: "vivant", d: `M2.5 6V${H - 6}` }), s("circle", { cx: 15, cy: 17, r: 4.5, class: p.sexe || "N" }),
        nom.map((t, i) => s("text", { x: 27, y: 21 + i * 16 }, t)), s("text", { class: "d", x: 27, y: 21 + nom.length * 16 }, dates(p))));
      const n = enfants(p).length, caches = n - visibles(p).length;
      if (n) cartes.push(s("g", { class: "bascule" + (caches ? " f" : ""), transform: `translate(${x + L / 2} ${y + H})`, "data-bascule": p.id, tabindex: 0, role: "button", "aria-label": caches ? `Ouvrir la branche de ${p.nom}` : `Fermer la branche de ${p.nom}` },
        s("circle", { r: 20, fill: "transparent" }), s("rect", { x: -18, y: -10, width: 36, height: 20, rx: 10 }), s("text", { y: 4.5 }, caches ? "+" + caches : "−")));
    }
    monde.replaceChildren(...traits.sort((a, b) => a[0] - b[0]).map(t => t[1]), ...cartes);
    appliquer();
  }
  const appliquer = () => monde.setAttribute("transform", `translate(${vue.x} ${vue.y}) scale(${vue.z})`);
  function cadrer() {
    const w = toile.clientWidth, k = toile.clientHeight;
    vue.z = Math.max(.05, Math.min(1.1, w / taille[0], k / taille[1]));
    vue.x = (w - taille[0] * vue.z) / 2; vue.y = Math.max(0, (k - taille[1] * vue.z) / 2); appliquer();
  }
  function lisible() {
    cadrer(); if (vue.z >= .6) return;
    vue.z = .8; const o = places.get(vue.choisie) || [...places.values()].find(o => !parent(o.p)); if (!o) return;
    vue.x = toile.clientWidth / 2 - (o.x + L / 2) * vue.z;
    vue.y = vue.choisie ? toile.clientHeight * (visibles(o.p).length ? .5 : .82) - (o.y + H / 2) * vue.z : 0; appliquer();
  }
  const zoomer = (f, cx = toile.clientWidth / 2, cy = toile.clientHeight / 2) => {
    const z = Math.max(.05, Math.min(3, vue.z * f)); vue.x = cx - (cx - vue.x) * z / vue.z; vue.y = cy - (cy - vue.y) * z / vue.z; vue.z = z; appliquer();
  };
  function basculer(id) {
    const p = E.par.get(id), a = places.get(id), sx = a.x * vue.z + vue.x, sy = a.y * vue.z + vue.y;
    if (enLignee(p)) { vue.seule = false; ouvrirChemin(); vue.ouverts.add(id); }
    else if (!vue.ouverts.delete(id)) vue.ouverts.add(id);
    placer(); const b = places.get(id); vue.x = sx - b.x * vue.z; vue.y = sy - b.y * vue.z; dessiner();
  }
  function toucher(cible) {
    const b = cible.closest?.("[data-bascule]"), c = cible.closest?.("[data-id]");
    if (b) basculer(b.dataset.bascule);
    else if (c) { const p = E.par.get(c.dataset.id); vue.choisie = p.id; dessiner(); if (vue.seule) lisible(); ouvrirFiche(p); }
  }
  // Souris et doigts : déplacer, pincer, toucher
  const doigts = new Map(); let bouge = 0, cible;
  const local = e => { const r = svg.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
  svg.addEventListener("pointerdown", e => { if (!doigts.size) { bouge = 0; cible = e.target; } doigts.set(e.pointerId, local(e)); });
  svg.addEventListener("pointermove", e => {
    const av = doigts.get(e.pointerId); if (!av) return;
    const ap = local(e), autre = [...doigts].find(([k]) => k !== e.pointerId)?.[1];
    bouge += Math.hypot(ap[0] - av[0], ap[1] - av[1]);
    if (bouge > 6) try { svg.setPointerCapture(e.pointerId); } catch { /* doigt déjà levé */ }
    if (autre) zoomer(Math.hypot(ap[0] - autre[0], ap[1] - autre[1]) / Math.max(1, Math.hypot(av[0] - autre[0], av[1] - autre[1])), (ap[0] + autre[0]) / 2, (ap[1] + autre[1]) / 2);
    else { vue.x += ap[0] - av[0]; vue.y += ap[1] - av[1]; appliquer(); }
    doigts.set(e.pointerId, ap);
  });
  const lever = e => { const seul = doigts.size === 1 && doigts.has(e.pointerId); doigts.delete(e.pointerId); if (seul && e.type === "pointerup" && bouge <= 6) toucher(cible); };
  svg.addEventListener("pointerup", lever); svg.addEventListener("pointercancel", lever);
  svg.addEventListener("pointerleave", e => { if (bouge <= 6) doigts.delete(e.pointerId); });
  svg.addEventListener("wheel", e => { e.preventDefault(); zoomer(Math.exp(-e.deltaY * .0015), ...local(e)); }, { passive: false });
  svg.addEventListener("keydown", e => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); toucher(e.target); } });

  vue.demarrer = () => { ouvrirChemin(); if (!vue.choisie) racines().forEach(p => vue.ouverts.add(p.id)); dessiner(); lisible(); };
  const tout = oui => { vue.seule = false; vue.ouverts = new Set(oui ? E.d.personnes.map(p => p.id) : racines().map(p => p.id)); if (!oui) vue.choisie = null; dessiner(); lisible(); };
  const choix = h("select", { "aria-label": "Branche de la famille", onchange: () => { vue.arbre = choix.value; vue.choisie = null; afficher(); } }, E.d.arbres.map(a => h("option", { value: a, selected: a === vue.arbre }, a)));
  const barre = h("div", { class: "outils" }, choix, h("label", {}, caseSeule, "Seulement la lignée choisie"),
    h("button", { onclick: () => tout(true) }, "Tout ouvrir"), h("button", { onclick: () => tout(false) }, "Tout fermer"),
    peutModifier() && h("button", { onclick: () => formulaire(null, null) }, "Ajouter une personne"),
    h("div", { class: "fin" }, h("button", { "aria-label": "Réduire", onclick: () => zoomer(1 / 1.3) }, "−"), h("button", { "aria-label": "Agrandir", onclick: () => zoomer(1.3) }, "+"), h("button", { onclick: cadrer }, "Ajuster")));
  if (!racines().length) { vue.demarrer = () => {}; return [barre, h("div", { class: "vide" }, h("h2", {}, "Cette branche est encore vide"), h("p", { class: "gris" }, peutModifier() ? "Commencez par ajouter le plus ancien ancêtre connu." : "Personne n'a encore été ajouté."))]; }
  const cle = h("div", { class: "cle" }, h("span", {}, h("i", { class: "boite-cle v" }), "En vie"), h("span", {}, h("i", { class: "boite-cle d" }), "Décédé"), h("span", {}, h("i", { class: "boite-cle" }), "Non indiqué"), h("span", {}, h("i", { class: "pastille H" }), "Homme"), h("span", {}, h("i", { class: "pastille F" }), "Femme"));
  toile.append(cle);
  return [barre, toile];
}

// ---------- Fiche ----------
let ficheId = null;
const lienP = p => h("button", { class: "texte", onclick: () => ouvrirFiche(p) }, p.nom);
function ouvrirFiche(p) { ficheId = p.id; rafraichirFiche(); $("#fiche").scrollTop = 0; $("#fiche .fermer").focus({ preventScroll: true }); }
function fermerFiche() { $("#fiche").hidden = true; ficheId = null; }
function rafraichirFiche() {
  const p = E.par.get(ficheId), f = $("#fiche");
  if (!p) return fermerFiche();
  const l = lignee(p), fils = enfants(p), freres = parent(p) ? enfants(parent(p)).filter(q => q !== p) : [], conj = [p.conjoint, [p.conjNaissance, p.conjDeces].filter(Boolean).join(" – "), p.conjClan].filter(Boolean).join(", ");
  const infos = [["Naissance", p.naissance || (p.mineur ? "mineur, date non affichée" : "")], ["Décès", p.deces || (situation(p) === "D" ? "date inconnue" : "")], ["Clan", p.clan], ["Ethnie", p.ethnie], ["Père", p.pere], ["Mère", p.mere + (p.clanMere ? ` (${p.clanMere})` : "")], ["Conjoint", conj], ["Code", [p.code, p.position].filter(Boolean).join(", position ")], ["Observations", p.observations]].filter(x => x[1]);
  f.replaceChildren(h("div", {}, h("button", { class: "discret fermer", onclick: fermerFiche }, "Fermer"), h("h2", {}, p.nom), h("p", {}, h("span", { class: "etiquette s" + situation(p).replace("?", "N") }, situation(p) === "?" ? "Situation non indiquée" : motSituation(p)), h("span", { class: "gris" }, ` Génération ${p.generation}`)),
    h("div", { class: "actions" }, h("button", { onclick: () => { if (innerWidth < 820) fermerFiche(); montrer(p); } }, "Voir dans l'arbre"),
      h("button", { onclick: () => { parente.a = p.id; fermerFiche(); if (location.hash === "#accueil" || !location.hash) afficher(); else location.hash = "accueil"; setTimeout(() => $("#parente").scrollIntoView({ block: "center" }), 60); } }, "Quel lien avec…"),
      h("button", { onclick: () => { memoire.ecrire("moi", p.id); dire("C'est noté : l'accueil montrera votre lignée."); if (["", "#accueil"].includes(location.hash)) afficher(); } }, "C'est moi")),
    peutModifier() && h("div", { class: "actions" }, h("button", { class: "principal", onclick: () => formulaire(p) }, "Modifier"), h("button", { onclick: () => formulaire(null, p) }, "Ajouter un enfant"),
      h("button", { class: "danger", onclick: () => supprimer(p) }, "Supprimer")),
    h("dl", {}, infos.map(([t, v]) => [h("dt", {}, t), h("dd", {}, v)])),
    !toutVoir() && situation(p) !== "D" && h("p", { class: "gris petit" }, "La date de naissance complète est visible avec le lien envoyé par la famille."),
    peutModifier() && p.aVerifier && h("div", { class: "note" }, h("p", {}, "À vérifier : " + p.aVerifier)),
    l.length > 1 && [h("h3", {}, "Sa lignée"), h("ol", {}, l.map(q => h("li", {}, q === p ? h("strong", {}, q.nom) : lienP(q))))],
    freres.length > 0 && [h("h3", {}, "Frères et sœurs"), h("ul", {}, freres.map(q => h("li", {}, lienP(q))))],
    fils.length > 0 && [h("h3", {}, pluriel(fils.length, "enfant")), h("ul", {}, fils.map(q => h("li", {}, lienP(q))))]));
  f.hidden = false;
}

// ---------- Formulaires ----------
function boite(...c) { const b = $("#boite"); b.replaceChildren(...c.flat().filter(Boolean)); if (!b.open) b.showModal(); return b; }
const fermerBoite = () => $("#boite").close();
const NOMS = { nom: "Nom et prénoms", sexe: "Sexe", parent: "Parent dans l'arbre", pere: "Nom du père", mere: "Nom de la mère", clanMere: "Clan de la mère", naissance: "Naissance", statut: "Situation", deces: "Décès", clan: "Clan", ethnie: "Ethnie", conjoint: "Conjoint", conjNaissance: "Naissance du conjoint", conjDeces: "Décès du conjoint", conjClan: "Clan ou ethnie du conjoint", code: "Code", observations: "Observations", aVerifier: "À vérifier (vider si c'est réglé)" };
const VIDE = { code: "", position: "", nom: "", sexe: "", naissance: "", statut: "", deces: "", clan: "", ethnie: "", parent: "", pere: "", mere: "", clanMere: "", conjoint: "", conjNaissance: "", conjStatut: "", conjDeces: "", conjClan: "", observations: "", aVerifier: "" };
function formulaire(p, sousQui) {
  const arbre = p ? p.arbre : sousQui ? sousQui.arbre : vue.arbre || E.d.arbres[0];
  const v = p ? { ...p } : { ...VIDE, arbre, parent: sousQui?.id || "", statut: sousQui ? "En vie" : "" };
  if (sousQui?.sexe === "H") Object.assign(v, { pere: sousQui.nom, mere: sousQui.conjoint });
  if (sousQui?.sexe === "F") Object.assign(v, { mere: sousQui.nom, pere: sousQui.conjoint });
  const listes = {
    sexe: [["", "Non précisé"], ["H", "Homme"], ["F", "Femme"]], statut: [["", "Non précisé"], ["En vie", "En vie"], ["Décédé", "Décédé(e)"], ["Perdu", "Perdu(e) de vue"]],
    parent: [["", "Aucun (ancêtre de départ)"], ...E.d.personnes.filter(q => q.arbre === arbre && !(p && descendDe(q, p))).map(q => [q.id, `${q.nom} (génération ${q.generation})`])],
  };
  const champs = {};
  const grille = h("div", { class: "formulaire" }, Object.entries(NOMS).map(([k, t]) => {
    const id = "f-" + k, date = /aissance|eces/i.test(k);
    const c = listes[k] ? h("select", { id }, listes[k].map(([val, txt]) => h("option", { value: val, selected: val === v[k] }, txt)))
      : ["observations", "aVerifier"].includes(k) ? h("textarea", { id, rows: 2, value: v[k] }) : h("input", { id, value: v[k], maxlength: 200, placeholder: date && "14/03/2001 ou vers 1850", required: k === "nom" });
    champs[k] = c;
    return h("div", { class: ["nom", "parent", "observations", "aVerifier"].includes(k) && "large" }, h("label", { for: id }, t), c);
  }));
  const err = h("p", { class: "erreur", role: "alert" }), ok = h("button", { class: "principal" }, "Enregistrer");
  const f = h("form", { onsubmit: async e => {
    e.preventDefault(); err.textContent = "";
    const n = Object.fromEntries(Object.entries(champs).map(([k, c]) => [k, c.value.trim()]));
    const mauvaise = ["naissance", "deces", "conjNaissance", "conjDeces"].find(k => !/^(|(vers )?\d{4}|(\d{1,2}\/){1,2}\d{4})$/.test(n[k]));
    if (!n.nom) return err.textContent = "Écrivez le nom de la personne.";
    if (mauvaise) return err.textContent = `${NOMS[mauvaise]} : écrivez par exemple 14/03/2001, 03/2001, 2001 ou vers 1850.`;
    if (n.deces) n.statut = "Décédé";
    ok.disabled = true; ok.textContent = "Enregistrement…";
    let neuf;
    try {
      await enregistrer(d => {
        if (n.parent && !d.personnes.some(q => q.id === n.parent)) throw new Error("!Le parent choisi n'est plus dans l'arbre.");
        if (!p) {
          neuf = { ...VIDE, ...n, id: crypto.randomUUID().slice(0, 8), arbre, generation: 1 };
          d.personnes.push(neuf); generations(d, neuf); noter(d, "ajout", neuf);
        } else {
          const q = d.personnes.find(x => x.id === p.id);
          if (!q) throw new Error("!Cette personne vient d'être supprimée par quelqu'un d'autre.");
          const cles = Object.keys(n).filter(k => n[k] !== p[k]);        // seulement ce qui a changé ici
          if (!cles.length) return;
          if (cles.includes("parent") && creeBoucle(d, q.id, n.parent)) throw new Error("!Une personne ne peut pas descendre d'elle-même : choisissez un autre parent.");
          const avant = Object.fromEntries(cles.map(k => [k, q[k]])), apres = Object.fromEntries(cles.map(k => [k, n[k]]));
          Object.assign(q, apres); if (cles.includes("parent")) generations(d, q); noter(d, "modif", q, avant, apres);
        }
      });
      fermerBoite(); afficher(); ouvrirFiche(E.par.get(p ? p.id : neuf.id)); dire("Enregistré.");
    } catch (x) { err.textContent = expliquer(x); } finally { ok.disabled = false; ok.textContent = "Enregistrer"; }
  } }, h("h2", {}, p ? `Modifier ${p.nom}` : sousQui ? `Ajouter un enfant de ${sousQui.nom}` : "Ajouter une personne"), grille, err,
    h("div", { class: "actions" }, h("button", { type: "button", onclick: fermerBoite }, "Annuler"), ok));
  boite(f).scrollTop = 0; champs.nom.focus();
}
function supprimer(p) {
  if (enfants(p).length) return boite(h("h2", {}, "Cette personne a des enfants dans l'arbre"), h("p", {}, "Déplacez-les ou supprimez-les d'abord."), h("div", { class: "actions" }, h("button", { onclick: fermerBoite }, "Compris")));
  boite(h("h2", {}, `Supprimer ${p.nom} ?`), h("p", {}, "Vous pourrez annuler depuis l'historique, dans Administration."), h("div", { class: "actions" }, h("button", { onclick: fermerBoite }, "Garder"),
    h("button", { class: "danger", onclick: async e => {
      if (await agir(e.target, d => {
        const q = d.personnes.find(x => x.id === p.id); if (!q) return;
        if (d.personnes.some(x => x.parent === q.id)) throw new Error("!Quelqu'un vient de lui ajouter un enfant.");
        d.personnes.splice(d.personnes.indexOf(q), 1); noter(d, "suppr", q, { ...q });
      }, `${p.nom} a été supprimé de l'arbre.`)) fermerBoite();
    } }, "Supprimer")));
}

// ---------- Liste et vérifications ----------
const filtres = { vie: "", texte: "", branche: "", generation: "" };
const PARENTE = { 1: "l'ancêtre", 8: "les arrière-grands-parents", 9: "les grands-parents", 10: "les parents", 11: "les frères, sœurs et cousins", 12: "les enfants", 13: "les petits-enfants" };
function pageListe() {
  const corps = h("div"), compte = h("p", { role: "status" });
  const champ = (cle, c) => { c.value = filtres[cle]; c.addEventListener("input", () => { filtres[cle] = c.value; remplir(); }); return c; };
  const texte = champ("texte", h("input", { type: "search", placeholder: "Chercher un nom", "aria-label": "Chercher un nom" }));
  const vie = champ("vie", h("select", { "aria-label": "Situation" }, h("option", { value: "" }, "Vivants et décédés"), Object.entries(SITUATIONS).map(([k, t]) => h("option", { value: k }, { V: "En vie", D: "Décédés" }[k] || t))));
  const br = champ("branche", h("select", { "aria-label": "Branche" }, h("option", { value: "" }, "Toutes les branches"), E.d.arbres.map(a => h("option", { value: a }, a))));
  const gen = champ("generation", h("select", { "aria-label": "Génération" }, h("option", { value: "" }, "Toutes les générations"), [...new Set(E.d.personnes.map(p => p.generation))].sort((a, b) => a - b).map(g => h("option", { value: g }, `Génération ${g}`))));
  const conj = p => [p.conjoint, [p.conjNaissance, p.conjDeces].filter(Boolean).join(" – "), p.conjClan].filter(Boolean).join(", ");
  const COLS = [["Naissance", p => p.naissance || (p.mineur ? "mineur" : "")], ["Décès", p => p.deces || (situation(p) === "D" ? "date inconnue" : "")], ["Père", p => p.pere], ["Mère", p => p.mere + (p.clanMere ? ` (${p.clanMere})` : "")], ["Conjoint", conj], ["Clan", p => p.clan], ["Ethnie", p => p.ethnie], ["Code", p => p.code]];
  function remplir() {
    const l = chercher(filtres.texte).filter(p => (!filtres.vie || situation(p) === filtres.vie) && (!filtres.branche || p.arbre === filtres.branche) && (!filtres.generation || p.generation === +filtres.generation));
    const n = k => l.filter(p => situation(p) === k).length;
    compte.textContent = `${pluriel(l.length, "personne")} : ${n("V")} en vie, ${pluriel(n("D"), "décédé")}${n("?") ? `, ${n("?")} sans indication` : ""}${n("P") ? `, ${n("P")} perdu de vue` : ""}`;
    const titres = ["Nom et prénoms", "Situation", ...COLS.map(c => c[0])];
    corps.replaceChildren(...E.d.arbres.map(a => {
      const ici = l.filter(p => p.arbre === a);
      if (!ici.length) return "";
      return h("section", { class: "groupe" }, h("h2", {}, a), h("div", { class: "defile", tabindex: 0, role: "region", "aria-label": a }, h("table", {}, h("thead", {}, h("tr", {}, titres.map(t => h("th", { scope: "col" }, t)))),
        [...new Set(ici.map(p => p.generation))].sort((x, y) => x - y).map(g => { const ps = ici.filter(p => p.generation === g); return h("tbody", {},
          h("tr", { class: "gen" }, h("th", { scope: "rowgroup", colspan: titres.length }, `Génération ${g}`, h("span", { class: "gris" }, `${a === E.d.arbres[0] && PARENTE[g] ? ` ${PARENTE[g]},` : ""} ${pluriel(ps.length, "personne")}`))),
          ps.map(p => h("tr", {}, h("td", {}, lienP(p), peutModifier() && h("button", { class: "mini", "aria-label": `Modifier ${p.nom}`, onclick: () => formulaire(p) }, "Modifier")), h("td", {}, h("span", { class: "etiquette s" + situation(p).replace("?", "N") }, motSituation(p))), COLS.map(([t, f]) => { const v = f(p); return h("td", { "data-t": t }, ...(v ? [v] : [])); })))); }))));
    }).filter(Boolean));
    if (!l.length) corps.replaceChildren(h("p", { class: "vide" }, "Personne ne correspond. Changez les filtres."));
  }
  remplir();
  return h("div", { class: "contenu large-page" }, h("div", { class: "tete" }, h("div", {}, h("h1", {}, "Toute la famille"), compte), peutModifier() && h("div", { class: "actions" }, h("button", { class: "principal", onclick: () => formulaire(null, null) }, "Ajouter une personne"), h("button", { onclick: exporter }, "Télécharger pour Excel"))),
    h("div", { class: "filtres" }, texte, vie, br, gen), corps);
}
function exporter() {
  const cols = ["arbre", "generation", "code", "nom", "sexe", "naissance", "statut", "deces", "clan", "ethnie", "pere", "mere", "conjoint", "conjNaissance", "conjDeces", "conjClan", "observations", "aVerifier"];
  const sur = v => { v = String(v ?? ""); if (/^[=+@-]/.test(v)) v = "'" + v; return `"${v.replaceAll('"', '""')}"`; };
  const u = URL.createObjectURL(new Blob(["\uFEFF" + [cols.join(";"), ...E.d.personnes.map(p => cols.map(c => sur(p[c])).join(";"))].join("\r\n")], { type: "text/csv" }));
  h("a", { href: u, download: "arbre-famille.csv" }).click(); setTimeout(() => URL.revokeObjectURL(u), 5000);
}
function pageVerifier() {
  const l = E.d.personnes.filter(p => p.aVerifier);
  return h("div", { class: "contenu" }, avisActivation(), h("div", { class: "tete" }, h("div", {}, h("h1", {}, "À vérifier"), h("p", {}, l.length ? `${pluriel(l.length, "fiche")} à confirmer avec la famille.` : "Tout est vérifié."))),
    h("ul", { class: "lignes" }, l.map(p => h("li", {}, h("div", {}, lienP(p), h("p", { class: "gris" }, p.aVerifier)), h("button", { onclick: () => formulaire(p) }, "Corriger"),
      h("button", { onclick: e => agir(e.target, d => { const q = d.personnes.find(x => x.id === p.id); if (!q) return; noter(d, "modif", q, { aVerifier: q.aVerifier }, { aVerifier: "" }); q.aVerifier = ""; }, "Retiré de la liste.") }, "C'est correct")))));
}

// ---------- Administration ----------
const ROLES = { lecture: "Lien de la famille : voit toutes les informations, sans rien modifier", modif: "Peut regarder et modifier", admin: "Peut tout faire, y compris gérer les codes" };
function pageAdmin() {
  return h("div", { class: "contenu" }, h("div", { class: "tete" }, h("div", {}, h("h1", {}, "Administration"), h("p", {}, estAdmin() ? "Les codes de la famille, l'enregistrement et l'historique." : "L'historique des changements."))),
    estAdmin() && !E.jeton && blocCle(), estAdmin() && blocCodes(),
    h("section", { class: "bloc" }, h("h2", {}, "Historique"), h("p", { class: "gris" }, "Une erreur ? Annulez le changement : la fiche redevient comme avant."), listeJournal(E.d.journal, true)),
    estAdmin() && E.jeton && blocCle());
}
function blocCle() {
  const champ = h("input", { id: "cle", type: "password", autocomplete: "off", spellcheck: "false", maxlength: 110, required: true, placeholder: "github_pat_…" }), err = h("p", { class: "erreur", role: "alert" }), b = h("button", { class: "principal" }, E.jeton ? "Remplacer la clé" : "Activer l'enregistrement");
  const [prop, nom] = DEPOT.split("/");
  return h("section", { class: "bloc" }, h("h2", {}, E.jeton ? "Remplacer la clé d'enregistrement" : "Activer l'enregistrement"),
    h("p", { class: "gris" }, E.jeton ? "L'enregistrement marche. Faites ceci seulement si la clé expire, ou après avoir retiré un code à quelqu'un qui pouvait modifier." : "À faire une seule fois. Le site a besoin d'une clé GitHub pour enregistrer les changements de toute la famille."),
    h("ol", { class: "etapes" }, h("li", {}, "Ouvrez ", h("a", { href: "https://github.com/settings/personal-access-tokens/new", target: "_blank", rel: "noopener" }, "la page des clés GitHub"), ` avec le compte ${prop}.`),
      h("li", {}, "Donnez un nom à la clé et choisissez la durée la plus longue."), h("li", {}, `Dans « Repository access », prenez « Only select repositories », puis ${nom} seulement.`),
      h("li", {}, "Dans « Permissions », ajoutez « Contents » avec « Read and write »."), h("li", {}, "Créez la clé, copiez-la et collez-la ici. Ne l'envoyez à personne.")),
    h("form", { onsubmit: async e => {
      e.preventDefault(); err.textContent = ""; b.disabled = true;
      try { await enregistrer(() => {}, champ.value.trim()); afficher(); dire("Enregistrement activé. La famille peut maintenant modifier l'arbre."); }
      catch (x) { err.textContent = expliquer(x); } finally { b.disabled = false; }
    } }, h("label", { for: "cle" }, "Clé GitHub"), h("div", { class: "ligne-code" }, champ, b), err));
}
function blocCodes() {
  const nom = h("input", { id: "n-nom", required: true, maxlength: 60, placeholder: "Tonton Pierre" }), role = h("select", { id: "n-role" }, Object.entries(ROLES).map(([k, t]) => h("option", { value: k, selected: k === "modif" }, t)));
  const b = h("button", { class: "principal" }, "Créer le code");
  return h("section", { class: "bloc" }, h("h2", {}, "Les codes"), h("p", { class: "gris" }, "Donnez un code à chaque personne qui peut modifier : l'historique montrera qui a changé quoi."),
    h("ul", { class: "lignes" }, Object.entries(E.d.acces).map(([id, a]) => h("li", {}, h("div", {}, h("h3", {}, a.nom + (id === E.session.id ? " (vous)" : "")), h("p", { class: "gris" }, ROLES[a.role])),
      (id === E.session.id || !a.principal) && h("button", { onclick: () => changerCode(id, a) }, "Nouveau code"), id !== E.session.id && !a.principal && h("button", { class: "danger", onclick: () => retirer(id, a) }, "Retirer")))),
    h("form", { onsubmit: async e => {
      e.preventDefault(); const code = Coffre.nouveauCode(), n = nom.value.trim(), r = role.value; if (!n) return;
      if (await agir(b, async (d, c) => { d.acces[await Coffre.ajouterAcces(c, code, {})] = { nom: n, role: r }; }, "Code créé.")) montrerCode(n, code, r);
    } }, h("div", { class: "formulaire" }, h("div", {}, h("label", { for: "n-nom" }, "Pour qui ?"), nom), h("div", {}, h("label", { for: "n-role" }, "Que peut faire cette personne ?"), role)), b));
}
function montrerCode(nom, code, role) {
  const texte = role === "lecture" ? `L'arbre de notre famille : ${location.origin}${location.pathname}#famille=${code}\nGarde ce lien dans la famille.` : `Voici ton accès pour gérer l'arbre de la famille : ${location.origin}${location.pathname}#admin\nTon code : ${code}\nNe le partage pas en dehors de la famille.`;
  boite(h("h2", {}, `Le code de ${nom}`), h("p", { class: "code-neuf" }, code), h("p", {}, "Notez-le ou envoyez-le maintenant. Le site ne pourra plus le montrer ensuite."),
    h("div", { class: "actions" }, h("button", { onclick: async () => { try { await navigator.clipboard.writeText(texte); dire("Message copié, collez-le dans WhatsApp."); } catch { dire("Copie impossible : sélectionnez le code à la main."); } } }, "Copier le message à envoyer"), h("button", { class: "principal", onclick: fermerBoite }, "C'est noté")));
}
function changerCode(id, a) {
  boite(h("h2", {}, `Nouveau code pour ${a.nom} ?`), h("p", {}, "L'ancien code ne marchera plus."), h("div", { class: "actions" }, h("button", { onclick: fermerBoite }, "Garder l'ancien"), h("button", { class: "principal", onclick: async e => {
    const code = Coffre.nouveauCode(); let neuf, session;
    if (await agir(e.target, async (d, c) => {
      neuf = await Coffre.ajouterAcces(c, code, {}); d.acces[neuf] = { ...d.acces[id] }; delete d.acces[id]; c.acces = c.acces.filter(x => x.id !== id);
      if (id === E.session.id) session = await Coffre.identifier(c, code);
    }, "Nouveau code créé.")) {
      if (session) { E.session = session; memoire.ecrire("code", code, sessionStorage); afficher(); }
      montrerCode(a.nom, code, a.role);
    }
  } }, "Créer un nouveau code")));
}
function retirer(id, a) {
  boite(h("h2", {}, `Retirer le code de ${a.nom} ?`), h("p", {}, a.role === "lecture" ? "Toutes les personnes qui utilisent ce code ne pourront plus entrer." : "Cette personne ne pourra plus entrer. Pour être tranquille, remplacez aussi la clé GitHub en bas de cette page."),
    h("div", { class: "actions" }, h("button", { onclick: fermerBoite }, "Garder"), h("button", { class: "danger", onclick: async e => { if (await agir(e.target, (d, c) => { delete d.acces[id]; c.acces = c.acces.filter(x => x.id !== id); }, "Code retiré.")) fermerBoite(); } }, "Retirer")));
}

// ---------- Mise en service (une seule fois) ----------
function pageService() {
  const c = h("input", { id: "cle-service", type: "password", autocomplete: "off", spellcheck: "false", maxlength: 110, required: true }), err = h("p", { class: "erreur", role: "alert" }), b = h("button", { class: "principal" }, "Mettre en service");
  boite(h("h2", {}, "Mise en service du site"), h("p", {}, "Collez la clé d'enregistrement. Ensuite, le code administrateur suffira pour modifier l'arbre."),
    h("form", { class: "prenom", onsubmit: async e => {
      e.preventDefault(); err.textContent = ""; b.disabled = true;
      try {
        const t = c.value.trim(), { coffre, sha } = await charger(t);
        await Coffre.confierCle(coffre, t);
        const r = await envoyer(coffre, sha, t);
        if (!r.ok) throw new Error(r.status === 401 ? "JETON_REFUSE" : "GITHUB_" + r.status);
        boite(h("h2", {}, "Le site est en service"), h("p", {}, "Entrez le code administrateur pour modifier l'arbre."), h("div", { class: "actions" }, h("button", { class: "principal", onclick: demanderCode }, "Continuer")));
      } catch (x) { err.textContent = expliquer(x); } finally { b.disabled = false; }
    } }, h("label", { for: "cle-service" }, "Clé d'enregistrement"), c, err, b));
}

// ---------- Ouverture et code administrateur ----------
async function visiter() {
  const { coffre } = await charger();
  Object.assign(E, { session: null, jeton: null, d: { ...coffre.public, journal: [], acces: {} } }); indexer(); afficher();
}
async function entrer(code) {
  const { coffre } = await charger();
  const session = await Coffre.identifier(coffre, code);
  if (!session) return false;
  let { secrets, donnees } = await Coffre.lire(coffre, session);
  if (secrets.t) try { ({ secrets, donnees } = await Coffre.lire((await charger(secrets.t)).coffre, session)); } catch (e) { if (e.message === "ACCES_RETIRE") return false; }
  Object.assign(E, { session, jeton: secrets.t || null, d: donnees }); indexer();
  if (peutModifier()) memoire.ecrire("code", code, sessionStorage); else memoire.ecrire("famille", code);
  afficher(); if (moi().partage && !memoire.lire("prenom")) demanderPrenom(); return true;
}
function demanderCode() {
  const c = h("input", { id: "code", autocomplete: "off", autocapitalize: "characters", spellcheck: "false", placeholder: "XXXX-XXXX-XXXX", required: true });
  const err = h("p", { id: "erreur-code", class: "erreur", role: "alert" }), b = h("button", { class: "principal" }, "Entrer");
  boite(h("h2", {}, "Espace administrateur"), h("p", {}, "Réservé aux membres de la famille qui corrigent et complètent l'arbre."),
    h("form", { id: "connexion", class: "prenom", onsubmit: async e => {
      e.preventDefault(); err.textContent = ""; b.disabled = true; b.textContent = "Un instant…";
      try { if (await entrer(c.value)) { if (!$("#prenom")) fermerBoite(); } else err.textContent = "Ce code n'est pas le bon. Vérifiez chaque caractère."; }
      catch { err.textContent = "Le site ne répond pas. Vérifiez votre connexion, puis réessayez."; }
      finally { b.disabled = false; b.textContent = "Entrer"; }
    } }, h("label", { for: "code" }, "Code administrateur"), c, err, h("div", { class: "actions" }, h("button", { type: "button", onclick: fermerBoite }, "Annuler"), b)));
  c.focus();
}
function demanderPrenom() {
  const c = h("input", { id: "prenom", required: true, maxlength: 40, autocomplete: "given-name" });
  boite(h("h2", {}, "Qui êtes-vous ?"), h("p", {}, "Votre prénom apparaîtra à côté de vos changements."),
    h("form", { class: "prenom", onsubmit: e => { e.preventDefault(); if (!c.value.trim()) return; memoire.ecrire("prenom", c.value.trim()); fermerBoite(); afficher(); } },
      h("label", { for: "prenom" }, "Votre prénom"), c, h("button", { class: "principal" }, "Continuer")));
  c.focus();
}
$("#gerer").addEventListener("click", demanderCode);
$("#sortir").addEventListener("click", () => { memoire.ecrire("prenom", null); memoire.ecrire("code", null, sessionStorage); location.hash = ""; location.reload(); });
addEventListener("hashchange", () => { if (innerWidth < 820) fermerFiche(); afficher(); scrollTo(0, 0); });
addEventListener("keydown", e => { if (e.key === "Escape" && !$("#boite").open) fermerFiche(); });
const lienFamille = /^#famille=([\w-]+)$/.exec(location.hash);
if (lienFamille) history.replaceState(null, "", location.pathname);
const garde = memoire.lire("code", sessionStorage) || lienFamille?.[1] || memoire.lire("famille"), versAdmin = location.hash === "#admin", versService = location.hash === "#service";
(garde ? entrer(garde).then(ok => ok || (memoire.ecrire("famille", null), visiter())) : visiter()).then(() => { if (versService) pageService(); else if (versAdmin && !peutModifier()) demanderCode(); })
  .catch(() => $("#page").replaceChildren(h("div", { class: "vide" }, h("h2", {}, "L'arbre n'a pas pu être chargé"), h("p", {}, "Vérifiez votre connexion Internet, puis rechargez la page."))));
document.fonts?.ready.then(() => { if (E.d && location.hash === "#arbre") afficher(); });
