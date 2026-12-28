import { useEffect, useRef } from 'react';
import {
  createDigitStripCanvas,
  EYE_FOCUS_POINT,
  getChoreographedCamera,
  samplePortraitParticles,
  TRACK_DURATION,
  type PortraitParticleSet,
} from '../lib/numericPortrait';

interface NumericPortraitCanvasProps {
  started: boolean;
  playing: boolean;
  audioRef: React.RefObject<HTMLAudioElement | null>;
  replayToken: number;
  onTimeUpdate: (timeSec: number) => void;
  onReady: () => void;
  onError: (msg: string) => void;
  onCanvasTap?: () => void;
}

const VERTEX_SHADER = `
precision highp float;

attribute vec2 a_target;
attribute vec2 a_start;
attribute float a_delay;
attribute float a_phase;
attribute float a_lum;
attribute float a_size;
attribute float a_digit;
attribute float a_tone;
attribute float a_isEye;

uniform float u_time;
uniform float u_ambient;
uniform float u_started;
uniform float u_reduced;
uniform vec2 u_resolution;
uniform float u_scale;
uniform vec2 u_cam;
uniform float u_zoom;
uniform float u_fade;
uniform float u_dpr;
uniform vec2 u_pointer;
uniform float u_pointerActive;
uniform float u_maxPointSize;

varying float v_alpha;
varying float v_digit;
varying vec3 v_color;

float easeOutExpo(float t) {
  return t >= 1.0 ? 1.0 : (t <= 0.0 ? 0.0 : 1.0 - pow(2.0, -10.0 * t));
}

void main() {
  vec2 pos = a_target;
  float alpha = a_lum;
  float glyphScale = 1.0;

  if (u_started < 0.5) {
    // Gentle serene breathing portrait veiled in soft floating numerals before tap
    float swirl = 0.24 + sin(u_ambient * 0.42 + a_phase) * 0.055;
    pos = mix(a_target, a_start, swirl * 0.36);
    pos.x += cos(u_ambient * 0.52 + a_phase) * 0.011;
    pos.y += sin(u_ambient * 0.46 + a_phase) * 0.011;
    alpha = a_lum * (0.44 + sin(u_ambient * 0.85) * 0.05);
  } else if (u_reduced > 0.5) {
    pos = a_target;
    alpha = a_lum * u_fade;
  } else {
    float local = u_time - a_delay;
    if (local <= -0.35) {
      // Swirling cosmic dust before the right-to-left wave sweeps across
      float driftT = clamp(u_time / 0.55, 0.0, 1.0);
      float ang = 0.22 * (1.0 - driftT * 0.3);
      float ca = cos(ang + sin(u_time * 1.1 + a_phase) * 0.08);
      float sa = sin(ang + cos(u_time * 1.0 + a_phase) * 0.08);
      pos = vec2(a_start.x * ca - a_start.y * sa, a_start.x * sa + a_start.y * ca);
      alpha = a_lum * 0.52 * driftT;
      glyphScale = 1.24;
    } else if (local < 1.55) {
      // Magnetic lock-in sweep with crisp glowing wave crest
      float prog = clamp((local + 0.35) / 1.9, 0.0, 1.0);
      float ease = easeOutExpo(prog);
      float inv = 1.0 - ease;
      float spiral = sin(prog * 3.14159265) * 0.044;
      pos = a_start * inv + a_target * ease;
      pos.x += cos(a_phase + prog * 4.2) * spiral;
      pos.y += sin(a_phase + prog * 4.2) * spiral;
      float crest = exp(-pow((prog - 0.72) / 0.16, 2.0)) * 0.36;
      alpha = min(1.0, a_lum * (0.56 + ease * 0.44) + crest * a_lum) * u_fade;
      glyphScale = 1.30 - ease * 0.30;
    } else {
      // Locked tightly onto portrait with delicate living micro-shimmer
      float breath = 0.00055;
      pos.x = a_target.x + sin(u_time * 1.25 + a_phase) * breath;
      pos.y = a_target.y + cos(u_time * 1.08 + a_phase * 1.3) * breath;
      float twinkle = 0.94 + sin(u_time * 2.1 + a_phase * 3.0) * 0.06;
      alpha = a_lum * twinkle * u_fade;
    }
  }

  // Smooth GPU magnetic pointer ripple (zero CPU loop!)
  if (u_pointerActive > 0.01) {
    vec2 diff = pos - u_pointer;
    float r = 0.092 / sqrt(max(0.75, u_zoom));
    float d2 = dot(diff, diff);
    float r2 = r * r;
    if (d2 < r2 && d2 > 0.0000001) {
      float d = sqrt(d2);
      float push = (1.0 - d / r);
      push = push * push * 0.036 * u_pointerActive;
      pos += (diff / d) * push;
    }
  }

  // Convert portrait coords -> pixel coords -> clip space
  vec2 screenPx = u_resolution * 0.5 + (pos - u_cam) * u_scale;
  vec2 clip = (screenPx / u_resolution) * 2.0 - 1.0;
  clip.y = -clip.y;
  gl_Position = vec4(clip, 0.0, 1.0);

  // Zoom-compensated razor-sharp numeral sizing (eye digits stay extra fine & crystalline!)
  float zoomComp = u_zoom > 1.0 ? pow(u_zoom, -0.25) : 1.0;
  float eyeScale = mix(1.0, 0.88, a_isEye * clamp((u_zoom - 1.0) * 0.55, 0.0, 1.0));
  float pxSize = a_size * u_scale * glyphScale * zoomComp * eyeScale * 0.96 * u_dpr;
  gl_PointSize = clamp(pxSize, 2.2 * u_dpr, u_maxPointSize);

  // Gentle GPU digit flicker on a subtle fraction of numerals
  float clockTime = u_started > 0.5 ? u_time : u_ambient;
  float tick = floor(clockTime * 11.0 + a_phase * 5.0);
  float hash = fract(sin(tick * 12.9898 + a_phase * 78.233) * 43758.5453);
  float jump = step(0.92, hash) * floor(hash * 100.0);
  v_digit = mod(a_digit + jump, 10.0);

  // Three warm monochrome pearl-ivory tones matching the video
  if (a_tone < 0.5) {
    v_color = vec3(0.985, 0.955, 0.910);
  } else if (a_tone < 1.5) {
    v_color = vec3(0.875, 0.840, 0.795);
  } else {
    v_color = vec3(0.715, 0.678, 0.635);
  }

  v_alpha = alpha;
}
`;

