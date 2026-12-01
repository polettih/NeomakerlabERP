import type { SupabaseClient } from "@supabase/supabase-js";
import {
  DEFAULT_BANDS,
  DEFAULT_PROFILES,
  sanitizeBands,
  type CostProfile,
  type SheetParams,
} from "@/lib/cost-sheet";

const num = (v: unknown, d = 0) => {
  const x = Number(v);
  return Number.isFinite(x) ? x : d;
};

/** Perfis e parâmetros da organização; cria os valores iniciais (da planilha) na 1ª vez. */
export async function loadCostConfig(supabase: SupabaseClient, organizationId: string) {
  const { count } = await supabase
    .from("cost_profiles")
    .select("id", { count: "exact", head: true })
    .eq("organization_id", organizationId);
  if (!count) {
    // Se duas abas abrirem juntas, o índice único por nome barra a duplicata (erro ignorado).
    await supabase
      .from("cost_profiles")
      .insert(
        DEFAULT_PROFILES.map((p, i) => ({ ...p, organization_id: organizationId, sort_order: i }))
      );
  }
  await supabase
    .from("cost_settings")
    .upsert(
      { organization_id: organizationId },
      { onConflict: "organization_id", ignoreDuplicates: true }
    );
  const [{ data: profiles }, { data: s }, { data: org }] = await Promise.all([
    supabase
      .from("cost_profiles")
      .select("id,name,kind,price_per_kg,power_kw,machine_value,life_hours,sort_order")
      .eq("organization_id", organizationId)
      .order("sort_order")
      .order("name"),
    supabase.from("cost_settings").select("*").eq("organization_id", organizationId).maybeSingle(),
    supabase
      .from("organization_settings")
      .select("energy_cost_kwh")
      .eq("organization_id", organizationId)
      .maybeSingle(),
  ]);
  const params: SheetParams = {
    failure_percent: num(s?.failure_percent, 20),
    target_profit_percent: num(s?.target_profit_percent, 30),
    extra_fee: num(s?.extra_fee, 0.49),
    fee_bands: s?.fee_bands ? sanitizeBands(s.fee_bands) : DEFAULT_BANDS,
    energy_kwh: num(org?.energy_cost_kwh, 1.12),
  };
  return {
    profiles: ((profiles ?? []) as CostProfile[]).map((p) => ({
      ...p,
      price_per_kg: num(p.price_per_kg),
      power_kw: num(p.power_kw),
      machine_value: num(p.machine_value),
      life_hours: num(p.life_hours, 1),
    })),
    params,
  };
}
