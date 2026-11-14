// ----------------------------------------------------------------------------
// Calque PixelMath — fusion de deux images alignées à travers un masque
// (bande progressive, fusion uniforme ou image comme masque).
// ----------------------------------------------------------------------------
#engine v8

#feature-id    CalquePixelMath : Utilities > Calque PixelMath
#feature-info  Fusionne deux images déjà alignées à travers un masque : \
   bande progressive gaussienne, fusion uniforme ou image monochrome \
   utilisée comme masque. Les images d'origine ne sont pas modifiées.

CoreApplication.ensureMinimumVersion(1, 9, 4);

const TITLE = "Calque PixelMath";
const VERSION = "1.1.0";
const SETTINGS_KEY = "CalquePixelMath/parameters";

const MODE_BAND = 0;
const MODE_UNIFORM = 1;
const MODE_IMAGE = 2;

const FRAME_NORMALIZED = 0;   // repère d'origine : fractions de largeur et hauteur
const FRAME_PIXELS = 1;       // repère en pixels : angle réel à l'écran

const DEFAULTS = {
   mode: MODE_BAND,
   frame: FRAME_NORMALIZED,
   x: 20,
   y: 50,
   angle: -68.19859,
   sigma: 5.10662,
   opacity: 100,
   keepMask: true
};

// ----------------------------------------------------------------------------
// Paramètres mémorisés entre deux lancements
// ----------------------------------------------------------------------------

function stringType() {
   return (typeof DataType !== "undefined" && DataType.String !== undefined) ?
      DataType.String : DataType_String;
}

function loadSettings() {
   const settings = Object.assign({}, DEFAULTS);
   try {
      const text = Settings.read(SETTINGS_KEY, stringType());
      if (Settings.lastReadOK && text)
         Object.assign(settings, JSON.parse(text));
   } catch (error) {
      console.warningln("Calque PixelMath : réglages précédents ignorés (" + error.message + ").");
   }
   return settings;
}

function saveSettings(settings) {
   try {
      Settings.write(SETTINGS_KEY, stringType(), JSON.stringify(settings));
   } catch (error) {
      console.warningln("Calque PixelMath : réglages non enregistrés (" + error.message + ").");
   }
}

// ----------------------------------------------------------------------------
// Construction des expressions PixelMath
// ----------------------------------------------------------------------------

function fixed(value) {
   return value.toFixed(12);
}

// Bande gaussienne autour d'une droite passant par (x, y) avec l'angle donné.
// Repère normalisé : coordonnées en fractions de largeur/hauteur (compatible
// avec la version d'origine, l'angle est déformé si l'image n'est pas carrée).
// Repère pixels : angle réel à l'écran, sigma en % de la diagonale.
// Dans les deux cas un angle positif tourne dans le sens horaire.
function bandMaskExpression(p) {
   const radians = p.angle * Math.PI / 180;
   const nx = fixed(-Math.sin(radians));
   const ny = fixed(Math.cos(radians));
   const cx = fixed(p.x / 100);
   const cy = fixed(p.y / 100);
   const sigma = fixed(p.sigma / 100);
   let distance;
   if (p.frame === FRAME_PIXELS)
      distance = "((" + nx + ")*(x()-" + cx + "*width())+(" + ny + ")*(y()-" + cy + "*height()))/(" +
         sigma + "*sqrt(width()^2+height()^2))";
   else
      distance = "((" + nx + ")*(x()/width()-" + cx + ")+(" + ny + ")*(y()/height()-" + cy + "))/" + sigma;
   return fixed(p.opacity / 100) + "*exp(-0.5*(" + distance + ")^2)";
}

function imageMaskExpression(base, mask, opacityPercent) {
   if (mask === null)
      throw new Error("Choisis une image de masque monochrome.");
   if (mask.image.width !== base.image.width || mask.image.height !== base.image.height)
      throw new Error("Le masque doit avoir les mêmes dimensions que l’image de base.");
   return fixed(opacityPercent / 100) + "*min(1,max(0," + mask.id + "[0]))";
}

