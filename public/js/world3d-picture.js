// The camera of the 3D headquarters: how the drawn scene becomes the picture.
//
// The scene is drawn once, in linear light, into a buffer with a depth. From
// that: the soft shading where things meet (ambient occlusion, worked out
// from the depth alone), light shafts in the air, many frames joined into one
// (each drawn a fraction of a pixel aside, so edges, hair and leaves come
// out smooth and still), the glow round bright things, a lens that can blur
// what's behind, and the developing: exposure, a film curve, a gentle
// grade, a little grain so smooth walls don't show steps.
//
// Three levels: 2 everything, 1 without the air's light and at half the
// shading, 0 only the developing.

import * as THREE from 'three';
import { FullScreenQuad } from 'three/addons/postprocessing/Pass.js';

// The layer the shapes that are lit up now are on (world3d-items.js): only the outline's mask draws it.
export const HOT = 2;

const VERT = 'varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4( position.xy, 1.0, 1.0 ); }';
const HALF = { type: THREE.HalfFloatType, format: THREE.RGBAFormat, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, depthBuffer: false, stencilBuffer: false, generateMipmaps: false };

// (the passes' pictures have one size: saying so lets them be read inside loops and branches, which some drivers refuse otherwise)
const AT0 = '#define at0( s, p ) textureLod( s, p, 0.0 )\n';
const shader = (fragmentShader, uniforms, defines = {}) => new THREE.ShaderMaterial({ vertexShader: VERT, fragmentShader: AT0 + fragmentShader, uniforms: Object.fromEntries(Object.entries(uniforms).map(([k, v]) => [k, { value: v }])), defines, depthTest: false, depthWrite: false, blending: THREE.NoBlending, toneMapped: false });

// How far each frame is set aside (a Halton sequence).
const JITTER = Array.from({ length: 16 }, (_, i) => {
  const h = (n, b) => {
    let f = 1;
    let r = 0;
    while (n > 0) {
      f /= b;
      r += f * (n % b);
      n = Math.floor(n / b);
    }
    return r;
  };
  return [h(i + 1, 2) - 0.5, h(i + 1, 3) - 0.5];
});

const NOISE = 'float hqNoise( vec2 p ) { return fract( 52.9829189 * fract( dot( p, vec2( 0.06711056, 0.00583715 ) ) ) ); }';

// ---------- shading where things meet ----------
const AO = `
precision highp float;
varying vec2 vUv;
uniform sampler2D tDepth;
uniform mat4 uProj; uniform mat4 uProjInv; uniform vec2 uTexel; uniform float uRadius; uniform float uFrame;
${NOISE}
vec3 at( vec2 uv ) {
  float d = at0( tDepth, uv ).x;
  vec4 p = uProjInv * vec4( vec3( uv, d ) * 2.0 - 1.0, 1.0 );
  return p.xyz / p.w;
}
void main() {
  float d0 = at0( tDepth, vUv ).x;
  if ( d0 >= 0.99999 ) { gl_FragColor = vec4( 1.0, 1.0, 0.0, 1.0 ); return; }
  vec3 P = at( vUv );
  // (the surface's way from its neighbours: the nearer pair, so edges stay sharp)
  vec3 r = at( vUv + vec2( uTexel.x, 0.0 ) ) - P; vec3 l = P - at( vUv - vec2( uTexel.x, 0.0 ) );
  vec3 u = at( vUv + vec2( 0.0, uTexel.y ) ) - P; vec3 b = P - at( vUv - vec2( 0.0, uTexel.y ) );
  vec3 N = normalize( cross( abs( r.z ) < abs( l.z ) ? r : l, abs( u.z ) < abs( b.z ) ? u : b ) );
  vec3 V = normalize( - P );
  P += N * 0.0015 * - P.z;
  float px = uRadius * uProj[ 1 ][ 1 ] * 0.5 / - P.z; // the reach on the screen (of its height)
  px = clamp( px, 0.004, 0.22 );
  float n1 = hqNoise( gl_FragCoord.xy + uFrame * 5.588238 );
  float n2 = hqNoise( gl_FragCoord.yx + 17.0 + uFrame * 3.11 );
  float sum = 0.0;
  vec2 aspect = vec2( uTexel.x / uTexel.y, 1.0 );
  for ( int s = 0; s < SLICES; s ++ ) {
    float phi = ( float( s ) + n1 ) * 3.14159265 / float( SLICES );
    vec3 dir = vec3( cos( phi ), sin( phi ), 0.0 );
    vec3 ortho = dir - dot( dir, V ) * V;
    vec3 axis = normalize( cross( dir, V ) );
    vec3 pn = N - axis * dot( N, axis );
    float len = length( pn );
    float cn = clamp( dot( pn, V ) / max( len, 1e-4 ), 0.0, 1.0 );
    float n = sign( dot( ortho, pn ) ) * acos( cn );
    float low0 = cos( n + 1.5707963 ); float low1 = cos( n - 1.5707963 );
    float h0 = low0; float h1 = low1;
    for ( int i = 0; i < STEPS; i ++ ) {
      float t = ( float( i ) + n2 ) / float( STEPS ); t = t * t + 0.018;
      vec2 off = dir.xy * aspect * t * px;
      vec3 a = at( vUv + off ) - P; vec3 c = at( vUv - off ) - P;
      float la = length( a ); float lc = length( c );
      float wa = clamp( 1.35 - la / uRadius * 1.35, 0.0, 1.0 ); float wc = clamp( 1.35 - lc / uRadius * 1.35, 0.0, 1.0 );
      h0 = max( h0, mix( low0, dot( a / la, V ), wa ) );
      h1 = max( h1, mix( low1, dot( c / lc, V ), wc ) );
    }
    float e0 = - acos( clamp( h1, -1.0, 1.0 ) ); float e1 = acos( clamp( h0, -1.0, 1.0 ) );
    float sn = sin( n );
    sum += len * ( ( cn + 2.0 * e0 * sn - cos( 2.0 * e0 - n ) ) + ( cn + 2.0 * e1 * sn - cos( 2.0 * e1 - n ) ) ) * 0.25;
  }
  float ao = clamp( sum / float( SLICES ), 0.0, 1.0 );
  gl_FragColor = vec4( ao, - P.z, 0.0, 1.0 );
}`;

