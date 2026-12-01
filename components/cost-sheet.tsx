"use client";
import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { money } from "@/lib/format";
import { errorMessage } from "@/lib/errors";
import { Pagination, usePagination } from "@/components/pagination";
import {
  deprPerHour,
  profitAt,
  sheetCosts,
  suggestPrice,
  type CostProfile,
  type SheetBand,
  type SheetParams,
} from "@/lib/cost-sheet";

export type SheetProduct = {
  id: string;
  name: string;
  sale_price: number;
  total_cost: number;
  profile_id: string;
  grams: number;
  hours: number;
  minutes: number;
  packaging: number;
  /** Produto com estoque/mão de obra/custo manual: o custo só se edita no cadastro. */
  locked: boolean;
  /** Veio da importação da Shopee. */
  shopee: boolean;
};

type Row = {
  key: string;
  id: string | null;
  name: string;
  profile_id: string;
  grams: string;
  hours: string;
  minutes: string;
  packaging: string;
  price: string;
  locked: boolean;
  shopee: boolean;
  /** Usuário escolheu substituir o custo complexo do cadastro pelo da planilha. */
  force: boolean;
  lockedCost: number;
  dirty: boolean;
  state: "idle" | "saving" | "saved" | "error";
  error: string;
};

let seq = 0;
const blankRow = (): Row => ({
  key: `n${++seq}`,
  id: null,
  name: "",
  profile_id: "",
  grams: "",
  hours: "",
  minutes: "",
  packaging: "",
  price: "",
  locked: false,
  shopee: false,
  force: false,
  lockedCost: 0,
  dirty: false,
  state: "idle",
  error: "",
});
const nv = (s: string) => {
  const x = Number(String(s).replace(",", "."));
  return Number.isFinite(x) ? x : 0;
};
const str = (x: number) => (x ? String(x) : "");
const pct = (v: number) => `${(v * 100).toFixed(1).replace(".", ",")}%`;

