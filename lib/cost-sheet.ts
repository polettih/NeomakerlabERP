/**
 * Planilha de custos: a mesma conta da planilha "Calculadora de Custo de Impressão 3D".
 *
 *   material   = gramas × preço/kg ÷ 1000
 *   energia    = horas × kW × tarifa
 *   desgaste   = horas × valor da máquina ÷ vida útil
 *   reserva    = % de falhas × (material + energia + desgaste + embalagem)
 *   custo      = material + energia + desgaste + embalagem + reserva
 *   preço      = (custo + taxa fixa da faixa + taxa por item) ÷ (1 − % da faixa − lucro desejado)
 *                arredondado para cima em centavos; a faixa é a do preço final
 *   lucro      = preço − preço × % da faixa − taxa fixa − taxa por item − custo
 */
import { defaultModel, uid, type CostModel } from "@/lib/cost-model";

export type CostProfile = {
  id: string;
  name: string;
  kind: "filament" | "resin";
  /** R$ por kg (filamento) ou por litro (resina). */
  price_per_kg: number;
  power_kw: number;
  machine_value: number;
  life_hours: number;
  sort_order?: number;
};
/** Faixa de taxa: vale de `min` até o `min` da faixa seguinte. */
export type SheetBand = { min: number; fee_percent: number; fixed_fee: number };
export type SheetParams = {
  failure_percent: number;
  target_profit_percent: number;
  extra_fee: number;
  fee_bands: SheetBand[];
  energy_kwh: number;
};

export const DEFAULT_BANDS: SheetBand[] = [
  { min: 0, fee_percent: 0.21, fixed_fee: 4.5 },
  { min: 80, fee_percent: 0.15, fixed_fee: 16 },
  { min: 100, fee_percent: 0.15, fixed_fee: 20 },
  { min: 200, fee_percent: 0.15, fixed_fee: 26 },
];
export const DEFAULT_PROFILES: Omit<CostProfile, "id">[] = [
  {
    name: "PLA",
    kind: "filament",
    price_per_kg: 75,
    power_kw: 0.25,
    machine_value: 3600,
    life_hours: 5000,
  },
  {
    name: "PETG",
    kind: "filament",
    price_per_kg: 70,
    power_kw: 0.25,
    machine_value: 3600,
    life_hours: 5000,
  },
  {
    name: "ABS",
    kind: "filament",
    price_per_kg: 0,
    power_kw: 0.25,
    machine_value: 3600,
    life_hours: 5000,
  },
  {
    name: "TPU",
    kind: "filament",
    price_per_kg: 0,
    power_kw: 0.25,
    machine_value: 3600,
    life_hours: 5000,
  },
  {
    name: "Resina",
    kind: "resin",
    price_per_kg: 120,
    power_kw: 0.17,
    machine_value: 2500,
    life_hours: 3000,
  },
];

const num = (v: unknown) => {
  const x = Number(v);
  return Number.isFinite(x) ? x : 0;
};

export function sanitizeBands(input: unknown): SheetBand[] {
  if (!Array.isArray(input)) return DEFAULT_BANDS;
  const out = input
    .map((b) => b as Record<string, unknown>)
    .filter((b) => b && Number.isFinite(Number(b.min)) && Number(b.min) >= 0)
    .map((b) => ({
      min: Number(b.min),
      fee_percent: Math.max(0, Math.min(0.95, num(b.fee_percent))),
      fixed_fee: Math.max(0, num(b.fixed_fee)),
    }))
    .sort((a, b) => a.min - b.min);
  if (!out.length) return DEFAULT_BANDS;
  out[0] = { ...out[0], min: 0 };
  return out;
}

export const deprPerHour = (p: Pick<CostProfile, "machine_value" | "life_hours">) =>
  num(p.life_hours) > 0 ? num(p.machine_value) / num(p.life_hours) : 0;

export type SheetInput = {
  profile: CostProfile | null;
  grams: number;
  hours: number;
  minutes: number;
  packaging: number;
};
export type SheetCosts = {
  material: number;
  energy: number;
  depreciation: number;
  reserve: number;
  total: number;
  totalHours: number;
};