function buildMaskExpression(p, base, maskView) {
   switch (p.mode) {
   case MODE_UNIFORM:
      return fixed(p.opacity / 100);
   case MODE_IMAGE:
      return imageMaskExpression(base, maskView, p.opacity);
   default:
      return bandMaskExpression(p);
   }
}

// ----------------------------------------------------------------------------
// Calcul des images
// ----------------------------------------------------------------------------

function validateImages(base, overlay) {
   if (base.id === overlay.id)
      throw new Error("Choisis deux images différentes.");
   if (base.image.width !== overlay.image.width || base.image.height !== overlay.image.height)
      throw new Error("Les deux images doivent avoir les mêmes dimensions.");
   if (base.image.isColor !== overlay.image.isColor)
      throw new Error("Choisis deux images RVB ou deux images monochromes.");
}

function uniqueId(stem) {
   let id = stem.replace(/[^A-Za-z0-9_]/g, "_");
   if (!/^[A-Za-z_]/.test(id))
      id = "_" + id;
   const root = id;
   for (let index = 2; View.viewById(id) !== null; ++index)
      id = root + "_" + index;
   return id;
}

function renderImage(template, id, expression, color) {
   const output = new ImageWindow(template.width, template.height,
      color ? 3 : 1, 32, true, color, uniqueId(id));
   try {
      const process = new PixelMath;
      process.expression = expression;
      process.useSingleExpression = true;
      process.generateOutput = true;
      process.createNewImage = false;
      process.rescale = false;
      process.truncate = true;      // garde le résultat dans [0,1]
      process.use64BitWorkingImage = true;
      if (!process.executeOn(output.mainView, false /*swapFile*/))
         throw new Error("PixelMath n'a pas pu calculer " + id + ".");
      return output;
   } catch (error) {
      output.forceClose();
      throw error;
   }
}

// Reprend l'affichage (STF), les mots-clés FITS et la solution astrométrique
// de l'image de base pour que le résultat soit directement exploitable.
function inheritFrom(base, output) {
   try {
      output.mainView.stf = base.stf;
   } catch (error) {
      console.warningln("STF non copiée : " + error.message);
   }
   try {
      output.keywords = base.window.keywords;
   } catch (error) {
      console.warningln("Mots-clés FITS non copiés : " + error.message);
   }
   try {
      if (base.window.hasAstrometricSolution)
         output.copyAstrometricSolution(base.window);
   } catch (error) {
      console.warningln("Solution astrométrique non copiée : " + error.message);
   }
}

function showMask(base, mask) {
   console.writeln("Masque PixelMath : " + mask);
   const window = renderImage(base.image, "Calque_Masque", mask, false);
   window.show();
   return window;
}

function runBlend(base, overlay, mask, keepMask) {
   validateImages(base, overlay);
   const expression = base.id + " + (" + mask + ")*(" + overlay.id + " - " + base.id + ")";
   console.writeln("<end><cbr><b>" + TITLE + " " + VERSION + "</b>");
   console.writeln("Masque PixelMath : " + mask);
   console.writeln("Fusion PixelMath : " + expression);

   const result = renderImage(base.image, base.id + "_Calque", expression, base.image.isColor);
   let maskWindow = null;
   try {
      inheritFrom(base, result);
      if (keepMask)
         maskWindow = renderImage(base.image, base.id + "_Calque_Masque", mask, false);
      if (maskWindow !== null)
         maskWindow.show();
      result.show();
      result.zoomToOptimalFit();
   } catch (error) {
      result.forceClose();
      if (maskWindow !== null)
         maskWindow.forceClose();
      throw error;
   }
}

// ----------------------------------------------------------------------------
// Interface
// ----------------------------------------------------------------------------

const LABEL_WIDTH_TEXT = "Largeur sigma (%)";

