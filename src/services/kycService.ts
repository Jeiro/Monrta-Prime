import type { SupabaseClient } from "@supabase/supabase-js";
import { KYC_DOCUMENT_BUCKET, MAX_PROOF_IMAGE_BYTES, PROOF_IMAGE_TYPES, uploadProofImage } from "./depositProofService";

export { KYC_DOCUMENT_BUCKET } from "./depositProofService";

export const KYC_DOCUMENT_TYPES = [
  "Government ID",
  "Passport",
  "Driver\'s License"
] as const;

export const KYC_IMAGE_TYPES = PROOF_IMAGE_TYPES;
export const MAX_KYC_IMAGE_BYTES = MAX_PROOF_IMAGE_BYTES;

export type KycImageSlot = "front" | "back" | "proofOfAddress";

/** A passport has a single photo page; cards have two sides. Mirrors kyc_documents.sql. */
export const kycBackRequired = (documentType: string) => documentType !== "Passport";

export function validateKycImage(file: File): string | null {
  if (!KYC_IMAGE_TYPES.includes(file.type)) return "Use a JPG, PNG or WebP image.";
  if (!file.size || file.size > MAX_KYC_IMAGE_BYTES) return "Each image must be non-empty and no larger than 5 MB.";
  return null;
}

export function validateKycImages(documentType: string, files: Partial<Record<KycImageSlot, File>>): string | null {
  if (!files.front) return "Upload an image of the front of your document.";
  if (kycBackRequired(documentType) && !files.back) return "Upload an image of the back of your document.";
  for (const file of Object.values(files)) {
    const problem = file && validateKycImage(file);
    if (problem) return problem;
  }
  return null;
}

export const uploadKycImage = (supabase: SupabaseClient, userId: string, file: File) =>
  uploadProofImage(supabase, KYC_DOCUMENT_BUCKET, userId, file);
