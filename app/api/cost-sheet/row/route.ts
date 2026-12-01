import { NextResponse } from "next/server";
import { requireUser } from "@/lib/auth";
import { errorMessage } from "@/lib/errors";
import { assertProductOwned } from "@/lib/ownership";
import { savePricing } from "@/lib/product-pricing";
import { computeCost, parseCostModel, pricingPayload } from "@/lib/cost-model";
import { buildSheetModel, isSheetCompatible, suggestPrice } from "@/lib/cost-sheet";
import { loadCostConfig } from "@/lib/cost-sheet-server";

const num = (v: unknown) => {
  const x = Number(v);
  return Number.isFinite(x) ? x : 0;
};

/**
 * Lança/atualiza uma linha da planilha de custos. O cálculo é refeito aqui (não confia no que
 * a tela mandou). Sem product_id cria o produto. `sale_price` vazio = usa o preço sugerido.
 */
export async function POST(req: Request) {
  let createdId: string | null = null;
  const { supabase, organizationId } = await requireUser();
  try {
    const b = await req.json();
    const { profiles, params } = await loadCostConfig(supabase, organizationId);
    const profile = profiles.find((p) => p.id === b.profile_id) ?? null;
    if (!profile) throw new Error("Escolha o material.");
    const input = {
      profile,
      grams: Math.max(0, num(b.grams)),
      hours: Math.max(0, num(b.hours)),
      minutes: Math.max(0, num(b.minutes)),
      packaging: Math.max(0, num(b.packaging)),
    };
    if (!(input.grams > 0)) throw new Error("Informe o peso em gramas.");
    const model = buildSheetModel(input, params);
    const calc = computeCost(model, []);
    const suggested = suggestPrice(calc.total, params) ?? 0;
    const sale = num(b.sale_price) > 0 ? num(b.sale_price) : suggested;

    let productId = String(b.product_id ?? "");
    if (productId) {
      await assertProductOwned(supabase, organizationId, productId);
      const { data: pr } = await supabase
        .from("product_pricing")
        .select("cost_model")
        .eq("product_id", productId)
        .maybeSingle();
      if (b.force !== true && pr?.cost_model && !isSheetCompatible(parseCostModel(pr.cost_model)))
        throw new Error(
          "Este produto tem estoque, mão de obra ou custo manual no cadastro. Edite o custo pelo cadastro do produto."
        );
      const { error } = await supabase
        .from("products")
        .update({ sale_price: sale, estimated_cost: calc.total })
        .eq("id", productId)
        .eq("organization_id", organizationId);
      if (error) throw error;
    } else {
      const name = String(b.name ?? "").trim();
      if (!name) throw new Error("Informe o nome do produto.");
      const { data, error } = await supabase
        .from("products")
        .insert({
          organization_id: organizationId,
          name,
          category: "Bonecos",
          sale_price: sale,
          estimated_cost: calc.total,
        })
        .select("id")
        .single();
      if (error) throw error;
      productId = data.id;
      createdId = data.id;
    }

    const payload = {
      ...pricingPayload(model, calc, []),
      suggested_price: suggested,
      net_after_commission: sale,
      profit: sale - calc.total,
    };
    await savePricing(supabase, organizationId, productId, payload);
    return NextResponse.json({
      ok: true,
      id: productId,
      sale_price: sale,
      total_cost: calc.total,
      suggested,
    });
  } catch (e) {
    if (createdId)
      await supabase
        .from("products")
        .delete()
        .eq("id", createdId)
        .eq("organization_id", organizationId);
    return NextResponse.json({ error: errorMessage(e, "Erro ao salvar linha.") }, { status: 400 });
  }
}
