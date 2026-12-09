// Fórmula Navy US (medidas en cm). Hombre: cuello+cintura. Mujer: cuello+cintura+cadera.
export function navyBodyFat(
  sex: "MALE" | "FEMALE",
  heightCm: number,
  neckCm?: number | null,
  waistCm?: number | null,
  hipCm?: number | null,
): number | null {
  if (!neckCm || !waistCm) return null;
  let bf: number;
  if (sex === "MALE") {
    if (waistCm <= neckCm) return null;
    bf = 495 / (1.0324 - 0.19077 * Math.log10(waistCm - neckCm) + 0.15456 * Math.log10(heightCm)) - 450;
  } else {
    if (!hipCm || waistCm + hipCm <= neckCm) return null;
    bf = 495 / (1.29579 - 0.35004 * Math.log10(waistCm + hipCm - neckCm) + 0.221 * Math.log10(heightCm)) - 450;
  }
  return Number.isFinite(bf) ? Math.round(bf * 10) / 10 : null;
}