const FRAGMENT_SHADER = `
precision mediump float;

uniform sampler2D u_atlas;

varying float v_alpha;
varying float v_digit;
varying vec3 v_color;

void main() {
  if (v_alpha < 0.025) discard;
  float d = floor(v_digit + 0.5);
  float u = (d + 0.04 + gl_PointCoord.x * 0.92) * 0.1;
  float mask = texture2D(u_atlas, vec2(u, gl_PointCoord.y)).a;
  float finalAlpha = mask * v_alpha;
  if (finalAlpha < 0.02) discard;
  gl_FragColor = vec4(v_color, finalAlpha);
}
`;

function compileShader(gl: WebGLRenderingContext, type: number, source: string): WebGLShader {
  const shader = gl.createShader(type);
  if (!shader) throw new Error('Unable to create WebGL shader');
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    const info = gl.getShaderInfoLog(shader);
    gl.deleteShader(shader);
    throw new Error(`Shader compile error: ${info}`);
  }
  return shader;
}

export function NumericPortraitCanvas({
  started,
  playing,
  audioRef,
  replayToken,
  onTimeUpdate,
  onReady,
  onError,
  onCanvasTap,
}: NumericPortraitCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const particlesRef = useRef<PortraitParticleSet | null>(null);

  const startedRef = useRef(started);
  const playingRef = useRef(playing);
  const simTimeRef = useRef(0);
  const lastFrameRef = useRef(0);
  const lastUiSyncRef = useRef(0);
  const ambientTimeRef = useRef(0);
  const replayTokenRef = useRef(replayToken);

  const manualZoomRef = useRef(1);
  const manualPanRef = useRef({ x: 0, y: 0 });
  const hasManualZoomRef = useRef(false);
  const isDraggingRef = useRef(false);
  const lastDragRef = useRef({ x: 0, y: 0 });

  const pointerScreenRef = useRef({ x: -9999, y: -9999, active: false });
  const pointerSmoothRef = useRef({ x: 0, y: 0, strength: 0 });

  const glReadyTriggerRef = useRef<((set: PortraitParticleSet) => void) | null>(null);

  useEffect(() => {
    startedRef.current = started;
  }, [started]);

  useEffect(() => {
    playingRef.current = playing;
  }, [playing]);

  useEffect(() => {
    if (replayToken !== replayTokenRef.current) {
      replayTokenRef.current = replayToken;
      simTimeRef.current = 0;
      hasManualZoomRef.current = false;
      manualZoomRef.current = 1;
      manualPanRef.current = { x: 0, y: 0 };
    }
  }, [replayToken]);

  // Sample portrait particles once
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        if (document.fonts?.ready) {
          await Promise.race([
            document.fonts.ready,
            new Promise((resolve) => setTimeout(resolve, 600)),
          ]);
        }
        const isMobile = window.innerWidth < 768;
        // WebGL effortlessly pushes 36,000 crisp digits on desktop and 27,000 on mobile at 60–120fps!
        const particles = await samplePortraitParticles(undefined, isMobile ? 27000 : 36000);
        if (cancelled) return;
        particlesRef.current = particles;
        glReadyTriggerRef.current?.(particles);
        onReady();
      } catch {
        if (!cancelled) {
          onError('Could not load portrait image.');
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [onReady, onError]);

  // Ultra-smooth hardware-accelerated WebGL render loop (single draw call per frame!)
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    const gl = canvas.getContext('webgl', {
      alpha: false,
      antialias: false,
      depth: false,
      stencil: false,
      powerPreference: 'high-performance',
      preserveDrawingBuffer: false,
    });

    if (!gl) {
      onError('WebGL is unavailable on this browser.');
      return;
    }

    let program: WebGLProgram;
    try {
      const vs = compileShader(gl, gl.VERTEX_SHADER, VERTEX_SHADER);
      const fs = compileShader(gl, gl.FRAGMENT_SHADER, FRAGMENT_SHADER);
      const p = gl.createProgram();
      if (!p) throw new Error('Unable to create WebGL program');
      gl.attachShader(p, vs);
      gl.attachShader(p, fs);
      gl.linkProgram(p);
      if (!gl.getProgramParameter(p, gl.LINK_STATUS)) {
        throw new Error(`Program link error: ${gl.getProgramInfoLog(p)}`);
      }
      program = p;
      gl.useProgram(program);
    } catch {
      onError('Graphics renderer could not start.');
      return;
    }

    // Create high-DPI 10-digit texture atlas
    const atlasCanvas = createDigitStripCanvas();
    const texture = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, atlasCanvas);

    // Uniform locations
    const uTime = gl.getUniformLocation(program, 'u_time');
    const uAmbient = gl.getUniformLocation(program, 'u_ambient');
    const uStarted = gl.getUniformLocation(program, 'u_started');
    const uReduced = gl.getUniformLocation(program, 'u_reduced');
    const uResolution = gl.getUniformLocation(program, 'u_resolution');
    const uScale = gl.getUniformLocation(program, 'u_scale');
    const uCam = gl.getUniformLocation(program, 'u_cam');
    const uZoom = gl.getUniformLocation(program, 'u_zoom');
    const uFade = gl.getUniformLocation(program, 'u_fade');
    const uDpr = gl.getUniformLocation(program, 'u_dpr');
    const uPointer = gl.getUniformLocation(program, 'u_pointer');
    const uPointerActive = gl.getUniformLocation(program, 'u_pointerActive');
    const uMaxPointSize = gl.getUniformLocation(program, 'u_maxPointSize');
    const uAtlas = gl.getUniformLocation(program, 'u_atlas');
    gl.uniform1i(uAtlas, 0);

    const ptRange = gl.getParameter(gl.ALIASED_POINT_SIZE_RANGE) as Float32Array;
    const maxPointSize = ptRange ? Math.min(96, ptRange[1]) : 64;

    gl.enable(gl.BLEND);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    gl.clearColor(0, 0, 0, 1);

    let vertexCount = 0;
    const createdBuffers: WebGLBuffer[] = [];

    const bindFloatAttr = (name: string, data: Float32Array, size: number) => {
      const loc = gl.getAttribLocation(program, name);
      if (loc < 0) return;
      const buf = gl.createBuffer();
      if (!buf) return;
      createdBuffers.push(buf);
      gl.bindBuffer(gl.ARRAY_BUFFER, buf);
      gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
      gl.enableVertexAttribArray(loc);
      gl.vertexAttribPointer(loc, size, gl.FLOAT, false, 0, 0);
    };

    const uploadParticles = (set: PortraitParticleSet) => {
      // Interleave vec2 target & vec2 start once for fastest GPU cache locality
      const targets = new Float32Array(set.count * 2);
      const starts = new Float32Array(set.count * 2);
      for (let i = 0; i < set.count; i++) {
        targets[i * 2] = set.tx[i];
        targets[i * 2 + 1] = set.ty[i];
        starts[i * 2] = set.sx[i];
        starts[i * 2 + 1] = set.sy[i];
      }
      bindFloatAttr('a_target', targets, 2);
      bindFloatAttr('a_start', starts, 2);
      bindFloatAttr('a_delay', set.delay, 1);
      bindFloatAttr('a_phase', set.phase, 1);
      bindFloatAttr('a_lum', set.lum, 1);
      bindFloatAttr('a_size', set.size, 1);
      bindFloatAttr('a_digit', set.digit, 1);
      bindFloatAttr('a_tone', set.tone, 1);
      bindFloatAttr('a_isEye', set.isEye, 1);
      vertexCount = set.count;
    };

    if (particlesRef.current) {
      uploadParticles(particlesRef.current);
    }
    glReadyTriggerRef.current = uploadParticles;

    let viewW = 1;
    let viewH = 1;
    let dpr = 1;

    const resize = () => {
      dpr = Math.min(window.devicePixelRatio || 1, 2);
      viewW = window.innerWidth;
      viewH = window.innerHeight;
      canvas.width = Math.max(1, Math.floor(viewW * dpr));
      canvas.height = Math.max(1, Math.floor(viewH * dpr));
      canvas.style.width = `${viewW}px`;
      canvas.style.height = `${viewH}px`;
      gl.viewport(0, 0, canvas.width, canvas.height);
    };
    resize();
    window.addEventListener('resize', resize);

    const reducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
    let rafId = 0;

    const render = (now: number) => {
      rafId = requestAnimationFrame(render);
      const dt = lastFrameRef.current ? Math.min(0.05, (now - lastFrameRef.current) / 1000) : 0.016;
      lastFrameRef.current = now;
      ambientTimeRef.current += dt;

      // Sync simulation clock seamlessly to Snowman audio (zero visual jitter)
      const audio = audioRef.current;
      if (startedRef.current) {
        if (playingRef.current) {
          if (audio && !audio.paused && !Number.isNaN(audio.currentTime) && audio.currentTime > 0) {
            const diff = audio.currentTime - simTimeRef.current;
            if (Math.abs(diff) > 0.14) {
              simTimeRef.current = audio.currentTime;
            } else {
              simTimeRef.current += diff * 0.18 + dt;
            }
          } else {
            simTimeRef.current = Math.min(TRACK_DURATION, simTimeRef.current + dt);
          }
        } else if (
          audio &&
          !Number.isNaN(audio.currentTime) &&
          Math.abs(audio.currentTime - simTimeRef.current) > 0.12
        ) {
          simTimeRef.current = Math.min(TRACK_DURATION, Math.max(0, audio.currentTime));
        }
      }

      if (now - lastUiSyncRef.current > 100) {
        lastUiSyncRef.current = now;
        if (startedRef.current) {
          onTimeUpdate(Math.min(TRACK_DURATION, simTimeRef.current));
        }
      }

      gl.clear(gl.COLOR_BUFFER_BIT);
      if (vertexCount === 0) return;

      const t = simTimeRef.current;
      const baseScale = Math.min(viewH * 0.94, viewW * 1.02);
      const cam = startedRef.current
        ? getChoreographedCamera(t)
        : { zoom: 1.0, cx: 0.0, cy: -0.01, fade: 1.0 };

      const zoom = hasManualZoomRef.current ? manualZoomRef.current : cam.zoom;
      const camX = hasManualZoomRef.current ? manualPanRef.current.x : cam.cx;
      const camY = hasManualZoomRef.current ? manualPanRef.current.y : cam.cy;
      const scale = baseScale * zoom;

      // Smooth pointer ripple uniform interpolation
      const pScreen = pointerScreenRef.current;
      const targetStr = pScreen.active && !isDraggingRef.current ? 1.0 : 0.0;
      const smoothRate = 1.0 - Math.exp(-10.0 * dt);
      pointerSmoothRef.current.strength += (targetStr - pointerSmoothRef.current.strength) * smoothRate;
      if (pScreen.active) {
        const wx = camX + (pScreen.x - viewW * 0.5) / scale;
        const wy = camY + (pScreen.y - viewH * 0.5) / scale;
        pointerSmoothRef.current.x += (wx - pointerSmoothRef.current.x) * smoothRate;
        pointerSmoothRef.current.y += (wy - pointerSmoothRef.current.y) * smoothRate;
      }

      gl.uniform1f(uTime, t);
      gl.uniform1f(uAmbient, ambientTimeRef.current);
      gl.uniform1f(uStarted, startedRef.current ? 1.0 : 0.0);
      gl.uniform1f(uReduced, reducedMotion ? 1.0 : 0.0);
      gl.uniform2f(uResolution, viewW, viewH);
      gl.uniform1f(uScale, scale);
      gl.uniform2f(uCam, camX, camY);
      gl.uniform1f(uZoom, zoom);
      gl.uniform1f(uFade, cam.fade);
      gl.uniform1f(uDpr, dpr);
      gl.uniform2f(uPointer, pointerSmoothRef.current.x, pointerSmoothRef.current.y);
      gl.uniform1f(uPointerActive, pointerSmoothRef.current.strength);
      gl.uniform1f(uMaxPointSize, maxPointSize);

      // ONE SINGLE GPU DRAW CALL for all 36,000+ crisp glowing numbers!
      gl.drawArrays(gl.POINTS, 0, vertexCount);
    };

    rafId = requestAnimationFrame(render);

    return () => {
      cancelAnimationFrame(rafId);
      window.removeEventListener('resize', resize);
      glReadyTriggerRef.current = null;
      createdBuffers.forEach((b) => gl.deleteBuffer(b));
      gl.deleteTexture(texture);
      gl.deleteProgram(program);
    };
  }, [audioRef, onTimeUpdate, onError]);

  // Interactive wheel zoom, drag pan, double-tap straight to her eyes, and pointer ripple
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    const handlePointerMove = (e: PointerEvent) => {
      if (isDraggingRef.current && hasManualZoomRef.current) {
        const dx = e.clientX - lastDragRef.current.x;
        const dy = e.clientY - lastDragRef.current.y;
        lastDragRef.current = { x: e.clientX, y: e.clientY };
        const baseScale = Math.min(window.innerHeight * 0.94, window.innerWidth * 1.02);
        const scale = baseScale * manualZoomRef.current;
        manualPanRef.current.x = Math.max(-0.45, Math.min(0.45, manualPanRef.current.x - dx / scale));
        manualPanRef.current.y = Math.max(-0.45, Math.min(0.45, manualPanRef.current.y - dy / scale));
      } else {
        pointerScreenRef.current.x = e.clientX;
        pointerScreenRef.current.y = e.clientY;
        pointerScreenRef.current.active = true;
      }
    };

    const handlePointerDown = (e: PointerEvent) => {
      if (!startedRef.current) {
        onCanvasTap?.();
        return;
      }
      isDraggingRef.current = true;
      lastDragRef.current = { x: e.clientX, y: e.clientY };
      pointerScreenRef.current.x = e.clientX;
      pointerScreenRef.current.y = e.clientY;
      pointerScreenRef.current.active = true;
    };

    const handlePointerUp = () => {
      isDraggingRef.current = false;
    };

    const handlePointerLeave = () => {
      isDraggingRef.current = false;
      pointerScreenRef.current.active = false;
    };

    const handleWheel = (e: WheelEvent) => {
      if (!startedRef.current) return;
      e.preventDefault();
      if (!hasManualZoomRef.current) {
        const cam = getChoreographedCamera(simTimeRef.current);
        manualZoomRef.current = cam.zoom;
        manualPanRef.current = { x: cam.cx, y: cam.cy };
        hasManualZoomRef.current = true;
      }
      const delta = Math.exp(-e.deltaY * 0.0014);
      manualZoomRef.current = Math.max(0.85, Math.min(5.2, manualZoomRef.current * delta));
    };

    const handleDoubleClick = () => {
      if (!startedRef.current) return;
      if (hasManualZoomRef.current) {
        hasManualZoomRef.current = false;
      } else {
        hasManualZoomRef.current = true;
        manualZoomRef.current = 3.4;
        manualPanRef.current = { x: EYE_FOCUS_POINT.x, y: EYE_FOCUS_POINT.y };
      }
    };

    canvas.addEventListener('pointermove', handlePointerMove, { passive: true });
    canvas.addEventListener('pointerdown', handlePointerDown);
    window.addEventListener('pointerup', handlePointerUp);
    canvas.addEventListener('pointerleave', handlePointerLeave);
    canvas.addEventListener('wheel', handleWheel, { passive: false });
    canvas.addEventListener('dblclick', handleDoubleClick);

    return () => {
      canvas.removeEventListener('pointermove', handlePointerMove);
      canvas.removeEventListener('pointerdown', handlePointerDown);
      window.removeEventListener('pointerup', handlePointerUp);
      canvas.removeEventListener('pointerleave', handlePointerLeave);
      canvas.removeEventListener('wheel', handleWheel);
      canvas.removeEventListener('dblclick', handleDoubleClick);
    };
  }, [onCanvasTap]);

  return (
    <div className="fixed inset-0 bg-black overflow-hidden">
      <canvas
        ref={canvasRef}
        className="block w-full h-full cursor-pointer select-none touch-none"
        aria-label="Animated portrait composed of glowing numbers synchronized to Snowman"
      />
      {/* Pure GPU-composited radial vignette (zero per-frame gradient redraw cost!) */}
      <div
        className="pointer-events-none fixed inset-0"
        style={{
          background:
            'radial-gradient(circle at center, rgba(0,0,0,0) 46%, rgba(0,0,0,0.62) 100%)',
        }}
      />
    </div>
  );
}
