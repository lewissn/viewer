"use client";

import { useEffect, useId, useRef, useState } from "react";
import type { Html5Qrcode } from "html5-qrcode";
import { readScan } from "@/lib/panelLabels";
import { useDialogFocus } from "@/lib/useDialogFocus";

/** A part number read without its cabinet is forgotten after this */
const BUFFER_MS = 4000;

export type ScanOutcome = { ok: true } | { ok: false; message: string };

/**
 * The phone's camera, reading a panel label. Labels carry three codes: a QR
 * of the project, and barcodes of the cabinet and the part number. They're
 * read over a few frames and put together; once there's a part number (and
 * its cabinet, when the guide has more than one), resolve() says whether it
 * found the panel. If not, its message shows and scanning carries on.
 */
export function LabelScanner({
  needCabinet,
  resolve,
  onClose,
}: {
  /** Whether a cabinet barcode must be read too (more than one cabinet) */
  needCabinet: boolean;
  resolve: (cabinet: string | null, number: number) => ScanOutcome;
  onClose: () => void;
}) {
  const sheetRef = useRef<HTMLDivElement>(null);
  useDialogFocus(sheetRef, true, onClose);
  const elementId = `label-scanner-${useId().replace(/[^a-zA-Z0-9]/g, "")}`;
  const [status, setStatus] = useState("Point the camera at a panel's label, with the whole label in view.");
  const [problem, setProblem] = useState<string | null>(null);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const resolveRef = useRef(resolve);
  useEffect(() => {
    resolveRef.current = resolve;
  }, [resolve]);

  useEffect(() => {
    let scanner: Html5Qrcode | null = null;
    let stopped = false;
    let done = false;
    const buffer: { cabinet?: string; number?: number; at: number } = { at: 0 };

    const onDecoded = (text: string) => {
      if (done) return;
      const scan = readScan(text);
      if (!scan || scan.kind === "project") return;
      const now = Date.now();
      if (now - buffer.at > BUFFER_MS) {
        buffer.cabinet = undefined;
        buffer.number = undefined;
      }
      buffer.at = now;
      if (scan.kind === "cabinet") buffer.cabinet = scan.value;
      else buffer.number = scan.number;

      if (buffer.number === undefined) {
        setStatus(`Cabinet ${buffer.cabinet} read. Keep the label in view for its part number.`);
        return;
      }
      if (needCabinet && !buffer.cabinet) {
        setStatus(`Part ${buffer.number} read. Keep the label in view for its cabinet.`);
        return;
      }
      const outcome = resolveRef.current(buffer.cabinet ?? null, buffer.number);
      if (outcome.ok) {
        done = true;
        navigator.vibrate?.(40);
        return;
      }
      setProblem(outcome.message);
      buffer.cabinet = undefined;
      buffer.number = undefined;
    };

    (async () => {
      try {
        const { Html5Qrcode, Html5QrcodeSupportedFormats } = await import("html5-qrcode");
        if (stopped) return;
        scanner = new Html5Qrcode(elementId, {
          verbose: false,
          formatsToSupport: [
            Html5QrcodeSupportedFormats.QR_CODE,
            Html5QrcodeSupportedFormats.CODE_128,
            Html5QrcodeSupportedFormats.CODE_39,
          ],
          useBarCodeDetectorIfSupported: true,
        });
        await scanner.start(
          { facingMode: "environment" },
          {
            fps: 15,
            disableFlip: true,
            qrbox: (w, h) => ({ width: Math.floor(w * 0.9), height: Math.floor(h * 0.7) }),
          },
          onDecoded,
          () => {}
        );
        if (stopped) await scanner.stop().catch(() => {});
      } catch {
        if (!stopped) {
          setCameraError(
            "The camera didn't start. Allow camera access for this page in your browser's settings, then try again."
          );
        }
      }
    })();

    return () => {
      stopped = true;
      const s = scanner;
      if (s?.isScanning) {
        void s
          .stop()
          .then(() => s.clear())
          .catch(() => {});
      }
    };
  }, [elementId, needCabinet, attempt]);

  return (
    <div className="fixed inset-0 z-[60] flex items-end lg:items-center justify-center">
      <div className="absolute inset-0 bg-black/50" onClick={onClose} />
      <div
        ref={sheetRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="label-scanner-title"
        className="relative w-full lg:max-w-md max-h-[92dvh] overflow-y-auto bg-[var(--card-bg)] rounded-t-2xl lg:rounded-2xl border-t lg:border border-[var(--sidebar-border)] animate-slide-up"
      >
        <div className="flex items-start justify-between gap-3 px-5 pt-4">
          <h2 id="label-scanner-title" className="text-[18px] font-semibold text-[var(--foreground)] pt-2">
            Scan a panel label
          </h2>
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
        <div className="px-5 pb-[max(1.25rem,env(safe-area-inset-bottom))]">
          {cameraError ? (
            <div className="mt-3 rounded-xl border border-[var(--sidebar-border)] p-4">
              <p className="text-[14px] text-[var(--foreground)]">{cameraError}</p>
              <button
                onClick={() => {
                  setCameraError(null);
                  setAttempt((a) => a + 1);
                }}
                className="mt-3 h-11 px-6 rounded-full bg-[var(--accent)] text-white text-[14px] font-medium hover:opacity-90"
              >
                Try again
              </button>
            </div>
          ) : (
            <div
              id={elementId}
              key={attempt}
              className="mt-3 w-full aspect-[4/3] rounded-xl overflow-hidden bg-black [&_video]:w-full [&_video]:h-full [&_video]:object-cover"
            />
          )}
          {!cameraError && (
            <p className="mt-3 text-[14px] text-[var(--foreground)]" aria-live="polite">
              {status}
            </p>
          )}
          {problem && !cameraError && (
            <p className="mt-2 text-[14px] text-[var(--muted)]" role="status">
              {problem}
            </p>
          )}
        </div>
      </div>
    </div>
  );
}
