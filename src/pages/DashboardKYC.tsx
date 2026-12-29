import React, { useEffect, useMemo, useState } from "react";
import { useUser } from "@clerk/clerk-react";
import { useSession } from "../context/domains/SessionContext";
import { useKyc } from "../context/domains/KycContext";
import { AlertTriangle, CheckCircle2, Clock, CloudUpload, Shield, X, XCircle } from "lucide-react";
import {
  KYC_DOCUMENT_TYPES,
  KYC_IMAGE_TYPES,
  kycBackRequired,
  uploadKycImage,
  validateKycImage,
  validateKycImages,
  type KycImageSlot,
} from "../services/kycService";
import { proofErrorMessage } from "../services/depositProofService";
import { useSupabaseClient } from "../lib/supabase";
import type { KycSubmission } from "../types";
import { Alert, Badge, Button, Input, SectionCard, Select } from "../components/ui";
import { formatDateTime } from "../lib/format";

const emptyKyc: KycSubmission = {
  status: "unverified",
  idType: "Government ID",
  documentType: "Government ID",
  idNumber: "",
  dob: "",
  address: "",
  city: "",
  country: "",
  frontImage: "",
  backImage: "",
};

/** "Not submitted" rather than an em dash — this is a state, not a gap. */
const whenOr = (value: string | undefined, fallback: string) =>
  value ? formatDateTime(value) : fallback;

const StatusIcon: React.FC<{ status: KycSubmission["status"] }> = ({ status }) => {
  if (status === "approved") return <CheckCircle2 size={11} />;
  if (status === "pending") return <Clock size={11} />;
  if (status === "rejected") return <XCircle size={11} />;
  return <AlertTriangle size={11} />;
};

/** One drop-zone per document side, with a local preview of the chosen file. */
const KycImageField: React.FC<{
  label: string;
  hint: string;
  required: boolean;
  file?: File;
  disabled: boolean;
  onChange: (file: File | undefined) => void;
}> = ({ label, hint, required, file, disabled, onChange }) => {
  const preview = useMemo(() => (file ? URL.createObjectURL(file) : ""), [file]);
  useEffect(() => () => { if (preview) URL.revokeObjectURL(preview); }, [preview]);
  // Shown next to the field it belongs to rather than as a toast.
  const [error, setError] = useState<string | null>(null);

  return (
    <div className="min-w-0 space-y-2">
      <p className="text-sm font-medium text-ink">
        {label} {required ? <span className="text-negative">*</span> : <span className="text-xs font-normal text-faint">(optional)</span>}
      </p>
      {file ? (
        <div className="relative rounded-lg border border-line bg-panel p-2">
          <img src={preview} alt={`Selected ${label.toLowerCase()}`} className="h-36 w-full rounded object-contain" />
          <p className="mt-2 truncate text-2xs text-muted">{file.name}</p>
          <button
            type="button"
            aria-label={`Remove ${label.toLowerCase()}`}
            disabled={disabled}
            onClick={() => onChange(undefined)}
            className="absolute right-1 top-1 flex h-9 w-9 items-center justify-center rounded-full bg-ground text-ink disabled:opacity-50"
          >
            <X size={14} />
          </button>
        </div>
      ) : (
        <label className="flex min-h-36 cursor-pointer flex-col items-center justify-center gap-2 rounded-lg border-2 border-dashed border-line bg-panel px-3 py-5 text-center text-xs text-muted transition-colors hover:border-accent focus-within:border-accent focus-within:ring-2 focus-within:ring-accent/30">
          <CloudUpload size={28} aria-hidden="true" className="text-accent" />
          <span>{hint}</span>
          <span className="text-2xs text-faint">JPG, PNG or WebP · max 5 MB</span>
          <input
            type="file"
            aria-label={`Upload ${label.toLowerCase()}`}
            accept={KYC_IMAGE_TYPES.join(",")}
            disabled={disabled}
            className="sr-only"
            onChange={(event) => {
              const chosen = event.target.files?.[0];
              event.target.value = "";
              if (!chosen) return;
              const problem = validateKycImage(chosen);
              setError(problem);
              if (!problem) onChange(chosen);
            }}
          />
        </label>
      )}
      {error && !file && (
        <p role="alert" className="text-xs text-negative">
          {error}
        </p>
      )}
    </div>
  );
};

