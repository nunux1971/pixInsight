# Calque PixelMath

Script PixInsight qui fusionne deux images déjà alignées à travers un masque :

- **Bande progressive** : transition gaussienne le long d’une droite (position, angle, largeur réglables) ;
- **Fusion uniforme** : même proportion du calque partout ;
- **Image comme masque** : une image monochrome (0 à 1) pilote la fusion.

Les images d’origine ne sont jamais modifiées. Le résultat reprend l’affichage (STF), les mots-clés FITS
et la solution astrométrique de l’image de base. Un bouton « Aperçu du masque » permet de régler la bande
avant de fusionner.

Nécessite **PixInsight 1.9.4 ou plus récent**.

## Installation (mises à jour automatiques)

1. Dans PixInsight : **Resources > Updates > Manage Repositories > Add**
2. Colle cette adresse (avec le `/` final) :

   ```
   https://raw.githubusercontent.com/nunux1971/calque-pixelmath/main/
   ```

3. **Resources > Updates > Check for Updates**, puis **Apply**, puis redémarre PixInsight.
4. Le script se trouve dans **Script > Utilities > Calque PixelMath**.

Les nouvelles versions seront proposées automatiquement à chaque « Check for Updates ».

> Le dépôt n’est pas encore signé : PixInsight affiche un avertissement avant le téléchargement, c’est normal.

## Installation manuelle

Télécharge `src/scripts/CalquePixelMath/CalquePixelMath.js` dans un dossier de ton choix, puis
**Script > Feature Scripts… > Add**, sélectionne ce dossier et **Done**.

## Publier une nouvelle version (mainteneur)

1. Modifier `src/scripts/CalquePixelMath/CalquePixelMath.js` et augmenter `const VERSION`.
2. `python3 tools/build.py` — recrée le zip daté et `updates.xri` (nom, date, sha1).
3. Si le dépôt est signé : re-signer `updates.xri` avec **Script > Development > CodeSign**.
4. Commit et push.

### Signature (optionnelle)

1. **Script > Development > Signing Keys** : générer un fichier de clés `.xssk`
   (ne jamais le publier, ni son mot de passe).
2. **Script > Development > CodeSign** : signer `CalquePixelMath.js` (le `.xsgn` produit va dans le même dossier),
   relancer `tools/build.py`, puis signer `updates.xri` en dernier.
