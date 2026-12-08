"use client";

import { useEffect, useState } from "react";
import dynamic from "next/dynamic";
import { OPEN_HOW_TO, type HowToId } from "@/lib/howTos";

// The player brings three.js: loaded only when a how-to is opened
const HowToSheet = dynamic(() => import("./how-to-player").then((m) => m.HowToSheet), { ssr: false });

/**
 * Where how-tos open: once per page, at its top level, so a how-to asked
 * for from inside a menu or panel isn't trapped in it (see openHowTo).
 */
export function HowToHost() {
  const [id, setId] = useState<HowToId | null>(null);
  useEffect(() => {
    const onOpen = (e: Event) => setId((e as CustomEvent<HowToId>).detail);
    window.addEventListener(OPEN_HOW_TO, onOpen);
    return () => window.removeEventListener(OPEN_HOW_TO, onOpen);
  }, []);
  return id ? <HowToSheet id={id} onClose={() => setId(null)} /> : null;
}