const statusTone = (status: KycSubmission["status"]) =>
  status === "approved"
    ? "positive"
    : status === "pending"
      ? "warning"
      : status === "rejected"
        ? "negative"
        : "neutral";

export const DashboardKYC: React.FC = () => {
  const { user } = useSession();
  const { submitKyc } = useKyc();
  const { user: clerkUser } = useUser();
  const supabase = useSupabaseClient();
  const currentKyc = user.kyc || emptyKyc;
  const [images, setImages] = useState<Partial<Record<KycImageSlot, File>>>({});
  // Reuse finished uploads if a later upload or the final save fails and the
  // user retries, so storage doesn't collect duplicate copies.
  const uploaded = useMemo(() => new Map<File, string>(), [supabase, clerkUser?.id]);
  const setImage = (slot: KycImageSlot) => (file: File | undefined) => {
    setImages((current) => ({ ...current, [slot]: file }));
    setSubmitError(null);
  };
  const [documentType, setDocumentType] = useState(
    currentKyc.documentType || currentKyc.idType || "Government ID"
  );
  const [idNumber, setIdNumber] = useState(
    currentKyc.status === "rejected" ? currentKyc.idNumber || "" : ""
  );
  const [dob, setDob] = useState(currentKyc.status === "rejected" ? currentKyc.dob || "" : "");
  const [address, setAddress] = useState(
    currentKyc.status === "rejected" ? currentKyc.address || "" : ""
  );
  const [city, setCity] = useState(currentKyc.status === "rejected" ? currentKyc.city || "" : "");
  const [country, setCountry] = useState(
    currentKyc.status === "rejected" ? currentKyc.country || "" : ""
  );
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);

  const canSubmit = currentKyc.status === "unverified" || currentKyc.status === "rejected";

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    setSubmitError(null);
    if (isSubmitting) return;

    const problem = validateKycImages(documentType, images);
    if (problem || !clerkUser?.id) {
      setSubmitError(problem || "Please sign in before submitting verification.");
      return;
    }

    setIsSubmitting(true);
    try {
      const upload = async (file?: File) => {
        if (!file) return "";
        let path = uploaded.get(file);
        if (!path) {
          path = await uploadKycImage(supabase, clerkUser.id, file);
          uploaded.set(file, path);
        }
        return path;
      };
      const frontImage = await upload(images.front);
      const backImage = await upload(images.back);
      const proofOfAddressImage = await upload(images.proofOfAddress);

      await submitKyc({
        idType: documentType,
        documentType,
        idNumber,
        dob,
        address,
        city,
        country,
        frontImage,
        backImage,
        proofOfAddressImage,
        status: "pending",
      });
      setImages({});
      uploaded.clear();
      // Success/failure toasts come from KycContext.submitKyc.
    } catch (err) {
      console.error("Error submitting KYC:", err);
      setSubmitError(
        proofErrorMessage(err, "Failed to submit verification. Please check your connection and try again.")
      );
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="mx-auto w-full max-w-2xl space-y-4 pb-4 sm:pb-6">
      <header className="border-b border-line pb-5">
        <div className="flex items-center gap-2.5">
          <Shield size={20} className="shrink-0 text-faint" aria-hidden="true" />
          <h1 className="text-2xl font-semibold tracking-tight text-ink">Identity verification</h1>
        </div>
        <p className="mt-1 text-xs text-muted">
          Verification unlocks withdrawals and higher account limits.
        </p>
      </header>

      <SectionCard
        title="Status"
        action={
          <Badge tone={statusTone(currentKyc.status)}>
            <StatusIcon status={currentKyc.status} />
            {currentKyc.status}
          </Badge>
        }
      >
        <dl className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          {[
            {
              label: "Document type",
              value: currentKyc.documentType || currentKyc.idType || "Not submitted",
            },
            { label: "Submitted", value: whenOr(currentKyc.submissionDate, "Not submitted") },
            { label: "Reviewed", value: whenOr(currentKyc.reviewedAt, "Not yet reviewed") },
          ].map((cell) => (
            <div key={cell.label} className="rounded-lg border border-line bg-panel p-3">
              <dt className="text-2xs font-semibold uppercase tracking-[0.09em] text-faint">
                {cell.label}
              </dt>
              <dd className="mt-1 break-words text-sm text-ink">{cell.value}</dd>
            </div>
          ))}
        </dl>

        {(currentKyc.adminNotes || currentKyc.rejectionReason) && (
          <div className="mt-3 rounded-lg border border-line bg-panel p-3">
            <p className="text-2xs font-semibold uppercase tracking-[0.09em] text-faint">
              Review notes
            </p>
            <p className="mt-1 text-sm leading-relaxed text-ink">
              {currentKyc.adminNotes || currentKyc.rejectionReason}
            </p>
          </div>
        )}

        {currentKyc.status === "approved" && (
          <Alert tone="success" className="mt-4">
            Your identity is verified. Withdrawals and verified-account features are enabled.
          </Alert>
        )}

        {currentKyc.status === "pending" && (
          <Alert tone="warning" className="mt-4">
            Your documents are under review. We'll email you when there's an update.
          </Alert>
        )}
      </SectionCard>

      {canSubmit && (
        <SectionCard title={currentKyc.status === "rejected" ? "Resubmit" : "Submit your details"}>
          <form onSubmit={handleSubmit} className="space-y-4">
            {currentKyc.status === "rejected" && (
              <Alert tone="error" title="Previous submission was rejected">
                {currentKyc.rejectionReason ||
                  currentKyc.adminNotes ||
                  "Please resubmit clearer documents."}
              </Alert>
            )}

            {/* Every field now carries a real <label>. These were
                placeholder-only, and a placeholder disappears the moment you
                type — so anyone reviewing what they entered, using a screen
                reader, or returning to a half-filled form had no field names
                at all. */}
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
              <Select
                label="Document type"
                value={documentType}
                onChange={(event) => setDocumentType(event.target.value)}
              >
                {KYC_DOCUMENT_TYPES.map((type) => (
                  <option key={type}>{type}</option>
                ))}
              </Select>
              <Input
                label="Document number"
                required
                value={idNumber}
                onChange={(event) => setIdNumber(event.target.value)}
                placeholder="As printed on the document"
              />
              <Input
                label="Date of birth"
                type="date"
                required
                value={dob}
                onChange={(event) => setDob(event.target.value)}
              />
              <Input
                label="Residential address"
                required
                value={address}
                onChange={(event) => setAddress(event.target.value)}
                placeholder="Street and number"
              />
              <Input
                label="City"
                required
                value={city}
                onChange={(event) => setCity(event.target.value)}
              />
              <Input
                label="Country"
                required
                value={country}
                onChange={(event) => setCountry(event.target.value)}
              />
            </div>

            <fieldset className="space-y-3">
              <legend className="text-sm font-semibold text-ink">Document images</legend>
              <p className="text-xs text-muted">
                Clear, uncropped photos with all four corners visible. Only you and our verification
                team can view them.
              </p>
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <KycImageField
                  label={documentType === "Passport" ? "Passport photo page" : "Front of document"}
                  hint="Click to upload the front"
                  required
                  file={images.front}
                  disabled={isSubmitting}
                  onChange={setImage("front")}
                />
                <KycImageField
                  label="Back of document"
                  hint="Click to upload the back"
                  required={kycBackRequired(documentType)}
                  file={images.back}
                  disabled={isSubmitting}
                  onChange={setImage("back")}
                />
                <KycImageField
                  label="Proof of address"
                  hint="Utility bill or bank statement from the last 3 months"
                  required={false}
                  file={images.proofOfAddress}
                  disabled={isSubmitting}
                  onChange={setImage("proofOfAddress")}
                />
              </div>
            </fieldset>

            <Alert tone="info" title="What happens next">
              Our verification team reviews your details after submission. If anything further is
              needed we'll contact you at your registered email address.
            </Alert>

            {submitError && <Alert tone="error">{submitError}</Alert>}

            <Button type="submit" block size="lg" loading={isSubmitting}>
              {currentKyc.status === "rejected" ? "Resubmit verification" : "Submit verification"}
            </Button>
          </form>
        </SectionCard>
      )}
    </div>
  );
};