export function CostSheet({
  products,
  profiles: initialProfiles,
  params: initialParams,
}: {
  products: SheetProduct[];
  profiles: CostProfile[];
  params: SheetParams;
}) {
  const r = useRouter();
  const [profiles, setProfiles] = useState(initialProfiles);
  const [params, setParams] = useState(initialParams);
  const [rows, setRows] = useState<Row[]>(() =>
    products.map((p) => ({
      key: p.id,
      id: p.id,
      name: p.name,
      profile_id: p.profile_id,
      grams: str(p.grams),
      hours: str(p.hours),
      minutes: str(p.minutes),
      packaging: str(p.packaging),
      price: str(p.sale_price),
      locked: p.locked,
      shopee: p.shopee,
      force: false,
      lockedCost: p.total_cost,
      dirty: false,
      state: "idle",
      error: "",
    }))
  );
  const [search, setSearch] = useState("");
  // Produtos existentes que aparecem na planilha: os que já têm custo lançado por ela e os que
  // você selecionar. Os demais ficam no seletor "Selecionar produtos existentes".
  const [included, setIncluded] = useState<Set<string>>(() => new Set(products.map((p) => p.id)));
  const [picking, setPicking] = useState(false);
  const [pickSearch, setPickSearch] = useState("");
  const [onlyNoCost, setOnlyNoCost] = useState(false);
  const [onlyShopee, setOnlyShopee] = useState(false);
  const [chosen, setChosen] = useState<Set<string>>(new Set());
  const [detail, setDetail] = useState(false);
  const [showParams, setShowParams] = useState(false);
  const [draftProfiles, setDraftProfiles] = useState<CostProfile[]>(initialProfiles);
  const [draftParams, setDraftParams] = useState(initialParams);
  const [paramError, setParamError] = useState("");
  const [paramBusy, setParamBusy] = useState(false);

  const profById = useMemo(() => new Map(profiles.map((p) => [p.id, p])), [profiles]);
  const patch = (key: string, p: Partial<Row>) =>
    setRows((rs) =>
      rs.map((x) => (x.key === key ? { ...x, ...p, dirty: p.dirty ?? true, state: "idle" } : x))
    );

  function calc(row: Row) {
    const profile = profById.get(row.profile_id) ?? null;
    const ready = !!profile && nv(row.grams) > 0;
    if (row.locked || !ready) {
      const total = row.locked ? row.lockedCost : 0;
      return { ready: false, total, c: null as ReturnType<typeof sheetCosts> | null };
    }
    const c = sheetCosts(
      {
        profile,
        grams: nv(row.grams),
        hours: nv(row.hours),
        minutes: nv(row.minutes),
        packaging: nv(row.packaging),
      },
      params
    );
    return { ready: true, total: c.total, c };
  }

  async function save(row: Row) {
    if (!row.dirty || row.locked) return;
    const { ready } = calc(row);
    if (!ready || (!row.id && !row.name.trim())) return;
    setRows((rs) => rs.map((x) => (x.key === row.key ? { ...x, state: "saving", error: "" } : x)));
    try {
      const res = await fetch("/api/cost-sheet/row", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          product_id: row.id,
          force: row.force,
          name: row.name,
          profile_id: row.profile_id,
          grams: nv(row.grams),
          hours: nv(row.hours),
          minutes: nv(row.minutes),
          packaging: nv(row.packaging),
          sale_price: nv(row.price) > 0 ? nv(row.price) : null,
        }),
      });
      const j = await res.json();
      if (!res.ok) throw new Error(j.error || "Erro");
      setRows((rs) =>
        rs.map((x) =>
          x.key === row.key
            ? {
                ...x,
                id: j.id,
                price: x.price || String(j.sale_price),
                dirty: false,
                state: "saved",
                error: "",
              }
            : x
        )
      );
      r.refresh();
    } catch (e) {
      setRows((rs) =>
        rs.map((x) =>
          x.key === row.key
            ? { ...x, state: "error", error: errorMessage(e, "Erro ao salvar.") }
            : x
        )
      );
    }
  }

  async function saveParams() {
    setParamError("");
    setParamBusy(true);
    try {
      const res = await fetch("/api/cost-sheet/settings", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ profiles: draftProfiles, params: draftParams }),
      });
      const j = await res.json();
      if (!res.ok) throw new Error(j.error || "Erro");
      setProfiles(j.profiles);
      setParams(j.params);
      setDraftProfiles(j.profiles);
      setDraftParams(j.params);
      setShowParams(false);
      // Os produtos já lançados mantêm o custo gravado; ao editar a linha, ele é recalculado.
    } catch (e) {
      setParamError(errorMessage(e, "Erro ao salvar parâmetros."));
    } finally {
      setParamBusy(false);
    }
  }

  const term = search.trim().toLowerCase();
  const filtered = rows.filter(
    (x) => (!x.id || included.has(x.id)) && (!term || x.name.toLowerCase().includes(term) || !x.id)
  );
  const pickTerm = pickSearch.trim().toLowerCase();
  const pickable = rows.filter(
    (x) =>
      x.id &&
      !included.has(x.id) &&
      (!onlyNoCost || x.lockedCost <= 0) &&
      (!onlyShopee || x.shopee) &&
      (!pickTerm || x.name.toLowerCase().includes(pickTerm))
  );
  const toggleChosen = (id: string) =>
    setChosen((c) => {
      const n = new Set(c);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });
  function addChosen(ids: string[]) {
    setIncluded((inc) => new Set([...inc, ...ids]));
    setChosen(new Set());
    setPicking(false);
    setPickSearch("");
  }
  const pg = usePagination(filtered, 40);

  const input = (
    row: Row,
    field: keyof Row,
    props: React.InputHTMLAttributes<HTMLInputElement> = {}
  ) => (
    <input
      className="input"
      style={{ minWidth: 70 }}
      value={row[field] as string}
      disabled={row.locked}
      onChange={(e) => patch(row.key, { [field]: e.target.value } as Partial<Row>)}
      onBlur={() => save(rows.find((x) => x.key === row.key) ?? row)}
      {...props}
    />
  );

  return (
    <div className="grid" style={{ gap: 16 }}>
      <div className="card">
        <div className="section-title">
          <div>
            <h2>Parâmetros de custo</h2>
            <p className="muted">
              Reserva {params.failure_percent}% · lucro desejado {params.target_profit_percent}% do
              preço · energia {money(params.energy_kwh)}/kWh ·{" "}
              {profiles.map((p) => p.name).join(", ")}
            </p>
          </div>
          <button className="btn btn-secondary" onClick={() => setShowParams((v) => !v)}>
            {showParams ? "Fechar" : "⚙️ Editar parâmetros"}
          </button>
        </div>
        {showParams && (
          <div className="grid" style={{ gap: 14 }}>
            {paramError && <div className="error">{paramError}</div>}
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Material</th>
                    <th>Tipo</th>
                    <th>R$ por kg (ou litro)</th>
                    <th>Consumo (kW)</th>
                    <th>Valor da máquina (R$)</th>
                    <th>Vida útil (h)</th>
                    <th>Desgaste (R$/h)</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {draftProfiles.map((p, i) => {
                    const set = (v: Partial<CostProfile>) =>
                      setDraftProfiles((ds) => ds.map((d, j) => (j === i ? { ...d, ...v } : d)));
                    return (
                      <tr key={p.id || `new${i}`}>
                        <td>
                          <input
                            className="input"
                            value={p.name}
                            onChange={(e) => set({ name: e.target.value })}
                          />
                        </td>
                        <td>
                          <select
                            className="select"
                            value={p.kind}
                            onChange={(e) => set({ kind: e.target.value as CostProfile["kind"] })}
                          >
                            <option value="filament">Filamento (g)</option>
                            <option value="resin">Resina (ml)</option>
                          </select>
                        </td>
                        {(["price_per_kg", "power_kw", "machine_value", "life_hours"] as const).map(
                          (f) => (
                            <td key={f}>
                              <input
                                className="input"
                                type="number"
                                min="0"
                                step="any"
                                value={p[f]}
                                onChange={(e) =>
                                  set({ [f]: Number(e.target.value) } as Partial<CostProfile>)
                                }
                              />
                            </td>
                          )
                        )}
                        <td>{money(deprPerHour(p))}</td>
                        <td>
                          <button
                            className="btn btn-danger btn-sm"
                            onClick={() => setDraftProfiles((ds) => ds.filter((_, j) => j !== i))}
                          >
                            Remover
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
              <button
                className="btn btn-secondary btn-sm"
                style={{ marginTop: 8 }}
                onClick={() =>
                  setDraftProfiles((ds) => [
                    ...ds,
                    {
                      id: "",
                      name: "",
                      kind: "filament",
                      price_per_kg: 0,
                      power_kw: 0.25,
                      machine_value: 3600,
                      life_hours: 5000,
                    },
                  ])
                }
              >
                + Adicionar material
              </button>
            </div>
            <div className="form-grid">
              {(
                [
                  ["energy_kwh", "Tarifa de energia (R$/kWh)"],
                  ["failure_percent", "Reserva para falhas (%)"],
                  ["target_profit_percent", "Lucro desejado (% do preço)"],
                  ["extra_fee", "Taxa extra por item (R$)"],
                ] as const
              ).map(([f, label]) => (
                <div className="field" key={f}>
                  <label>{label}</label>
                  <input
                    className="input"
                    type="number"
                    min="0"
                    step="any"
                    value={draftParams[f]}
                    onChange={(e) =>
                      setDraftParams({ ...draftParams, [f]: Number(e.target.value) })
                    }
                  />
                </div>
              ))}
            </div>
            <div>
              <strong>Taxas do marketplace por faixa de preço</strong>
              <p className="muted">
                Cada faixa vale do valor inicial até o início da próxima. O preço sugerido já
                desconta a taxa da faixa em que ele cai.
              </p>
              <table>
                <thead>
                  <tr>
                    <th>A partir de (R$)</th>
                    <th>Comissão (%)</th>
                    <th>Taxa fixa (R$)</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {draftParams.fee_bands.map((b, i) => {
                    const set = (v: Partial<SheetBand>) =>
                      setDraftParams({
                        ...draftParams,
                        fee_bands: draftParams.fee_bands.map((x, j) =>
                          j === i ? { ...x, ...v } : x
                        ),
                      });
                    return (
                      <tr key={i}>
                        <td>
                          <input
                            className="input"
                            type="number"
                            min="0"
                            step="any"
                            value={b.min}
                            disabled={i === 0}
                            onChange={(e) => set({ min: Number(e.target.value) })}
                          />
                        </td>
                        <td>
                          <input
                            className="input"
                            type="number"
                            min="0"
                            step="any"
                            value={Math.round(b.fee_percent * 10000) / 100}
                            onChange={(e) => set({ fee_percent: Number(e.target.value) / 100 })}
                          />
                        </td>
                        <td>
                          <input
                            className="input"
                            type="number"
                            min="0"
                            step="any"
                            value={b.fixed_fee}
                            onChange={(e) => set({ fixed_fee: Number(e.target.value) })}
                          />
                        </td>
                        <td>
                          {i > 0 && (
                            <button
                              className="btn btn-danger btn-sm"
                              onClick={() =>
                                setDraftParams({
                                  ...draftParams,
                                  fee_bands: draftParams.fee_bands.filter((_, j) => j !== i),
                                })
                              }
                            >
                              Remover
                            </button>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
              <button
                className="btn btn-secondary btn-sm"
                style={{ marginTop: 8 }}
                onClick={() =>
                  setDraftParams({
                    ...draftParams,
                    fee_bands: [
                      ...draftParams.fee_bands,
                      {
                        min: (draftParams.fee_bands.at(-1)?.min ?? 0) + 100,
                        fee_percent: 0.15,
                        fixed_fee: 0,
                      },
                    ],
                  })
                }
              >
                + Adicionar faixa
              </button>
            </div>
            <div>
              <button className="btn btn-primary" onClick={saveParams} disabled={paramBusy}>
                {paramBusy ? "Salvando..." : "Salvar parâmetros"}
              </button>{" "}
              <small className="muted">
                Produtos já lançados guardam o custo calculado; ele é refeito quando você edita a
                linha.
              </small>
            </div>
          </div>
        )}
      </div>

      <div className="card table-wrap">
        <div className="section-title">
          <div>
            <h2>Planilha de custos</h2>
            <p className="muted">
              Preencha material, peso, tempo e embalagem. Salva sozinho ao sair do campo; deixe o
              valor anunciado vazio para usar o preço sugerido.
            </p>
          </div>
          <div className="filters-row">
            <input
              className="input"
              placeholder="Buscar produto"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
            <label className="check-row">
              <input
                type="checkbox"
                checked={detail}
                onChange={(e) => setDetail(e.target.checked)}
              />{" "}
              Detalhar custos
            </label>
            <button className="btn btn-secondary" onClick={() => setPicking((v) => !v)}>
              📋 Selecionar produtos existentes
            </button>
            <button
              className="btn btn-primary"
              onClick={() => setRows((rs) => [blankRow(), ...rs])}
            >
              ➕ Novo produto
            </button>
          </div>
        </div>
        {picking && (
          <div className="material-block" style={{ marginBottom: 14 }}>
            <div className="section-title">
              <strong>
                Escolha os produtos que vão para a planilha ({pickable.length} disponíveis)
              </strong>
              <div className="filters-row">
                <input
                  className="input"
                  placeholder="Buscar produto"
                  value={pickSearch}
                  onChange={(e) => setPickSearch(e.target.value)}
                />
                <label className="check-row">
                  <input
                    type="checkbox"
                    checked={onlyNoCost}
                    onChange={(e) => setOnlyNoCost(e.target.checked)}
                  />{" "}
                  Só sem custo lançado
                </label>
                <label className="check-row">
                  <input
                    type="checkbox"
                    checked={onlyShopee}
                    onChange={(e) => setOnlyShopee(e.target.checked)}
                  />{" "}
                  Só importados da Shopee
                </label>
              </div>
            </div>
            <div style={{ maxHeight: 280, overflowY: "auto", display: "grid", gap: 4 }}>
              {pickable.map((x) => (
                <label key={x.key} className="check-row">
                  <input
                    type="checkbox"
                    checked={chosen.has(x.id as string)}
                    onChange={() => toggleChosen(x.id as string)}
                  />{" "}
                  {x.name}
                  {x.shopee && <small className="muted"> 🛍️ Shopee</small>}
                  {x.lockedCost > 0 && (
                    <small className="muted"> — custo atual {money(x.lockedCost)}</small>
                  )}
                </label>
              ))}
              {!pickable.length && <p className="muted">Nenhum produto encontrado neste filtro.</p>}
            </div>
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginTop: 10 }}>
              <button
                className="btn btn-primary btn-sm"
                disabled={!chosen.size}
                onClick={() => addChosen([...chosen])}
              >
                Adicionar {chosen.size || ""} selecionado(s)
              </button>
              <button
                className="btn btn-secondary btn-sm"
                disabled={!pickable.length}
                onClick={() => addChosen(pickable.map((x) => x.id as string))}
              >
                Adicionar todos da lista ({pickable.length})
              </button>
              <button className="btn btn-secondary btn-sm" onClick={() => setPicking(false)}>
                Fechar
              </button>
            </div>
          </div>
        )}
        <table>
          <thead>
            <tr>
              <th>Produto</th>
              <th>Material</th>
              <th>Peso (g)</th>
              <th>Horas</th>
              <th>Min</th>
              <th>Embalagem (R$)</th>
              {detail && (
                <>
                  <th>Material (R$)</th>
                  <th>Energia (R$)</th>
                  <th>Desgaste (R$)</th>
                  <th>Reserva (R$)</th>
                </>
              )}
              <th>Custo total</th>
              <th>Preço sugerido</th>
              <th>Lucro sugerido</th>
              <th>Valor anunciado</th>
              <th>Lucro anunciado</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {pg.pageItems.map((row) => {
              const { ready, total, c } = calc(row);
              const sug = ready ? suggestPrice(total, params) : null;
              const sugProfit = sug ? profitAt(sug, total, params) : null;
              const adv = nv(row.price);
              const advProfit = adv > 0 && total > 0 ? profitAt(adv, total, params) : null;
              return (
                <tr key={row.key}>
                  <td style={{ minWidth: 200 }}>
                    {row.id ? (
                      row.name
                    ) : (
                      <input
                        className="input"
                        placeholder="Nome do novo produto"
                        value={row.name}
                        onChange={(e) => patch(row.key, { name: e.target.value })}
                        onBlur={() => save(rows.find((x) => x.key === row.key) ?? row)}
                      />
                    )}
                    {row.locked && (
                      <div className="muted">
                        custo definido no cadastro{" "}
                        <button
                          className="btn btn-secondary btn-sm"
                          onClick={() => {
                            if (
                              !confirm(
                                "Refazer o custo deste produto pela planilha? O estoque, a mão de obra e o custo manual definidos no cadastro serão substituídos."
                              )
                            )
                              return;
                            setRows((rs) =>
                              rs.map((x) =>
                                x.key === row.key
                                  ? { ...x, locked: false, force: true, dirty: false }
                                  : x
                              )
                            );
                          }}
                        >
                          Refazer pela planilha
                        </button>
                      </div>
                    )}
                  </td>
                  <td>
                    <select
                      className="select"
                      value={row.profile_id}
                      disabled={row.locked}
                      onChange={(e) => {
                        patch(row.key, { profile_id: e.target.value });
                        const next = { ...row, profile_id: e.target.value, dirty: true };
                        setTimeout(() => save(next), 0);
                      }}
                    >
                      <option value="">Escolher…</option>
                      {profiles.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.name}
                        </option>
                      ))}
                    </select>
                  </td>
                  <td>{input(row, "grams", { type: "number", min: "0", step: "any" })}</td>
                  <td>{input(row, "hours", { type: "number", min: "0", step: "1" })}</td>
                  <td>{input(row, "minutes", { type: "number", min: "0", step: "1" })}</td>
                  <td>{input(row, "packaging", { type: "number", min: "0", step: "0.01" })}</td>
                  {detail && (
                    <>
                      <td>{c ? money(c.material) : "—"}</td>
                      <td>{c ? money(c.energy) : "—"}</td>
                      <td>{c ? money(c.depreciation) : "—"}</td>
                      <td>{c ? money(c.reserve) : "—"}</td>
                    </>
                  )}
                  <td>
                    <strong>{total > 0 ? money(total) : "—"}</strong>
                  </td>
                  <td>{sug ? money(sug) : "—"}</td>
                  <td>{sugProfit ? `${money(sugProfit.profit)} (${pct(sugProfit.pct)})` : "—"}</td>
                  <td>
                    {input(row, "price", {
                      type: "number",
                      min: "0",
                      step: "0.01",
                      placeholder: sug ? sug.toFixed(2) : "0,00",
                      disabled: row.locked,
                    })}
                  </td>
                  <td className={advProfit && advProfit.profit < 0 ? "error" : ""}>
                    {advProfit ? `${money(advProfit.profit)} (${pct(advProfit.pct)})` : "—"}
                  </td>
                  <td>
                    {row.state === "saving" && <span className="muted">Salvando…</span>}
                    {row.state === "saved" && <span style={{ color: "#86efac" }}>✓</span>}
                    {row.state === "error" && (
                      <span className="error" title={row.error}>
                        ⚠ {row.error}
                      </span>
                    )}
                    {row.state === "idle" && row.dirty && !ready && (
                      <span className="muted">falta material/peso</span>
                    )}
                    {row.id && (
                      <button
                        className="btn btn-secondary btn-sm"
                        title="Tirar da planilha (o produto não é apagado)"
                        onClick={() =>
                          setIncluded((inc) => {
                            const n = new Set(inc);
                            n.delete(row.id as string);
                            return n;
                          })
                        }
                      >
                        ✕
                      </button>
                    )}
                  </td>
                </tr>
              );
            })}
            {!pg.pageItems.length && (
              <tr>
                <td colSpan={detail ? 15 : 11} className="muted">
                  Nenhum produto na planilha. Use “📋 Selecionar produtos existentes” ou “➕ Novo
                  produto”.
                </td>
              </tr>
            )}
          </tbody>
        </table>
        <Pagination
          page={pg.page}
          pages={pg.pages}
          total={pg.total}
          pageSize={pg.pageSize}
          onPage={pg.setPage}
        />
      </div>
    </div>
  );
}
