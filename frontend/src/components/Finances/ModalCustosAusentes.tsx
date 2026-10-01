import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import toast from "react-hot-toast";
import { ArrowSquareOut, CheckSquare, MagnifyingGlass, Square, X } from "@phosphor-icons/react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import type { ItemCustoAusenteModel } from "@/model/financeiroModel";

// Modal de custos ausentes, em duas etapas: escolher as vendas e depois a regra que dá custo a
// elas. Substituiu a lista com um "Ignorar" por linha — dispensar o aviso não corrigia número
// nenhum, só escondia o problema, e o lucro seguia calculado como se a peça fosse de graça.
//
// As duas regras assumem a falta de cadastro em vez de fingir que ela não existe:
//   zero  — o custo é mesmo zero (brinde, amostra) e o lucro é o faturamento inteiro;
//   lucro — custo = valor / (1 + percentual/100) − tarifa do ML, ou seja, do preço tiram-se o
//           lucro desejado e a tarifa cobrada, e o que sobra é o que a peça teria custado.
//
// Quem calcula para valer é o backend; o que esta tela mostra é a mesma conta, com as tarifas
// consultadas no mesmo endpoint, para o número previsto ser o número aplicado.
//
// A lista é por PRODUTO ANUNCIADO, não por pedido: o mesmo anúncio volta em dezenas de vendas, e
// uma lista de pedidos obrigaria a marcar um por um o que é sempre a mesma decisão. Selecionar um
// produto aplica a regra a todas as vendas dele que estão sem custo — que é como a decisão é
// tomada na cabeça de quem usa ("esta peça custou tanto"), não venda a venda.

type Props = {
  aberto: boolean;
  onOpenChange: (aberto: boolean) => void;
  itens: ItemCustoAusenteModel[];
  onAplicado: () => void | Promise<void>;
};

type Etapa = "selecao" | "regra";
type TipoRegra = "zero" | "lucro";

const formatarPreco = (valor: number) =>
  valor.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });

const chaveTarifa = (preco: number, tipo: "classico" | "premium", idCategoria: number | null) =>
  `${preco}|${tipo}|${idCategoria ?? ""}`;

// Um produto anunciado e todas as vendas dele que estão sem custo.
type GrupoProduto = {
  id_anuncio_item: number;
  id_anuncio: number;
  rotulo: string;
  nome_produto: string | null;
  codigo_anuncio_item: string;
  cod_vendas: string[];
  vendas: ItemCustoAusenteModel[];
  unidades: number;
  precoMinimo: number;
  precoMaximo: number;
};

const agrupar = (itens: ItemCustoAusenteModel[]): GrupoProduto[] => {
  const grupos = new Map<number, GrupoProduto>();

  for (const item of itens) {
    const grupo = grupos.get(item.id_anuncio_item);
    if (grupo) {
      grupo.vendas.push(item);
      grupo.cod_vendas.push(item.cod_venda);
      grupo.unidades += item.quantidade_venda_item;
      grupo.precoMinimo = Math.min(grupo.precoMinimo, item.valor_venda_item);
      grupo.precoMaximo = Math.max(grupo.precoMaximo, item.valor_venda_item);
      continue;
    }
    grupos.set(item.id_anuncio_item, {
      id_anuncio_item: item.id_anuncio_item,
      id_anuncio: item.id_anuncio,
      // Sem produto vinculado o nome não existe, mas o título do anúncio sim — é ele que diz o
      // que foi vendido.
      rotulo: item.nome_produto ?? item.titulo_anuncio,
      nome_produto: item.nome_produto,
      codigo_anuncio_item: item.codigo_anuncio_item,
      cod_vendas: [item.cod_venda],
      vendas: [item],
      unidades: item.quantidade_venda_item,
      precoMinimo: item.valor_venda_item,
      precoMaximo: item.valor_venda_item,
    });
  }

  return [...grupos.values()].sort((a, b) => b.vendas.length - a.vendas.length);
};

