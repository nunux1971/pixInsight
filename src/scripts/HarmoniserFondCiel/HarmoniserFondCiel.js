// ============================================================================
// HarmoniserFondCiel.js  -  PixInsight 1.9.4 ou plus recent (moteur V8)
//
// Harmonise le fond de ciel d'une image starless : gradients residuels, bandes,
// taches colorees, raccords de mosaique. Les objets sont detectes et exclus du
// modele de fond ; la correction est additive et continue a leur bord.
//
// Lancement : menu Script > Execute Script File...
// ============================================================================

#engine v8

#feature-id HarmoniserFondCiel : Utilities > Harmoniser le fond de ciel

#feature-info Harmonise le fond de ciel des images starless (bandes, taches, gradients).

CoreApplication.ensureMinimumVersion( 1, 9, 4 );

// Tout est place dans une fonction : les acces a Math deviennent locaux, ce qui
// accelere nettement les boucles sur les pixels.
( function( Math, Float32Array, Uint8Array, Int32Array )
{

var HFC_TITLE   = "Harmoniser le fond de ciel";
var HFC_VERSION = "1.3.0";
var HFC_KEY     = "HarmoniserFondCiel/params";
var HFC_PROXY   = 1600;     // plus grand cote de l'image de travail reduite

// ============================================================================
// PARAMETRES PAR DEFAUT  (longueurs en pixels de l'image pleine resolution)
// ============================================================================

var HFC_DEFAULTS = {
   threshold:  5.0,    // detection des objets, en sigmas du fond lisse
   grow:       24,     // elargissement du masque autour des objets
   maskBlur:   12,     // flou du masque : sigma gaussien, comme RangeSelection
   protect:    0.0,    // 1 = aucune correction dans les objets
   scaleL:     30,     // les defauts de luminosite plus larges sont aplanis
   amountL:    1.0,    // force de la correction de luminosite
   scaleC:     12,     // idem pour la couleur
   amountC:    1.0,    // force de la correction de couleur
   neutral:    true,   // fond ramene au gris neutre
   lift:       0.0,    // eclaircissement du fond (0 = niveau actuel)
   newImage:   true,   // resultat dans une nouvelle image
   makeMask:   false   // creer aussi l'image du masque
};

// ============================================================================
// MOTEUR DE CALCUL (JavaScript pur, independant de l'interface)
// Les plans sont des Float32Array de w*h valeurs.
// ============================================================================

function hfcBoxPass( src, dst, w, h, r )   // moyenne glissante H + transposition
{
   var n = 2*r + 1;
   for ( var y = 0; y < h; ++y )
   {
      var o = y*w, s = src[o]*( r + 1 );
      for ( var i = 1; i <= r; ++i )
         s += src[o + Math.min( i, w - 1 )];
      for ( var x = 0; x < w; ++x )
      {
         dst[x*h + y] = s/n;
         s += src[o + Math.min( x + r + 1, w - 1 )] - src[o + Math.max( x - r, 0 )];
      }
   }
}

function hfcReduce( src, w, h, f )          // moyenne par blocs f x f
{
   var W = Math.ceil( w/f ), H = Math.ceil( h/f );
   var out = new Float32Array( W*H );
   for ( var Y = 0; Y < H; ++Y )
      for ( var X = 0; X < W; ++X )
      {
         var x1 = Math.min( w, ( X + 1 )*f ), y1 = Math.min( h, ( Y + 1 )*f ), s = 0;
         for ( var y = Y*f; y < y1; ++y )
            for ( var x = X*f; x < x1; ++x )
               s += src[y*w + x];
         out[Y*W + X] = s/( ( x1 - X*f )*( y1 - Y*f ) );
      }
   return { data: out, w: W, h: H };
}

// Interpolation bilineaire d'une ligne y (pleine taille) depuis un plan reduit f x
function hfcExpandRow( src, W, H, f, y, w, out )
{
   var v = Math.min( H - 1, Math.max( 0, ( y + 0.5 )/f - 0.5 ) );
   var y0 = Math.floor( v ), ty = v - y0;
   var a = y0*W, b = Math.min( H - 1, y0 + 1 )*W;
   for ( var x = 0; x < w; ++x )
   {
      var u = ( x + 0.5 )/f - 0.5;
      if ( u < 0 ) u = 0; else if ( u > W - 1 ) u = W - 1;
      var x0 = u | 0, tx = u - x0, x1 = x0 + 1 < W ? x0 + 1 : x0;
      var p = src[a + x0] + tx*( src[a + x1] - src[a + x0] );
      var q = src[b + x0] + tx*( src[b + x1] - src[b + x0] );
      out[x] = p + ty*( q - p );
   }
}

function hfcBlur( src, w, h, sigma )       // ~gaussien : 3 moyennes glissantes
{
   if ( sigma < 0.4 )
      return new Float32Array( src );
   var f = Math.floor( sigma/4 );
   if ( f >= 2 )                           // flou large : calcul sur grille reduite
   {
      var q = hfcReduce( src, w, h, f ), g = hfcBlur( q.data, q.w, q.h, sigma/f );
      var out = new Float32Array( w*h );
      for ( var y = 0; y < h; ++y )
         hfcExpandRow( g, q.w, q.h, f, y, w, out.subarray( y*w, y*w + w ) );
      return out;
   }
   var a = new Float32Array( src ), b = new Float32Array( src.length );
   var r = Math.max( 1, Math.round( ( Math.sqrt( 4*sigma*sigma + 1 ) - 1 )/2 ) );
   for ( var k = 0; k < 3; ++k )
   {
      hfcBoxPass( a, b, w, h, r );
      hfcBoxPass( b, a, h, w, r );
   }
   return a;
}

function hfcMedian( v, weight )            // mediane (echantillonnee) hors objets
{
   var n = v.length, step = Math.max( 1, Math.floor( n/200000 ) ), t = [];
   for ( var i = 0; i < n; i += step )
      if ( weight == null || weight[i] > 0.5 )
         t.push( v[i] );
   if ( t.length == 0 )
      return hfcMedian( v, null );
   var f = Float32Array.from( t ).sort();
   return f[f.length >> 1];
}

function hfcSigma( v, m, weight )          // dispersion robuste (MAD)
{
   var d = new Float32Array( v.length );
   for ( var i = 0; i < v.length; ++i )
      d[i] = Math.abs( v[i] - m );
   return Math.max( 1e-7, 1.4826*hfcMedian( d, weight ) );
}

// Detection par hysteresis : on garde les zones au-dessus du seuil bas
// seulement si elles contiennent au moins un pixel au-dessus du seuil haut.
function hfcDetect( v, w, h, low, high )
{
   var n = w*h, out = new Uint8Array( n ), stack = new Int32Array( n ), top = 0;
   for ( var i = 0; i < n; ++i )
      if ( v[i] > high )
      {
         out[i] = 1;
         stack[top++] = i;
      }
   while ( top > 0 )
   {
      var p = stack[--top], x = p % w, y = ( p - x )/w;
      for ( var dy = -1; dy <= 1; ++dy )
         for ( var dx = -1; dx <= 1; ++dx )
         {
            var X = x + dx, Y = y + dy;
            if ( X < 0 || Y < 0 || X >= w || Y >= h )
               continue;
            var q = Y*w + X;
            if ( !out[q] && v[q] > low )
            {
               out[q] = 1;
               stack[top++] = q;
            }
         }
   }
   return out;
}

function hfcDilate( m, w, h, r )           // dilatation circulaire (distance exacte)
{
   var out = new Uint8Array( m );
   r = Math.round( r );
   if ( r < 1 )
      return out;
   var INF = 1e9, g = new Float32Array( w*h ), x, y;
   for ( x = 0; x < w; ++x )
   {
      var d = INF;
      for ( y = 0; y < h; ++y )
      {
         d = m[y*w + x] ? 0 : d + 1;
         g[y*w + x] = d;
      }
      d = INF;
      for ( y = h - 1; y >= 0; --y )
      {
         d = m[y*w + x] ? 0 : d + 1;
         if ( d < g[y*w + x] )
            g[y*w + x] = d;
      }
   }
   for ( y = 0; y < h; ++y )
      for ( x = 0; x < w; ++x )
      {
         var e = g[y*w + x];
         if ( e > r )
            continue;
         var k = Math.floor( Math.sqrt( r*r - e*e ) );
         for ( var X = Math.max( 0, x - k ), X1 = Math.min( w - 1, x + k ); X <= X1; ++X )
            out[y*w + X] = 1;
      }
   return out;
}

// Modele de fond : flou pondere hors objets. Les trous (objets) sont combles
// par des echelles de plus en plus larges, donc sans marche au bord du masque.
function hfcModel( v, weight, w, h, sigma )
{
   var n = w*h, i, model = new Float32Array( n ), wv = new Float32Array( n );
   for ( i = 0; i < n; ++i )
      wv[i] = v[i]*weight[i];
   model.fill( hfcMedian( v, weight ) );
   var scales = [];
   for ( var s = sigma; ; s *= 2 )
   {
      scales.unshift( s );
      if ( s >= Math.max( w, h )/6 )
         break;
   }
   for ( var k = 0; k < scales.length; ++k )
   {
      var a = hfcBlur( wv, w, h, scales[k] ), b = hfcBlur( weight, w, h, scales[k] );
      for ( i = 0; i < n; ++i )
      {
         var c = Math.max( 0, b[i] ), eps = 0.05*( 1 - Math.min( 1, c ) );
         model[i] = ( a[i]*( b[i] > 0 ? 1 : 0 ) + eps*model[i] )/( c + eps + 1e-9 );
      }
   }
   return model;
}

// Masque adouci, de 0 (fond) a 1 (objet)
function hfcSoftMask( mask, w, h, sigma )
{
   var soft = hfcBlur( Float32Array.from( mask ), w, h, sigma );
   for ( var i = 0; i < soft.length; ++i )
      soft[i] = Math.min( 1, Math.max( 0, soft[i] ) );
   return soft;
}

// ch : 1 ou 3 plans ; p : parametres ; scale : facteur de reduction du proxy.
// Renvoie { corr: [plans a AJOUTER], mask, soft, weight, level, target, gain }
function hfcCompute( ch, w, h, p, scale, step )
{
   step = step || function() {};      // step( fraction, texte )
   var nc = ch.length, n = w*h, i, c, it;
   var L = new Float32Array( n );
   for ( c = 0; c < nc; ++c )
      for ( i = 0; i < n; ++i )
         L[i] += ch[c][i]/nc;

   var Ls = hfcBlur( L, w, h, Math.max( 1, 4/scale ) );
   var flat = new Float32Array( Ls );
   var weight = null, mask = null;
   var sL = Math.max( 0.5, p.scaleL/scale ), sC = Math.max( 0.5, p.scaleC/scale );

   // Deux passes : la 2e detection se fait sur un fond deja aplani.
   for ( it = 0; it < 2; ++it )
   {
      step( 0.1 + 0.2*it, "Détection des objets (" + ( it + 1 ) + "/2)" );
      var med = hfcMedian( flat, weight ), sig = hfcSigma( flat, med, weight );
      var low = med + p.threshold*sig;
      mask = hfcDilate( hfcDetect( flat, w, h, low, med + 3*p.threshold*sig ), w, h, p.grow/scale );
      weight = new Float32Array( n );
      for ( i = 0; i < n; ++i )
         weight[i] = ( mask[i] || L[i] <= 0 ) ? 0 : 1;   // bords noirs exclus
      if ( it == 0 )
      {
         var M0 = hfcModel( Ls, weight, w, h, Math.max( sL, Math.max( w, h )/12 ) );
         for ( i = 0; i < n; ++i )
            flat[i] = Ls[i] - M0[i];
      }
   }

   step( 0.5, "Modèle de luminosité" );
   var medC = [];
   for ( c = 0; c < nc; ++c )
      medC.push( hfcMedian( ch[c], weight ) );
   var level = 0;
   for ( c = 0; c < nc; ++c )
      level += medC[c]/nc;

   var ML = hfcModel( L, weight, w, h, sL );
   var soft = hfcSoftMask( mask, w, h, p.maskBlur/scale );
   var corr = [], D = new Float32Array( n );
   for ( c = 0; c < nc; ++c )
   {
      step( 0.6 + 0.3*c/nc, "Modèle de couleur (" + ( c + 1 ) + "/" + nc + ")" );
      var K = new Float32Array( n ), MC = null, tint = 0;
      if ( nc > 1 )
      {
         for ( i = 0; i < n; ++i )
            D[i] = ch[c][i] - L[i];
         MC = hfcModel( D, weight, w, h, sC );
         tint = p.neutral ? 0 : medC[c] - level;
      }
      for ( i = 0; i < n; ++i )
      {
         var k = p.amountL*( level - ML[i] );
         if ( MC != null )
            k += p.amountC*( tint - MC[i] );
         K[i] = k*( 1 - p.protect*soft[i] );
      }
      corr.push( K );
   }
   var r = { corr: corr, mask: mask, soft: soft, weight: weight, level: level };
   hfcSetLift( r, p.lift );
   return r;
}

// Eclaircissement : le fond passe de level a target et le blanc reste a 1, donc
// les hautes lumieres ne sont jamais brulees. v' = 1 - ( 1 - v )*gain
function hfcSetLift( r, lift )
{
   r.target = Math.min( 0.9, Math.max( 0, r.level + lift ) );
   r.gain = ( 1 - r.target )/Math.max( 1e-6, 1 - r.level );
}

// Inhomogeneite du fond a grande echelle (ecart-type robuste, tous canaux)
function hfcUnevenness( ch, corr, weight, w, h, scale )
{
   var s = 0, n = w*h, t = new Float32Array( n );
   for ( var c = 0; c < ch.length; ++c )
   {
      for ( var i = 0; i < n; ++i )
         t[i] = ch[c][i] + ( corr ? corr[c][i] : 0 );
      var b = hfcBlur( t, w, h, 24/scale ), q = 0, k = 0, m = hfcMedian( b, weight );
      for ( i = 0; i < n; ++i )
         if ( weight[i] > 0.5 )
         {
            q += ( b[i] - m )*( b[i] - m );
            ++k;
         }
      s += Math.sqrt( q/Math.max( 1, k ) )/ch.length;
   }
   return s;
}

// ============================================================================
// ACCES AUX IMAGES PIXINSIGHT
// ============================================================================

function hfcFloatCopy( image )
{
   var nc = image.numberOfChannels;
   var c = new Image( image.width, image.height, nc,
                      nc >= 3 ? ColorSpace.RGB : ColorSpace.Gray, 32, PixelSampleType.Float );
   c.assign( image );
   return c;
}

function hfcBuildProxy( view )
{
   var work = hfcFloatCopy( view.image );
   try
   {
      var w = work.width, h = work.height, nc = work.numberOfChannels >= 3 ? 3 : 1;
      var f = Math.max( 1, Math.ceil( Math.max( w, h )/HFC_PROXY ) );
      var W = Math.ceil( w/f ), H = Math.ceil( h/f ), ch = [];
      for ( var c = 0; c < nc; ++c )
      {
         var I = new ImageIterator( work, c ), P = new Float32Array( W*H );
         for ( var Y = 0; Y < H; ++Y )
         {
            var y1 = Math.min( h, ( Y + 1 )*f ), rows = y1 - Y*f;
            for ( var y = Y*f; y < y1; ++y )
            {
               var row = I[y];
               for ( var X = 0; X < W; ++X )
               {
                  var x1 = Math.min( w, ( X + 1 )*f ), s = 0;
                  for ( var x = X*f; x < x1; ++x )
                     s += row[x];
                  P[Y*W + X] += s/( ( x1 - X*f )*rows );
               }
            }
         }
         ch.push( P );
      }
      return { ch: ch, w: W, h: H, f: f };
   }
   finally
   {
      work.free();
   }
}

function hfcShowImage( image, id )
{
   var nc = image.numberOfChannels;
   var win = new ImageWindow( image.width, image.height, nc, 32, true, nc >= 3, id );
   win.mainView.beginProcess( UndoFlag.NoSwapFile );
   win.mainView.image.assign( image );
   win.mainView.endProcess();
   win.show();
   return win.mainView.id;
}

function hfcApply( view, proxy, result, p, step )
{
   var id = view.id;
   step( 0, "Copie de l'image" );
   var out = hfcFloatCopy( view.image );
   var clipped = 0;
   try
   {
      var w = out.width, h = out.height, nc = proxy.ch.length, c, x, y;
      var It = [], K = [];
      for ( c = 0; c < nc; ++c )
      {
         It.push( new ImageIterator( out, c ) );
         K.push( new Float32Array( w ) );
      }
      for ( y = 0; y < h; ++y )
      {
         if ( y % 64 == 0 )
            step( 0.1 + 0.7*y/h, "Correction des pixels" );
         var rows = [];
         for ( c = 0; c < nc; ++c )
         {
            rows.push( It[c][y] );
            hfcExpandRow( result.corr[c], proxy.w, proxy.h, proxy.f, y, w, K[c] );
         }
         for ( x = 0; x < w; ++x )
         {
            var black = true;
            for ( c = 0; c < nc; ++c )
               if ( rows[c][x] > 0 )
                  black = false;
            if ( black )            // bord noir de mosaique : on n'y touche pas
               continue;
            for ( c = 0; c < nc; ++c )
            {
               var v = 1 - ( 1 - rows[c][x] - K[c][x] )*result.gain;
               if ( v < 0 ) { v = 0; ++clipped; }
               else if ( v > 1 ) { v = 1; }
               rows[c][x] = v;
            }
         }
      }

      step( 0.85, "Écriture du résultat" );
      if ( p.newImage )
      {
         id = hfcShowImage( out, view.id + "_harmonise" );
         Console.writeln( "Image créée : ", id );
      }
      else
      {
         view.beginProcess();       // etat d'annulation complet : Ctrl+Z possible
         view.image.assign( out );
         view.endProcess();
         Console.writeln( "Correction appliquée à : ", view.id );
      }
      Console.writeln( format( "Niveau du fond : %.4f   Valeurs écrêtées à 0 : %.4f %%",
                               result.target, 100*clipped/( w*h*nc ) ) );

      if ( p.makeMask )
      {
         step( 0.92, "Création du masque" );
         var m = new Image( w, h, 1, ColorSpace.Gray, 32, PixelSampleType.Float );
         var M = new ImageIterator( m, 0 ), r = new Float32Array( w );
         for ( y = 0; y < h; ++y )
         {
            hfcExpandRow( result.soft, proxy.w, proxy.h, proxy.f, y, w, r );
            var mr = M[y];
            for ( x = 0; x < w; ++x )
               mr[x] = Math.min( 1, Math.max( 0, r[x] ) );
         }
         hfcShowImage( m, view.id + "_masque_objets" );
         m.free();
      }
   }
   finally
   {
      out.free();
   }
   return id;
}

// mode : 0 = apres, 1 = avant, 2 = masque, 3 = correction amplifiee, 4 = masque seul
function hfcRender( proxy, result, mode, boost )
{
   var w = proxy.w, h = proxy.h, n = w*h, nc = proxy.ch.length;
   var img = new Image( w, h, 3, ColorSpace.RGB, 32, PixelSampleType.Float );
   var ref = proxy.ch[nc >> 1];
   var med = hfcMedian( ref, result.weight );
   var range = 15*hfcSigma( ref, med, result.weight );
   for ( var c = 0; c < 3; ++c )
   {
      var I = new ImageIterator( img, c ), k = Math.min( c, nc - 1 );
      var src = proxy.ch[k], K = result.corr[k];
      for ( var y = 0, i = 0; y < h; ++y )
      {
         var row = I[y];
         for ( var x = 0; x < w; ++x, ++i )
         {
            var v;
            if ( mode == 4 )
               v = result.soft[i];
            else if ( mode == 3 )
               v = 0.5 + K[i]/range;
            else
            {
               v = mode == 0 ? 1 - ( 1 - src[i] - K[i] )*result.gain : src[i];
               if ( boost )
                  v = ( v - ( mode == 0 ? result.target : med ) )/range + 0.33;
               if ( mode == 2 )
                  v = ( 1 - 0.45*result.soft[i] )*v + ( c == 0 ? 0.45*result.soft[i] : 0 );
            }
            row[x] = v < 0 ? 0 : ( v > 1 ? 1 : v );
         }
      }
   }
   var bmp = img.render();
   img.free();
   return bmp;
}

// ============================================================================
// APERCU : molette = zoom, glisser = deplacer, double-clic = ajuster
// ============================================================================

var HfcPreview = class extends Control
{
   constructor( parent )
   {
      super( parent );
      this.hfcBitmap = null;
      this.hfcZoom = 1;          // 1 = image ajustee a la fenetre
      this.hfcCx = 0.5;          // centre visible, en fraction de l'image
      this.hfcCy = 0.5;
      this.hfcDrag = null;
      var self = this;

      this.onPaint = function( x0, y0, x1, y1 )
      {
         var g = new Graphics( this );
         g.fillRect( x0, y0, x1, y1, new Brush( 0xff181818 ) );
         if ( self.hfcBitmap != null )
         {
            var r = self.hfcPlace();
            g.drawScaledBitmap( new Rect( r.x, r.y, r.x + r.w, r.y + r.h ), self.hfcBitmap );
         }
         g.end();
      };
      this.onMousePress = function( x, y )
      {
         self.hfcDrag = { x: x, y: y, cx: self.hfcCx, cy: self.hfcCy };
      };
      this.onMouseRelease = function()
      {
         self.hfcDrag = null;
      };
      this.onMouseMove = function( x, y )
      {
         if ( self.hfcDrag == null || self.hfcBitmap == null )
            return;
         var r = self.hfcPlace();
         self.hfcCx = Math.min( 1, Math.max( 0, self.hfcDrag.cx - ( x - self.hfcDrag.x )/r.w ) );
         self.hfcCy = Math.min( 1, Math.max( 0, self.hfcDrag.cy - ( y - self.hfcDrag.y )/r.h ) );
         self.update();
      };
      this.onMouseWheel = function( x, y, delta )
      {
         if ( self.hfcBitmap == null )
            return;
         var r = self.hfcPlace(), u = ( x - r.x )/r.w, v = ( y - r.y )/r.h;
         self.hfcZoom = Math.min( 12, Math.max( 1, self.hfcZoom*( delta > 0 ? 1.25 : 0.8 ) ) );
         if ( self.hfcZoom == 1 )
            self.hfcCx = self.hfcCy = 0.5;
         else
         {
            r = self.hfcPlace();
            self.hfcCx = Math.min( 1, Math.max( 0, u - ( x - self.width/2 )/r.w ) );
            self.hfcCy = Math.min( 1, Math.max( 0, v - ( y - self.height/2 )/r.h ) );
         }
         self.update();
      };
      this.onMouseDoubleClick = function()
      {
         self.hfcZoom = 1;
         self.hfcCx = self.hfcCy = 0.5;
         self.update();
      };
   }

   hfcPlace()
   {
      var k = this.hfcZoom*Math.min( this.width/this.hfcBitmap.width, this.height/this.hfcBitmap.height );
      var w = Math.max( 1, Math.round( k*this.hfcBitmap.width ) );
      var h = Math.max( 1, Math.round( k*this.hfcBitmap.height ) );
      return { x: Math.round( this.width/2 - this.hfcCx*w ),
               y: Math.round( this.height/2 - this.hfcCy*h ), w: w, h: h };
   }

   hfcSetBitmap( bmp )
   {
      if ( this.hfcBitmap != null )
         this.hfcBitmap.clear();
      this.hfcBitmap = bmp;
      this.update();
   }
};

// ============================================================================
// BARRE DE PROGRESSION
// ============================================================================

var HfcProgress = class extends Control
{
   constructor( parent )
   {
      super( parent );
      this.hfcValue = 0;
      this.hfcColor = 0xff3d7fd6;
      var self = this;
      this.onPaint = function()
      {
         var g = new Graphics( this );
         g.fillRect( 0, 0, this.width, this.height, new Brush( 0xff303030 ) );
         var x = Math.round( self.hfcValue*this.width );
         if ( x > 0 )
            g.fillRect( 0, 0, x, this.height, new Brush( self.hfcColor ) );
         g.end();
      };
   }

   hfcSet( value, color )
   {
      this.hfcValue = Math.min( 1, Math.max( 0, value ) );
      this.hfcColor = color;
      this.update();
   }
};

// ============================================================================
// DIALOGUE
// ============================================================================

var HfcDialog = class extends Dialog
{
   constructor( params )
   {
      super();
      var self = this;
      this.windowTitle = HFC_TITLE + " v" + HFC_VERSION;
      this.autoDefaultButton = false;     // 1.9.6 : Entree ne lance rien
      this.hfcParams = params;
      this.hfcView = null;
      this.hfcProxy = null;
      this.hfcResult = null;
      this.hfcSliders = [];
      this.hfcChecks = [];
      this.hfcUneven = "";
      this.hfcBusy = false;       // un calcul est en cours
      this.hfcDirty = true;       // les reglages ont change depuis le dernier calcul

      // --- Image cible
      this.hfcViewList = new ViewList( this );
      this.hfcNullView = this.hfcViewList.currentView;
      this.hfcViewList.getMainViews();
      this.hfcViewList.toolTip = "<p>Image starless à corriger.</p>";
      this.hfcViewList.onViewSelected = function( view ) { self.hfcSetView( view ); };

      // --- Parametres
      var gObj = this.hfcGroup( "Objets à protéger" );
      this.hfcSlider( gObj, "threshold", "Seuil de détection", 1, 20, 1,
         "Plus bas : davantage d'objets faibles protégés. Plus haut : seuls les objets brillants le sont. " +
         "Vérifie avec l'affichage Masque : les bras et le halo doivent être en rouge, pas les taches du fond." );
      this.hfcSlider( gObj, "grow", "Marge du masque (px)", 0, 200, 0,
         "Élargit la zone protégée autour de chaque objet." );
      this.hfcSlider( gObj, "maskBlur", "Flou du masque (px)", 0, 200, 1,
         "Adoucit le bord du masque, comme Smoothness dans RangeSelection. 0 : bord net. " +
         "Un flou fort entame aussi les petits objets : augmente alors la marge. " +
         "Agit sur le masque créé et sur le verrouillage des objets, pas sur le modèle de fond." );
      this.hfcSlider( gObj, "protect", "Verrouillage des objets", 0, 1, 2,
         "0 : la correction, interpolée depuis le fond voisin, traverse les objets sans raccord visible. " +
         "1 : les pixels des objets restent intacts, au risque d'un léger halo." );

      var gLum = this.hfcGroup( "Luminosité du fond" );
      this.hfcSlider( gLum, "scaleL", "Échelle (px)", 8, 400, 0,
         "Les défauts plus larges que cette taille sont aplanis. Plus petit : correction plus agressive." );
      this.hfcSlider( gLum, "amountL", "Force", 0, 1, 2, "0 : aucune correction. 1 : correction complète." );

      var gCol = this.hfcGroup( "Couleur du fond" );
      this.hfcSlider( gCol, "scaleC", "Échelle (px)", 5, 400, 0,
         "Comme pour la luminosité, mais pour les taches colorées. Peut rester plus petite." );
      this.hfcSlider( gCol, "amountC", "Force", 0, 1, 2, "0 : aucune correction. 1 : correction complète." );
      this.hfcCheck( gCol, "neutral", "Fond gris neutre",
         "Coché : fond ramené au gris. Décoché : la teinte moyenne actuelle du fond est conservée." );

      var gLev = this.hfcGroup( "Niveau du fond" );
      this.hfcSlider( gLev, "lift", "Éclaircir", -0.1, 0.3, 3,
         "0 : niveau actuel. Vers la droite : fond plus clair, sans brûler la galaxie. Vers la gauche : fond plus sombre. " +
         "Pour une image déjà étirée. L'aperçu repasse en contraste normal pour montrer le vrai rendu." );

      var gOut = this.hfcGroup( "Sortie" );
      this.hfcCheck( gOut, "newImage", "Créer une nouvelle image",
         "Décoché : l'image d'origine est modifiée directement (annulable avec Ctrl+Z)." );
      this.hfcCheck( gOut, "makeMask", "Créer aussi le masque des objets",
         "Utile ensuite, inversé, pour débruiter seulement le fond." );

      this.hfcLeft = new VerticalSizer;
      this.hfcLeft.spacing = 6;
      this.hfcLeft.add( this.hfcViewList );
      this.hfcLeft.add( gObj );
      this.hfcLeft.add( gLum );
      this.hfcLeft.add( gCol );
      this.hfcLeft.add( gLev );
      this.hfcLeft.add( gOut );
      this.hfcLeft.addStretch();

      // --- Apercu
      this.hfcModeCombo = new ComboBox( this );
      this.hfcModeCombo.addItem( "Après" );
      this.hfcModeCombo.addItem( "Avant" );
      this.hfcModeCombo.addItem( "Masque des objets" );
      this.hfcModeCombo.addItem( "Correction appliquée" );
      this.hfcModeCombo.addItem( "Masque seul" );
      this.hfcModeCombo.onItemSelected = function() { self.hfcRedraw(); };

      this.hfcBoostCheck = new CheckBox( this );
      this.hfcBoostCheck.text = "Contraste renforcé";
      this.hfcBoostCheck.checked = true;
      this.hfcBoostCheck.toolTip = "<p>Révèle les défauts du fond. N'agit que sur l'aperçu.</p>";
      this.hfcBoostCheck.onCheck = function() { self.hfcRedraw(); };

      this.hfcStatus = new Label( this );
      this.hfcStatus.textAlignment = TextAlignment.Right | TextAlignment.VertCenter;

      var bar = new HorizontalSizer;
      bar.spacing = 8;
      bar.add( this.hfcModeCombo );
      bar.add( this.hfcBoostCheck );
      bar.addStretch();
      bar.add( this.hfcStatus );

      this.hfcPreview = new HfcPreview( this );
      this.hfcPreview.setScaledMinSize( 760, 480 );
      this.hfcPreview.toolTip = "<p>Molette : zoom. Glisser : déplacer. Double-clic : ajuster.</p>";

      var right = new VerticalSizer;
      right.spacing = 6;
      right.add( bar );
      right.add( this.hfcPreview, 100 );

      this.hfcState = new Label( this );
      this.hfcState.textAlignment = TextAlignment.Left | TextAlignment.VertCenter;
      this.hfcBar = new HfcProgress( this );
      this.hfcBar.setScaledMinSize( 200, 14 );
      right.add( this.hfcState );
      right.add( this.hfcBar );

      var main = new HorizontalSizer;
      main.spacing = 10;
      main.add( this.hfcLeft );
      main.add( right, 100 );

      // --- Boutons
      this.hfcResetButton = new PushButton( this );
      this.hfcResetButton.text = "Réinitialiser";
      this.hfcResetButton.onClick = function()
      {
         for ( var k in HFC_DEFAULTS )
            self.hfcParams[k] = HFC_DEFAULTS[k];
         self.hfcRefresh();
         self.hfcSchedule();
      };
      this.hfcApplyButton = new PushButton( this );
      this.hfcApplyButton.text = "Appliquer";
      this.hfcApplyButton.onClick = function() { self.hfcApply(); };
      this.hfcCloseButton = new PushButton( this );
      this.hfcCloseButton.text = "Fermer";
      this.hfcCloseButton.onClick = function() { self.ok(); };

      var buttons = new HorizontalSizer;
      buttons.spacing = 8;
      buttons.add( this.hfcResetButton );
      buttons.addStretch();
      buttons.add( this.hfcApplyButton );
      buttons.add( this.hfcCloseButton );

      this.sizer = new VerticalSizer;
      this.sizer.margin = 10;
      this.sizer.spacing = 10;
      this.sizer.add( main, 100 );
      this.sizer.add( buttons );

      // Recalcul differe : attend la fin du mouvement du curseur
      this.hfcTimer = new Timer;
      this.hfcTimer.interval = 0.35;
      this.hfcTimer.periodic = false;
      this.hfcTimer.onTimeout = function() { self.hfcCompute(); };

      this.hfcRefresh();
      this.adjustToContents();

      var win = ImageWindow.activeWindow;
      if ( win != null && !win.isNull )
      {
         this.hfcViewList.currentView = win.mainView;
         this.hfcSetView( win.mainView );
      }
      else
         this.hfcStatus.text = "Choisis une image";
   }

   hfcGroup( title )
   {
      var g = new GroupBox( this );
      g.title = title;
      g.sizer = new VerticalSizer;
      g.sizer.margin = 6;
      g.sizer.spacing = 4;
      return g;
   }

   hfcSlider( group, key, text, lo, hi, precision, tip )
   {
      var self = this, c = new NumericControl( this );
      c.label.text = text + " :";
      c.label.setScaledMinWidth( 150 );
      c.setRange( lo, hi );
      c.slider.setRange( 0, 1000 );
      c.slider.setScaledMinWidth( 160 );
      c.setPrecision( precision );
      c.toolTip = "<p>" + tip + "</p>";
      c.onValueUpdated = function( v )
      {
         self.hfcParams[key] = v;
         if ( key == "lift" )
            self.hfcLiftChanged();
         else if ( key == "maskBlur" )
            self.hfcBlurChanged();
         else
            self.hfcSchedule();
      };
      group.sizer.add( c );
      this.hfcSliders.push( { key: key, control: c } );
   }

   hfcCheck( group, key, text, tip )
   {
      var self = this, c = new CheckBox( this );
      c.text = text;
      c.toolTip = "<p>" + tip + "</p>";
      c.onCheck = function( v )
      {
         self.hfcParams[key] = v;
         if ( key != "newImage" && key != "makeMask" )
            self.hfcSchedule();
      };
      group.sizer.add( c );
      this.hfcChecks.push( { key: key, control: c } );
   }

   // L'eclaircissement ne demande pas de refaire le modele : effet immediat
   hfcLiftChanged()
   {
      this.hfcBoostCheck.checked = false;
      if ( this.hfcResult == null || this.hfcDirty || this.hfcBusy )
      {
         this.hfcSchedule();
         return;
      }
      hfcSetLift( this.hfcResult, this.hfcParams.lift );
      this.hfcShowLevel();
      this.hfcRedraw();
   }

   // Montre le masque et l'adoucit, sans refaire le modele quand c'est inutile
   hfcBlurChanged()
   {
      if ( this.hfcModeCombo.currentItem != 2 )
         this.hfcModeCombo.currentItem = 4;
      if ( this.hfcResult == null || this.hfcDirty || this.hfcBusy || this.hfcParams.protect > 0 )
      {
         this.hfcSchedule();
         return;
      }
      var q = this.hfcProxy;
      this.hfcResult.soft = hfcSoftMask( this.hfcResult.mask, q.w, q.h, this.hfcParams.maskBlur/q.f );
      this.hfcRedraw();
   }

   hfcShowLevel()
   {
      this.hfcStatus.text = this.hfcUneven +
         format( "     Niveau : %.3f → %.3f", this.hfcResult.level, this.hfcResult.target );
   }

   hfcRefresh()
   {
      var i;
      for ( i = 0; i < this.hfcSliders.length; ++i )
         this.hfcSliders[i].control.setValue( this.hfcParams[this.hfcSliders[i].key] );
      for ( i = 0; i < this.hfcChecks.length; ++i )
         this.hfcChecks[i].control.checked = this.hfcParams[this.hfcChecks[i].key];
   }

   hfcSetView( view )
   {
      this.hfcView = null;
      this.hfcProxy = null;
      this.hfcResult = null;
      if ( view == null || view.isNull || !view.isMainView )
      {
         this.hfcPreview.hfcSetBitmap( null );
         this.hfcStatus.text = "Choisis une image";
         return;
      }
      this.hfcView = view;
      this.hfcSchedule();
   }

   // Affiche l'etape en cours et laisse la fenetre se redessiner
   hfcStep( fraction, text )
   {
      this.hfcState.styleSheet = "";
      this.hfcState.text = text + "…  " + Math.round( 100*fraction ) + " %";
      this.hfcBar.hfcSet( fraction, 0xff3d7fd6 );
      CoreApplication.processEvents();
   }

   hfcFinish( text, ok )
   {
      this.hfcState.styleSheet = "QLabel { font-weight: bold; color: " + ( ok ? "#2fae4e" : "#e04040" ) + "; }";
      this.hfcState.text = text;
      this.hfcBar.hfcSet( 1, ok ? 0xff2fae4e : 0xffe04040 );
   }

   // Pendant un calcul, on bloque ce qui changerait d'image ou en lancerait un
   // second ; les curseurs restent libres, sauf pendant l'application finale.
   hfcLock( busy, all )
   {
      this.hfcBusy = busy;
      this.hfcViewList.enabled = !busy;
      this.hfcApplyButton.enabled = !busy;
      this.hfcResetButton.enabled = !busy;
      this.hfcCloseButton.enabled = !busy;
      if ( all )
      {
         var i;
         for ( i = 0; i < this.hfcSliders.length; ++i )
            this.hfcSliders[i].control.enabled = !busy;
         for ( i = 0; i < this.hfcChecks.length; ++i )
            this.hfcChecks[i].control.enabled = !busy;
      }
   }

   hfcSchedule()
   {
      this.hfcDirty = true;
      if ( this.hfcView == null || this.hfcBusy )
         return;                          // si occupe : relance a la fin du calcul
      this.hfcTimer.stop();
      this.hfcTimer.start();
   }

   // Calcul du modele, sans gestion du verrouillage
   hfcModelStep()
   {
      var self = this, params = {}, k;
      for ( k in this.hfcParams )
         params[k] = this.hfcParams[k];
      this.hfcDirty = false;
      if ( this.hfcProxy == null )
      {
         this.hfcStep( 0, "Lecture de l'image" );
         this.hfcProxy = hfcBuildProxy( this.hfcView );
      }
      var q = this.hfcProxy;
      var r = hfcCompute( q.ch, q.w, q.h, params, q.f,
                          function( f, t ) { self.hfcStep( f, t ); } );
      this.hfcStep( 0.95, "Aperçu" );
      var a = hfcUnevenness( q.ch, null, r.weight, q.w, q.h, q.f );
      var b = hfcUnevenness( q.ch, r.corr, r.weight, q.w, q.h, q.f );
      this.hfcResult = r;
      this.hfcUneven = format( "Irrégularité du fond : %.5f → %.5f", a, b );
      this.hfcShowLevel();
      this.hfcRedraw();
   }

   hfcCompute()
   {
      this.hfcTimer.stop();
      if ( this.hfcView == null || this.hfcBusy )
         return;
      this.hfcLock( true, false );
      try
      {
         this.hfcModelStep();
         this.hfcFinish( "✔ Aperçu à jour. Clique sur Appliquer pour traiter l'image.", true );
      }
      catch ( e )
      {
         this.hfcResult = null;
         this.hfcDirty = false;
         this.hfcFinish( "Erreur pendant le calcul (voir la console)", false );
         Console.criticalln( "Calcul : ", e.toString() );
      }
      this.hfcLock( false, false );
      if ( this.hfcDirty )                // un curseur a bouge entre-temps
         this.hfcSchedule();
   }

   hfcRedraw()
   {
      if ( this.hfcResult == null )
         return;
      this.hfcPreview.hfcSetBitmap( hfcRender( this.hfcProxy, this.hfcResult,
                                         this.hfcModeCombo.currentItem, this.hfcBoostCheck.checked ) );
   }

   hfcApply()
   {
      if ( this.hfcView == null || this.hfcBusy )
         return;
      this.hfcTimer.stop();
      this.hfcLock( true, true );
      var self = this, t0 = Date.now();
      try
      {
         if ( this.hfcDirty || this.hfcResult == null )
            this.hfcModelStep();          // toujours avec les derniers reglages
         var id = hfcApply( this.hfcView, this.hfcProxy, this.hfcResult, this.hfcParams,
                            function( f, t ) { self.hfcStep( f, t ); } );
         var created = this.hfcParams.newImage;
         if ( !created )
         {
            this.hfcProxy = null;         // l'image a change : on repart d'elle
            this.hfcParams.lift = 0;      // sinon l'eclaircissement se cumulerait
            this.hfcRefresh();
            this.hfcModelStep();
         }
         var message = format( "✔ Traitement terminé en %.1f s : ", ( Date.now() - t0 )/1000 ) +
                       ( created ? "nouvelle image " + id : "image " + id + " modifiée" );
         this.hfcFinish( message, true );
         Console.writeln( message );
      }
      catch ( e )
      {
         this.hfcDirty = true;
         this.hfcFinish( "Erreur : le traitement n'est pas terminé (voir la console)", false );
         Console.criticalln( "Application : ", e.toString() );
      }
      this.hfcLock( false, true );
   }
};

// ============================================================================
// PROGRAMME PRINCIPAL
// ============================================================================

function hfcMain()
{
   var params = {}, k;
   for ( k in HFC_DEFAULTS )
      params[k] = HFC_DEFAULTS[k];
   try
   {
      var saved = Settings.read( HFC_KEY, DataType.String );
      if ( saved )
      {
         var o = JSON.parse( saved );
         for ( k in HFC_DEFAULTS )
            if ( typeof o[k] == typeof HFC_DEFAULTS[k] )
               params[k] = o[k];
      }
   }
   catch ( e )
   {
      Console.warningln( "Réglages précédents illisibles, valeurs par défaut utilisées." );
   }

   var dialog = new HfcDialog( params );
   dialog.execute();

   dialog.hfcTimer.stop();
   dialog.hfcPreview.hfcSetBitmap( null );
   dialog.hfcViewList.currentView = dialog.hfcNullView;
   Settings.write( HFC_KEY, DataType.String, JSON.stringify( params ) );
}

hfcMain();

} )( Math, Float32Array, Uint8Array, Int32Array );
