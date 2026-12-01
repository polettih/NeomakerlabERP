import Link from "next/link";
import { requireUser } from "@/lib/auth";
import { CostSheet, type SheetProduct } from "@/components/cost-sheet";
import { parseCostModel } from "@/lib/cost-model";
import { isSheetCompatible } from "@/lib/cost-sheet";
import { loadCostConfig } from "@/lib/cost-sheet-server";

type Rel<T> = T | T[] | null;
type Row = {
  id: string;
  name: string;
  sale_price: number;
  estimated_cost: number;
  product_pricing: Rel<{ cost_model: unknown; total_cost: number }>;
};

export default async function PlanilhaPage() {
  const { supabase, organizationId } = await requireUser();
  const [{ profiles, params }, { data }] = await Promise.all([
    loadCostConfig(supabase, organizationId),
    supabase
      .from("products")
      .select("id,name,sale_price,estimated_cost,product_pricing(cost_model,total_cost)")
      .eq("organization_id", organizationId)
      .eq("active", true)
      .order("name")
      .limit(1000),
  ]);

  const products: SheetProduct[] = ((data ?? []) as unknown as Row[]).map((p) => {
    const pricing = Array.isArray(p.product_pricing) ? p.product_pricing[0] : p.product_pricing;
    const model = parseCostModel(pricing?.cost_model);
    const block = model ? (model.resin.enabled ? model.resin : model.fdm) : null;
    const totalHours = block?.enabled ? block.hours : 0;
    const h = Math.floor(totalHours + 1e-9);
    const sheet = model?.sheet;
    const hasProfile = !!sheet && profiles.some((x) => x.id === sheet.profile_id);
    return {
      id: p.id,
      name: p.name,
      sale_price: Number(p.sale_price) || 0,
      total_cost: Number(pricing?.total_cost ?? p.estimated_cost) || 0,
      profile_id: hasProfile ? sheet!.profile_id : "",
      grams: hasProfile ? sheet!.grams : 0,
      hours: hasProfile ? h : 0,
      minutes: hasProfile ? Math.round((totalHours - h) * 60) : 0,
      packaging: hasProfile ? Number(model?.packaging_cost ?? 0) : 0,
      locked: model ? !isSheetCompatible(model) : false,
    };
  });

  return (
    <div className="content">
      <div className="section-title">
        <div>
          <h1>Planilha de custos</h1>
          <p className="muted">
            Lance material, peso e tempo e veja custo, preço e lucro por produto.
          </p>
        </div>
        <Link className="btn btn-secondary" href="/produtos">
          ← Voltar aos produtos
        </Link>
      </div>
      <CostSheet products={products} profiles={profiles} params={params} />
    </div>
  );
}
