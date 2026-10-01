import { useEffect, useState } from "react";

// Análise de lucro do anúncio, mostrada JUNTO do formulário (não só na revisão): o número que
// interessa depende de três campos que estão aqui — tipo do anúncio, custo do produto e preço de
// venda —, e vê-lo só depois de avançar obrigava a voltar para ajustar o preço.
//
// A tarifa vem do ML (GET /api/anuncios/tarifa), não de um percentual no código: ela varia por
// categoria, muda com o tempo e tem uma parcela fixa por unidade que uma conta de porcentagem
// simples ignora — o que inflava a margem exibida justamente nos itens mais baratos.

export type ItemAnalise = {
  id: number;
  rotulo: string;
  preco: number;
  custo: number | null;
};

type Props = {
  itens: ItemAnalise[];
  tipoAnuncio: "classico" | "premium";
  idCategoria?: number;
};

function fmt(n: number) {
  return "R$ " + n.toFixed(2).replace(".", ",");
}

const ESPERA_DIGITACAO = 600;

const AnaliseFinanceira = ({ itens, tipoAnuncio, idCategoria }: Props) => {
  // Preços distintos: a tarifa depende do preço, não do produto. Uma família com cinco variações
  // do mesmo preço custa uma consulta, não cinco.
  const precos = [...new Set(itens.map((i) => i.preco).filter((p) => p > 0))].sort((a, b) => a - b);
  const chave = `${tipoAnuncio}|${idCategoria ?? ""}|${precos.join(",")}`;

  const [tarifas, setTarifas] = useState<Record<number, number>>({});
  const [carregando, setCarregando] = useState(false);
  const [erro, setErro] = useState<string | null>(null);

  useEffect(() => {
    // Sem preço não há o que consultar; a tela já mostra o convite a preenchê-lo, e as tarifas
    // antigas ficam onde estão sem aparecer.
    if (precos.length === 0) return;

    let cancelado = false;
    // Espera a digitação parar: sem isso cada tecla no campo de preço vira uma consulta ao ML.
    const timer = setTimeout(async () => {
      setCarregando(true);
      setErro(null);
      try {
        const respostas = await Promise.all(
          precos.map(async (preco) => {
            const params = new URLSearchParams({ preco: String(preco), tipo: tipoAnuncio });
            if (idCategoria) params.set("categoria", String(idCategoria));
            const res = await fetch(`/api/anuncios/tarifa?${params}`, { credentials: "include" });
            const data = await res.json();
            if (!res.ok) throw new Error(data.error || "Não foi possível consultar a tarifa.");
            return [preco, data.tarifa as number] as const;
          }),
        );
        if (cancelado) return;
        setTarifas(Object.fromEntries(respostas));
      } catch (err) {
        if (cancelado) return;
        setTarifas({});
        setErro(err instanceof Error ? err.message : "Não foi possível consultar a tarifa.");
      } finally {
        if (!cancelado) setCarregando(false);
      }
    }, ESPERA_DIGITACAO);

    return () => {
      cancelado = true;
      clearTimeout(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chave]);

  if (precos.length === 0) {
    return (
      <div className="rounded-2xl border border-border bg-card px-5 py-4 text-sm text-muted-foreground mb-5">
        Informe o preço de venda para ver o lucro estimado.
      </div>
    );
  }

  if (erro) {
    return (
      <div className="rounded-2xl border border-border bg-muted px-5 py-4 text-sm mb-5">
        <p className="font-bold mb-1">Análise financeira indisponível</p>
        <p className="text-muted-foreground">
          {erro} A tarifa vem do Mercado Livre, e sem ela a margem seria um chute. Isso não impede publicar o anúncio.
        </p>
      </div>
    );
  }

  if (carregando || Object.keys(tarifas).length === 0) {
    return (
      <div className="rounded-2xl border border-border bg-card px-5 py-4 text-sm text-muted-foreground mb-5">
        Consultando a tarifa do Mercado Livre...
      </div>
    );
  }

  // Sem tarifa consultada não há margem para mostrar. Cair de volta num percentual chutado daria um
  // número com cara de exato que ninguém saberia estar errado — o mesmo vale para o custo ausente.
  const linhas = itens
    .filter((i) => i.preco > 0)
    .map((i) => {
      const tarifa = tarifas[i.preco];
      const margem = i.custo != null && tarifa != null ? i.preco - i.custo - tarifa : null;
      return {
        ...i,
        tarifa: tarifa ?? null,
        margem,
        margemPct: margem != null && i.preco > 0 ? (margem / i.preco) * 100 : null,
      };
    });

  const unico = linhas.length === 1 ? linhas[0] : null;

  return (
    <div className="bg-card rounded-2xl border border-border shadow-sm overflow-hidden mb-5">
      <div className="px-5 py-4 border-b border-border">
        <div className="text-sm font-bold text-foreground">Análise Financeira Estimada</div>
        <div className="text-xs text-muted-foreground mt-0.5">
          Por unidade vendida, no anúncio {tipoAnuncio === "premium" ? "Premium" : "Clássico"}, com a tarifa consultada no Mercado Livre
        </div>
      </div>

      {unico ? (
        <div className="p-5 grid grid-cols-2 sm:grid-cols-4 gap-3">
          <div className="bg-muted rounded-xl p-4 border border-border">
            <div className="text-xs text-muted-foreground font-semibold uppercase tracking-wider mb-1">Preço Venda</div>
            <div className="text-lg font-black text-foreground">{fmt(unico.preco)}</div>
          </div>
          <div className="bg-muted rounded-xl p-4 border border-border">
            <div className="text-xs text-muted-foreground font-semibold uppercase tracking-wider mb-1">Custo Produto</div>
            <div className="text-lg font-bold text-muted-foreground">
              {unico.custo != null ? fmt(unico.custo) : "não informado"}
            </div>
          </div>
          <div className="bg-muted rounded-xl p-4 border border-border">
            <div className="text-xs text-muted-foreground font-semibold uppercase tracking-wider mb-1">Tarifa ML</div>
            <div className="text-lg font-bold text-muted-foreground">
              {fmt(unico.tarifa ?? 0)} ({(((unico.tarifa ?? 0) / unico.preco) * 100).toFixed(1)}%)
            </div>
          </div>
          <div className="bg-primary/10 rounded-xl p-4 border border-primary/20">
            <div className="text-xs text-primary font-semibold uppercase tracking-wider mb-1">Margem Líquida</div>
            {unico.margem != null && unico.margemPct != null ? (
              <div className={`text-lg font-black ${unico.margem > 0 ? "text-primary" : "text-destructive"}`}>
                {fmt(unico.margem)} ({unico.margemPct.toFixed(1)}%)
              </div>
            ) : (
              <div className="text-sm font-semibold text-muted-foreground">informe o custo unitário</div>
            )}
          </div>
        </div>
      ) : (
        <div className="p-5 flex flex-col gap-2">
          {linhas.map((l) => (
            <div key={l.id} className="flex flex-col sm:flex-row sm:items-center gap-2 rounded-xl border border-border p-3">
              <p className="flex-1 min-w-0 text-sm font-medium text-foreground truncate">{l.rotulo}</p>
              <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
                <span>Preço {fmt(l.preco)}</span>
                <span>Custo {l.custo != null ? fmt(l.custo) : "—"}</span>
                <span>Tarifa {fmt(l.tarifa ?? 0)}</span>
                {l.margem != null && l.margemPct != null ? (
                  <span className={`font-bold ${l.margem > 0 ? "text-primary" : "text-destructive"}`}>
                    Margem {fmt(l.margem)} ({l.margemPct.toFixed(1)}%)
                  </span>
                ) : (
                  <span className="font-semibold">Margem — informe o custo unitário</span>
                )}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};

export default AnaliseFinanceira;