export function sheetCosts(i: SheetInput, p: SheetParams): SheetCosts {
  const totalHours = num(i.hours) + num(i.minutes) / 60;
  const pr = i.profile;
  const material = pr ? (num(i.grams) * num(pr.price_per_kg)) / 1000 : 0;
  const energy = pr ? totalHours * num(pr.power_kw) * num(p.energy_kwh) : 0;
  const depreciation = pr ? totalHours * deprPerHour(pr) : 0;
  const reserve =
    (num(p.failure_percent) / 100) * (material + energy + depreciation + num(i.packaging));
  return {
    material,
    energy,
    depreciation,
    reserve,
    total: material + energy + depreciation + num(i.packaging) + reserve,
    totalHours,
  };
}

function bandFor(bands: SheetBand[], price: number): SheetBand {
  let cur = bands[0];
  for (const b of bands) if (price >= b.min) cur = b;
  return cur;
}

/** Preço que deixa o lucro desejado (% do preço) depois das taxas da faixa. */
export function suggestPrice(cost: number, p: SheetParams): number | null {
  if (!(cost > 0)) return null;
  const bands = sanitizeBands(p.fee_bands);
  const profit = num(p.target_profit_percent) / 100;
  let last: number | null = null;
  for (let i = 0; i < bands.length; i++) {
    const b = bands[i];
    const d = 1 - b.fee_percent - profit;
    if (d <= 0) continue;
    const price = (cost + b.fixed_fee + num(p.extra_fee)) / d;
    last = price;
    const upper = i + 1 < bands.length ? bands[i + 1].min : Infinity;
    if (price >= b.min && price < upper) return Math.ceil(price * 100 - 1e-9) / 100;
  }
  return last === null ? null : Math.ceil(last * 100 - 1e-9) / 100;
}

/** Lucro e margem vendendo por `price`, depois das taxas da faixa desse preço. */
export function profitAt(price: number, cost: number, p: SheetParams) {
  if (!(price > 0)) return { profit: 0, pct: 0 };
  const b = bandFor(sanitizeBands(p.fee_bands), price);
  const profit = price - price * b.fee_percent - b.fixed_fee - num(p.extra_fee) - cost;
  return { profit, pct: profit / price };
}

/** Linha da planilha que o produto consegue reabrir (sem estoque, mão de obra ou custo manual). */
export function isSheetCompatible(m: CostModel | null): boolean {
  if (!m) return true;
  return (
    m.stock.length === 0 &&
    m.manual.length <= 1 &&
    m.total_override === null &&
    num(m.painting_hours) === 0 &&
    num(m.finishing_hours) === 0 &&
    num(m.painting_materials) === 0 &&
    num(m.other_cost) === 0
  );
}

/** Linha → modelo de custo (o que é gravado no produto). */
export function buildSheetModel(i: SheetInput, p: SheetParams): CostModel {
  const m = defaultModel({ laborRate: 0, energyKwh: p.energy_kwh });
  const pr = i.profile;
  const hours = num(i.hours) + num(i.minutes) / 60;
  m.loss_percent = num(p.failure_percent);
  m.loss_scope = "all";
  m.packaging_cost = num(i.packaging);
  m.energy_kwh_cost = num(p.energy_kwh);
  if (pr) {
    m.manual = [
      {
        key: uid(),
        label: pr.name,
        amount: num(i.grams),
        unit: pr.kind === "resin" ? "ml" : "g",
        price: num(pr.price_per_kg),
      },
    ];
    const block = {
      enabled: hours > 0,
      hours,
      machine_id: "",
      power_kw: num(pr.power_kw),
      depr_hour: deprPerHour(pr),
    };
    if (pr.kind === "resin") m.resin = block;
    else m.fdm = block;
    m.sheet = { profile_id: pr.id, grams: num(i.grams), minutes: num(i.minutes) };
  }
  return m;
}
