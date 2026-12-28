import React, { useEffect, useRef, useState } from 'react';
import { ZoomIn, ZoomOut, RotateCcw } from 'lucide-react';

interface EquirectangularPanoramaCanvasProps {
  imageUrl: string;
  title: string;
  initialYaw?: number;
  initialPitch?: number;
  supportsDrag?: boolean;
  supportsZoom?: boolean;
  onLoad?: () => void;
  onError?: () => void;
}

const VERTEX_SHADER_SRC = `
attribute vec2 aPosition;
varying vec2 vNdc;
void main() {
  vNdc = aPosition;
  gl_Position = vec4(aPosition, 0.0, 1.0);
}
`;

const FRAGMENT_SHADER_SRC = `
precision mediump float;
varying vec2 vNdc;
uniform sampler2D uTexture;
uniform float uYaw;
uniform float uPitch;
uniform float uFov;
uniform float uAspect;

const float PI = 3.14159265359;

void main() {
  float halfTan = tan(radians(uFov) * 0.5);
  vec3 dir = normalize(vec3(vNdc.x * uAspect * halfTan, vNdc.y * halfTan, 1.0));

  float cp = cos(uPitch);
  float sp = sin(uPitch);
  vec3 pRot = vec3(
    dir.x,
    dir.y * cp + dir.z * sp,
    -dir.y * sp + dir.z * cp
  );

  float cy = cos(uYaw);
  float sy = sin(uYaw);
  vec3 wDir = vec3(
    pRot.x * cy + pRot.z * sy,
    pRot.y,
    -pRot.x * sy + pRot.z * cy
  );

  float lon = atan(wDir.x, wDir.z);
  float lat = asin(clamp(wDir.y, -1.0, 1.0));
  vec2 uv = vec2(lon / (2.0 * PI) + 0.5, 0.5 - lat / PI);
  gl_FragColor = texture2D(uTexture, uv);
}
`;

function compileShader(
  gl: WebGLRenderingContext,
  type: number,
  source: string
): WebGLShader | null {
  const shader = gl.createShader(type);
  if (!shader) return null;
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    gl.deleteShader(shader);
    return null;
  }
  return shader;
}

