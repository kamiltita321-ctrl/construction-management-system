/**
 * Shared 25% Budget Hard Gate helper for Change Orders.
 * Business rule:
 *   If (existing non-rejected CO total + requested CO amount) > 25% of Total Project Budget
 *   then automatically deny the Change Order.
 */

export const BUDGET_GATE_RATIO = 0.25;

export interface BudgetGateResult {
  allowed: boolean;
  projectBudget: number;
  threshold: number;
  existingTotal: number;
  requestedAmount: number;
  projectedTotal: number;
  requestedPct: number;
  projectedPct: number;
  error?: string;
}

export function evaluateBudgetGate(
  projectBudget: number,
  existingTotal: number,
  requestedAmount: number
): BudgetGateResult {
  const safeBudget = Number(projectBudget) || 0;
  const safeExisting = Number(existingTotal) || 0;
  const safeRequested = Number(requestedAmount) || 0;

  if (!Number.isFinite(safeRequested) || safeRequested <= 0) {
    return {
      allowed: false,
      projectBudget: safeBudget,
      threshold: safeBudget * BUDGET_GATE_RATIO,
      existingTotal: safeExisting,
      requestedAmount: safeRequested,
      projectedTotal: safeExisting,
      requestedPct: 0,
      projectedPct: safeBudget > 0 ? Number(((safeExisting / safeBudget) * 100).toFixed(2)) : 0,
      error: "Estimated cost must be a positive number greater than 0.",
    };
  }

  if (safeBudget <= 0) {
    return {
      allowed: false,
      projectBudget: safeBudget,
      threshold: 0,
      existingTotal: safeExisting,
      requestedAmount: safeRequested,
      projectedTotal: safeExisting + safeRequested,
      requestedPct: 0,
      projectedPct: 0,
      error: "Cannot evaluate 25% budget gate: project baseline budget is 0.",
    };
  }

  // Round to 2 decimal cents to avoid floating point drift at the exact 25.00% boundary
  const threshold = Number((safeBudget * BUDGET_GATE_RATIO).toFixed(2));
  const projectedTotal = Number((safeExisting + safeRequested).toFixed(2));
  const requestedPct = Number(((safeRequested / safeBudget) * 100).toFixed(2));
  const projectedPct = Number(((projectedTotal / safeBudget) * 100).toFixed(2));

  if (projectedTotal > threshold) {
    return {
      allowed: false,
      projectBudget: safeBudget,
      threshold,
      existingTotal: safeExisting,
      requestedAmount: safeRequested,
      projectedTotal,
      requestedPct,
      projectedPct,
      error: `Change Order denied. Cumulative change total ($${projectedTotal.toLocaleString()} = ${projectedPct}%) exceeds 25% of the project budget ($${threshold.toLocaleString()} max of $${safeBudget.toLocaleString()}).`,
    };
  }

  return {
    allowed: true,
    projectBudget: safeBudget,
    threshold,
    existingTotal: safeExisting,
    requestedAmount: safeRequested,
    projectedTotal,
    requestedPct,
    projectedPct,
  };
}

export const ALLOWED_LETTER_EXTENSIONS = [".pdf", ".png", ".jpg", ".jpeg", ".doc", ".docx"];
export const ALLOWED_LETTER_MIME_TYPES = [
  "application/pdf",
  "image/png",
  "image/jpeg",
  "application/msword",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
];
export const MAX_LETTER_SIZE_BYTES = 10 * 1024 * 1024; // 10 MB

export function isValidInternalUploadUrl(url: string): boolean {
  return (
    typeof url === "string" &&
    url.startsWith("/uploads/") &&
    !url.includes("..") &&
    !url.includes("\\")
  );
}