function addRow(dialog, label, control) {
   const caption = new Label(dialog);
   caption.text = label;
   caption.setFixedWidth(dialog.font.width(LABEL_WIDTH_TEXT) + 16);
   const row = new HorizontalSizer;
   row.spacing = 8;
   row.add(caption);
   row.add(control, 100);
   dialog.sizer.add(row);
   return caption;
}

function addNumber(dialog, label, low, high, value, hint) {
   const edit = new Edit(dialog);
   edit.toolTip = hint;
   const caption = addRow(dialog, label, edit);
   const field = {
      set enabled(enabled) {
         caption.enabled = edit.enabled = enabled;
      },
      set number(number) {
         edit.text = String(number).replace(".", ",");
      },
      get value() {
         const input = edit.text.trim().replace(",", ".");
         const number = Number(input);
         if (!/^[+-]?(?:[0-9]+(?:\.[0-9]*)?|\.[0-9]+)$/.test(input) ||
             !Number.isFinite(number) || number < low || number > high)
            throw new Error(label + " — saisis un nombre entre " + low + " et " + high + ".");
         return number;
      }
   };
   field.number = value;
   return field;
}

function addCombo(dialog, label, items, hint) {
   const list = new ComboBox(dialog);
   for (const item of items)
      list.addItem(item);
   list.toolTip = hint || "";
   const caption = addRow(dialog, label, list);
   return { list, caption };
}

