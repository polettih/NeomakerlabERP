import { NextResponse } from "next/server";
import { requireUser } from "@/lib/auth";
import { errorMessage } from "@/lib/errors";
import { sanitizeBands } from "@/lib/cost-sheet";
import { loadCostConfig } from "@/lib/cost-sheet-server";

const num = (v: unknown) => {
  const x = Number(v);
  return Number.isFinite(x) ? x : 0;
};

export async function GET() {
  try {
    const { supabase, organizationId } = await requireUser();
    return NextResponse.json(await loadCostConfig(supabase, organizationId));
  } catch (e) {
    return NextResponse.json({ error: errorMessage(e, "Erro.") }, { status: 400 });
  }
}

/** Salva perfis de material e parâmetros gerais. Perfis que não vierem na lista são removidos. */
export async function PUT(req: Request) {
  try {
    const b = await req.json();
    const { supabase, organizationId } = await requireUser();

    const failure = num(b.params?.failure_percent);
    const profit = num(b.params?.target_profit_percent);
    if (failure < 0 || failure >= 100)
      throw new Error("Reserva para falhas deve ficar entre 0 e 99%.");
    if (profit < 0 || profit >= 100) throw new Error("Lucro desejado deve ficar entre 0 e 99%.");
    const bands = sanitizeBands(b.params?.fee_bands);
    for (const band of bands)
      if (band.fee_percent + profit / 100 >= 1)
        throw new Error("Taxa da faixa + lucro desejado não podem passar de 100%.");

    const profiles = (Array.isArray(b.profiles) ? b.profiles : []).map(
      (p: Record<string, unknown>, i: number) => {
        const name = String(p.name ?? "")
          .trim()
          .slice(0, 60);
        if (!name) throw new Error("Todo material precisa de um nome.");
        if (num(p.life_hours) <= 0)
          throw new Error(`${name}: a vida útil deve ser maior que zero.`);
        return {
          ...(String(p.id ?? "").length === 36 ? { id: p.id } : {}),
          organization_id: organizationId,
          name,
          kind: p.kind === "resin" ? "resin" : "filament",
          price_per_kg: Math.max(0, num(p.price_per_kg)),
          power_kw: Math.max(0, num(p.power_kw)),
          machine_value: Math.max(0, num(p.machine_value)),
          life_hours: num(p.life_hours),
          sort_order: i,
        };
      }
    );
    if (!profiles.length) throw new Error("Mantenha pelo menos um material.");
    const names = new Set<string>();
    for (const p of profiles) {
      const k = p.name.toLowerCase();
      if (names.has(k)) throw new Error(`Material repetido: ${p.name}.`);
      names.add(k);
    }

    const { data: existing } = await supabase
      .from("cost_profiles")
      .select("id")
      .eq("organization_id", organizationId);
    const keep = new Set(profiles.map((p: { id?: string }) => p.id).filter(Boolean));
    const drop = (existing ?? []).map((r) => r.id).filter((id) => !keep.has(id));
    if (drop.length) {
      const { error } = await supabase
        .from("cost_profiles")
        .delete()
        .eq("organization_id", organizationId)
        .in("id", drop);
      if (error) throw error;
    }
    const withId = profiles.filter((p: { id?: string }) => p.id);
    const without = profiles.filter((p: { id?: string }) => !p.id);
    if (withId.length) {
      const { error } = await supabase.from("cost_profiles").upsert(withId, { onConflict: "id" });
      if (error) throw error;
    }
    if (without.length) {
      const { error } = await supabase.from("cost_profiles").insert(without);
      if (error) throw error;
    }

    const { error: se } = await supabase.from("cost_settings").upsert(
      {
        organization_id: organizationId,
        failure_percent: failure,
        target_profit_percent: profit,
        extra_fee: Math.max(0, num(b.params?.extra_fee)),
        fee_bands: bands,
        updated_at: new Date().toISOString(),
      },
      { onConflict: "organization_id" }
    );
    if (se) throw se;

    if (b.params?.energy_kwh !== undefined) {
      const { error } = await supabase
        .from("organization_settings")
        .upsert(
          {
            organization_id: organizationId,
            energy_cost_kwh: Math.max(0, num(b.params.energy_kwh)),
          },
          { onConflict: "organization_id" }
        );
      if (error) throw error;
    }
    return NextResponse.json(await loadCostConfig(supabase, organizationId));
  } catch (e) {
    const msg = errorMessage(e, "Erro ao salvar parâmetros.");
    return NextResponse.json(
      { error: /duplicate key|23505/.test(msg) ? "Material repetido." : msg },
      { status: 400 }
    );
  }
}
