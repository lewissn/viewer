import { randomBytes } from "crypto";

/**
 * Generate a public ID in the format: {jobNumber}-{random hex suffix}.
 *
 * Six hex characters by default, as hand-made projects have always had. A
 * guide built automatically is reached only by this id, so it gets sixteen
 * (64 random bits): nobody can find another customer's guide by guessing.
 */
export function generatePublicId(jobNumber: string, length = 6): string {
  const suffix = randomBytes(Math.ceil(length / 2)).toString("hex").slice(0, length);
  return `${jobNumber}-${suffix}`;
}
