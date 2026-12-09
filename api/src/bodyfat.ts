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

// Durnin-Womersley (4 pliegues en mm: bíceps, tríceps, subescapular, suprailíaco) + Siri.
const DW = {
  MALE: [[19, 1.162, 0.063], [29, 1.1631, 0.0632], [39, 1.1422, 0.0544], [49, 1.162, 0.07], [999, 1.1715, 0.0779]],
  FEMALE: [[19, 1.1549, 0.0678], [29, 1.1599, 0.0717], [39, 1.1423, 0.0632], [49, 1.1333, 0.0612], [999, 1.1339, 0.0645]],
} as const;

export function durninBodyFat(sex: "MALE" | "FEMALE", age: number, biceps?: number | null, triceps?: number | null, subscapular?: number | null, suprailiac?: number | null): number | null {
  if (!biceps || !triceps || !subscapular || !suprailiac || !(age > 0)) return null;
  const [, c, m] = DW[sex].find(([max]) => age <= max)!;
  const density = c - m * Math.log10(biceps + triceps + subscapular + suprailiac);
  const bf = 495 / density - 450;
  return Number.isFinite(bf) ? Math.round(bf * 10) / 10 : null;
}

export function ageAt(birth: Date, on: Date): number {
  let a = on.getFullYear() - birth.getFullYear();
  const m = on.getMonth() - birth.getMonth();
  if (m < 0 || (m === 0 && on.getDate() < birth.getDate())) a--;
  return a;
}