// (smoothed over what's at the same depth)
const AO_BLUR = `
precision highp float;
varying vec2 vUv; uniform sampler2D tAo; uniform vec2 uStep;
void main() {
  vec4 c = at0( tAo, vUv ); float sum = c.x * 0.28; float w = 0.28;
  for ( int i = 1; i <= 3; i ++ ) {
    float g = i == 1 ? 0.22 : i == 2 ? 0.11 : 0.05;
    for ( int s = -1; s <= 1; s += 2 ) {
      vec4 q = at0( tAo, vUv + uStep * float( i * s ) );
      float k = g * max( 0.0, 1.0 - abs( q.y - c.y ) / ( 0.035 * c.y + 0.02 ) );
      sum += q.x * k; w += k;
    }
  }
  gl_FragColor = vec4( sum / w, c.y, 0.0, 1.0 );
}`;

// ---------- the light in the air ----------
// Where the sun gets through (its shadow map says), dust and haze shine a little.
const SHAFTS = `
precision highp float;
#include <packing>
varying vec2 vUv;
uniform sampler2D tDepth; uniform sampler2D tShadow; uniform mat4 uInv; uniform mat4 uShadow; uniform vec3 uEye; uniform vec3 uSun; uniform vec3 uColor; uniform float uAmount; uniform float uFrame; uniform float uReach; uniform vec4 uBox; uniform float uTop;
${NOISE}
void main() {
  float d = at0( tDepth, vUv ).x;
  vec4 p = uInv * vec4( vec3( vUv, d ) * 2.0 - 1.0, 1.0 ); vec3 to = p.xyz / p.w - uEye;
  float len = min( length( to ), uReach ); vec3 dir = normalize( to );
  float n = hqNoise( gl_FragCoord.xy + uFrame * 5.588238 );
  float lit = 0.0;
  for ( int i = 0; i < STEPS; i ++ ) {
    float t = ( float( i ) + n ) / float( STEPS );
    vec3 q = uEye + dir * len * t;
    vec4 s = uShadow * vec4( q, 1.0 ); vec3 c = s.xyz / s.w;
    float open = step( c.z - 0.0012, unpackRGBAToDepth( at0( tShadow, c.xy ) ) );
    // (the haze is inside the building; outside there's hardly any)
    vec2 inX = step( uBox.xy, q.xz ) * step( q.xz, uBox.zw );
    float dens = mix( 0.12, 1.0, inX.x * inX.y * step( q.y, uTop ) );
    lit += open * dens;
  }
  lit *= len / float( STEPS );
  float c = dot( dir, uSun ); float g = 0.62;
  float phase = ( 1.0 - g * g ) / pow( 1.0 + g * g - 2.0 * g * c, 1.5 ) * 0.25 + 0.08;
  gl_FragColor = vec4( uColor * lit * phase * uAmount, 1.0 );
}`;

