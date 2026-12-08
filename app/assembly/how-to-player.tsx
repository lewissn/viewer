"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { HOW_TOS, type HowToId } from "@/lib/howTos";
import { useDialogFocus } from "@/lib/useDialogFocus";
import { HOW_TO_SCENES } from "./how-to-scenes";

/** Pause on each step's last pose before the next one plays */
const HOLD_MS = 1400;
const REDUCED = "(prefers-reduced-motion: reduce)";

function subscribeToReduced(onChange: () => void): () => void {
  const query = window.matchMedia(REDUCED);
  query.addEventListener("change", onChange);
  return () => query.removeEventListener("change", onChange);
}

/**
 * A how-to in a sheet over the guide: from the bottom on phones, from the
 * right on wide screens. Escape or a tap outside closes it.
 */
export function HowToSheet({ id, onClose }: { id: HowToId; onClose: () => void }) {
  const sheetRef = useRef<HTMLDivElement>(null);
  useDialogFocus(sheetRef, true, onClose);
  const howTo = HOW_TOS[id];
  return (
    <div className="fixed inset-0 z-[60] flex items-end lg:items-stretch justify-end">
      <div className="absolute inset-0 bg-black/40" onClick={onClose} />
      <div
        ref={sheetRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="how-to-title"
        className="relative w-full lg:max-w-md max-h-[92dvh] lg:max-h-none lg:h-full overflow-y-auto overscroll-contain bg-[var(--card-bg)] rounded-t-2xl lg:rounded-none border-t lg:border-t-0 lg:border-l border-[var(--sidebar-border)] animate-slide-up"
      >
        <div className="flex items-start justify-between gap-3 px-5 pt-4">
          <div>
            <p className="text-[12px] font-medium uppercase tracking-wider text-[var(--muted)]">How to</p>
            <h2 id="how-to-title" className="text-[18px] font-semibold text-[var(--foreground)]">
              {howTo.title}
            </h2>
          </div>
          <button
            onClick={onClose}
            aria-label="Close"
            data-tip="Close"
            className="tip tip-left flex-shrink-0 w-11 h-11 -mr-2 rounded-full hover:bg-[var(--muted)]/15 flex items-center justify-center text-[var(--muted)]"
          >
            <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2} aria-hidden="true">
              <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
            </svg>
          </button>
        </div>
        <HowToPlayer id={id} />
      </div>
    </div>
  );
}

