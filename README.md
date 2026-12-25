# L'arbre de la famille

Site de l'arbre généalogique. Les données (`donnees.json`) sont chiffrées : elles ne sont lisibles qu'avec un code donné par la famille.

- `index.html`, `style.css`, `app.js` : le site
- `coffre.js` : le chiffrement (AES-GCM, RSA-OAEP, PBKDF2)
- `forme.js` : la forme de l'arbre pour le dessin d'accueil, sans aucun nom

Ne modifiez pas `donnees.json` à la main.