// ---------- putting shading and air onto the scene ----------
const JOIN = `
precision highp float;
varying vec2 vUv; uniform sampler2D tScene; uniform sampler2D tDepth; uniform sampler2D tAo; uniform sampler2D tShafts; uniform vec2 uAoTexel; uniform float uAo; uniform float uShafts; uniform float uNear; uniform float uFar;
float lineOf( float d ) { return uNear * uFar / ( uFar - d * ( uFar - uNear ) ); }
void main() {
  vec4 c = at0( tScene, vUv );
  #if AO_ON
    // (the shading is smaller than the picture: only from texels at this depth)
    float z = lineOf( at0( tDepth, vUv ).x ); vec2 g = vUv / uAoTexel - 0.5; vec2 f = fract( g ); vec2 b = ( floor( g ) + 0.5 ) * uAoTexel;
    float s = 0.0; float w = 0.0;
    for ( int y = 0; y < 2; y ++ ) for ( int x = 0; x < 2; x ++ ) {
      vec2 o = vec2( float( x ), float( y ) ); vec4 q = at0( tAo, b + o * uAoTexel );
      float k = ( x == 0 ? 1.0 - f.x : f.x ) * ( y == 0 ? 1.0 - f.y : f.y ) * max( 0.002, 1.0 - abs( q.y - z ) / ( 0.05 * z + 0.02 ) );
      s += q.x * k; w += k;
    }
    float ao = mix( 1.0, s / max( w, 1e-5 ), uAo );
    float l = dot( c.rgb, vec3( 0.2126, 0.7152, 0.0722 ) );
    // (light bounces in bright corners; lamps aren't shaded)
    vec3 tone = clamp( c.rgb / max( l, 1e-3 ), 0.0, 2.0 ) * 0.42; vec3 a3 = max( vec3( ao ), ( ( ao * ( 2.0404 * tone - 0.3324 ) + ( - 4.7951 * tone + 0.6417 ) ) * ao + ( 2.7552 * tone + 0.6903 ) ) * ao );
    c.rgb *= mix( a3, vec3( 1.0 ), smoothstep( 1.4, 5.0, l ) );
  #endif
  #if SHAFTS_ON
    c.rgb += at0( tShafts, vUv ).rgb * uShafts;
  #endif
  gl_FragColor = vec4( min( c.rgb, vec3( 200.0 ) ), 1.0 );
}`;

// ---------- many frames, one picture ----------
const BLEND = `
precision highp float;
varying vec2 vUv; uniform sampler2D tNow; uniform sampler2D tOld; uniform sampler2D tDepth; uniform mat4 uInv; uniform mat4 uBefore; uniform vec2 uTexel; uniform float uKeep;
vec3 toY( vec3 c ) { return vec3( dot( c, vec3( 0.25, 0.5, 0.25 ) ), dot( c, vec3( 0.5, 0.0, -0.5 ) ), dot( c, vec3( -0.25, 0.5, -0.25 ) ) ); }
vec3 fromY( vec3 c ) { return vec3( c.x + c.y - c.z, c.x + c.z, c.x - c.y - c.z ); }
vec3 soft( vec3 c ) { return c / ( 1.0 + dot( c, vec3( 0.2126, 0.7152, 0.0722 ) ) ); }
vec3 hard( vec3 c ) { return c / max( 1e-4, 1.0 - dot( c, vec3( 0.2126, 0.7152, 0.0722 ) ) ); }
vec3 oldAt( vec2 uv ) {
  // (a sharper way to read between pixels: the picture doesn't soften as the camera moves)
  vec2 s = uv / uTexel; vec2 c = floor( s - 0.5 ) + 0.5; vec2 f = s - c;
  vec2 w0 = f * ( -0.5 + f * ( 1.0 - 0.5 * f ) ); vec2 w1 = 1.0 + f * f * ( -2.5 + 1.5 * f ); vec2 w2 = f * ( 0.5 + f * ( 2.0 - 1.5 * f ) ); vec2 w3 = f * f * ( -0.5 + 0.5 * f );
  vec2 w12 = w1 + w2; vec2 t0 = ( c - 1.0 ) * uTexel; vec2 t3 = ( c + 2.0 ) * uTexel; vec2 t12 = ( c + w2 / w12 ) * uTexel;
  vec4 r = vec4( 0.0 );
  r += vec4( at0( tOld, vec2( t12.x, t0.y ) ).rgb, 1.0 ) * w12.x * w0.y;
  r += vec4( at0( tOld, vec2( t0.x, t12.y ) ).rgb, 1.0 ) * w0.x * w12.y;
  r += vec4( at0( tOld, t12 ).rgb, 1.0 ) * w12.x * w12.y;
  r += vec4( at0( tOld, vec2( t3.x, t12.y ) ).rgb, 1.0 ) * w3.x * w12.y;
  r += vec4( at0( tOld, vec2( t12.x, t3.y ) ).rgb, 1.0 ) * w12.x * w3.y;
  return max( r.rgb / r.a, vec3( 0.0 ) );
}
void main() {
  vec3 now = soft( at0( tNow, vUv ).rgb );
  // the nearest depth round here: an edge goes with what's in front
  float d = 1.0; vec2 dUv = vUv;
  for ( int y = -1; y <= 1; y ++ ) for ( int x = -1; x <= 1; x ++ ) { vec2 q = vUv + vec2( float( x ), float( y ) ) * uTexel; float e = at0( tDepth, q ).x; if ( e < d ) { d = e; dUv = q; } }
  vec4 p = uInv * vec4( vec3( dUv, d ) * 2.0 - 1.0, 1.0 ); vec4 q = uBefore * vec4( p.xyz / p.w, 1.0 );
  vec2 old = q.xy / q.w * 0.5 + 0.5 + ( vUv - dUv );
  vec3 m1 = vec3( 0.0 ); vec3 m2 = vec3( 0.0 );
  for ( int y = -1; y <= 1; y ++ ) for ( int x = -1; x <= 1; x ++ ) { vec3 c = toY( soft( at0( tNow, vUv + vec2( float( x ), float( y ) ) * uTexel ).rgb ) ); m1 += c; m2 += c * c; }
  m1 /= 9.0; vec3 dev = sqrt( max( vec3( 0.0 ), m2 / 9.0 - m1 * m1 ) );
  float inside = step( 0.0, old.x ) * step( 0.0, old.y ) * step( old.x, 1.0 ) * step( old.y, 1.0 );
  vec3 h = toY( soft( oldAt( old ) ) );
  // what's no longer true (someone walked by) gives way to what's there now
  vec3 e = dev * 1.35 + 0.002; vec3 k = ( h - m1 ) / e; float far = max( abs( k.x ), max( abs( k.y ), abs( k.z ) ) );
  h = far > 1.0 ? m1 + ( h - m1 ) / far : h;
  float speed = length( ( old - vUv ) / uTexel );
  float keep = uKeep * inside * mix( 1.0, 0.82, clamp( speed * 0.12, 0.0, 1.0 ) ) * mix( 1.0, 0.9, clamp( far - 1.0, 0.0, 1.0 ) );
  gl_FragColor = vec4( hard( mix( now, fromY( h ), keep ) ), 1.0 );
}`;

