// Protection des données : tout est chiffré dans le navigateur, rien n'est lisible sans un code.
const C = globalThis.crypto, enc = new TextEncoder(), dec = new TextDecoder();
export const TOURS = 600000;
const ALPHABET = "23456789ABCDEFGHJKMNPQRSTUVWXYZ";

export const b64 = o => { let s = ""; const u = new Uint8Array(o); for (let i = 0; i < u.length; i += 8192) s += String.fromCharCode(...u.subarray(i, i + 8192)); return btoa(s); };
export const deb64 = s => Uint8Array.from(atob(s.replace(/\s/g, "")), c => c.charCodeAt(0));
export const nettoyerCode = c => c.toUpperCase().replace(/[^0-9A-Z]/g, "");

export function nouveauCode() {
  let s = "";
  while (s.length < 12) { const n = C.getRandomValues(new Uint8Array(1))[0]; if (n < 248) s += ALPHABET[n % 31]; }
  return s.replace(/(.{4})(?=.)/g, "$1-");
}
async function cleDuCode(code, sel) {
  const k = await C.subtle.importKey("raw", enc.encode(nettoyerCode(code)), "PBKDF2", false, ["deriveKey"]);
  return C.subtle.deriveKey({ name: "PBKDF2", hash: "SHA-256", salt: deb64(sel), iterations: TOURS }, k, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
}
async function fermer(cle, octets) {
  const iv = C.getRandomValues(new Uint8Array(12));
  return { iv: b64(iv), d: b64(await C.subtle.encrypt({ name: "AES-GCM", iv }, cle, octets)) };
}
const ouvrir = (cle, b) => C.subtle.decrypt({ name: "AES-GCM", iv: deb64(b.iv) }, cle, deb64(b.d));
const cleDonnees = k => C.subtle.importKey("raw", deb64(k), "AES-GCM", false, ["encrypt", "decrypt"]);
const RSA = { name: "RSA-OAEP", hash: "SHA-256" };

async function enveloppe(pub, contenu) {
  const p = await C.subtle.importKey("spki", deb64(pub), RSA, false, ["encrypt"]);
  return b64(await C.subtle.encrypt(RSA, p, enc.encode(JSON.stringify(contenu))));
}
export const nouvelleCle = () => b64(C.getRandomValues(new Uint8Array(32)));
export const nouveauCoffre = () => ({ v: 1, sel: b64(C.getRandomValues(new Uint8Array(16))), acces: [], donnees: null });

/** Ajoute un accès au coffre et renvoie son identifiant. */
export async function ajouterAcces(coffre, code, secrets) {
  const p = await C.subtle.generateKey({ ...RSA, modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]) }, true, ["encrypt", "decrypt"]);
  const a = { id: b64(C.getRandomValues(new Uint8Array(6))), pub: b64(await C.subtle.exportKey("spki", p.publicKey)) };
  a.priv = await fermer(await cleDuCode(code, coffre.sel), await C.subtle.exportKey("pkcs8", p.privateKey));
  a.env = await enveloppe(a.pub, secrets);
  coffre.acces.push(a);
  return a.id;
}
/** Cherche l'accès qui correspond au code. Renvoie null si le code est faux. */
export async function identifier(coffre, code) {
  const cle = await cleDuCode(code, coffre.sel);
  for (const a of coffre.acces) {
    try { return { id: a.id, priv: await C.subtle.importKey("pkcs8", await ouvrir(cle, a.priv), RSA, false, ["decrypt"]) }; } catch { /* autre accès */ }
  }
  return null;
}
export async function lire(coffre, session) {
  const a = coffre.acces.find(x => x.id === session.id);
  if (!a) throw new Error("ACCES_RETIRE");
  const secrets = JSON.parse(dec.decode(await C.subtle.decrypt(RSA, session.priv, deb64(a.env))));
  if (!secrets.t && a.cle) secrets.t = JSON.parse(dec.decode(await C.subtle.decrypt(RSA, session.priv, deb64(a.cle)))).t;
  return { secrets, donnees: JSON.parse(dec.decode(await ouvrir(await cleDonnees(secrets.k), coffre.donnees))) };
}
const CACHES = ["aVerifier", "position", "conjStatut"];
/** En vie, décédé, ou non indiqué. Les générations nées avant 1900 sont comptées comme décédées. */
export function situation(p) {
  if (p.deces || p.statut === "Décédé") return "D";
  if (p.statut === "En vie") return "V";
  if (p.statut === "Perdu") return "P";
  const n = /\d{4}/.exec(p.naissance || "");
  return (n && +n[0] < 1900) || (p.arbre.startsWith("Clan Agw") && p.generation <= 8) ? "D" : "?";
}
/** Ce que tout le monde peut voir sans code : pour les vivants, seulement l'année de naissance ; rien pour les mineurs. */
export function vuePublique(d) {
  const annee = t => (/\d{4}/.exec(t || "") || [""])[0], majeur = new Date().getFullYear() - 18;
  return { arbres: d.arbres, personnes: d.personnes.map(p => {
    const q = Object.fromEntries(Object.entries(p).filter(([k]) => !CACHES.includes(k)));
    if (situation(p) !== "D") {
      const n = annee(p.naissance);
      q.naissance = n && +n < majeur ? n : "";
      q.observations = "";
      if (n && +n >= majeur) q.mineur = true;
    }
    if (!p.conjDeces && p.conjStatut !== "Décédé") q.conjNaissance = annee(p.conjNaissance);
    return q;
  }) };
}
/** Confie la clé d'enregistrement aux accès qui peuvent modifier. Elle reste illisible pour tous les autres. */
export async function confierCle(coffre, jeton) {
  for (const a of coffre.acces) if (a.ecrit) a.cle = await enveloppe(a.pub, { t: jeton });
}
/** Chiffre les données avec une nouvelle clé, redonnée aux seuls accès encore présents. */
export async function ecrire(coffre, donnees, jeton) {
  const k = nouvelleCle();
  coffre.public = vuePublique(donnees);
  coffre.donnees = await fermer(await cleDonnees(k), enc.encode(JSON.stringify(donnees)));
  for (const a of coffre.acces) {
    const peutEcrire = donnees.acces[a.id] && donnees.acces[a.id].role !== "lecture";
    a.env = await enveloppe(a.pub, peutEcrire && jeton ? { k, t: jeton } : { k });
    if (peutEcrire) a.ecrit = true; else delete a.ecrit;
    delete a.cle;
  }
  return coffre;
}
