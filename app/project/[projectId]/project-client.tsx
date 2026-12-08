"use client";

import { useEffect, useLayoutEffect, useRef, useState, useCallback, useMemo, useSyncExternalStore } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import Link from "next/link";
import { cabinetDisplayName, type Project, type CabinetInstance } from "@/lib/projects";
import {
  AssemblyGuideController,
  type ControllerState,
  type StepFitting,
  type StepPart,
} from "@/lib/assemblyGuideController";
import type { StepHelper } from "@/lib/assemblyGuides";
import { buildProjectNavigation } from "@/lib/navigation";
import { DesktopSidebar, MobileNav } from "@/app/assembly/side-nav";
import { useTheme } from "@/lib/theme-context";
import { TermAwareText } from "./term-aware-text";
import { HOW_TOS, howTosForStep, openHowTo, type HowTo, type HowToId } from "@/lib/howTos";
import { HowToHost } from "@/app/assembly/how-to-host";
import { findScannedPanel, numbersFor, partNumberText, samePart, type CabinetLabels } from "@/lib/panelLabels";
import { LabelScanner, type ScanOutcome } from "./label-scanner";

/* eslint-disable @typescript-eslint/no-explicit-any */

interface Props {
  project: Project;
}

/** Space kept between the wizard card and the model (px) */
const CARD_GAP = 16;
const NO_INSET = { right: 0, bottom: 0 };
/** Most of the main area the card may take from the model */
const MAX_INSET_SHARE = 0.6;