// ---------- glow ----------
const DOWN = `
precision highp float;
varying vec2 vUv; uniform sampler2D tIn; uniform vec2 uTexel; uniform float uFirst;
vec3 s( float x, float y ) { vec3 c = at0( tIn, vUv + vec2( x, y ) * uTexel ).rgb; return uFirst > 0.5 ? c / ( 1.0 + max( c.r, max( c.g, c.b ) ) * 0.12 ) : c; }
void main() {
  vec3 a = s( -1.0, -1.0 ) + s( 1.0, -1.0 ) + s( -1.0, 1.0 ) + s( 1.0, 1.0 );
  vec3 b = s( -2.0, -2.0 ) + s( 2.0, -2.0 ) + s( -2.0, 2.0 ) + s( 2.0, 2.0 );
  vec3 c = s( 0.0, -2.0 ) + s( -2.0, 0.0 ) + s( 2.0, 0.0 ) + s( 0.0, 2.0 );
  gl_FragColor = vec4( a * 0.125 + b * 0.03125 + c * 0.0625 + s( 0.0, 0.0 ) * 0.125, 1.0 );
}`;
const UP = `
precision highp float;
varying vec2 vUv; uniform sampler2D tIn; uniform sampler2D tBig; uniform vec2 uTexel; uniform float uMix;
void main() {
  vec3 c = vec3( 0.0 );
  for ( int y = -1; y <= 1; y ++ ) for ( int x = -1; x <= 1; x ++ ) c += at0( tIn, vUv + vec2( float( x ), float( y ) ) * uTexel ).rgb * ( x == 0 ? 2.0 : 1.0 ) * ( y == 0 ? 2.0 : 1.0 ) / 16.0;
  gl_FragColor = vec4( mix( at0( tBig, vUv ).rgb, c, uMix ), 1.0 );
}`;

// ---------- the eye ----------
// How bright the picture is (its middle counts most) sets how much light the
// lens lets in; it gets used to a darker or brighter place in a second or so.
const METER = `
precision highp float;
varying vec2 vUv; uniform sampler2D tIn; uniform sampler2D tOld; uniform float uRate; uniform vec3 uRange;
void main() {
  float sum = 0.0; float w = 0.0;
  for ( int y = 0; y < 8; y ++ ) for ( int x = 0; x < 10; x ++ ) {
    vec2 p = ( vec2( float( x ), float( y ) ) + 0.5 ) / vec2( 10.0, 8.0 ); vec2 e = p - 0.5; float k = exp( - dot( e, e ) * 5.0 );
    vec3 c = at0( tIn, p ).rgb; sum += log( max( dot( c, vec3( 0.2126, 0.7152, 0.0722 ) ), 0.004 ) ) * k; w += k;
  }
  float want = clamp( pow( uRange.x / exp( sum / w ), 0.72 ), uRange.y, uRange.z );
  gl_FragColor = vec4( mix( at0( tOld, vec2( 0.5 ) ).x, want, uRate ), 0.0, 0.0, 1.0 );
}`;