export const EquirectangularPanoramaCanvas: React.FC<EquirectangularPanoramaCanvasProps> = ({
  imageUrl,
  title,
  initialYaw = 0,
  initialPitch = 0,
  supportsDrag = true,
  supportsZoom = true,
  onLoad,
  onError,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const viewRef = useRef({
    yaw: (initialYaw * Math.PI) / 180,
    pitch: (initialPitch * Math.PI) / 180,
    fov: 75,
  });
  const dragRef = useRef<{ active: boolean; lastX: number; lastY: number }>({
    active: false,
    lastX: 0,
    lastY: 0,
  });
  const drawFnRef = useRef<(() => void) | null>(null);
  const [fovDisplay, setFovDisplay] = useState<number>(75);

  useEffect(() => {
    viewRef.current = {
      yaw: (initialYaw * Math.PI) / 180,
      pitch: (initialPitch * Math.PI) / 180,
      fov: 75,
    };
    setFovDisplay(75);
  }, [imageUrl, initialYaw, initialPitch]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const gl = canvas.getContext('webgl', { antialias: true, powerPreference: 'default' });
    if (!gl) {
      onError?.();
      return;
    }

    const vs = compileShader(gl, gl.VERTEX_SHADER, VERTEX_SHADER_SRC);
    const fs = compileShader(gl, gl.FRAGMENT_SHADER, FRAGMENT_SHADER_SRC);
    if (!vs || !fs) {
      onError?.();
      return;
    }

    const program = gl.createProgram();
    if (!program) {
      onError?.();
      return;
    }
    gl.attachShader(program, vs);
    gl.attachShader(program, fs);
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      gl.deleteProgram(program);
      onError?.();
      return;
    }

    const buffer = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.bufferData(
      gl.ARRAY_BUFFER,
      new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]),
      gl.STATIC_DRAW
    );

    const aPos = gl.getAttribLocation(program, 'aPosition');
    const uYaw = gl.getUniformLocation(program, 'uYaw');
    const uPitch = gl.getUniformLocation(program, 'uPitch');
    const uFov = gl.getUniformLocation(program, 'uFov');
    const uAspect = gl.getUniformLocation(program, 'uAspect');
    const uTex = gl.getUniformLocation(program, 'uTexture');

    const texture = gl.createTexture();
    let disposed = false;
    let imageReady = false;

    const renderFrame = () => {
      if (disposed || !imageReady) return;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const w = Math.max(1, Math.floor(canvas.clientWidth * dpr));
      const h = Math.max(1, Math.floor(canvas.clientHeight * dpr));
      if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w;
        canvas.height = h;
      }
      gl.viewport(0, 0, w, h);
      gl.useProgram(program);
      gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
      gl.enableVertexAttribArray(aPos);
      gl.vertexAttribPointer(aPos, 2, gl.FLOAT, false, 0, 0);

      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, texture);
      gl.uniform1i(uTex, 0);
      gl.uniform1f(uYaw, viewRef.current.yaw);
      gl.uniform1f(uPitch, viewRef.current.pitch);
      gl.uniform1f(uFov, viewRef.current.fov);
      gl.uniform1f(uAspect, w / h);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    };

    drawFnRef.current = renderFrame;

    const resizeObserver =
      typeof ResizeObserver !== 'undefined'
        ? new ResizeObserver(() => renderFrame())
        : null;
    resizeObserver?.observe(canvas);

    const img = new Image();
    if (/^https:/i.test(imageUrl)) {
      img.crossOrigin = 'anonymous';
    }
    img.onload = () => {
      if (disposed) return;
      gl.bindTexture(gl.TEXTURE_2D, texture);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, img);
      imageReady = true;
      renderFrame();
      onLoad?.();
    };
    img.onerror = () => {
      if (!disposed) onError?.();
    };
    img.src = imageUrl;

    return () => {
      disposed = true;
      drawFnRef.current = null;
      resizeObserver?.disconnect();
      if (texture) gl.deleteTexture(texture);
      if (buffer) gl.deleteBuffer(buffer);
      gl.deleteProgram(program);
      gl.deleteShader(vs);
      gl.deleteShader(fs);
    };
  }, [imageUrl, onLoad, onError]);

  const applyZoom = (deltaFov: number) => {
    if (!supportsZoom) return;
    const next = Math.max(35, Math.min(100, viewRef.current.fov + deltaFov));
    viewRef.current.fov = next;
    setFovDisplay(Math.round(next));
    drawFnRef.current?.();
  };

  const resetView = () => {
    viewRef.current = {
      yaw: (initialYaw * Math.PI) / 180,
      pitch: (initialPitch * Math.PI) / 180,
      fov: 75,
    };
    setFovDisplay(75);
    drawFnRef.current?.();
  };

  return (
    <div className="relative w-full h-full select-none touch-none bg-slate-950">
      <canvas
        ref={canvasRef}
        aria-label={title}
        data-testid="panorama-equirectangular-canvas"
        className={`w-full h-full block ${supportsDrag ? 'cursor-grab active:cursor-grabbing' : ''}`}
        onPointerDown={(e) => {
          if (!supportsDrag) return;
          (e.currentTarget as HTMLCanvasElement).setPointerCapture(e.pointerId);
          dragRef.current = { active: true, lastX: e.clientX, lastY: e.clientY };
        }}
        onPointerMove={(e) => {
          if (!supportsDrag || !dragRef.current.active) return;
          const dx = e.clientX - dragRef.current.lastX;
          const dy = e.clientY - dragRef.current.lastY;
          dragRef.current.lastX = e.clientX;
          dragRef.current.lastY = e.clientY;
          const scale = (viewRef.current.fov / 75) * 0.0045;
          viewRef.current.yaw -= dx * scale;
          const maxPitch = (80 * Math.PI) / 180;
          viewRef.current.pitch = Math.max(
            -maxPitch,
            Math.min(maxPitch, viewRef.current.pitch + dy * scale)
          );
          drawFnRef.current?.();
        }}
        onPointerUp={() => {
          dragRef.current.active = false;
        }}
        onPointerCancel={() => {
          dragRef.current.active = false;
        }}
        onWheel={(e) => {
          if (!supportsZoom) return;
          e.preventDefault();
          applyZoom(e.deltaY > 0 ? 5 : -5);
        }}
      />

      {supportsZoom && (
        <div
          className="absolute right-3 bottom-3 flex flex-col gap-1.5 bg-slate-900/85 backdrop-blur-md border border-slate-700/80 rounded-2xl p-1.5 shadow-lg"
          data-testid="equirectangular-controls"
        >
          <button
            type="button"
            onClick={() => applyZoom(-10)}
            disabled={fovDisplay <= 35}
            aria-label="Zoom in 360° view"
            className="w-8 h-8 rounded-xl bg-slate-800 hover:bg-slate-700 disabled:opacity-40 text-slate-100 flex items-center justify-center transition"
          >
            <ZoomIn className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={() => applyZoom(10)}
            disabled={fovDisplay >= 100}
            aria-label="Zoom out 360° view"
            className="w-8 h-8 rounded-xl bg-slate-800 hover:bg-slate-700 disabled:opacity-40 text-slate-100 flex items-center justify-center transition"
          >
            <ZoomOut className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={resetView}
            aria-label="Reset 360° view angle"
            className="w-8 h-8 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-100 flex items-center justify-center transition"
          >
            <RotateCcw className="w-4 h-4" />
          </button>
        </div>
      )}
    </div>
  );
};