/** The animation, its captions, and play / pause */
function HowToPlayer({ id }: { id: HowToId }) {
  const howTo = HOW_TOS[id];
  const hostRef = useRef<HTMLDivElement>(null);
  const reduced = useSyncExternalStore(subscribeToReduced, () => window.matchMedia(REDUCED).matches, () => false);
  const [step, setStep] = useState(0);
  const [paused, setPaused] = useState(false);
  // Reduced motion: nothing plays by itself; each caption shows its end
  const playing = !reduced && !paused;
  const playingRef = useRef(playing);
  // Lets the captions and buttons steer the running animation
  const goToRef = useRef<(n: number) => void>(() => {});

  useEffect(() => {
    playingRef.current = playing;
  }, [playing]);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    const scene = HOW_TO_SCENES[id]();
    const steps = scene.steps;

    const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    renderer.setPixelRatio(Math.min(2, window.devicePixelRatio));
    renderer.domElement.style.display = "block";
    renderer.domElement.setAttribute("aria-hidden", "true");
    host.appendChild(renderer.domElement);

    const world = new THREE.Scene();
    world.add(scene.root);
    world.add(new THREE.HemisphereLight(0xffffff, 0x8a8a8a, 2.2));
    const sun = new THREE.DirectionalLight(0xffffff, 1.6);
    sun.position.set(200, 400, 300);
    world.add(sun);

    const camera = new THREE.PerspectiveCamera(35, 1, 1, 5000);
    camera.position.set(...scene.camera.position);
    const controls = new OrbitControls(camera, renderer.domElement);
    controls.target.set(...scene.camera.target);
    controls.enablePan = false;
    controls.enableDamping = true;
    controls.update();

    const resize = () => {
      const w = host.clientWidth;
      const h = host.clientHeight;
      if (!w || !h) return;
      renderer.setSize(w, h, false);
      renderer.domElement.style.width = "100%";
      renderer.domElement.style.height = "100%";
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
    };
    resize();
    const observer = new ResizeObserver(resize);
    observer.observe(host);

    let current = 0;
    let elapsed = 0;
    // Steps before n done, step n at t
    const show = (n: number, t: number) => {
      scene.reset();
      for (let j = 0; j < n; j++) steps[j].pose(1);
      steps[n].pose(t);
    };
    goToRef.current = (n: number) => {
      current = n;
      elapsed = 0;
      show(n, playingRef.current ? 0 : 1);
      setStep(n);
    };
    show(0, playingRef.current ? 0 : 1);

    let last = performance.now();
    let frame = 0;
    const tick = (now: number) => {
      const dt = Math.min(100, now - last);
      last = now;
      if (playingRef.current) {
        elapsed += dt;
        const ms = steps[current].ms;
        if (elapsed <= ms) {
          steps[current].pose(elapsed / ms);
        } else if (elapsed <= ms + HOLD_MS) {
          steps[current].pose(1);
        } else {
          // On to the next step, round to the first after the last
          current = (current + 1) % steps.length;
          elapsed = 0;
          show(current, 0);
          setStep(current);
        }
      }
      controls.update();
      renderer.render(world, camera);
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);

    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
      controls.dispose();
      scene.root.traverse((o) => {
        const mesh = o as THREE.Mesh;
        if (!mesh.isMesh) return;
        mesh.geometry.dispose();
        for (const m of Array.isArray(mesh.material) ? mesh.material : [mesh.material]) m.dispose();
      });
      renderer.dispose();
      renderer.domElement.remove();
    };
  }, [id]);

  return (
    <div className="px-5 pb-[max(1.25rem,env(safe-area-inset-bottom))]">
      <div
        ref={hostRef}
        className="mt-3 h-[240px] sm:h-[300px] rounded-xl bg-[var(--viewer-bg)] overflow-hidden touch-none"
      />
      <p className="mt-2 text-[12px] text-[var(--muted)]">Drag to turn it round.</p>

      <ol className="mt-3 space-y-1">
        {howTo.captions.map((caption, i) => (
          <li key={i}>
            <button
              onClick={() => goToRef.current(i)}
              aria-current={i === step ? "step" : undefined}
              className={`flex gap-3 w-full min-h-11 px-2 py-2 rounded-lg text-left text-[14px] leading-normal ${
                i === step ? "bg-[var(--accent)]/10 text-[var(--foreground)]" : "text-[var(--muted)] hover:bg-[var(--muted)]/10"
              }`}
            >
              <span
                className={`flex-shrink-0 w-6 h-6 rounded-full text-[12px] font-semibold flex items-center justify-center ${
                  i === step ? "bg-[var(--accent)] text-white" : "bg-[var(--muted)]/15"
                }`}
                aria-hidden="true"
              >
                {i + 1}
              </span>
              <span className="pt-0.5">{caption}</span>
            </button>
          </li>
        ))}
      </ol>

      <div className="mt-3 flex items-center gap-2">
        {!reduced && (
          <button
            onClick={() => {
              // At once, so a caption tapped straight after shows its end
              playingRef.current = paused;
              setPaused(!paused);
            }}
            className="h-11 px-5 rounded-full border border-[var(--sidebar-border)] text-[14px] font-medium text-[var(--foreground)] hover:bg-[var(--muted)]/10"
          >
            {paused ? "Play" : "Pause"}
          </button>
        )}
        <button
          onClick={() => goToRef.current(0)}
          className="h-11 px-5 rounded-full text-[14px] font-medium text-[var(--accent)] hover:bg-[var(--accent)]/5"
        >
          Start again
        </button>
      </div>
    </div>
  );
}