// ---------- the developing ----------
const FILM = `
precision highp float;
varying vec2 vUv;
uniform sampler2D tIn; uniform sampler2D tGlow; uniform sampler2D tDepth; uniform sampler2D tBlurA; uniform sampler2D tBlurB; uniform sampler2D tMeter;
uniform vec2 uTexel; uniform float uExposure; uniform float uGlow; uniform float uVignette; uniform float uGrain; uniform float uTime; uniform float uSharp; uniform float uFringe; uniform float uNight;
uniform float uFocus; uniform float uBlur; uniform float uNear; uniform float uFar; uniform float uFade;
uniform sampler2D tMask; uniform float uHot; uniform vec3 uHotColor; uniform float uLine;
float lineOf( float d ) { return uNear * uFar / ( uFar - d * ( uFar - uNear ) ); }
vec3 curve( vec3 c ) {
  // the film curve (ACES, Stephen Hill's fit), as three.js develops
  const mat3 A = mat3( 0.59719, 0.07600, 0.02840, 0.35458, 0.90834, 0.13383, 0.04823, 0.01566, 0.83777 );
  const mat3 B = mat3( 1.60475, -0.10208, -0.00327, -0.53108, 1.10813, -0.07276, -0.07367, -0.00605, 1.07602 );
  c = A * ( c / 0.6 ); c = ( c * ( c + 0.0245786 ) - 0.000090537 ) / ( c * ( 0.983729 * c + 0.4329510 ) + 0.238081 );
  return clamp( B * c, 0.0, 1.0 );
}
vec3 srgb( vec3 c ) { return mix( c * 12.92, 1.055 * pow( max( c, vec3( 1e-6 ) ), vec3( 1.0 / 2.4 ) ) - 0.055, step( 0.0031308, c ) ); }
float rnd( vec2 p ) { vec3 q = fract( vec3( p.xyx ) * 0.1031 ); q += dot( q, q.yzx + 33.33 ); return fract( ( q.x + q.y ) * q.z ); }
vec3 scene( vec2 uv ) {
  vec3 c = at0( tIn, uv ).rgb;
  #if LENS_ON
    if ( uBlur > 0.0 ) {
      // behind the focus the lens lets go: soft, then very soft
      float z = lineOf( at0( tDepth, uv ).x ); float k = clamp( ( z - uFocus ) / z - 0.12, 0.0, 1.0 ) * uBlur;
      vec3 a = at0( tBlurA, uv ).rgb; vec3 b = at0( tBlurB, uv ).rgb;
      c = k < 0.5 ? mix( c, a, k * 2.0 ) : mix( a, b, k * 2.0 - 1.0 );
    }
  #endif
  return c;
}
void main() {
  vec2 e = vUv - 0.5; vec3 c;
  #if RICH
    // the glass splits colours a hair at the very edge
    vec2 f = e * dot( e, e ) * uFringe; c = vec3( scene( vUv - f ).r, scene( vUv ).g, scene( vUv + f ).b );
    vec3 n = ( at0( tIn, vUv + vec2( uTexel.x, 0.0 ) ).rgb + at0( tIn, vUv - vec2( uTexel.x, 0.0 ) ).rgb + at0( tIn, vUv + vec2( 0.0, uTexel.y ) ).rgb + at0( tIn, vUv - vec2( 0.0, uTexel.y ) ).rgb ) * 0.25;
    vec3 k = c / ( 1.0 + c ) - n / ( 1.0 + n ); c = max( vec3( 0.0 ), c * ( 1.0 + clamp( k * uSharp, -0.35, 0.35 ) ) );
    c = mix( c, at0( tGlow, vUv ).rgb, uGlow );
    c *= at0( tMeter, vec2( 0.5 ) ).x;
  #else
    c = scene( vUv );
  #endif
  c *= uExposure;
  c *= 1.0 - uVignette * smoothstep( 0.18, 0.95, dot( e * vec2( 1.0, 0.86 ), e * vec2( 1.0, 0.86 ) ) * 2.0 );
  c = curve( c );
  // the grade: a touch of contrast; shadows a breath cooler, lights a breath warmer
  float l = dot( c, vec3( 0.2126, 0.7152, 0.0722 ) );
  c = mix( vec3( l ), c, 1.05 );
  c += ( vec3( 0.010, 0.004, -0.012 ) * smoothstep( 0.35, 0.95, l ) + vec3( -0.006, 0.0, 0.010 ) * ( 1.0 - smoothstep( 0.0, 0.35, l ) ) * ( 0.6 + 0.4 * uNight ) ) * step( 0.002, l );
  vec3 s = srgb( clamp( c, 0.0, 1.0 ) );
  s = mix( s, s * s * ( 3.0 - 2.0 * s ), 0.12 );
  if ( uHot > 0.0 ) {
    // what's pointed at: a soft line round its shape, a breath of light on it
    float m = at0( tMask, vUv ).r; float ring = 0.0; float soft = 0.0;
    for ( int i = 0; i < 12; i ++ ) {
      float a = float( i ) * 0.5235988; vec2 d = vec2( cos( a ), sin( a ) ) * uTexel * uLine;
      ring += at0( tMask, vUv + d ).r; soft += at0( tMask, vUv + d * 3.2 ).r;
    }
    float line = smoothstep( 0.0, 5.0, ring ) * ( 1.0 - m ); float halo = soft / 12.0 * ( 1.0 - m );
    s = mix( s, uHotColor, clamp( line * 0.92 + halo * 0.24, 0.0, 1.0 ) * uHot ); s += uHotColor * m * 0.055 * uHot;
  }
  float g = rnd( gl_FragCoord.xy + fract( uTime ) * 419.0 ) + rnd( gl_FragCoord.xy + fract( uTime * 1.7 ) * 271.0 + 71.0 ) - 1.0;
  s += g * ( uGrain * ( 1.0 - 0.6 * l ) + 0.6 / 255.0 );
  gl_FragColor = vec4( s * uFade, 1.0 );
}`;