export default function ProjectClient({ project }: Props) {
  const searchParams = useSearchParams();
  const router = useRouter();
  const { theme } = useTheme();
  const containerRef = useRef<HTMLDivElement>(null);
  const mainRef = useRef<HTMLDivElement>(null);
  const cardRef = useRef<HTMLDivElement>(null);
  const viewerRef = useRef<any>(null);
  const controllerRef = useRef<AssemblyGuideController | null>(null);
  // Increments per cabinet load, so a superseded load can bail out
  const loadIdRef = useRef(0);

  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState("");
  const [wizardOpen, setWizardOpen] = useState(true);
  const [activeCabinetId, setActiveCabinetId] = useState<string | null>(null);
  const [state, setState] = useState<ControllerState>({
    currentStep: -1,
    totalSteps: 0,
    activeSteps: [],
    isAnimating: false,
  });
  // Pending resume offer — set after a cabinet loads if we find a saved step.
  const [resumeStep, setResumeStep] = useState<number | null>(null);

  // Step parts list: open by default on wide screens only, so the wizard card
  // stays small on phones. The choice carries over between steps.
  const [partsOpen, setPartsOpen] = useState(false);
  useEffect(() => {
    setPartsOpen(window.matchMedia("(min-width: 640px)").matches);
  }, []);
  // Parts-list line highlighted on the model, for the step it was picked on
  // (a new step brings its own highlight)
  const [selectedPart, setSelectedPart] = useState<{
    step: number;
    id: string;
  } | null>(null);

  // Phones show each step as a short sheet, opened for how to do it; the
  // choice carries over between steps. Wide screens always show it all.
  const [sheetOpen, setSheetOpen] = useState(false);
  const isWide = useSyncExternalStore(subscribeToWide, () => window.matchMedia(WIDE).matches, () => false);
  // Where a touch started on the card, to tell a swipe from a tap
  const swipeRef = useRef<{ x: number; y: number } | null>(null);

  // Label scanner, and the panel it last found
  const [scanOpen, setScanOpen] = useState(false);
  const [scanResult, setScanResult] = useState<{
    cabinetId: string;
    cabinetLabel: string;
    name: string;
    number: number;
    length: number;
    width: number;
  } | null>(null);

  // Tapped-part info chip (read-only; does not change step highlights).
  const [tappedPart, setTappedPart] = useState<{
    name: string;
    /** Its label number(s), when the export had them */
    numbers: number[];
    width: number;
    height: number;
    depth: number;
  } | null>(null);

  // localStorage key for per-cabinet progress
  const progressKey = (cabinetId: string) => progressKeyFor(project.projectId, cabinetId);

  // Find active cabinet from URL params
  const cabinetParam = searchParams.get("cabinet");
  const activeCabinet = useMemo(
    () => project.cabinets.find((c) => c.cabinetId === cabinetParam) ?? null,
    [project.cabinets, cabinetParam]
  );

  // Build project-specific nav sections
  const navSections = useMemo(
    () =>
      buildProjectNavigation(project.linkPath ?? `/project/${project.projectId}`, project.cabinets),
    [project.linkPath, project.projectId, project.cabinets]
  );

  // Load cabinet model when selection changes
  const loadCabinet = useCallback(
    async (cabinet: CabinetInstance) => {
      if (!containerRef.current || !cabinet.modelFileUrl) return;

      // Cleanup previous viewer
      controllerRef.current?.destroy();
      try {
        viewerRef.current?.Destroy();
      } catch {
        // May already be destroyed
      }

      // Clear the container
      containerRef.current.innerHTML = "";

      setLoading(true);
      setLoadError("");
      setWizardOpen(true);
      setResumeStep(null);
      setTappedPart(null);
      setState({
        currentStep: -1,
        totalSteps: 0,
        activeSteps: [],
        isAnimating: false,
      });

      const loadId = ++loadIdRef.current;
      const current = () => loadId === loadIdRef.current;
      const OV = await import("online-3d-viewer");
      // A newer load started while the viewer library was loading (a second
      // cabinet click, or React re-running the effect) — let that one win,
      // or both would mount a viewer and the stale one stays on top.
      if (!current() || !containerRef.current) return;
      containerRef.current.innerHTML = "";

      const controller = new AssemblyGuideController();
      controllerRef.current = controller;

      controller.subscribe((newState) => {
        setState({ ...newState });
        // Persist progress whenever the step advances (skip intro/complete).
        try {
          if (
            typeof window !== "undefined" &&
            newState.currentStep >= 0 &&
            newState.currentStep < newState.totalSteps
          ) {
            localStorage.setItem(
              progressKey(cabinet.cabinetId),
              JSON.stringify({ step: newState.currentStep })
            );
          } else if (
            typeof window !== "undefined" &&
            newState.totalSteps > 0 &&
            newState.currentStep >= newState.totalSteps
          ) {
            // Build complete — clear saved progress so the next visit is fresh.
            localStorage.removeItem(progressKey(cabinet.cabinetId));
          }
        } catch {
          // localStorage unavailable (private mode, quota) — non-critical.
        }
      });

      const isDark =
        typeof document !== "undefined" &&
        document.documentElement.classList.contains("dark");
      const bg = isDark ? { r: 44, g: 44, b: 46 } : { r: 240, g: 238, b: 235 };

      // Transparent, so the page's backdrop runs on behind the model wherever
      // the viewer ends (beside or above the wizard card)
      const embeddedViewer = new OV.EmbeddedViewer(containerRef.current, {
        backgroundColor: new OV.RGBAColor(bg.r, bg.g, bg.b, 0),
        defaultColor: new OV.RGBColor(200, 200, 200),
        // Board edges help tell one panel from the next; above 30° so the
        // round cams and pins don't turn into a mesh of lines
        edgeSettings: new OV.EdgeSettings(
          true,
          isDark ? new OV.RGBColor(20, 20, 20) : new OV.RGBColor(90, 90, 90),
          30
        ),
        // A viewer torn down by a newer load can still finish: it must not
        // switch off the spinner or show an error for the cabinet replacing it
        onModelLoaded: () => {
          if (!current()) return;
          setLoading(false);
          controller.initDynamic(
            embeddedViewer,
            OV,
            cabinet.guideOverrides,
            cabinet.fittingLocations,
            cabinet.erpFittings
          );
          // Offer to resume if we have a valid saved step for this cabinet.
          try {
            if (typeof window !== "undefined") {
              const raw = localStorage.getItem(progressKey(cabinet.cabinetId));
              if (raw) {
                const parsed = JSON.parse(raw) as { step?: number };
                const totalSteps = controller.getState().totalSteps;
                if (
                  typeof parsed.step === "number" &&
                  parsed.step >= 0 &&
                  parsed.step < totalSteps
                ) {
                  setResumeStep(parsed.step);
                }
              }
            }
          } catch {
            // Bad JSON or storage error — silently skip.
          }
        },
        onModelLoadFailed: () => {
          if (!current()) return;
          setLoading(false);
          setLoadError(
            "The 3D model didn't load, so the steps can't be shown. Check your connection and try again."
          );
        },
      });

      viewerRef.current = embeddedViewer;

      // Tap-to-identify: tapping a part shows its name + dimensions.
      // Does NOT change the step highlight — this is read-only.
      const inner = embeddedViewer.GetViewer();
      inner.SetMouseClickHandler(
        (button: number, mouseCoords: { x: number; y: number }) => {
          if (button !== 1) return;
          const ud = inner.GetMeshUserDataUnderMouse(
            OV.IntersectionMode.MeshOnly,
            mouseCoords
          );
          if (!ud?.originalMeshInstance) {
            setTappedPart(null);
            return;
          }
          const mi = ud.originalMeshInstance;
          // Same label and W × H × T as the step's parts list
          const described = controller.describePart(mi);
          if (described) {
            setTappedPart({
              name: described.label,
              numbers: numbersFor(cabinet.panelLabels, described.label),
              width: described.width,
              height: described.height,
              depth: described.thickness,
            });
            return;
          }
          const name =
            mi.node?.GetName?.() ||
            mi.GetMesh?.()?.GetName?.() ||
            "Unknown part";
          let width = 0,
            height = 0,
            depth = 0;
          try {
            const box = OV.GetBoundingBox(mi);
            if (box) {
              const min = box.GetMin();
              const max = box.GetMax();
              width = Math.round(Math.abs(max.x - min.x));
              height = Math.round(Math.abs(max.y - min.y));
              depth = Math.round(Math.abs(max.z - min.z));
            }
          } catch {
            // Bounding box may fail on degenerate meshes.
          }
          setTappedPart({ name, numbers: numbersFor(cabinet.panelLabels, name), width, height, depth });
        }
      );

      // Load the model alongside any associated texture/material files so
      // patterned cabinets render with their correct surface (e.g. .3ds
      // exports reference external bitmap files).
      const textureUrls = (cabinet.textureFileUrls ?? []).filter(
        (u) => u && u.trim().length > 0
      );
      embeddedViewer.LoadModelFromUrlList([
        cabinet.modelFileUrl,
        ...textureUrls,
      ]);
      setActiveCabinetId(cabinet.cabinetId);
    },
    []
  );

  // React to cabinet param changes
  useEffect(() => {
    if (activeCabinet && activeCabinet.cabinetId !== activeCabinetId) {
      loadCabinet(activeCabinet);
    }
  }, [activeCabinet, activeCabinetId, loadCabinet]);

  // Cleanup on unmount
  useEffect(() => {
    return () => {
      controllerRef.current?.destroy();
      try {
        viewerRef.current?.Destroy();
      } catch {
        // Viewer may already be destroyed
      }
    };
  }, []);

  // Room the wizard card takes from the model: it docks beside the model on
  // wide screens and below it otherwise, and the model is framed in what is
  // left instead of sitting behind the card.
  const [cardInset, setCardInset] = useState({ right: 0, bottom: 0 });
  const wizardShown = wizardOpen && !loading && !loadError && !!activeCabinet?.modelFileUrl;
  // Measured before paint as well as on changes. The card last showed for a
  // moment during hydration, when the stylesheet may not have applied and it
  // measures as wide as the page; the viewer must never lay out on that.
  useLayoutEffect(() => {
    const card = cardRef.current;
    const main = mainRef.current;
    if (!wizardShown || !card || !main) return;
    const wide = window.matchMedia("(min-width: 1024px)");
    const measure = () => {
      const c = card.getBoundingClientRect();
      const m = main.getBoundingClientRect();
      const inset = (space: number, size: number) => Math.min(Math.max(0, space + CARD_GAP), size * MAX_INSET_SHARE);
      setCardInset(
        wide.matches
          ? { right: inset(m.right - c.left, m.width), bottom: 0 }
          : { right: 0, bottom: inset(m.bottom - c.top, m.height) }
      );
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(card);
    observer.observe(main);
    wide.addEventListener("change", measure);
    return () => {
      observer.disconnect();
      wide.removeEventListener("change", measure);
    };
  }, [wizardShown]);
  const inset = wizardShown ? cardInset : NO_INSET;

  // The viewer only follows window resizes; follow the card too, and keep
  // the build in shot
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const observer = new ResizeObserver(() => {
      // Nothing to draw into. Fitting the camera to a zero-sized canvas would
      // put it at infinity for good, leaving the model invisible.
      if (el.clientWidth === 0 || el.clientHeight === 0) return;
      try {
        viewerRef.current?.Resize?.();
      } catch {
        // Viewer may be mid-teardown
      }
      controllerRef.current?.refit();
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  // Update viewer background when theme changes
  useEffect(() => {
    const viewer = viewerRef.current;
    if (!viewer) return;
    try {
      const isDark =
        document.documentElement.classList.contains("dark");
      const bg = isDark ? { r: 44, g: 44, b: 46 } : { r: 240, g: 238, b: 235 };
      import("online-3d-viewer").then((OV) => {
        const ovViewer = viewer.GetViewer?.();
        if (ovViewer?.SetBackgroundColor) {
          ovViewer.SetBackgroundColor(new OV.RGBAColor(bg.r, bg.g, bg.b, 0));
          ovViewer.Render?.();
        }
      });
    } catch {
      // Non-critical
    }
  }, [theme]);

  // ── Wizard actions ──

  function handleNext() {
    setSelectedPart(null);
    controllerRef.current?.next();
  }
  function handleBack() {
    setSelectedPart(null);
    controllerRef.current?.back();
  }
  function handleRestart() {
    setSelectedPart(null);
    controllerRef.current?.restart();
  }
  function handleClose() {
    controllerRef.current?.close();
    setWizardOpen(false);
  }
  function handleReopen() {
    // Back to the step they were on; hiding the card shows the finished cabinet
    // but shouldn't cost them their place in the build
    if (state.currentStep >= 0 && state.currentStep < state.totalSteps) {
      controllerRef.current?.jumpToStep(state.currentStep);
    } else {
      controllerRef.current?.restart();
    }
    setWizardOpen(true);
  }

  function handleSelectPart(partId: string) {
    const next = selectedPartId === partId ? null : partId;
    controllerRef.current?.highlightStepPart(state.currentStep, next);
    setSelectedPart(next ? { step: state.currentStep, id: next } : null);
  }

  // Fittings share the one highlight with panels: picking one clears the other
  function handleSelectFitting(fittingId: string) {
    const id = `fitting:${fittingId}`;
    const next = selectedPartId === id ? null : fittingId;
    controllerRef.current?.highlightStepFitting(state.currentStep, next);
    setSelectedPart(next ? { step: state.currentStep, id } : null);
  }

  function handleResume() {
    if (resumeStep == null) return;
    controllerRef.current?.jumpToStep(resumeStep);
    setResumeStep(null);
  }

  // Only dismisses the offer: the saved step is replaced once they start
  // building, and stays (offered again next visit) if they leave instead
  function handleStartOver() {
    setResumeStep(null);
  }

  // ── Derived state ──

  const isIntro = state.currentStep === -1;
  // Offered until the customer resumes, starts over, or just starts building
  const resumeOffered = resumeStep != null && isIntro;
  const isComplete = state.currentStep >= state.totalSteps;
  const stepIndex = state.currentStep;
  const currentStepData =
    stepIndex >= 0 && stepIndex < state.totalSteps
      ? state.activeSteps[stepIndex]
      : null;
  const currentStepParts =
    currentStepData != null ? (state.stepParts?.[stepIndex] ?? []) : [];
  const currentStepFittings =
    currentStepData != null ? (state.stepFittings?.[stepIndex] ?? []) : [];
  const selectedPartId =
    selectedPart?.step === stepIndex ? selectedPart.id : null;

  const cabinetTitle = activeCabinet?.cabinetName ?? project.projectName;
  const hasCabinet = !!activeCabinet?.modelFileUrl;
  const hasFittings = (activeCabinet?.erpFittings?.length ?? 0) > 0;
  // Doors for a carcass the customer already has: a short card, no build steps
  const doorsOnly = activeCabinet?.readiness?.status === "doors-only";

  // The step's method tip is shown open; the rest stay folded
  const stepHelpers = currentStepData?.helpers ?? [];
  const methodHelper = stepHelpers.find((h) => METHOD_TIP.test(h.title)) ?? null;
  const otherHelpers = stepHelpers.filter((h) => h !== methodHelper);
  const stepPanelCount = currentStepParts.reduce((n, p) => n + p.quantity, 0);
  // Animated how-tos for this step's fittings
  const stepHowTos = currentStepData
    ? howTosForStep(
        currentStepData,
        [...currentStepParts.map((p) => p.label), ...currentStepData.prefixes],
        (activeCabinet?.erpFittings ?? []).map((f) => f.partId)
      )
    : [];
  const hasDetails =
    !!methodHelper ||
    stepHowTos.length > 0 ||
    otherHelpers.length > 0 ||
    currentStepParts.length > 0 ||
    currentStepFittings.length > 0 ||
    currentStepData?.drawerMode === "assembleFirst";
  const detailsShown = isWide || sheetOpen;
  // What opening the sheet shows, so it's worth the tap
  const detailsSummary = [
    methodHelper ? "How to do it" : "Details",
    stepPanelCount > 0 ? `${stepPanelCount} panel${stepPanelCount === 1 ? "" : "s"}` : null,
    otherHelpers.length > 0 ? `${otherHelpers.length} tip${otherHelpers.length === 1 ? "" : "s"}` : null,
  ]
    .filter(Boolean)
    .join(" · ");

  // Swipe the card sideways for the next or last step; drag it up or down
  // to open or close it (phones). Taps and scrolls pass through.
  function swipeStart(e: React.PointerEvent) {
    if (e.pointerType === "mouse") return;
    swipeRef.current = { x: e.clientX, y: e.clientY };
  }
  function swipeCancel() {
    swipeRef.current = null;
  }
  function swipeEnd(e: React.PointerEvent) {
    const start = swipeRef.current;
    swipeRef.current = null;
    if (!start) return;
    const dx = e.clientX - start.x;
    const dy = e.clientY - start.y;
    if (Math.abs(dx) > 60 && Math.abs(dx) > 1.5 * Math.abs(dy)) {
      if (dx < 0) handleNext();
      else handleBack();
    } else if (!isWide && Math.abs(dy) > 40 && Math.abs(dy) > 1.5 * Math.abs(dx)) {
      setSheetOpen(dy < 0);
    }
  }

  // Label numbers and the scanner, for exports that carry them
  const labelledCabinets = useMemo(() => project.cabinets.filter((c) => c.panelLabels && c.modelFileUrl), [project.cabinets]);
  const canScan = labelledCabinets.length > 0;

  /** Find a scanned label's panel; open its cabinet if it's another */
  const resolveScan = useCallback(
    (cabinetCode: string | null, number: number): ScanOutcome => {
      const found = findScannedPanel(labelledCabinets, cabinetCode, number);
      if (!found.ok) return found;
      const { cabinet, labels, part } = found;
      setScanResult({
        cabinetId: cabinet.cabinetId,
        cabinetLabel: labels.cabinet,
        name: part.name,
        number,
        length: part.length,
        width: part.width,
      });
      setScanOpen(false);
      setTappedPart(null);
      if (cabinet.cabinetId !== activeCabinet?.cabinetId) {
        router.push(`?cabinet=${encodeURIComponent(cabinet.cabinetId)}`);
      }
      return { ok: true };
    },
    [labelledCabinets, activeCabinet?.cabinetId, router]
  );

  // Which step uses the scanned panel, once its cabinet's guide is loaded
  const scanFound = useMemo(() => {
    if (!scanResult || activeCabinetId !== scanResult.cabinetId || state.totalSteps === 0) return null;
    const steps = state.stepParts ?? [];
    for (let k = 0; k < steps.length; k++) {
      const part = steps[k]?.find((p) => samePart(p.label, scanResult.name));
      if (part) return { step: k, partId: part.id };
    }
    return { step: -1, partId: null };
  }, [scanResult, activeCabinetId, state.totalSteps, state.stepParts]);

  /** Take the guide to the scanned panel's step, with the panel lit up */
  function showScannedPanel() {
    if (!scanFound || scanFound.step < 0 || !scanFound.partId) return;
    const controller = controllerRef.current;
    if (!controller) return;
    if (scanFound.step !== stepIndex) controller.jumpToStep(scanFound.step);
    controller.highlightStepPart(scanFound.step, scanFound.partId);
    setSelectedPart({ step: scanFound.step, id: scanFound.partId });
    setResumeStep(null);
    setWizardOpen(true);
    setSheetOpen(true);
    setPartsOpen(true);
    setScanResult(null);
  }

  // First visit: how to move the model, until they touch it (or 10 s)
  const hintSeen = useSyncExternalStore(subscribeToStorage, readHintSeen, () => true);
  const [hintDismissed, setHintDismissed] = useState(false);
  const hintShown =
    !hintSeen && !hintDismissed && hasCabinet && !loading && !loadError && !tappedPart && !resumeOffered && !scanResult;
  const dismissHint = useCallback(() => {
    setHintDismissed(true);
    try {
      localStorage.setItem(HINT_KEY, "1");
    } catch {
      // Storage unavailable: it shows again next visit, which is harmless
    }
  }, []);
  useEffect(() => {
    if (!hintShown) return;
    const timer = setTimeout(dismissHint, 10_000);
    return () => clearTimeout(timer);
  }, [hintShown, dismissHint]);

  // Keep the phone's screen on while they build: hands are full, and a
  // locked screen costs them their place
  const building = hasCabinet && state.currentStep >= 0 && !isComplete;
  useEffect(() => {
    if (!building || !("wakeLock" in navigator)) return;
    let lock: WakeLockSentinel | null = null;
    let done = false;
    const acquire = async () => {
      try {
        const next = await navigator.wakeLock.request("screen");
        if (done) await next.release();
        else lock = next;
      } catch {
        // Refused (battery saver, no user gesture yet): the screen sleeps as usual
      }
    };
    void acquire();
    // The lock goes when the page is hidden; take it again on return
    const onVisible = () => {
      if (document.visibilityState === "visible") void acquire();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      done = true;
      document.removeEventListener("visibilitychange", onVisible);
      void lock?.release().catch(() => {});
    };
  }, [building]);

  // The model lies on its front for the carcass; say so where that starts
  const laysDown =
    !!currentStepData?.faceDown && (stepIndex === 0 || !state.activeSteps[stepIndex - 1]?.faceDown);

  return (
    <div className="flex w-screen h-dvh bg-[var(--background)] overflow-hidden">
      {/* Desktop sidebar */}
      <DesktopSidebar
        sections={navSections}
        fittings={activeCabinet?.erpFittings}
        activeId={activeCabinet?.cabinetId}
      />

      {/* Main viewer area */}
      <div ref={mainRef} className="relative flex-1 h-dvh overflow-hidden">
        {/* Top bar — active cabinet name */}
        <div className="absolute top-0 left-0 right-0 z-20 flex items-center justify-between px-4 sm:px-6 py-3 pointer-events-none">
          <div className="pointer-events-auto flex items-center gap-2">
            <MobileNav
              sections={navSections}
              fittings={activeCabinet?.erpFittings}
              activeId={activeCabinet?.cabinetId}
            />
            <div className="bg-[var(--card-bg)] rounded-xl px-4 py-2 shadow-[0_1px_8px_rgba(0,0,0,0.06)] flex items-center min-w-0 max-w-[70vw] sm:max-w-md">
              <span className="text-[14px] font-medium text-[var(--foreground)] truncate">
                {cabinetTitle}
              </span>
            </div>
          </div>

          <div className="pointer-events-auto flex items-center gap-2">
          {canScan && !loading && (
            <button
              onClick={() => {
                setScanResult(null);
                setScanOpen(true);
              }}
              aria-label="Scan a panel label"
              data-tip="Scan a panel label"
              className="tip tip-left w-11 h-11 rounded-xl bg-[var(--card-bg)] border border-[var(--sidebar-border)] text-[var(--foreground)] shadow-[0_1px_8px_rgba(0,0,0,0.06)] flex items-center justify-center hover:opacity-90 active:scale-95 transition-[opacity,transform]"
            >
              <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.75} aria-hidden="true">
                <path strokeLinecap="round" strokeLinejoin="round" d="M4 8V6a2 2 0 012-2h2M16 4h2a2 2 0 012 2v2M20 16v2a2 2 0 01-2 2h-2M8 20H6a2 2 0 01-2-2v-2M7 9v6M10 9v6M13 9v6M17 9v6" />
              </svg>
            </button>
          )}
          {!wizardOpen && !loading && !loadError && hasCabinet && (
            <div>
              <button
                onClick={handleReopen}
                className="flex items-center gap-1.5 h-11 px-4 rounded-xl bg-[var(--card-bg)] border border-[var(--sidebar-border)] text-[var(--foreground)] shadow-[0_1px_8px_rgba(0,0,0,0.06)] hover:opacity-90 transition-[opacity,transform] active:scale-95 text-[14px] font-medium"
              >
                Show guide
              </button>
            </div>
          )}
          </div>
        </div>

        {/* Welcome — no cabinet open yet. The cabinets come first, so nobody
            has to find them in the sidebar (hidden behind a menu on phones). */}
        {!hasCabinet && !loading && (
          <div className="absolute inset-0 z-10 flex items-center justify-center px-4 pt-16 pb-6">
            <div className="bg-[var(--card-bg)] rounded-2xl shadow-[0_8px_40px_rgba(0,0,0,0.06)] max-w-lg w-full max-h-full overflow-y-auto animate-scale-in border border-[var(--sidebar-border)]">
              <div className="px-6 pt-6 pb-4">
                <p className="text-[12px] font-medium text-[var(--accent)] uppercase tracking-wider mb-1">
                  Assembly Guide
                </p>
                <h2 className="text-[24px] font-semibold text-[var(--foreground)]">
                  Welcome{project.customerName ? `, ${project.customerName}` : ""}!
                </h2>
                <p className="mt-1 text-[14px] text-[var(--muted)]">
                  {project.projectName}
                </p>
                <p className="mt-3 text-[14px] leading-normal text-[var(--muted)]">
                  <span className="mr-1 font-semibold text-[var(--accent)]">Beta.</span>
                  These guides are generated from your cabinet&apos;s design. If a step doesn&apos;t
                  look right, go by the model and let us know.
                </p>
              </div>

              <div className="px-6 pb-5">
                <h3 className="text-[14px] font-semibold text-[var(--foreground)] mb-2">
                  Choose a cabinet to build
                </h3>
                <CabinetPicker projectId={project.projectId} cabinets={project.cabinets} />
              </div>

              <PrepTips />
            </div>
          </div>
        )}

        {/* Loading state */}
        {loading && (
          <div className="absolute inset-0 z-30" aria-busy="true" aria-live="polite">
            {/* The guide card's shape while the model loads, where it will appear */}
            <div className="absolute bottom-0 inset-x-0 sm:bottom-6 sm:inset-x-auto sm:left-1/2 sm:-translate-x-1/2 sm:w-[400px] lg:left-auto lg:right-6 lg:translate-x-0 lg:w-[380px] bg-[var(--card-bg)] rounded-t-2xl sm:rounded-2xl border-t sm:border border-[var(--sidebar-border)] px-5 py-4">
              <div className="flex gap-1">
                {Array.from({ length: 6 }, (_, i) => (
                  <div key={i} className="h-1.5 flex-1 rounded-full bg-[var(--muted)]/20" />
                ))}
              </div>
              <p className="mt-4 text-[14px] text-[var(--muted)]">Loading the 3D model…</p>
              <div className="mt-3 h-4 w-3/4 rounded bg-[var(--muted)]/15 animate-pulse" />
              <div className="mt-2 h-4 w-1/2 rounded bg-[var(--muted)]/15 animate-pulse" />
              <div className="mt-6 flex justify-end">
                <div className="h-11 w-32 rounded-full bg-[var(--muted)]/15 animate-pulse" />
              </div>
            </div>
          </div>
        )}

        {/* Error state */}
        {loadError && !loading && (
          <div className="absolute inset-0 z-30 flex flex-col items-center justify-center bg-[var(--background)] px-6">
            <div className="w-12 h-12 rounded-full bg-red-500/10 flex items-center justify-center mb-4">
              <svg
                className="w-6 h-6 text-red-500"
                fill="none"
                viewBox="0 0 24 24"
                stroke="currentColor"
                strokeWidth={1.5}
              >
                <path
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  d="M12 9v3.75m9-.75a9 9 0 11-18 0 9 9 0 0118 0zm-9 3.75h.008v.008H12v-.008z"
                />
              </svg>
            </div>
            <p className="text-[16px] text-[var(--foreground)] font-medium text-center max-w-[40ch]">
              {loadError}
            </p>
            {activeCabinet && (
              <button
                onClick={() => loadCabinet(activeCabinet)}
                className="mt-4 h-11 px-6 rounded-full bg-[var(--accent)] text-white text-[14px] font-medium hover:opacity-90 transition-[opacity,transform] active:scale-95"
              >
                Try again
              </button>
            )}
          </div>
        )}

        {/* 3D Viewer — gradient frame */}
        <div
          className="absolute inset-0"
          style={{
            background:
              "radial-gradient(ellipse 80% 80% at 50% 50%, var(--viewer-bg) 0%, var(--background) 100%)",
          }}
        />
        <div
          ref={containerRef}
          onPointerDown={hintShown ? dismissHint : undefined}
          className="absolute inset-0"
          style={{
            visibility:
              loading || loadError || !hasCabinet ? "hidden" : "visible",
            right: inset.right,
            bottom: inset.bottom,
          }}
        />

        {/* Tapped-part info chip — shows name + dimensions of the last tapped part.
            Sits below the top bar so it doesn't fight with the bottom wizard.
            Hidden while the resume banner is showing to avoid stacking. */}
        {tappedPart && !loading && !loadError && hasCabinet && !resumeOffered && !scanResult && (
          <div
            className="absolute top-16 -translate-x-1/2 z-30 max-w-[calc(100%-2rem)] sm:max-w-md"
            style={{ left: `calc((100% - ${inset.right}px) / 2)` }}
          >
            <div className="bg-[var(--card-bg)] rounded-2xl shadow-[0_4px_24px_rgba(0,0,0,0.06)] border border-[var(--sidebar-border)] px-4 py-2.5 flex items-center gap-3">
              <div className="flex-1 min-w-0">
                <p className="text-[14px] font-semibold text-[var(--foreground)] truncate">
                  {tappedPart.name}
                </p>
                <p className="text-[12px] text-[var(--muted)]">
                  {[
                    partNumberText(tappedPart.numbers),
                    tappedPart.width > 0 || tappedPart.height > 0 || tappedPart.depth > 0
                      ? `${tappedPart.width} × ${tappedPart.height} × ${tappedPart.depth} mm`
                      : null,
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </p>
              </div>
              <button
                onClick={() => setTappedPart(null)}
                aria-label="Close part details"
                data-tip="Close part details"
                className="tip tip-left flex-shrink-0 w-11 h-11 -mr-2 rounded-full hover:bg-[var(--muted)]/15 flex items-center justify-center text-[var(--muted)] active:scale-90 transition-[opacity,transform]"
              >
                <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                  <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
                </svg>
              </button>
            </div>
          </div>
        )}

        {/* The panel a scanned label belongs to, and where it goes */}
        {scanResult && scanFound && !loading && !loadError && (
          <div
            className="absolute top-16 -translate-x-1/2 z-40 w-[calc(100%-2rem)] sm:w-[400px]"
            style={{ left: `calc((100% - ${inset.right}px) / 2)` }}
            role="status"
          >
            <div className="bg-[var(--card-bg)] rounded-2xl shadow-[0_8px_40px_rgba(0,0,0,0.06)] border border-[var(--sidebar-border)] p-4">
              <div className="flex items-start gap-3">
                <div className="flex-shrink-0 min-w-11 h-11 px-2 rounded-xl bg-[var(--accent)] text-white text-[16px] font-semibold tabular-nums flex items-center justify-center">
                  {scanResult.number}
                </div>
                <div className="flex-1 min-w-0">
                  <p className="text-[16px] font-medium text-[var(--foreground)] truncate">{scanResult.name}</p>
                  <p className="text-[12px] text-[var(--muted)]">
                    {scanResult.cabinetLabel} · part {scanResult.number} · {Math.round(scanResult.length)} × {Math.round(scanResult.width)} mm
                  </p>
                </div>
                <button
                  onClick={() => setScanResult(null)}
                  aria-label="Close"
                  data-tip="Close"
                  className="tip tip-left flex-shrink-0 w-11 h-11 -mr-2 -mt-2 rounded-full hover:bg-[var(--muted)]/15 flex items-center justify-center text-[var(--muted)]"
                >
                  <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2} aria-hidden="true">
                    <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
                  </svg>
                </button>
              </div>
              <p className="mt-2 text-[14px] text-[var(--foreground)]">
                {scanFound.step >= 0
                  ? scanFound.step === stepIndex
                    ? "It's used in this step."
                    : `It's used in step ${scanFound.step + 1}.`
                  : "It isn't in this cabinet's steps: check the fittings list or the plans."}
              </p>
              <div className="mt-3 flex items-center justify-between gap-2">
                <button
                  onClick={() => {
                    setScanResult(null);
                    setScanOpen(true);
                  }}
                  className="min-h-11 pr-2 text-[14px] text-[var(--muted)] hover:text-[var(--foreground)]"
                >
                  Scan another
                </button>
                {scanFound.step >= 0 && (
                  <button
                    onClick={showScannedPanel}
                    className="h-11 px-6 rounded-full bg-[var(--accent)] text-white text-[14px] font-medium hover:opacity-90 active:scale-95 transition-[opacity,transform]"
                  >
                    {scanFound.step === stepIndex ? "Show it" : `Go to step ${scanFound.step + 1}`}
                  </button>
                )}
              </div>
            </div>
          </div>
        )}

        {/* First visit: how to move the model */}
        {hintShown && (
          <div
            className="absolute top-16 -translate-x-1/2 z-30 max-w-[calc(100%-2rem)] pointer-events-none"
            style={{ left: `calc((100% - ${inset.right}px) / 2)` }}
            role="status"
          >
            <p className="bg-[var(--card-bg)] border border-[var(--sidebar-border)] rounded-xl px-4 py-2 text-[14px] text-[var(--foreground)] text-center">
              Drag to turn the model, pinch to zoom, and tap a panel to see its size.
            </p>
          </div>
        )}

        {/* Resume banner — appears at top after model loads if a saved step exists. */}
        {resumeOffered && !loading && !loadError && hasCabinet && !scanResult && (
          <div
            className="absolute top-16 -translate-x-1/2 z-40 w-[calc(100%-2rem)] sm:w-auto sm:max-w-md"
            style={{ left: `calc((100% - ${inset.right}px) / 2)` }}
          >
            <div className="bg-[var(--card-bg)] rounded-2xl shadow-[0_8px_40px_rgba(0,0,0,0.06)] border border-[var(--sidebar-border)] px-4 py-3 flex flex-wrap items-center gap-x-3 gap-y-2">
              <div className="hidden sm:flex flex-shrink-0 w-8 h-8 rounded-full bg-[var(--accent)]/10 items-center justify-center">
                <svg className="w-4 h-4 text-[var(--accent)]" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                  <path strokeLinecap="round" strokeLinejoin="round" d="M3 12a9 9 0 1018 0 9 9 0 00-18 0zm9-5v5l3 2" />
                </svg>
              </div>
              <div className="flex-1 min-w-[12rem]">
                <p className="text-[14px] font-medium text-[var(--foreground)] leading-tight">
                  Continue from step {resumeStep + 1}?
                </p>
                <p className="text-[14px] text-[var(--muted)] mt-0.5">
                  We saved your progress on this cabinet.
                </p>
              </div>
              <div className="flex items-center gap-2 ml-auto">
              <button
                onClick={handleStartOver}
                className="min-h-11 text-[14px] font-medium text-[var(--muted)] hover:text-[var(--foreground)] px-2"
              >
                Start over
              </button>
              <button
                onClick={handleResume}
                className="h-11 text-[14px] font-medium text-white bg-[var(--accent)] rounded-full px-4 hover:opacity-90 transition-[opacity,transform] active:scale-95"
              >
                Resume
              </button>
              </div>
            </div>
          </div>
        )}

        {/* Wizard modal */}
        {wizardOpen && !loading && !loadError && hasCabinet && (
          <div
            ref={cardRef}
            className="absolute bottom-0 inset-x-0 z-40 sm:bottom-6 sm:inset-x-auto sm:left-1/2 sm:-translate-x-1/2 sm:w-[400px] lg:left-auto lg:right-6 lg:translate-x-0 lg:w-[380px]"
          >
            <div className="bg-[var(--card-bg)] rounded-t-2xl sm:rounded-2xl shadow-[0_-4px_24px_rgba(0,0,0,0.06)] overflow-y-auto overscroll-contain max-h-[75dvh] lg:max-h-[calc(100dvh-6.5rem)] border-t sm:border border-[var(--sidebar-border)]">
              {/* Handle: tap or drag to open the step's details (phones) */}
              {currentStepData && !isComplete && !isWide && hasDetails && (
                <button
                  onClick={() => setSheetOpen((o) => !o)}
                  onPointerDown={swipeStart}
                  onPointerUp={swipeEnd}
                  onPointerCancel={swipeCancel}
                  aria-label={sheetOpen ? "Show less of this step" : "Show how to do this step"}
                  className="flex w-full h-6 items-end justify-center touch-none"
                >
                  <span className="w-10 h-1 rounded-full bg-[var(--muted)]/40" aria-hidden="true" />
                </button>
              )}
              {/* Progress bar */}
              {state.totalSteps > 0 && (
                <div className="flex gap-1 px-5 pt-4">
                  {state.activeSteps.map((_, i) => (
                    <div
                      key={i}
                      className="h-1.5 flex-1 rounded-full transition-[opacity,transform] duration-300"
                      style={{
                        backgroundColor:
                          i <= stepIndex ? "var(--accent)" : "var(--muted)",
                        opacity: i <= stepIndex ? 1 : 0.35,
                      }}
                    />
                  ))}
                </div>
              )}

              <div className="px-5 py-4">
                {/* Intro state — context-aware build summary */}
                {isIntro && (
                  <>
                    <h3 className="text-[18px] font-semibold text-[var(--foreground)] mb-0.5">
                      {cabinetTitle}
                    </h3>

                    {doorsOnly ? (
                      <DoorsOnlyCard onWatch={() => openHowTo("hinge")} />
                    ) : state.cabinetSummary ? (
                      <div className="space-y-3 mb-4">
                        {/* Build overview */}
                        {state.cabinetSummary.features.length > 0 && (
                          <div>
                            <p className="text-[12px] font-semibold text-[var(--muted)] uppercase tracking-wider mb-1.5">
                              Build overview
                            </p>
                            <ul className="space-y-0.5">
                              {state.cabinetSummary.features.map((f, i) => (
                                <li
                                  key={i}
                                  className="flex items-center gap-2 text-[14px] text-[var(--foreground)]"
                                >
                                  <svg className="w-3 h-3 text-[var(--accent)] flex-shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={3}>
                                    <path strokeLinecap="round" strokeLinejoin="round" d="M4.5 12.75l6 6 9-13.5" />
                                  </svg>
                                  <span>
                                    {f.label}
                                    {f.count != null && f.count > 1 && (
                                      <span className="text-[var(--muted)]"> ({f.count})</span>
                                    )}
                                  </span>
                                </li>
                              ))}
                            </ul>
                          </div>
                        )}

                        {/* Estimate + difficulty */}
                        <div className="flex items-center gap-3">
                          <span className="text-[14px] text-[var(--muted)]">
                            About {state.cabinetSummary.estimatedMinutes} minutes ·{" "}
                            <DifficultyLabel level={state.cabinetSummary.difficulty} />
                          </span>
                        </div>

                        {/* Conditional notes */}
                        {state.cabinetSummary.notes.length > 0 && (
                          <div>
                            <p className="text-[12px] font-semibold text-[var(--muted)] uppercase tracking-wider mb-1.5">
                              Important
                            </p>
                            <ul className="space-y-1">
                              {state.cabinetSummary.notes.map((note, i) => (
                                <li
                                  key={i}
                                  className="flex items-start gap-2 text-[14px] text-[var(--muted)] leading-normal"
                                >
                                  <span className="text-amber-500 flex-shrink-0 mt-px">•</span>
                                  {note}
                                </li>
                              ))}
                            </ul>
                          </div>
                        )}
                      </div>
                    ) : (
                      <p className="text-[14px] text-[var(--muted)] leading-normal mb-4">
                        Follow the step-by-step guide to assemble your cabinet.
                        Each step highlights the parts to fit.
                      </p>
                    )}

                    <div className="sticky bottom-0 -mx-5 -mb-4 px-5 pt-2 pb-[max(1rem,env(safe-area-inset-bottom))] bg-[var(--card-bg)] border-t border-[var(--sidebar-border)] flex items-center justify-between">
                      <button
                        onClick={handleClose}
                        className="min-h-11 min-w-11 pr-2 text-left text-[14px] text-[var(--muted)] hover:text-[var(--foreground)]"
                      >
                        Close
                      </button>
                      {!doorsOnly && (
                        <button
                          onClick={handleNext}
                          className="h-11 px-6 rounded-full bg-[var(--accent)] text-white text-[14px] font-medium hover:opacity-90 transition-[opacity,transform] active:scale-95"
                        >
                          Start building
                        </button>
                      )}
                    </div>
                  </>
                )}

                {/* Step state. On phones the card is a sheet: the step's
                    headline and Back/Next, with how to do it a tap or a pull
                    away, so the model keeps the screen. */}
                {currentStepData && !isComplete && (
                  <div
                    onPointerDown={swipeStart}
                    onPointerUp={swipeEnd}
                    onPointerCancel={swipeCancel}
                    className={detailsShown ? "touch-pan-y" : "touch-none"}
                  >
                    <div className="flex items-center justify-between mb-1">
                      <p className="text-[14px] text-[var(--muted)]">
                        Step {stepIndex + 1} of {state.totalSteps}
                      </p>
                      {/* Up here, clear of Next: a stray tap mustn't lose the card */}
                      <button
                        onClick={handleClose}
                        className="min-h-11 -my-2 pl-2 text-[14px] text-[var(--muted)] hover:text-[var(--foreground)]"
                      >
                        Hide guide
                      </button>
                    </div>
                    {currentStepData.standUp && (
                      <StepCallout title="Stand the cabinet upright" brief={!detailsShown}>
                        With the back fitted, lift the cabinet onto its base before carrying on.
                        Get a second pair of hands for anything large.
                      </StepCallout>
                    )}
                    <TermAwareText className="text-[16px] text-[var(--foreground)] font-medium leading-normal mb-2 block">
                      {currentStepData.copy}
                    </TermAwareText>
                    {laysDown && (
                      <StepCallout title="Build it lying on its front" brief={!detailsShown}>
                        Lay the panels front-edge-down on a soft surface, as the model shows. The
                        cabinet stays this way until the box is closed and the back is in.
                      </StepCallout>
                    )}
                    {currentStepData.squareCheck && (
                      <StepCallout title="Square the cabinet" brief={!detailsShown}>
                        Measure the two diagonals drawn on the model, corner to corner. Push the
                        longer corner in until both match to within 2 mm, then fix the back.
                      </StepCallout>
                    )}

                    {!isWide && hasDetails && (
                      <button
                        onClick={() => setSheetOpen((o) => !o)}
                        aria-expanded={sheetOpen}
                        className="flex items-center gap-2 w-full min-h-11 text-left text-[14px] font-medium text-[var(--accent)]"
                      >
                        <svg
                          className={`w-4 h-4 flex-shrink-0 transition-transform duration-200 ${sheetOpen ? "rotate-180" : ""}`}
                          fill="none"
                          viewBox="0 0 24 24"
                          stroke="currentColor"
                          strokeWidth={2}
                          aria-hidden="true"
                        >
                          <path strokeLinecap="round" strokeLinejoin="round" d="M4.5 15.75l7.5-7.5 7.5 7.5" />
                        </svg>
                        {sheetOpen ? "Show less" : detailsSummary}
                      </button>
                    )}

                    {detailsShown && (
                      <>
                        {/* How to do it: the step's method tip, open */}
                        {methodHelper && <MethodSteps text={methodHelper.content} />}

                        {stepHowTos.map((h) => (
                          <HowToLink key={h.id} howTo={h} onOpen={openHowTo} />
                        ))}

                        {/* Fittings going onto this step's panels, where known */}
                        {currentStepFittings.length > 0 && (
                          <StepFittingsList
                            fittings={currentStepFittings}
                            open={partsOpen}
                            onToggle={() => setPartsOpen((o) => !o)}
                            selectedId={selectedPartId?.startsWith("fitting:") ? selectedPartId.slice(8) : null}
                            onSelect={handleSelectFitting}
                            disabled={state.isAnimating}
                          />
                        )}

                        {/* Fittings reference */}
                        {currentStepData.usesFittings && hasFittings && currentStepFittings.length === 0 && (
                          <p className="text-[14px] text-[var(--muted)] mb-2 flex items-center gap-2">
                            <svg className="w-3 h-3 flex-shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2} aria-hidden="true">
                              <path strokeLinecap="round" strokeLinejoin="round" d="M11.42 15.17l-5.384-3.08A1.615 1.615 0 015 10.683V6.748a1.615 1.615 0 011.036-1.506l5.384-3.08a1.615 1.615 0 011.16 0l5.384 3.08A1.615 1.615 0 0119 6.748v3.935a1.615 1.615 0 01-1.036 1.506l-5.384 3.08a1.615 1.615 0 01-1.16 0z" />
                            </svg>
                            Uses fittings from your fittings list.
                          </p>
                        )}

                        {/* Panels to pick up for this step */}
                        {currentStepParts.length > 0 && (
                          <StepPartsList
                            parts={currentStepParts}
                            labels={activeCabinet?.panelLabels}
                            open={partsOpen}
                            onToggle={() => setPartsOpen((o) => !o)}
                            selectedId={selectedPartId}
                            onSelect={handleSelectPart}
                            disabled={state.isAnimating}
                          />
                        )}

                        {/* Drawer sub-steps (visual only) */}
                        {currentStepData.drawerMode === "assembleFirst" && <DrawerSubSteps />}

                        {/* The other tips, folded */}
                        {otherHelpers.length > 0 && (
                          <div className="mb-1">
                            {otherHelpers.map((helper, i) => (
                              <HelperAccordion key={`${stepIndex}-${i}`} helper={helper} />
                            ))}
                          </div>
                        )}
                      </>
                    )}

                    <div className="mt-3 sticky bottom-0 -mx-5 -mb-4 px-5 pt-2 pb-[max(1rem,env(safe-area-inset-bottom))] bg-[var(--card-bg)] border-t border-[var(--sidebar-border)] flex items-center justify-between">
                      <button
                        onClick={handleBack}
                        className="min-h-11 min-w-11 pr-4 text-left text-[14px] text-[var(--muted)] hover:text-[var(--foreground)]"
                      >
                        Back
                      </button>
                      <button
                        onClick={handleNext}
                        className="h-11 px-8 rounded-full bg-[var(--accent)] text-white text-[14px] font-medium hover:opacity-90 transition-[opacity,transform] active:scale-95"
                      >
                        {stepIndex + 1 >= state.totalSteps ? "Finish" : "Next"}
                      </button>
                    </div>
                  </div>
                )}

                {/* Complete state — confidence checklist */}
                {isComplete && (
                  <>
                    <div className="flex items-center gap-2 mb-2">
                      <div className="w-6 h-6 rounded-full bg-emerald-600 flex items-center justify-center flex-shrink-0">
                        <svg className="w-3.5 h-3.5 text-white" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={3}>
                          <path strokeLinecap="round" strokeLinejoin="round" d="M4.5 12.75l6 6 9-13.5" />
                        </svg>
                      </div>
                      <h3 className="text-[18px] font-semibold text-[var(--foreground)]">
                        Assembly complete
                      </h3>
                    </div>

                    <p className="text-[12px] font-semibold text-[var(--muted)] uppercase tracking-wider mb-1.5">
                      Before placing in position
                    </p>
                    <ul className="mb-4">
                      {(() => {
                        const groups = new Set(state.detectedGroups ?? []);
                        const fittingIds = new Set(
                          (activeCabinet?.erpFittings ?? []).map((f) => f.partId)
                        );
                        const items: string[] = [
                          "Cabinet is square — diagonals are equal",
                          "All Rafix cams are tight (but not over-tightened)",
                        ];
                        if (groups.has("Door")) {
                          items.push("Door gaps are even (~3mm all round)");
                        }
                        if (
                          groups.has("Drawer") ||
                          groups.has("Drawer Box - Left") ||
                          groups.has("Drawer Box - Right") ||
                          groups.has("Drawer Box - Back") ||
                          groups.has("Drawer Box - Bottom")
                        ) {
                          items.push("Drawers slide smoothly and clips are clicked in");
                        }
                        if (
                          fittingIds.has("ANTI_TILT_BRACKET") ||
                          fittingIds.has("ANTI_TILT_PLATE")
                        ) {
                          items.push("Anti-tilt bracket fitted and secured to the wall");
                        }
                        if (fittingIds.has("L_BRACKET")) {
                          items.push("L-brackets screwed to the wall once the cabinet is in place");
                        }
                        if ([...fittingIds].some((id) => /^(THIN_)?LEG_\d/.test(id))) {
                          items.push("Legs adjusted so the cabinet stands level");
                        }
                        return items;
                      })().map((item) => (
                        <li key={item}>
                          <FinalCheck label={item} />
                        </li>
                      ))}
                    </ul>

                    <div className="sticky bottom-0 -mx-5 -mb-4 px-5 pt-2 pb-[max(1rem,env(safe-area-inset-bottom))] bg-[var(--card-bg)] border-t border-[var(--sidebar-border)] flex items-center justify-between">
                      <button
                        onClick={handleClose}
                        className="min-h-11 min-w-11 pr-2 text-left text-[14px] text-[var(--muted)] hover:text-[var(--foreground)]"
                      >
                        Close
                      </button>
                      <button
                        onClick={handleRestart}
                        className="h-11 px-6 rounded-full bg-[var(--accent)] text-white text-[14px] font-medium hover:opacity-90 transition-[opacity,transform] active:scale-95"
                      >
                        Restart guide
                      </button>
                    </div>
                  </>
                )}
              </div>
            </div>
          </div>
        )}
      </div>

      <HowToHost />
      {scanOpen && (
        <LabelScanner needCabinet={labelledCabinets.length > 1} resolve={resolveScan} onClose={() => setScanOpen(false)} />
      )}
    </div>
  );
}

/* ─── Supporting Components ─── */

const DRAWER_SUBSTEPS = [
  "Prepare drawer parts",
  "Build drawer box",
  "Fit corner clips",
  "Install runners",
  "Insert drawer",
  "Adjust alignment",
];

/** Doors for a carcass the customer already has: hang them, no build */
/** A row that opens a how-to's animation */
function HowToLink({ howTo, onOpen }: { howTo: HowTo; onOpen: (id: HowToId) => void }) {
  return (
    <button
      onClick={() => onOpen(howTo.id)}
      className="mb-3 flex items-center gap-3 w-full min-h-11 px-3 py-2 rounded-xl border border-[var(--sidebar-border)] text-left hover:bg-[var(--accent)]/5"
    >
      <span
        className="flex-shrink-0 w-9 h-9 rounded-full bg-[var(--accent)] text-white flex items-center justify-center"
        aria-hidden="true"
      >
        <svg className="w-4 h-4 ml-0.5" viewBox="0 0 24 24" fill="currentColor">
          <path d="M8 5.14v13.72a1 1 0 001.5.86l11-6.86a1 1 0 000-1.72l-11-6.86A1 1 0 008 5.14z" />
        </svg>
      </span>
      <span className="min-w-0">
        <span className="block text-[14px] font-medium text-[var(--foreground)]">Watch how to {howTo.title.charAt(0).toLowerCase() + howTo.title.slice(1)}</span>
        <span className="block text-[12px] text-[var(--muted)]">{howTo.summary}</span>
      </span>
    </button>
  );
}

function DoorsOnlyCard({ onWatch }: { onWatch: () => void }) {
  const steps = [
    "Screw the hinge plates to the inside of your cabinet's sides, at the positions marked on the model.",
    "Screw a hinge into each cup on the back of the doors.",
    "Clip each door onto its plates, starting at the top hinge.",
    "Adjust each hinge for an even 3 mm gap all round: the plate sets the height, and the two screws on the hinge set the side and depth.",
  ];
  return (
    <div className="mb-4 space-y-2">
      <p className="text-[14px] text-[var(--muted)] leading-snug">
        These doors fit a cabinet you already have, so there&apos;s nothing to build. The fittings
        list has the hinges and screws.
      </p>
      <ol className="space-y-1.5">
        {steps.map((s, i) => (
          <li key={i} className="flex gap-2 text-[14px] leading-snug text-[var(--foreground)]">
            <span className="flex-shrink-0 w-5 h-5 rounded-full bg-[var(--accent)]/10 text-[var(--accent)] text-[12px] font-semibold flex items-center justify-center">
              {i + 1}
            </span>
            <span>{s}</span>
          </li>
        ))}
      </ol>
      <HowToLink howTo={HOW_TOS.hinge} onOpen={onWatch} />
    </div>
  );
}

function DrawerSubSteps() {
  return (
    <div className="mb-2">
      <p className="text-[12px] font-semibold text-[var(--muted)] uppercase tracking-wider mb-1">
        Sub-steps
      </p>
      <ol className="space-y-0.5">
        {DRAWER_SUBSTEPS.map((label, i) => (
          <li
            key={i}
            className="flex items-center gap-2 text-[14px] text-[var(--muted)]"
          >
            <span className="w-4 text-right text-[12px] tabular-nums flex-shrink-0 opacity-50">
              {i + 1}.
            </span>
            {label}
          </li>
        ))}
      </ol>
    </div>
  );
}

/** A short note that changes how the customer handles the build at this step */
function StepCallout({
  title,
  brief = false,
  children,
}: {
  title: string;
  /** Just the title: in the sheet's short view, the warning still shows */
  brief?: boolean;
  children: React.ReactNode;
}) {
  return (
    <div className="mb-2 border-l-2 border-amber-500 bg-amber-500/10 px-3 py-2">
      <p className="text-[14px] font-semibold text-[var(--foreground)]">{title}</p>
      {!brief && <p className="mt-1 text-[14px] leading-normal text-[var(--muted)]">{children}</p>}
    </div>
  );
}

/** Tip titles that say how to do the step, shown open as its method */
const METHOD_TIP = /^(before (tightening|fitting)|how to)\b/i;

/** A step's method as numbered actions, one per sentence */
function MethodSteps({ text }: { text: string }) {
  const actions = text
    .split(/(?<=[.!?])\s+(?=[A-Z])/)
    .map((a) => a.trim())
    .filter(Boolean);
  if (actions.length < 2) {
    return (
      <TermAwareText className="text-[14px] text-[var(--foreground)] leading-normal mb-3 block">
        {text}
      </TermAwareText>
    );
  }
  return (
    <ol className="mb-3 space-y-2">
      {actions.map((a, i) => (
        <li key={i} className="flex gap-3 text-[14px] leading-normal text-[var(--foreground)]">
          <span
            className="flex-shrink-0 w-6 h-6 rounded-full bg-[var(--accent)]/10 text-[var(--accent)] text-[12px] font-semibold flex items-center justify-center"
            aria-hidden="true"
          >
            {i + 1}
          </span>
          <TermAwareText className="pt-0.5">{a}</TermAwareText>
        </li>
      ))}
    </ol>
  );
}

/**
 * Fittings for the step's panels: what, how many, and which face they go on.
 * Tapping a line shows those fittings on the model.
 */
function StepFittingsList({
  fittings,
  open,
  onToggle,
  selectedId,
  onSelect,
  disabled,
}: {
  fittings: StepFitting[];
  open: boolean;
  onToggle: () => void;
  selectedId: string | null;
  onSelect: (id: string) => void;
  disabled: boolean;
}) {
  const total = fittings.reduce((n, f) => n + f.quantity, 0);
  return (
    <div className="mb-2">
      <button
        onClick={onToggle}
        aria-expanded={open}
        aria-controls="step-fittings-list"
        className="flex items-center gap-2 w-full min-h-11 text-[14px] text-[var(--muted)] hover:text-[var(--foreground)]"
      >
        <svg
          className={`w-3 h-3 flex-shrink-0 transition-transform duration-200 ${open ? "rotate-90" : ""}`}
          fill="none"
          viewBox="0 0 24 24"
          stroke="currentColor"
          strokeWidth={2}
        >
          <path strokeLinecap="round" strokeLinejoin="round" d="M8.25 4.5l7.5 7.5-7.5 7.5" />
        </svg>
        <span className="font-medium">
          {total === 1 ? "1 fitting" : `${total} fittings`} for this step
        </span>
      </button>
      {open && (
      <ul id="step-fittings-list" className="-mx-2">
        {fittings.map((f) => {
          const selected = f.id === selectedId;
          return (
            <li key={f.id}>
              <button
                onClick={() => onSelect(f.id)}
                disabled={disabled}
                aria-pressed={selected}
                title="Show on the model"
                className={`flex items-baseline gap-2 w-full min-h-11 px-2 py-2 rounded-lg text-left text-[14px] disabled:opacity-50 ${
                  selected ? "bg-amber-500/15" : "hover:bg-[var(--muted)]/10"
                }`}
              >
                <span className="flex-shrink-0 w-7 text-right font-medium tabular-nums text-[var(--foreground)]">
                  {f.quantity}×
                </span>
                <span className="min-w-0">
                  <span className={`font-medium ${selected ? "text-amber-600 dark:text-amber-400" : "text-[var(--foreground)]"}`}>
                    {f.label}
                  </span>
                  <span className="text-[var(--muted)]">
                    {" "}
                    · {f.part}, {f.face}
                  </span>
                </span>
              </button>
            </li>
          );
        })}
      </ul>
      )}
    </div>
  );
}

function StepPartsList({
  parts,
  labels,
  open,
  onToggle,
  selectedId,
  onSelect,
  disabled,
}: {
  parts: StepPart[];
  /** For each panel's label number, matching its label and the exploded diagrams */
  labels?: CabinetLabels;
  open: boolean;
  onToggle: () => void;
  selectedId: string | null;
  onSelect: (id: string) => void;
  disabled: boolean;
}) {
  const total = parts.reduce((n, p) => n + p.quantity, 0);
  return (
    <div className="mb-2 border-t border-[var(--sidebar-border)]/30">
      <button
        onClick={onToggle}
        aria-expanded={open}
        aria-controls="step-parts-list"
        className="flex items-center gap-2 w-full min-h-11 text-[14px] text-[var(--muted)] hover:text-[var(--foreground)]"
      >
        <svg
          className={`w-3 h-3 flex-shrink-0 transition-transform duration-200 ${open ? "rotate-90" : ""}`}
          fill="none"
          viewBox="0 0 24 24"
          stroke="currentColor"
          strokeWidth={2}
        >
          <path strokeLinecap="round" strokeLinejoin="round" d="M8.25 4.5l7.5 7.5-7.5 7.5" />
        </svg>
        <span className="font-medium">
          {total === 1 ? "1 panel" : `${total} panels`} for this step
        </span>
        {open && (
          <span className="ml-auto text-[12px] tabular-nums opacity-70">
            W × H × T mm
          </span>
        )}
      </button>
      {open && (
        <ul
          id="step-parts-list"
          className="max-h-44 overflow-y-auto -mx-2 pb-1"
        >
          {parts.map((p) => {
            const selected = p.id === selectedId;
            return (
              <li key={p.id}>
                <button
                  onClick={() => onSelect(p.id)}
                  disabled={disabled}
                  aria-pressed={selected}
                  title="Show on the model"
                  className={`flex items-center gap-2 w-full min-h-11 px-2 rounded-lg text-left disabled:opacity-50 ${
                    selected
                      ? "bg-[var(--accent)]/10"
                      : "hover:bg-[var(--muted)]/10"
                  }`}
                >
                  {labels && (
                    <span
                      className="flex-shrink-0 min-w-7 h-7 px-1 rounded-md border border-[var(--sidebar-border)] text-[12px] font-semibold tabular-nums text-[var(--foreground)] flex items-center justify-center"
                      aria-label={partNumberText(numbersFor(labels, p.label)) ?? undefined}
                    >
                      {numbersFor(labels, p.label).join(", ") || "–"}
                    </span>
                  )}
                  <span
                    className={`flex-1 min-w-0 truncate text-[14px] font-medium ${
                      selected ? "text-[var(--accent)]" : "text-[var(--foreground)]"
                    }`}
                  >
                    {p.label}
                  </span>
                  {p.quantity > 1 && (
                    <span className="flex-shrink-0 text-[12px] font-medium tabular-nums text-[var(--muted)]">
                      ×{p.quantity}
                    </span>
                  )}
                  {p.width > 0 && (
                    <span className="flex-shrink-0 text-[12px] tabular-nums text-[var(--muted)]">
                      {p.width} × {p.height} × {p.thickness}
                    </span>
                  )}
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

function HelperAccordion({ helper }: { helper: StepHelper }) {
  const [open, setOpen] = useState(false);

  return (
    <div className="border-t border-[var(--sidebar-border)]/30">
      <button
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        className="flex items-center gap-2 w-full min-h-11 text-[14px] text-[var(--muted)] hover:text-[var(--foreground)]"
      >
        <svg
          className={`w-3 h-3 flex-shrink-0 transition-transform duration-200 ${open ? "rotate-90" : ""}`}
          fill="none"
          viewBox="0 0 24 24"
          stroke="currentColor"
          strokeWidth={2}
        >
          <path
            strokeLinecap="round"
            strokeLinejoin="round"
            d="M8.25 4.5l7.5 7.5-7.5 7.5"
          />
        </svg>
        <span className="font-medium">{helper.title}</span>
      </button>
      {open && (
        <TermAwareText className="text-[14px] text-[var(--muted)] leading-normal pl-5 pb-3 block">
          {helper.content}
        </TermAwareText>
      )}
    </div>
  );
}

function DifficultyLabel({
  level,
}: {
  level: "Easy" | "Moderate" | "Advanced";
}) {
  const colors: Record<string, string> = {
    Easy: "text-emerald-700 dark:text-emerald-400",
    Moderate: "text-amber-700 dark:text-amber-400",
    Advanced: "text-red-700 dark:text-red-400",
  };
  return <span className={`font-medium ${colors[level]}`}>{level.toLowerCase()} build</span>;
}

/** One of the final checks, ticked off by the customer as they go */
function FinalCheck({ label }: { label: string }) {
  const [done, setDone] = useState(false);
  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={done}
      onClick={() => setDone((d) => !d)}
      className="flex items-start gap-3 w-full min-h-11 py-2 text-left text-[14px] text-[var(--foreground)]"
    >
      <span
        className={`mt-0.5 flex-shrink-0 w-5 h-5 rounded border flex items-center justify-center ${
          done ? "bg-[var(--accent)] border-[var(--accent)]" : "border-[var(--muted)]"
        }`}
        aria-hidden="true"
      >
        {done && (
          <svg className="w-3.5 h-3.5 text-white" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={3}>
            <path strokeLinecap="round" strokeLinejoin="round" d="M4.5 12.75l6 6 9-13.5" />
          </svg>
        )}
      </span>
      <span className={done ? "text-[var(--muted)]" : ""}>{label}</span>
    </button>
  );
}

/** The preparation tips from the welcome card, folded away until wanted */
function PrepTips() {
  return (
    <details className="group border-t border-[var(--sidebar-border)]">
      <summary className="flex items-center gap-2 px-6 py-3.5 cursor-pointer list-none text-[14px] font-medium text-[var(--foreground)] hover:bg-[var(--muted)]/5">
        <svg className="w-3.5 h-3.5 flex-shrink-0 text-[var(--muted)] transition-transform duration-200 group-open:rotate-90" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
          <path strokeLinecap="round" strokeLinejoin="round" d="M8.25 4.5l7.5 7.5-7.5 7.5" />
        </svg>
        <span className="whitespace-nowrap">Before you start</span>
        <span className="hidden sm:inline font-normal text-[var(--muted)]">· space, panels, fittings and tools</span>
      </summary>
      <div className="px-6 pb-6 pt-1 space-y-5">
                  {/* Tip 1 */}
                  <div className="flex gap-3">
                    <div className="flex-shrink-0 w-8 h-8 rounded-full bg-[#f0f5ff] flex items-center justify-center mt-0.5">
                      <svg className="w-4 h-4 text-[#0071e3]" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                        <path strokeLinecap="round" strokeLinejoin="round" d="M2.25 12l8.954-8.955c.44-.439 1.152-.439 1.591 0L21.75 12M4.5 9.75v10.125c0 .621.504 1.125 1.125 1.125H9.75v-4.875c0-.621.504-1.125 1.125-1.125h2.25c.621 0 1.125.504 1.125 1.125V21h4.125c.621 0 1.125-.504 1.125-1.125V9.75M8.25 21h8.25" />
                      </svg>
                    </div>
                    <div>
                      <h4 className="text-[14px] font-semibold text-[var(--foreground)] mb-0.5">
                        Prepare your space
                      </h4>
                      <p className="text-[14px] text-[var(--muted)] leading-normal">
                        Clear a flat, clean area large enough to lay out all
                        your panels. A soft surface such as cardboard or a
                        blanket will protect panel faces from scratches.
                      </p>
                    </div>
                  </div>

                  {/* Tip 2 */}
                  <div className="flex gap-3">
                    <div className="flex-shrink-0 w-8 h-8 rounded-full bg-[#f0f5ff] flex items-center justify-center mt-0.5">
                      <svg className="w-4 h-4 text-[#0071e3]" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                        <path strokeLinecap="round" strokeLinejoin="round" d="M9 4.5v15m6-15v15m-10.875 0h15.75c.621 0 1.125-.504 1.125-1.125V5.625c0-.621-.504-1.125-1.125-1.125H4.125C3.504 4.5 3 5.004 3 5.625v12.75c0 .621.504 1.125 1.125 1.125z" />
                      </svg>
                    </div>
                    <div>
                      <h4 className="text-[14px] font-semibold text-[var(--foreground)] mb-0.5">
                        Unpack and organise panels
                      </h4>
                      <p className="text-[14px] text-[var(--muted)] leading-normal">
                        Lay out all panels for the cabinet you are about to
                        build. Familiarise yourself with each piece — the
                        printed labels on the edges will match the part names
                        shown in the guide. Refer to the provided{" "}
                        <strong>Exploded Diagrams</strong> which show the panel
                        numbering for each panel — these numbers correlate with
                        the Part Numbers on the labels.
                      </p>
                    </div>
                  </div>

                  {/* Tip 3 */}
                  <div className="flex gap-3">
                    <div className="flex-shrink-0 w-8 h-8 rounded-full bg-[#f0f5ff] flex items-center justify-center mt-0.5">
                      <svg className="w-4 h-4 text-[#0071e3]" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                        <path strokeLinecap="round" strokeLinejoin="round" d="M11.42 15.17l-5.384-3.08A1.615 1.615 0 015 10.683V6.748a1.615 1.615 0 011.036-1.506l5.384-3.08a1.615 1.615 0 011.16 0l5.384 3.08A1.615 1.615 0 0119 6.748v3.935a1.615 1.615 0 01-1.036 1.506l-5.384 3.08a1.615 1.615 0 01-1.16 0z" />
                      </svg>
                    </div>
                    <div>
                      <h4 className="text-[14px] font-semibold text-[var(--foreground)] mb-0.5">
                        Sort your fittings
                      </h4>
                      <p className="text-[14px] text-[var(--muted)] leading-normal">
                        Open all fitting bags and group them by type — cams,
                        screws, hinges, brackets, etc. Check the{" "}
                        <strong>Included Fittings</strong> list in the sidebar
                        to confirm everything is present.
                      </p>
                    </div>
                  </div>

                  {/* Tip 4 */}
                  <div className="flex gap-3">
                    <div className="flex-shrink-0 w-8 h-8 rounded-full bg-[#fff8eb] flex items-center justify-center mt-0.5">
                      <svg className="w-4 h-4 text-[#e67e00]" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                        <path strokeLinecap="round" strokeLinejoin="round" d="M12 9v3.75m-9.303 3.376c-.866 1.5.217 3.374 1.948 3.374h14.71c1.73 0 2.813-1.874 1.948-3.374L13.949 3.378c-.866-1.5-3.032-1.5-3.898 0L2.697 16.126zM12 15.75h.007v.008H12v-.008z" />
                      </svg>
                    </div>
                    <div>
                      <h4 className="text-[14px] font-semibold text-[var(--foreground)] mb-0.5">
                        Pre-insert cams, cam pins and hinge plates
                      </h4>
                      <p className="text-[14px] text-[var(--muted)] leading-normal">
                        Before starting assembly, push all <strong>Rafix cam
                        pins</strong> into their pre-drilled holes, press the{" "}
                        <strong>Rafix cams</strong> into their housings (do not
                        turn yet), and screw <strong>hinge plates</strong> to
                        the inside of side panels. This saves a lot of time
                        during the build.
                      </p>
                    </div>
                  </div>

                  {/* Tip 5 */}
                  <div className="flex gap-3">
                    <div className="flex-shrink-0 w-8 h-8 rounded-full bg-[#f0f5ff] flex items-center justify-center mt-0.5">
                      <svg className="w-4 h-4 text-[#0071e3]" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                        <path strokeLinecap="round" strokeLinejoin="round" d="M11.48 3.499a.562.562 0 011.04 0l2.125 5.111a.563.563 0 00.475.345l5.518.442c.499.04.701.663.321.988l-4.204 3.602a.563.563 0 00-.182.557l1.285 5.385a.562.562 0 01-.84.61l-4.725-2.885a.563.563 0 00-.586 0L6.982 20.54a.562.562 0 01-.84-.61l1.285-5.386a.562.562 0 00-.182-.557l-4.204-3.602a.563.563 0 01.321-.988l5.518-.442a.563.563 0 00.475-.345L11.48 3.5z" />
                      </svg>
                    </div>
                    <div>
                      <h4 className="text-[14px] font-semibold text-[var(--foreground)] mb-0.5">
                        Tools you will need
                      </h4>
                      <p className="text-[14px] text-[var(--muted)] leading-normal">
                        A Pozidriv screwdriver (PZ2), a soft mallet or rubber
                        hammer, and a measuring tape. A cordless drill will
                        speed things up but is not essential.
                      </p>
                    </div>
                  </div>
      </div>
    </details>
  );
}

/** Set once a customer has seen how to move the model */
const HINT_KEY = "assembly-model-hint:v1";

function readHintSeen(): boolean {
  try {
    return localStorage.getItem(HINT_KEY) === "1";
  } catch {
    return true;
  }
}

/** Wide enough for the card to sit beside the model, with everything open */
const WIDE = "(min-width: 1024px)";

function subscribeToWide(onChange: () => void): () => void {
  const query = window.matchMedia(WIDE);
  query.addEventListener("change", onChange);
  return () => query.removeEventListener("change", onChange);
}

/** Where a cabinet's build progress is kept, so a customer can resume it */
function progressKeyFor(projectId: string, cabinetId: string): string {
  return `assembly-progress:v1:${projectId}:${cabinetId}`;
}

function subscribeToStorage(onChange: () => void): () => void {
  window.addEventListener("storage", onChange);
  return () => window.removeEventListener("storage", onChange);
}

/** Each cabinet's saved step, as JSON ({} when storage is unavailable) */
function savedSteps(projectId: string, cabinets: CabinetInstance[]): string {
  const saved: Record<string, number> = {};
  for (const c of cabinets) {
    try {
      const raw = localStorage.getItem(progressKeyFor(projectId, c.cabinetId));
      const step = raw ? (JSON.parse(raw) as { step?: number }).step : undefined;
      if (typeof step === "number") saved[c.cabinetId] = step;
    } catch {
      // Storage unavailable or bad JSON — show no progress
    }
  }
  return JSON.stringify(saved);
}

/** The project's cabinets as buttons, each showing any build in progress */
function CabinetPicker({
  projectId,
  cabinets,
}: {
  projectId: string;
  cabinets: CabinetInstance[];
}) {
  const ready = cabinets.filter((c) => c.modelFileUrl);
  const nameCounts = new Map<string, number>();
  for (const c of ready) nameCounts.set(c.cabinetName, (nameCounts.get(c.cabinetName) ?? 0) + 1);

  // Saved steps live in this browser only: none on the server, then read
  // from storage (as a string, so an unchanged read is the same snapshot)
  const progress = JSON.parse(
    useSyncExternalStore(
      subscribeToStorage,
      () => savedSteps(projectId, cabinets),
      () => "{}"
    )
  ) as Record<string, number>;

  if (ready.length === 0) {
    return (
      <div>
        <p className="text-[14px] text-[var(--muted)]">
          Your cabinets&apos; steps are still being prepared. Check back soon, or ask us if you
          need them sooner.
        </p>
        <a
          href="https://www.thecabinetshop.co.uk/contact"
          className="mt-3 inline-flex items-center h-11 px-6 rounded-full bg-[var(--accent)] text-white text-[14px] font-medium hover:opacity-90"
        >
          Contact us
        </a>
      </div>
    );
  }

  return (
    <ul className="space-y-2">
      {ready.map((c) => {
        const step = progress[c.cabinetId];
        const panels = c.erpParts.length;
        return (
          <li key={c.cabinetId}>
            <Link
              href={`?cabinet=${encodeURIComponent(c.cabinetId)}`}
              className="flex items-center gap-3 min-h-[52px] px-4 py-2.5 rounded-xl border border-[var(--sidebar-border)] hover:border-[var(--accent)]/50 hover:bg-[var(--accent)]/5 active:scale-[0.99] transition-[opacity,transform]"
            >
              <span className="flex-1 min-w-0">
                <span className="block text-[14px] font-medium text-[var(--foreground)] truncate">
                  {cabinetDisplayName(c, nameCounts.get(c.cabinetName) ?? 1)}
                </span>
                <span className="block text-[12px] text-[var(--muted)]">
                  {panels > 0 && `${panels} panel${panels === 1 ? "" : "s"}`}
                  {step !== undefined && (
                    <span className="text-[var(--accent)]">
                      {panels > 0 && " · "}In progress, step {step + 1}
                    </span>
                  )}
                </span>
              </span>
              <svg className="w-4 h-4 flex-shrink-0 text-[var(--muted)]" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M8.25 4.5l7.5 7.5-7.5 7.5" />
              </svg>
            </Link>
          </li>
        );
      })}
    </ul>
  );
}