function main() {
   const windows = ImageWindow.windows.filter(w => w !== null && !w.isNull);
   if (windows.length < 2) {
      new MessageBox("Ouvre deux images alignées avant de lancer le script.",
         TITLE, StdIcon.Information, StdButton.Ok).execute();
      return;
   }
   const ids = windows.map(w => w.mainView.id);
   const maskWindows = windows.filter(w => !w.mainView.image.isColor);
   const saved = loadSettings();

   const dialog = new Dialog;
   dialog.windowTitle = TITLE + " " + VERSION;
   dialog.sizer = new VerticalSizer;
   dialog.sizer.margin = 12;
   dialog.sizer.spacing = 8;

   const intro = new Label(dialog);
   intro.text = "Fusionne deux images déjà alignées. Les originaux sont conservés.";
   dialog.sizer.add(intro);

   const base = addCombo(dialog, "Image de base", ids,
      "Image qui reste visible là où le masque vaut 0.").list;
   const overlay = addCombo(dialog, "Calque", ids,
      "Image qui apparaît là où le masque vaut 1.").list;
   const active = ImageWindow.activeWindow;
   let baseIndex = 0;
   if (active !== null && !active.isNull)
      baseIndex = Math.max(0, ids.indexOf(active.mainView.id));
   base.currentItem = baseIndex;
   overlay.currentItem = baseIndex === 0 ? 1 : 0;

   const mode = addCombo(dialog, "Mode",
      ["Bande progressive", "Fusion uniforme", "Image comme masque"],
      "Bande progressive : transition gaussienne le long d’une droite.\n" +
      "Fusion uniforme : même proportion partout.\n" +
      "Image comme masque : une image monochrome (0 à 1) pilote la fusion.").list;

   const mask = addCombo(dialog, "Image de masque",
      [maskWindows.length ? "Choisir un masque monochrome…" : "Aucun masque monochrome ouvert"]
         .concat(maskWindows.map(w => w.mainView.id)));
   mask.list.currentItem = 0;

   const frame = addCombo(dialog, "Repère",
      ["Normalisé (version d’origine)", "Pixels (angle réel)"],
      "Normalisé : X, Y et sigma en % de la largeur/hauteur ; l’angle est déformé\n" +
      "si l’image n’est pas carrée (comportement de la version d’origine).\n" +
      "Pixels : l’angle correspond à ce que tu vois à l’écran ; sigma en % de la diagonale.");

   const centerX = addNumber(dialog, "Position X (%)", 0, 100, saved.x, "0 à gauche, 100 à droite.");
   const centerY = addNumber(dialog, "Position Y (%)", 0, 100, saved.y, "0 en haut, 100 en bas.");
   const angle = addNumber(dialog, "Angle (°)", -180, 180, saved.angle,
      "0 = ligne horizontale, 90 = verticale. Sens positif : horaire.");
   const sigma = addNumber(dialog, "Largeur sigma (%)", 0.1, 100, saved.sigma,
      "À une distance sigma de la ligne, le masque vaut environ 61 % de son maximum.");
   const opacity = addNumber(dialog, "Opacité (%)", 0, 100, saved.opacity,
      "Contribution maximale du calque. En mode image, elle multiplie les valeurs du masque.");

   const keepMask = new CheckBox(dialog);
   keepMask.text = "Créer aussi l’image du masque appliqué (opacité comprise)";
   keepMask.checked = saved.keepMask;
   dialog.sizer.add(keepMask);

   function updateEnabled() {
      const band = mode.currentItem === MODE_BAND;
      for (const field of [centerX, centerY, angle, sigma])
         field.enabled = band;
      frame.list.enabled = frame.caption.enabled = band;
      mask.list.enabled = mask.caption.enabled = mode.currentItem === MODE_IMAGE;
   }
   mode.onItemSelected = updateEnabled;

   function applyValues(values) {
      mode.currentItem = values.mode;
      frame.list.currentItem = values.frame;
      centerX.number = values.x;
      centerY.number = values.y;
      angle.number = values.angle;
      sigma.number = values.sigma;
      opacity.number = values.opacity;
      keepMask.checked = values.keepMask;
      updateEnabled();
   }
   applyValues(saved);

   // Lit et valide le formulaire ; ne lit X/Y/angle/sigma qu'en mode bande.
   function readParameters() {
      const p = Object.assign({}, saved, {
         mode: mode.currentItem,
         frame: frame.list.currentItem,
         opacity: opacity.value,
         keepMask: keepMask.checked
      });
      if (p.mode === MODE_BAND) {
         p.x = centerX.value;
         p.y = centerY.value;
         p.angle = angle.value;
         p.sigma = sigma.value;
      }
      return p;
   }

   function currentMask(p) {
      const baseView = windows[base.currentItem].mainView;
      const maskView = mask.list.currentItem > 0 ?
         maskWindows[mask.list.currentItem - 1].mainView : null;
      return buildMaskExpression(p, baseView, maskView);
   }

   function reportError(error) {
      new MessageBox(error.message, TITLE, StdIcon.Error, StdButton.Ok).execute();
   }

   const reset = new PushButton(dialog);
   reset.text = "Valeurs par défaut";
   reset.toolTip = "Remet tous les réglages à leurs valeurs d’origine.";
   reset.onClick = () => applyValues(DEFAULTS);

   const preview = new PushButton(dialog);
   preview.text = "Aperçu du masque";
   preview.toolTip = "Calcule uniquement le masque dans une nouvelle fenêtre, sans fermer ce dialogue.";
   preview.onClick = function () {
      try {
         showMask(windows[base.currentItem].mainView, currentMask(readParameters()));
      } catch (error) {
         reportError(error);
      }
   };

   const apply = new PushButton(dialog);
   apply.text = "Fusionner";
   apply.defaultButton = true;
   apply.onClick = function () {
      try {
         const p = readParameters();
         const baseView = windows[base.currentItem].mainView;
         const overlayView = windows[overlay.currentItem].mainView;
         runBlend(baseView, overlayView, currentMask(p), p.keepMask);
         saveSettings(p);
         dialog.ok();
      } catch (error) {
         reportError(error);
      }
   };

   const cancel = new PushButton(dialog);
   cancel.text = "Annuler";
   cancel.onClick = () => dialog.cancel();

   const buttons = new HorizontalSizer;
   buttons.spacing = 8;
   buttons.add(reset);
   buttons.add(preview);
   buttons.addStretch();
   buttons.add(cancel);
   buttons.add(apply);
   dialog.sizer.add(buttons);
   dialog.adjustToContents();
   dialog.execute();
}

main();