const GLOWS = 6;

export class Picture {
  constructor(renderer, scene, camera) {
    this.renderer = renderer;
    this.scene = scene;
    this.camera = camera;
    this.quad = new FullScreenQuad(null);
    this.frame = 0;
    this.level = -1;
    this.size = { w: 1, h: 1 };
    this.look = { exposure: 1, glow: 0.05, night: 0, focus: 0, blur: 0, shafts: 0, sun: null, fade: 1, ao: 1, hot: 0, hotColor: new THREE.Color('#ffd9a0') };
    this.before = new THREE.Matrix4();
    this.now = new THREE.Matrix4();
    this.inv = new THREE.Matrix4();
    this.box = new THREE.Vector4(0, 0, 36, 22);
    this.white = new THREE.MeshBasicMaterial({ color: '#ffffff', side: THREE.DoubleSide, fog: false, toneMapped: false });
    this.m = {
      join: shader(JOIN, { tScene: null, tDepth: null, tAo: null, tShafts: null, uAoTexel: new THREE.Vector2(), uAo: 1, uShafts: 1, uNear: 0.1, uFar: 100 }, { AO_ON: 1, SHAFTS_ON: 1 }),
      ao: shader(AO, { tDepth: null, uProj: new THREE.Matrix4(), uProjInv: new THREE.Matrix4(), uTexel: new THREE.Vector2(), uRadius: 0.9, uFrame: 0 }, { SLICES: 2, STEPS: 5 }),
      aoBlur: shader(AO_BLUR, { tAo: null, uStep: new THREE.Vector2() }),
      shafts: shader(SHAFTS, { tDepth: null, tShadow: null, uInv: new THREE.Matrix4(), uShadow: new THREE.Matrix4(), uEye: new THREE.Vector3(), uSun: new THREE.Vector3(), uColor: new THREE.Color(), uAmount: 0, uFrame: 0, uReach: 24, uBox: this.box, uTop: 3.2 }, { STEPS: 18 }),
      blend: shader(BLEND, { tNow: null, tOld: null, tDepth: null, uInv: new THREE.Matrix4(), uBefore: new THREE.Matrix4(), uTexel: new THREE.Vector2(), uKeep: 0.92 }),
      down: shader(DOWN, { tIn: null, uTexel: new THREE.Vector2(), uFirst: 0 }),
      up: shader(UP, { tIn: null, tBig: null, uTexel: new THREE.Vector2(), uMix: 0.6 }),
      meter: shader(METER, { tIn: null, tOld: null, uRate: 1, uRange: new THREE.Vector3(0.2, 0.7, 2.2) }),
      film: shader(FILM, { tIn: null, tMeter: null, tGlow: null, tDepth: null, tBlurA: null, tBlurB: null, uTexel: new THREE.Vector2(), uExposure: 1, uGlow: 0.05, uVignette: 0.34, uGrain: 0.018, uTime: 0, uSharp: 0.55, uFringe: 0.006, uNight: 0, uFocus: 5, uBlur: 0, uNear: 0.1, uFar: 100, uFade: 1, tMask: null, uHot: 0, uHotColor: new THREE.Color(1, 0.85, 0.6), uLine: 2.2 }, { RICH: 1, LENS_ON: 1 }),
    };
  }

