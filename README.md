# Scripts PixInsight

Scripts pour **PixInsight 1.9.4 ou plus récent**, avec mises à jour automatiques.

| Script | Menu | Rôle |
| --- | --- | --- |
| Calque PixelMath | Script > Utilities > Calque PixelMath | Fusionner deux images à travers un masque |
| Harmoniser le fond de ciel | Script > Utilities > Harmoniser le fond de ciel | Corriger le fond de ciel d’une image starless |

## Installation (mises à jour automatiques)

1. Dans PixInsight : **Resources > Updates > Manage Repositories > Add**
2. Colle cette adresse (avec le `/` final) :

   ```
   https://raw.githubusercontent.com/nunux1971/pixInsight/main/
   ```

3. **Resources > Updates > Check for Updates**, puis **Apply**, puis redémarre PixInsight.
4. Les scripts se trouvent dans **Script > Utilities**.

Les nouvelles versions seront proposées automatiquement à chaque « Check for Updates ».

> Le dépôt n’est pas encore signé : PixInsight affiche un avertissement avant le téléchargement, c’est normal.

## Calque PixelMath

Fusionne deux images déjà alignées à travers un masque :

- **Bande progressive** : transition gaussienne le long d’une droite (position, angle, largeur réglables) ;
- **Fusion uniforme** : même proportion du calque partout ;
- **Image comme masque** : une image monochrome (0 à 1) pilote la fusion.

Les images d’origine ne sont jamais modifiées. Le résultat reprend l’affichage (STF), les mots-clés FITS
et la solution astrométrique de l’image de base. Un bouton « Aperçu du masque » permet de régler la bande
avant de fusionner.

## Harmoniser le fond de ciel

Corrige les bandes, taches colorées, raccords de mosaïque et gradients résiduels d’une image **starless**,
avec aperçu en direct. Les objets sont détectés et exclus du modèle de fond.

- **Objets à protéger** : seuil de détection et marge du masque. À vérifier avec l’affichage « Masque des objets » :
  la galaxie et ses bras doivent être en rouge, pas les défauts du fond.
- **Flou du masque** : adoucit le bord du masque, comme *Smoothness* dans RangeSelection (affichage « Masque seul »).
- **Luminosité et couleur du fond** : les défauts plus larges que l’échelle choisie sont aplanis.
- **Éclaircir** : fond plus clair ou plus sombre, sans brûler les hautes lumières.
- **Sortie** : nouvelle image (par défaut) ou modification directe, avec le masque des objets en option.

> Le script ne distingue pas un défaut d’un signal réel très faible : un halo ténu ou des cirrus
> non masqués seront aplanis aussi.

## Installation manuelle

Télécharge le fichier `.js` voulu depuis `src/scripts/` dans un dossier de ton choix, puis
**Script > Feature Scripts… > Add**, sélectionne ce dossier et **Done**.

## Publier une nouvelle version (mainteneur)

1. Modifier le script dans `src/scripts/<nom>/<nom>.js` et augmenter son numéro de version.
2. `python3 tools/build.py` — recrée le zip daté des scripts modifiés et `updates.xri` (nom, date, sha1).
3. Si le dépôt est signé : re-signer `updates.xri` avec **Script > Development > CodeSign**.
4. Commit et push.

Pour ajouter un script : créer son dossier, puis l’ajouter à la liste `SCRIPTS` de `tools/build.py`.

### Signature (optionnelle)

1. **Script > Development > Signing Keys** : générer un fichier de clés `.xssk`
   (ne jamais le publier, ni son mot de passe).
2. **Script > Development > CodeSign** : signer chaque script (le `.xsgn` produit va dans le même dossier),
   relancer `tools/build.py`, puis signer `updates.xri` en dernier.