const ModalCustosAusentes = ({ aberto, onOpenChange, itens, onAplicado }: Props) => {
  const [etapa, setEtapa] = useState<Etapa>("selecao");
  const [busca, setBusca] = useState("");
  const [selecionados, setSelecionados] = useState<Set<number>>(new Set());
  const [tipoRegra, setTipoRegra] = useState<TipoRegra>("lucro");
  const [percentual, setPercentual] = useState("30");
  const [tarifas, setTarifas] = useState<Record<string, number>>({});
  const [aplicando, setAplicando] = useState(false);

  // Cada abertura começa do zero: seleção herdada de uma visita anterior aplicaria regra em venda
  // que o usuário não está vendo. O reset roda ao fechar, não ao abrir, para o estado já chegar
  // limpo na próxima abertura (e não piscar a lista antiga por um render).
  useEffect(() => {
    if (aberto) return;
    setEtapa("selecao");
    setBusca("");
    setSelecionados(new Set());
  }, [aberto]);

  const grupos = useMemo(() => agrupar(itens), [itens]);

  const filtrados = useMemo(() => {
    const termo = busca.trim().toLowerCase();
    if (!termo) return grupos;
    return grupos.filter((grupo) =>
      [grupo.rotulo, grupo.codigo_anuncio_item, ...grupo.cod_vendas].some((campo) =>
        campo.toLowerCase().includes(termo),
      ),
    );
  }, [grupos, busca]);

  const gruposSelecionados = useMemo(
    () => grupos.filter((grupo) => selecionados.has(grupo.id_anuncio_item)),
    [grupos, selecionados],
  );

  // A regra é escolhida por produto, mas aplicada venda a venda: o custo depende do preço de cada
  // venda, que pode ter mudado entre um pedido e outro.
  const itensSelecionados = useMemo(
    () => gruposSelecionados.flatMap((grupo) => grupo.vendas),
    [gruposSelecionados],
  );

  // "Selecionar todos" age sobre o que a busca está mostrando, não sobre a lista inteira: marcar
  // em silêncio o que está fora do filtro é o caminho mais curto para aplicar regra sem querer.
  const todosFiltradosMarcados =
    filtrados.length > 0 && filtrados.every((grupo) => selecionados.has(grupo.id_anuncio_item));

  const alternarTodosFiltrados = () => {
    setSelecionados((atual) => {
      const novo = new Set(atual);
      for (const grupo of filtrados) {
        if (todosFiltradosMarcados) novo.delete(grupo.id_anuncio_item);
        else novo.add(grupo.id_anuncio_item);
      }
      return novo;
    });
  };

  const alternarGrupo = (idAnuncioItem: number) => {
    setSelecionados((atual) => {
      const novo = new Set(atual);
      if (novo.has(idAnuncioItem)) novo.delete(idAnuncioItem);
      else novo.add(idAnuncioItem);
      return novo;
    });
  };

  // Tarifas dos preços selecionados, para a prévia bater com o que o backend vai gravar. Falha é
  // silenciosa: sem tarifa a conta segue sem descontá-la, que é a mesma regra do backend.
  const combos = useMemo(
    () =>
      itensSelecionados.map((item) => ({
        preco: item.valor_venda_item,
        tipo_anuncio: item.tipo_anuncio,
        id_categoria: item.id_categoria,
      })),
    [itensSelecionados],
  );

  const chavesPendentes = combos
    .map((c) => chaveTarifa(c.preco, c.tipo_anuncio, c.id_categoria))
    .filter((chave, indice, todas) => todas.indexOf(chave) === indice)
    .filter((chave) => tarifas[chave] === undefined)
    .sort()
    .join(";");

  useEffect(() => {
    if (etapa !== "regra" || tipoRegra !== "lucro" || chavesPendentes === "") return;

    let cancelado = false;
    (async () => {
      try {
        const res = await fetch("/api/anuncios/tarifas", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          credentials: "include",
          body: JSON.stringify({ combos }),
        });
        if (!res.ok) return;
        const data = (await res.json()) as { tarifas: { chave: string; tarifa: number }[] };
        if (cancelado) return;
        setTarifas((atual) => ({ ...atual, ...Object.fromEntries(data.tarifas.map((t) => [t.chave, t.tarifa])) }));
      } catch {
        // Sem tarifa a prévia mostra a conta sem desconto, como o backend fará.
      }
    })();

    return () => {
      cancelado = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [etapa, tipoRegra, chavesPendentes]);

  const percentualNumero = Number(percentual.replace(",", "."));
  const percentualValido = tipoRegra === "zero" || (Number.isFinite(percentualNumero) && percentualNumero > 0);

  // Mesma fórmula do backend (services/financeiro.ts): quando descontar a tarifa levaria o custo
  // abaixo de zero, a tarifa sai da conta — custo zero inflaria o lucro, que é justamente o erro
  // que este modal existe para corrigir.
  const custoUnitario = (item: ItemCustoAusenteModel): { valor: number; semTarifa: boolean } => {
    if (tipoRegra === "zero") return { valor: 0, semTarifa: false };

    const semTarifa = item.valor_venda_item / (1 + percentualNumero / 100);
    const tarifa = tarifas[chaveTarifa(item.valor_venda_item, item.tipo_anuncio, item.id_categoria)];
    if (tarifa === undefined) return { valor: semTarifa, semTarifa: true };

    const comTarifa = semTarifa - tarifa;
    return comTarifa > 0 ? { valor: comTarifa, semTarifa: false } : { valor: semTarifa, semTarifa: true };
  };

  const semTarifaDescontada = percentualValido && tipoRegra === "lucro"
    ? itensSelecionados.filter((item) => custoUnitario(item).semTarifa).length
    : 0;

  const aplicar = async () => {
    setAplicando(true);
    try {
      const res = await fetch("/api/financeiro/custos/aplicar", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({
          itens: itensSelecionados.map((item) => item.id_venda_item),
          regra: tipoRegra === "zero" ? { tipo: "zero" } : { tipo: "lucro", percentual: percentualNumero },
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Não foi possível aplicar o custo.");

      toast.success(`Custo aplicado a ${data.aplicados} venda(s).`);
      onOpenChange(false);
      await onAplicado();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Não foi possível aplicar o custo.");
    } finally {
      setAplicando(false);
    }
  };

  return (
    <Dialog open={aberto} onOpenChange={(v) => { if (!aplicando) onOpenChange(v); }}>
      {/* sm:max-w-3xl, não max-w-*: o DialogContent base traz sm:max-w-md, que venceria. */}
      <DialogContent className="sm:max-w-3xl max-h-[90vh] rounded-2xl p-0 overflow-hidden gap-0 flex flex-col">
        <DialogHeader className="px-7 pt-6 pb-5 pr-14 border-b border-border">
          <DialogTitle className="text-lg font-semibold text-foreground">
            {etapa === "selecao" ? "Vendas sem custo cadastrado" : "Como calcular o custo"}
          </DialogTitle>
          <p className="text-sm text-muted-foreground leading-relaxed">
            {etapa === "selecao" ? (
              <>
                Estes produtos foram vendidos sem custo cadastrado e entram no lucro como se fossem
                de graça. Escolha quais vão receber um custo — a regra vale para todas as vendas do
                produto — ou vincule o anúncio a um produto do sistema, que resolve de vez.
              </>
            ) : (
              <>
                A regra vale para {gruposSelecionados.length} produto(s), {itensSelecionados.length} venda(s)
                no total. O custo fica gravado em cada venda e o anúncio para de cobrar o vínculo.
              </>
            )}
          </p>
        </DialogHeader>

        {etapa === "selecao" ? (
          <>
            <div className="px-7 pt-5 pb-3 flex flex-col sm:flex-row sm:items-center gap-3">
              <div className="relative flex-1">
                <div className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none">
                  <MagnifyingGlass className="h-4 w-4 text-muted-foreground" />
                </div>
                <input
                  type="text"
                  value={busca}
                  onChange={(e) => setBusca(e.target.value)}
                  placeholder="Buscar por produto, anúncio ou pedido..."
                  className="block w-full pl-9 pr-8 py-2.5 border border-border rounded-lg bg-background text-sm
                             placeholder-muted-foreground focus:outline-none focus:ring-1 focus:ring-ring transition-all"
                />
                {busca && (
                  <button
                    type="button"
                    onClick={() => setBusca("")}
                    className="absolute inset-y-0 right-0 pr-2.5 flex items-center text-muted-foreground hover:text-foreground"
                  >
                    <X size={14} />
                  </button>
                )}
              </div>

              <button
                type="button"
                onClick={alternarTodosFiltrados}
                disabled={filtrados.length === 0}
                className="inline-flex items-center gap-1.5 text-sm font-medium text-muted-foreground hover:text-foreground
                           disabled:opacity-40 disabled:cursor-not-allowed shrink-0 cursor-pointer transition-colors"
              >
                {todosFiltradosMarcados ? <Square size={16} /> : <CheckSquare size={16} />}
                {todosFiltradosMarcados
                  ? "Limpar seleção"
                  : busca
                    ? `Selecionar ${filtrados.length} resultado(s)`
                    : "Selecionar todos"}
              </button>
            </div>

            <div className="px-4 pb-3 flex-1 min-h-0 overflow-y-auto">
              {filtrados.length === 0 ? (
                <p className="text-sm text-muted-foreground py-6 text-center">
                  {itens.length === 0 ? "Nenhum produto vendido sem custo." : "Nenhum resultado para a busca."}
                </p>
              ) : (
                <ul className="flex flex-col gap-1">
                  {filtrados.map((grupo) => (
                    <li key={grupo.id_anuncio_item}>
                      <label
                        className={`flex items-start gap-3.5 rounded-xl px-3 py-3 cursor-pointer transition-colors ${
                          selecionados.has(grupo.id_anuncio_item) ? "bg-primary/5" : "hover:bg-muted/60"
                        }`}
                      >
                        <input
                          type="checkbox"
                          checked={selecionados.has(grupo.id_anuncio_item)}
                          onChange={() => alternarGrupo(grupo.id_anuncio_item)}
                          className="mt-0.5 h-4 w-4 shrink-0 accent-primary cursor-pointer"
                        />
                        <div className="min-w-0 flex-1">
                          <p className="text-sm font-medium text-foreground leading-snug break-words">{grupo.rotulo}</p>
                          <p className="text-xs text-muted-foreground mt-1">
                            {grupo.vendas.length} venda(s) · {grupo.unidades} un.
                          </p>
                          {!grupo.nome_produto && (
                            <Link
                              to={`/anuncios?vincular=${grupo.id_anuncio}`}
                              onClick={(e) => { e.stopPropagation(); onOpenChange(false); }}
                              title="Vincular este anúncio a um produto do sistema"
                              className="inline-flex items-center gap-1 mt-1.5 text-xs text-muted-foreground hover:text-primary hover:underline"
                            >
                              Vincular a um produto
                              <ArrowSquareOut size={12} className="shrink-0" />
                            </Link>
                          )}
                        </div>
                        <div className="shrink-0 text-right">
                          <p className="text-sm font-medium text-foreground tabular-nums whitespace-nowrap">
                            {grupo.precoMinimo === grupo.precoMaximo
                              ? formatarPreco(grupo.precoMinimo)
                              : `${formatarPreco(grupo.precoMinimo)} – ${formatarPreco(grupo.precoMaximo)}`}
                          </p>
                          <p className="text-[11px] text-muted-foreground mt-0.5">por unidade</p>
                        </div>
                      </label>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </>
        ) : (
          <div className="px-7 py-5 flex flex-col gap-5 flex-1 min-h-0 overflow-y-auto">
            <div className="grid gap-3 sm:grid-cols-2">
              <label
                className={`flex items-start gap-3 rounded-xl border-[1.5px] p-4 cursor-pointer transition-colors ${
                  tipoRegra === "lucro" ? "border-primary bg-primary/5" : "border-border hover:border-ring/60"
                }`}
              >
                <input
                  type="radio"
                  checked={tipoRegra === "lucro"}
                  onChange={() => setTipoRegra("lucro")}
                  className="mt-0.5 h-4 w-4 shrink-0 accent-primary cursor-pointer"
                />
                <div className="min-w-0">
                  <p className="text-sm font-medium text-foreground">Deduzir de um lucro alvo</p>
                  <p className="text-xs text-muted-foreground mt-1 leading-relaxed">
                    custo = valor da venda ÷ (1 + lucro) − tarifa do Mercado Livre
                  </p>
                  <div className="flex items-center gap-2 mt-3">
                    <input
                      type="number"
                      min="0"
                      step="1"
                      value={percentual}
                      onChange={(e) => setPercentual(e.target.value)}
                      onFocus={() => setTipoRegra("lucro")}
                      className="w-24 px-3 py-1.5 border border-border rounded-lg bg-background text-sm
                                 focus:outline-none focus:ring-1 focus:ring-ring"
                    />
                    <span className="text-xs text-muted-foreground">% de lucro</span>
                  </div>
                </div>
              </label>

              <label
                className={`flex items-start gap-3 rounded-xl border-[1.5px] p-4 cursor-pointer transition-colors ${
                  tipoRegra === "zero" ? "border-primary bg-primary/5" : "border-border hover:border-ring/60"
                }`}
              >
                <input
                  type="radio"
                  checked={tipoRegra === "zero"}
                  onChange={() => setTipoRegra("zero")}
                  className="mt-0.5 h-4 w-4 shrink-0 accent-primary cursor-pointer"
                />
                <div className="min-w-0">
                  <p className="text-sm font-medium text-foreground">Considerar custo zero</p>
                  <p className="text-xs text-muted-foreground mt-1 leading-relaxed">
                    O lucro passa a ser o faturamento inteiro.
                  </p>
                </div>
              </label>
            </div>

            {percentualValido && (
              <div>
                <p className="text-xs font-semibold text-muted-foreground uppercase tracking-wide mb-2">
                  Prévia
                </p>
                <ul className="divide-y divide-border rounded-xl border border-border">
                  {gruposSelecionados.slice(0, 6).map((grupo) => {
                    // Um produto vendido a preços diferentes recebe custos diferentes: a regra é a
                    // mesma, a conta parte do preço de cada venda. A prévia mostra a faixa.
                    const custos = grupo.vendas.map((venda) => custoUnitario(venda).valor);
                    const menor = Math.min(...custos);
                    const maior = Math.max(...custos);
                    return (
                      <li key={grupo.id_anuncio_item} className="px-4 py-2.5 flex items-center justify-between gap-4">
                        <span className="text-sm text-foreground min-w-0 truncate">
                          {grupo.rotulo}
                          <span className="text-muted-foreground"> · {grupo.vendas.length} venda(s)</span>
                        </span>
                        <span className="text-sm font-medium text-foreground shrink-0 tabular-nums">
                          custo {menor === maior
                            ? formatarPreco(menor)
                            : `${formatarPreco(menor)} – ${formatarPreco(maior)}`} / un.
                        </span>
                      </li>
                    );
                  })}
                  {gruposSelecionados.length > 6 && (
                    <li className="px-4 py-2.5 text-xs text-muted-foreground">
                      e mais {gruposSelecionados.length - 6} produto(s) com a mesma regra
                    </li>
                  )}
                </ul>
                {semTarifaDescontada > 0 && (
                  <p className="text-xs text-muted-foreground mt-2">
                    Em {semTarifaDescontada} venda(s) a tarifa não entrou na conta — ou não pôde ser
                    consultada, ou descontá-la deixaria o custo negativo.
                  </p>
                )}
              </div>
            )}
          </div>
        )}

        {/* Ação principal à esquerda do grupo, saída à direita — o grupo todo alinhado à direita. */}
        <DialogFooter className="px-7 py-4 border-t border-border gap-2 sm:items-center">
          <p className="hidden sm:block text-xs text-muted-foreground sm:mr-auto">
            {selecionados.size > 0
              ? `${gruposSelecionados.length} produto(s) · ${itensSelecionados.length} venda(s) selecionada(s)`
              : `${grupos.length} produto(s) sem custo`}
          </p>
          {etapa === "selecao" ? (
            <>
              <Button
                className="rounded-xl"
                disabled={selecionados.size === 0}
                onClick={() => setEtapa("regra")}
              >
                Próximo ({selecionados.size})
              </Button>
              <Button variant="outline" className="rounded-xl" onClick={() => onOpenChange(false)}>
                Cancelar
              </Button>
            </>
          ) : (
            <>
              <Button
                className="rounded-xl"
                disabled={aplicando || !percentualValido || itensSelecionados.length === 0}
                onClick={aplicar}
              >
                {aplicando ? "Aplicando..." : "Aplicar custo"}
              </Button>
              <Button
                variant="outline"
                className="rounded-xl"
                disabled={aplicando}
                onClick={() => setEtapa("selecao")}
              >
                Voltar
              </Button>
            </>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};

export default ModalCustosAusentes;