  // 2: everything, 1: fewer effects, 0: only the developing.
  setLevel(level) {
    if (level === this.level) return;
    this.level = level;
    const set = (m, d) => {
      Object.assign(m.defines, d);
      m.needsUpdate = true;
    };
    set(this.m.join, { AO_ON: level >= 1 ? 1 : 0, SHAFTS_ON: level >= 2 ? 1 : 0 });
    set(this.m.ao, { SLICES: level >= 2 ? 2 : 1, STEPS: level >= 2 ? 5 : 4 });
    set(this.m.film, { RICH: level >= 1 ? 1 : 0, LENS_ON: level >= 1 ? 1 : 0 });
    this.free();
    this.make();
  }

  setSize(w, h, ratio) {
    const pw = Math.max(1, Math.round(w * ratio));
    const ph = Math.max(1, Math.round(h * ratio));
    if (this.size.w === pw && this.size.h === ph && this.main) return;
    this.size = { w: pw, h: ph };
    this.free();
    this.make();
  }

  make() {
    if (this.level < 0) return;
    const { w, h } = this.size;
    const rt = (rw, rh, o = {}) => new THREE.WebGLRenderTarget(Math.max(1, Math.round(rw)), Math.max(1, Math.round(rh)), { ...HALF, ...o });
    const depth = new THREE.DepthTexture(w, h, THREE.UnsignedIntType);
    this.main = rt(w, h, { depthBuffer: true, samples: this.level >= 1 ? 4 : 2, depthTexture: depth });
    this.mask = rt(w / 2, h / 2, { type: THREE.UnsignedByteType });
    this.fresh = true;
    if (this.level < 1) return;
    const half = 0.5;
    this.joined = rt(w, h);
    this.aoA = rt(w * half, h * half, { minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter });
    this.aoB = this.aoA.clone();
    if (this.level >= 2) this.air = rt(w / 2, h / 2);
    this.old = [rt(w, h), rt(w, h)];
    this.meters = [rt(1, 1), rt(1, 1)];
    this.glows = [];
    let gw = w;
    let gh = h;
    for (let i = 0; i < GLOWS; i++) {
      gw /= 2;
      gh /= 2;
      if (gw < 4 || gh < 4) break;
      this.glows.push({ a: rt(gw, gh), b: rt(gw, gh) });
    }
  }

  free() {
    this.main?.depthTexture?.dispose();
    for (const t of [this.main, this.mask, this.joined, this.aoA, this.aoB, this.air, ...(this.old || []), ...(this.meters || []), ...(this.glows || []).flatMap((g) => [g.a, g.b])]) t?.dispose();
    this.main = null;
    this.joined = this.aoA = this.aoB = this.air = null;
    this.old = null;
    this.meters = null;
    this.glows = null;
  }

  pass(mat, uniforms, to) {
    for (const [k, v] of Object.entries(uniforms)) mat.uniforms[k].value = v;
    this.quad.material = mat;
    this.renderer.setRenderTarget(to);
    this.quad.render(this.renderer);
  }

  // The camera jumped (another view): the frames before don't count.
  cut() {
    this.fresh = true;
  }

