import { timingSafeEqual } from "crypto";
import type { NextRequest } from "next/server";

/**
 * Whether a request carries the secret shared with Cabinet Lab
 * ("Authorization: Bearer <GUIDE_BUILD_SECRET>"), for the guide routes it
 * calls. Shut when the secret isn't set.
 */
export function hasGuideSecret(req: NextRequest): boolean {
  const secret = process.env.GUIDE_BUILD_SECRET;
  const header = req.headers.get("authorization") ?? "";
  if (!secret || !header.startsWith("Bearer ")) return false;
  const a = Buffer.from(header.slice("Bearer ".length));
  const b = Buffer.from(secret);
  return a.length === b.length && timingSafeEqual(a, b);
}