  render(dt, before = null) {
    const { renderer: r, camera: cam, scene, m, look } = this;
    if (!this.main) return;
    this.frame = (this.frame + 1) % 4096;
    const { w, h } = this.size;
    const rich = this.level >= 1;
    cam.updateMatrixWorld();
    const proj = cam.projectionMatrix;
    const keep8 = proj.elements[8];
    const keep9 = proj.elements[9];
    // (where things are without the frame's little shift: to find them in the frame before)
    this.now.multiplyMatrices(proj, cam.matrixWorldInverse);
    if (rich) {
      const [jx, jy] = JITTER[this.frame % JITTER.length];
      proj.elements[8] += (2 * jx) / w;
      proj.elements[9] += (2 * jy) / h;
      cam.projectionMatrixInverse.copy(proj).invert();
    }
    const auto = r.autoClear;
    r.autoClear = true;
    before?.();
    r.setRenderTarget(this.main);
    r.render(scene, cam);
    if (look.hot > 0.004) {
      // the shape of what's pointed at, white on black (seen through whatever stands before it)
      const layers = cam.layers.mask;
      const over = scene.overrideMaterial;
      const env = scene.environment;
      cam.layers.set(HOT);
      scene.overrideMaterial = this.white;
      scene.environment = null;
      r.setRenderTarget(this.mask);
      r.render(scene, cam);
      cam.layers.mask = layers;
      scene.overrideMaterial = over;
      scene.environment = env;
    }
    r.autoClear = false;
    const depth = this.main.depthTexture;
    let shown = this.main.texture;
    this.inv.multiplyMatrices(cam.matrixWorld, cam.projectionMatrixInverse);
    if (rich) {
      const aw = this.aoA.width;
      const ah = this.aoA.height;
      m.ao.uniforms.uTexel.value.set(1 / aw, 1 / ah);
      m.ao.uniforms.uProj.value.copy(proj);
      m.ao.uniforms.uProjInv.value.copy(cam.projectionMatrixInverse);
      this.pass(m.ao, { tDepth: depth, uFrame: this.frame % 64, uRadius: look.aoRadius || 0.9 }, this.aoA);
      m.aoBlur.uniforms.uStep.value.set(1 / aw, 0);
      this.pass(m.aoBlur, { tAo: this.aoA.texture }, this.aoB);
      m.aoBlur.uniforms.uStep.value.set(0, 1 / ah);
      this.pass(m.aoBlur, { tAo: this.aoB.texture }, this.aoA);
      const shafts = this.level >= 2 && look.shafts > 0.001 && look.sun?.shadow?.map;
      if (shafts) {
        const u = m.shafts.uniforms;
        u.uInv.value.copy(this.inv);
        u.uShadow.value.copy(look.sun.shadow.matrix);
        u.uEye.value.setFromMatrixPosition(cam.matrixWorld);
        u.uSun.value.copy(look.sun.position).sub(look.sun.target.position).normalize();
        u.uColor.value.copy(look.sun.color).multiplyScalar(look.sun.intensity);
        this.pass(m.shafts, { tDepth: depth, tShadow: look.sun.shadow.map.texture, uAmount: look.shafts, uFrame: this.frame % 64 }, this.air);
      }
      m.join.uniforms.uAoTexel.value.set(1 / aw, 1 / ah);
      this.pass(m.join, { tScene: shown, tDepth: depth, tAo: this.aoA.texture, tShafts: this.air?.texture || null, uAo: look.ao ?? 1, uShafts: shafts ? 1 : 0, uNear: cam.near, uFar: cam.far }, this.joined);
      // the frames together
      const [from, to] = this.old;
      // (by the still camera, not this frame's little shift: what doesn't move stays put)
      m.blend.uniforms.uInv.value.copy(this.now).invert();
      m.blend.uniforms.uBefore.value.copy(this.before);
      m.blend.uniforms.uTexel.value.set(1 / w, 1 / h);
      this.pass(m.blend, { tNow: this.joined.texture, tOld: from.texture, tDepth: depth, uKeep: this.fresh ? 0 : 0.92 }, to);
      this.old = [to, from];
      shown = to.texture;
      // the glow: smaller and smaller copies, then back up, each a little of the next
      let src = shown;
      let sw = w;
      let sh = h;
      this.glows.forEach((g, i) => {
        m.down.uniforms.uTexel.value.set(1 / sw, 1 / sh);
        this.pass(m.down, { tIn: src, uFirst: i === 0 ? 1 : 0 }, g.a);
        src = g.a.texture;
        sw = g.a.width;
        sh = g.a.height;
      });
      let up = this.glows[this.glows.length - 1].a;
      for (let i = this.glows.length - 2; i >= 0; i--) {
        m.up.uniforms.uTexel.value.set(1 / up.width, 1 / up.height);
        this.pass(m.up, { tIn: up.texture, tBig: this.glows[i].a.texture, uMix: 0.62 }, this.glows[i].b);
        up = this.glows[i].b;
      }
      const [seen, now] = this.meters;
      m.meter.uniforms.uRange.value.set(look.key ?? 0.2, look.least ?? 0.75, look.most ?? 2.2);
      this.pass(m.meter, { tIn: this.glows[this.glows.length - 1].a.texture, tOld: seen.texture, uRate: this.fresh ? 1 : Math.min(1, dt * 1.6) }, now);
      this.meters = [now, seen];
      this.fresh = false;
    }
    proj.elements[8] = keep8;
    proj.elements[9] = keep9;
    cam.projectionMatrixInverse.copy(proj).invert();
    this.before.copy(this.now);
    m.film.uniforms.uTexel.value.set(1 / w, 1 / h);
    this.pass(m.film, {
      tIn: shown, tDepth: depth, tMeter: this.meters?.[0].texture || null, tGlow: this.glows?.[0].b.texture || null, tBlurA: this.glows?.[1]?.b.texture || null, tBlurB: this.glows?.[2]?.b.texture || null,
      uExposure: look.exposure, uGlow: look.glow, uNight: look.night, uTime: (this.frame % 600) / 60, uFocus: look.focus || 5, uBlur: look.focus ? look.blur : 0, uNear: cam.near, uFar: cam.far, uFade: look.fade ?? 1,
      tMask: this.mask.texture, uHot: look.hot > 0.004 ? look.hot : 0, uHotColor: look.hotColor, uLine: Math.max(1.4, h / 560),
    }, null);
    r.autoClear = auto;
  }

  dispose() {
    this.free();
    for (const mat of Object.values(this.m)) mat.dispose();
    this.white.dispose();
    this.quad.dispose();
  }
}
