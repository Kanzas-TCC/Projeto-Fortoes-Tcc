import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { ArrowSquareOut, CaretDown, CaretUp, ChartLineUp, Check, Columns, MagnifyingGlass, Receipt, X } from "@phosphor-icons/react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { TableEmptyRow, TableLoadingRow } from "@/components/ui/table-states";
import PaginacaoTabela from "@/components/ui/table-pagination";
import type { AgrupamentoLucroModel, LinhaRankingLucroModel } from "@/model/financeiroModel";
import type { PeriodoModel } from "@/model/periodoModel";
import ModalPedidosDoGrupo, { type FiltroPedidos } from "./ModalPedidosDoGrupo";

// Filtro de pedidos por trás de uma linha do ranking. A chave do grupo já carrega o que identifica
// o vínculo ("produto-12", "familia-3", "anuncio-40"), então não é preciso um campo novo vindo do
// backend. Devolve null para o grupo "Sem produto vinculado", que junta anúncios diferentes e não
// tem um filtro único que o represente — nele o atalho continua sendo trocar de agrupamento.
const filtroDaLinha = (linha: LinhaRankingLucroModel, periodo: PeriodoModel): FiltroPedidos | null => {
  // "" no período significa "sem limite" — mandar o parâmetro vazio faria o backend filtrar por
  // uma data que não existe.
  const datas = {
    ...(periodo.de ? { data_de: periodo.de } : {}),
    ...(periodo.ate ? { data_ate: periodo.ate } : {}),
  };
  const [tipo, id] = linha.chave.split("-");

  if (tipo === "produto" && id) return { ...datas, id_produto: Number(id) };
  if (tipo === "familia" && id) return { ...datas, id_familia: Number(id) };
  if (tipo === "anuncio" && id) return { ...datas, id_anuncio: Number(id) };
  // Fora dos três, só resta o anúncio avulso que algumas linhas carregam.
  return linha.id_anuncio !== null ? { ...datas, id_anuncio: linha.id_anuncio } : null;
};

type ChaveColuna = "quantidade_vendida" | "preco_medio_unitario" | "faturamento" | "custo" | "lucro" | "margem";
type ChaveOrdenacao = ChaveColuna | "rotulo";
type Ordenacao = { coluna: ChaveOrdenacao; direcao: "asc" | "desc" };

type Coluna = {
  chave: ChaveColuna;
  label: string;
  // Colunas de custo, lucro e margem saem do custo gravado na venda (do produto vinculado ou
  // estimado no modal de custos). Sem custo esse número não existe — a célula mostra "—" em vez de
  // repetir o faturamento como se fosse lucro.
  dependeDeCusto?: boolean;
  valor: (linha: LinhaRankingLucroModel) => number;
  formatar: (linha: LinhaRankingLucroModel) => string;
  classe?: (linha: LinhaRankingLucroModel) => string;
};

const AGRUPAMENTO_LABEL: Record<AgrupamentoLucroModel, string> = {
  produto: "Produto",
  familia: "Família",
  anuncio: "Anúncio",
  dia: "Dia",
  semana: "Semana",
  mes: "Mês",
};

// Só os três agrupamentos que descrevem "o que foi vendido". Dia/semana/mês continuam existindo na
// API (/financeiro/lucro?agrupar_por=), mas não cabem nesta tabela: preço por unidade e quantidade
// vendida respondem por anúncio ou produto, não por fatia de calendário.
const AGRUPAMENTOS: AgrupamentoLucroModel[] = ["anuncio", "produto", "familia"];

// Sem acentos e em minúsculas dos dois lados: quem procura "colonia" espera achar "Colônia", e
// digitar o acento certo não pode ser condição para encontrar o próprio anúncio.
const normalizar = (texto: string) =>
  texto.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase();

const formatarPreco = (valor: number) =>
  new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" }).format(valor);

const margemDaLinha = (linha: LinhaRankingLucroModel) =>
  linha.faturamento ? (linha.lucro / linha.faturamento) * 100 : 0;

const COLUNAS: Coluna[] = [
  {
    chave: "quantidade_vendida",
    label: "Qtd. vendida",
    valor: (l) => l.quantidade_vendida,
    formatar: (l) => String(l.quantidade_vendida),
  },
  {
    chave: "preco_medio_unitario",
    label: "Preço/un.",
    valor: (l) => l.preco_medio_unitario,
    formatar: (l) => formatarPreco(l.preco_medio_unitario),
  },
  {
    chave: "faturamento",
    label: "Faturamento",
    valor: (l) => l.faturamento,
    formatar: (l) => formatarPreco(l.faturamento),
    classe: () => "text-foreground font-medium",
  },
  {
    chave: "custo",
    label: "Custo",
    dependeDeCusto: true,
    valor: (l) => l.custo,
    formatar: (l) => formatarPreco(l.custo),
  },
  {
    chave: "lucro",
    label: "Lucro",
    dependeDeCusto: true,
    valor: (l) => l.lucro,
    formatar: (l) => formatarPreco(l.lucro),
    classe: (l) => `font-medium ${l.lucro >= 0 ? "text-primary" : "text-destructive"}`,
  },
  {
    chave: "margem",
    label: "Margem",
    dependeDeCusto: true,
    valor: margemDaLinha,
    formatar: (l) => `${margemDaLinha(l).toFixed(1)}%`,
    classe: (l) => `font-medium ${l.lucro >= 0 ? "text-primary" : "text-destructive"}`,
  },
];

const COLUNAS_PADRAO: ChaveColuna[] = ["quantidade_vendida", "preco_medio_unitario", "faturamento", "custo", "lucro"];
const ORDENACAO_PADRAO: Ordenacao = { coluna: "faturamento", direcao: "desc" };
const CHAVE_PREFERENCIAS = "financeiro:desempenho";

type Preferencias = { colunas: ChaveColuna[]; ordenacao: Ordenacao };

// As preferências são conveniência de leitura de quem está na tela, não dado do sistema: ficam no
// localStorage e qualquer falha (aba anônima, storage bloqueado) cai no padrão em silêncio.
const lerPreferencias = (): Preferencias => {
  try {
    const bruto = localStorage.getItem(CHAVE_PREFERENCIAS);
    if (!bruto) return { colunas: COLUNAS_PADRAO, ordenacao: ORDENACAO_PADRAO };

    const salvo = JSON.parse(bruto) as Partial<Preferencias>;
    const validas = (salvo.colunas ?? []).filter((c) => COLUNAS.some((coluna) => coluna.chave === c));
    return {
      colunas: validas.length ? validas : COLUNAS_PADRAO,
      ordenacao: salvo.ordenacao ?? ORDENACAO_PADRAO,
    };
  } catch {
    return { colunas: COLUNAS_PADRAO, ordenacao: ORDENACAO_PADRAO };
  }
};

const th = "px-4 md:px-6 py-4 text-xs font-bold text-muted-foreground uppercase tracking-wider";
const td = "px-4 md:px-6 py-4 text-sm text-muted-foreground";

/**
 * Tabela de desempenho do financeiro. O usuário escolhe o agrupamento, quais colunas quer ver e por
 * qual delas ordenar — comparações diferentes pedem recortes diferentes, e fixar um só obrigaria a
 * pedir uma tela nova a cada pergunta. Ordenação e visibilidade são locais (os dados de todos os
 * grupos do período já vêm inteiros da API), então mudar de recorte não custa uma nova requisição.
 */
const TabelaDesempenho = ({
  linhas,
  carregando,
  agrupamento,
  onAgrupamentoChange,
  periodo,
}: {
  linhas: LinhaRankingLucroModel[];
  carregando: boolean;
  periodo: PeriodoModel;
  agrupamento: AgrupamentoLucroModel;
  onAgrupamentoChange: (valor: AgrupamentoLucroModel) => void;
}) => {
  const [preferencias, setPreferencias] = useState<Preferencias>(lerPreferencias);
  const { colunas: colunasVisiveis, ordenacao } = preferencias;
  // A busca não entra nas preferências salvas de propósito: filtro é o recorte do momento, e voltar
  // à tela dias depois com uma busca antiga ainda aplicada esconderia dados sem explicação.
  // Grupo cujos pedidos estão abertos no modal. Guarda a linha inteira porque o título do modal é
  // o rótulo dela.
  const [grupoAberto, setGrupoAberto] = useState<LinhaRankingLucroModel | null>(null);

  const [busca, setBusca] = useState("");
  const [pagina, setPagina] = useState(0);
  const [porPagina, setPorPagina] = useState("20");

  useEffect(() => {
    try {
      localStorage.setItem(CHAVE_PREFERENCIAS, JSON.stringify(preferencias));
    } catch {
      // Sem persistência a tabela continua funcionando; só não lembra a escolha na próxima visita.
    }
  }, [preferencias]);

  const colunas = COLUNAS.filter((coluna) => colunasVisiveis.includes(coluna.chave));

  const alternarColuna = (chave: ChaveColuna) =>
    setPreferencias((atual) => {
      const marcada = atual.colunas.includes(chave);
      // Esconder a última coluna deixaria só os nomes dos grupos, sem nada para comparar.
      if (marcada && atual.colunas.length === 1) return atual;

      const colunas = marcada ? atual.colunas.filter((c) => c !== chave) : [...atual.colunas, chave];
      // Ordenar por uma coluna que não está mais à vista deixa a ordem sem explicação na tela.
      const ordenacao = !marcada || atual.ordenacao.coluna !== chave ? atual.ordenacao : ORDENACAO_PADRAO;
      return { colunas, ordenacao };
    });

  const ordenarPor = (coluna: ChaveOrdenacao) => {
    // Reordenar troca quem está no topo; ficar na página 5 mostraria o meio de um ranking novo.
    setPagina(0);
    setPreferencias((atual) => ({
      ...atual,
      ordenacao: {
        coluna,
        // Primeiro clique numa coluna nova: decrescente em número (maior primeiro é o que se quer
        // ver num ranking) e crescente em texto (A-Z).
        direcao:
          atual.ordenacao.coluna === coluna
            ? atual.ordenacao.direcao === "asc"
              ? "desc"
              : "asc"
            : coluna === "rotulo"
              ? "asc"
              : "desc",
      },
    }));
  };

  // Filtra por nome do grupo e pelo SKU vinculado — são os dois jeitos de procurar um item aqui:
  // pelo título que o Mercado Livre mostra ou pelo código interno.
  const linhasFiltradas = useMemo(() => {
    const termo = normalizar(busca.trim());
    if (!termo) return linhas;

    return linhas.filter(
      (linha) =>
        normalizar(linha.rotulo).includes(termo) ||
        linha.skus.some((sku) => normalizar(sku).includes(termo)),
    );
  }, [linhas, busca]);

  const linhasOrdenadas = useMemo(() => {
    const coluna = COLUNAS.find((c) => c.chave === ordenacao.coluna);
    const sinal = ordenacao.direcao === "asc" ? 1 : -1;

    return [...linhasFiltradas].sort((a, b) => {
      if (!coluna) return sinal * a.rotulo.localeCompare(b.rotulo, "pt-BR");

      // Grupo sem custo gravado não tem custo, lucro nem margem — vai para o fim nas duas direções,
      // em vez de encabeçar a tabela por causa de um zero que ninguém calculou.
      const aSemValor = !!coluna.dependeDeCusto && !a.possui_custo;
      const bSemValor = !!coluna.dependeDeCusto && !b.possui_custo;
      if (aSemValor !== bSemValor) return aSemValor ? 1 : -1;
      if (aSemValor && bSemValor) return a.rotulo.localeCompare(b.rotulo, "pt-BR");

      return sinal * (coluna.valor(a) - coluna.valor(b));
    });
  }, [linhasFiltradas, ordenacao]);

  // A página é limitada aqui, no render, em vez de corrigida por efeito: um filtro que encolhe a
  // lista pode deixar a página guardada sem existir, e mostrar vazio até o efeito rodar seria um
  // piscar de tela. Voltar ao começo quando o recorte muda é feito nos próprios controles.
  const tamanho = parseInt(porPagina);
  const inicio = Math.min(pagina, Math.max(0, Math.ceil(linhasOrdenadas.length / tamanho) - 1)) * tamanho;
  const linhasDaPagina = linhasOrdenadas.slice(inicio, inicio + tamanho);

  // Função e não componente: um componente declarado aqui dentro seria recriado a cada render, e o
  // React trataria a seta como um elemento novo em vez de uma atualização.
  const setaOrdenacao = (chave: ChaveOrdenacao) => {
    if (ordenacao.coluna !== chave) return null;
    const Icone = ordenacao.direcao === "asc" ? CaretUp : CaretDown;
    return <Icone size={10} weight="bold" className="shrink-0" />;
  };

  return (
    // O que decide o layout do cabeçalho é a largura do próprio card, não a da janela: com a barra
    // lateral aberta ele fica estreito mesmo numa tela larga. Por isso container query (@container)
    // em vez de breakpoint de viewport — o empilhamento acontece exatamente quando os controles
    // deixam de caber lado a lado, e cada um passa a ocupar a largura inteira, como nas outras
    // listagens do sistema.
    <div className="@container bg-card rounded-xl shadow-sm border border-border overflow-hidden">
      <div className="flex flex-col items-stretch gap-y-3 gap-x-2 px-4 md:px-6 py-4 border-b border-border @2xl:flex-row @2xl:items-center @2xl:justify-between">
        <div className="relative w-full @2xl:w-72">
          <div className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none">
            <MagnifyingGlass className="h-4 w-4 text-muted-foreground" />
          </div>
          <input
            type="text"
            value={busca}
            onChange={(e) => {
              setBusca(e.target.value);
              setPagina(0);
            }}
            placeholder="Buscar por nome ou SKU"
            className="block w-full pl-9 pr-8 py-2 border border-border rounded-lg bg-background text-sm placeholder-muted-foreground focus:outline-none focus:ring-1 focus:ring-ring"
          />
          {busca && (
            <button
              type="button"
              onClick={() => {
                setBusca("");
                setPagina(0);
              }}
              className="absolute inset-y-0 right-0 pr-2.5 flex items-center text-muted-foreground hover:text-foreground cursor-pointer"
            >
              <X size={14} />
            </button>
          )}
        </div>

        {/* Os dois são estreitos e se completam (o que mostrar e como agrupar), então dividem a
            mesma linha mesmo quando o cabeçalho quebra — só a busca ganha uma linha própria. */}
        <div className="flex items-center gap-2 shrink-0">
          <Popover>
            <PopoverTrigger className="inline-flex flex-1 items-center justify-center gap-2 px-3 py-2 border border-border rounded-lg bg-muted text-sm text-foreground hover:bg-muted/70 transition-colors cursor-pointer focus:outline-none focus:ring-1 focus:ring-ring @2xl:flex-none @2xl:justify-start">
              <Columns size={16} className="text-muted-foreground shrink-0" />
              Colunas
            </PopoverTrigger>
            <PopoverContent className="w-56">
              <div className="p-1">
                {COLUNAS.map((coluna) => (
                  <button
                    key={coluna.chave}
                    type="button"
                    onClick={() => alternarColuna(coluna.chave)}
                    className="flex w-full items-center justify-between gap-2 px-2.5 py-2 rounded-lg text-sm text-foreground hover:bg-muted transition-colors cursor-pointer"
                  >
                    {coluna.label}
                    {colunasVisiveis.includes(coluna.chave) && <Check size={14} className="text-primary" />}
                  </button>
                ))}
              </div>
              <p className="border-t border-border mt-1 pt-2 px-2.5 pb-1 text-[11px] text-muted-foreground">
                Custo, lucro e margem só aparecem em grupos com produto vinculado.
              </p>
            </PopoverContent>
          </Popover>

          <select
            value={agrupamento}
            onChange={(e) => {
              onAgrupamentoChange(e.target.value as AgrupamentoLucroModel);
              setPagina(0);
            }}
            className="flex-1 appearance-none pl-3 pr-8 py-2 border border-border rounded-lg bg-muted text-sm focus:outline-none focus:ring-1 focus:ring-ring @2xl:flex-none"
          >
            {AGRUPAMENTOS.map((valor) => (
              <option key={valor} value={valor}>
                Por {AGRUPAMENTO_LABEL[valor]}
              </option>
            ))}
          </select>
        </div>
      </div>

      <div className="overflow-x-auto w-full">
        <table className="w-full text-left border-collapse min-w-[640px] md:min-w-0">
          <thead className="bg-muted/50 border-b border-border">
            <tr>
              <th className={th}>
                <button
                  type="button"
                  onClick={() => ordenarPor("rotulo")}
                  className="inline-flex items-center gap-1 uppercase tracking-wider cursor-pointer hover:text-foreground transition-colors"
                >
                  {AGRUPAMENTO_LABEL[agrupamento]}
                  {setaOrdenacao("rotulo")}
                </button>
              </th>
              {colunas.map((coluna) => (
                <th key={coluna.chave} className={th}>
                  <button
                    type="button"
                    onClick={() => ordenarPor(coluna.chave)}
                    className="inline-flex items-center gap-1 uppercase tracking-wider cursor-pointer hover:text-foreground transition-colors"
                  >
                    {coluna.label}
                    {setaOrdenacao(coluna.chave)}
                  </button>
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {carregando ? (
              <TableLoadingRow colSpan={colunas.length + 1} texto="Carregando desempenho..." />
            ) : linhasOrdenadas.length === 0 ? (
              <TableEmptyRow
                colSpan={colunas.length + 1}
                icone={ChartLineUp}
                titulo={busca ? `Nada encontrado para "${busca}"` : "Nenhum dado no período selecionado"}
                dica={busca && linhas.length > 0 ? `${linhas.length} grupo(s) no período sem esse termo` : undefined}
              />
            ) : (
              linhasDaPagina.map((linha) => (
                <tr key={linha.chave} className="hover:bg-muted/30 transition-colors">
                  <td className="px-4 md:px-6 py-4">
                    {/* O rótulo abre os pedidos por trás do número. Vira botão só quando o grupo tem
                        um filtro que o represente: no grupo "Sem produto vinculado", que junta
                        anúncios diferentes, continua sendo texto, e o caminho é o atalho abaixo. */}
                    {filtroDaLinha(linha, periodo) ? (
                      <button
                        type="button"
                        onClick={() => setGrupoAberto(linha)}
                        title="Ver os pedidos deste grupo"
                        className="text-sm font-medium text-foreground hover:text-primary hover:underline text-left cursor-pointer inline-flex items-center gap-1.5 group/rotulo"
                      >
                        {linha.rotulo}
                        <Receipt size={12} className="shrink-0 text-muted-foreground opacity-0 group-hover/rotulo:opacity-100 transition-opacity" />
                      </button>
                    ) : (
                      <p className="text-sm font-medium text-foreground">{linha.rotulo}</p>
                    )}
                    {/* SKU discreto sob o nome: identifica o produto do sistema por trás do anúncio
                        sem competir com o título. Vários SKUs acontecem quando o anúncio tem
                        variações ligadas a produtos diferentes. */}
                    {linha.skus.length > 0 && (
                      <p className="text-[11px] text-muted-foreground font-mono mt-0.5 truncate">
                        {linha.skus.length <= 2 ? linha.skus.join(" · ") : `${linha.skus.length} SKUs vinculados`}
                      </p>
                    )}
                    {/* Não ter família caracteriza um produto individual — dizer isso é mais útil do
                        que deixar a linha parecer um cadastro pela metade. */}
                    {linha.individual && (
                      <p className="text-[11px] text-muted-foreground mt-0.5">Produto individual</p>
                    )}
                    {/* Custo que veio de uma regra do modal de custos, não do produto: o número é
                        uma estimativa, e a linha precisa dizer isso para não passar por custo real. */}
                    {linha.custo_estimado && (
                      <p className="text-[11px] text-muted-foreground mt-0.5">Custo estimado</p>
                    )}
                    {/* Sem SKU não há o que calcular de custo, e a saída é vincular. Na visão por
                        anúncio o atalho leva direto ao modal de vínculo daquele anúncio; nas outras,
                        a linha junta vários anúncios e o caminho é trocar de agrupamento. */}
                    {linha.skus.length === 0 && linha.id_anuncio !== null && (
                      <Link
                        to={`/anuncios?vincular=${linha.id_anuncio}`}
                        title="Vincular este anúncio a um produto do sistema"
                        className="inline-flex items-center gap-1 text-[11px] text-muted-foreground hover:text-primary hover:underline mt-0.5"
                      >
                        Vincular a um produto
                        <ArrowSquareOut size={10} className="shrink-0" />
                      </Link>
                    )}
                    {linha.skus.length === 0 && linha.id_anuncio === null && (
                      <button
                        type="button"
                        onClick={() => onAgrupamentoChange("anuncio")}
                        title="Ver esses anúncios um a um para vincular"
                        className="inline-flex items-center gap-1 text-[11px] text-muted-foreground hover:text-primary hover:underline mt-0.5 cursor-pointer"
                      >
                        {linha.total_anuncios} anúncio(s) sem vínculo — ver um a um
                      </button>
                    )}
                  </td>

                  {colunas.map((coluna) =>
                    coluna.dependeDeCusto && !linha.possui_custo ? (
                      <td key={coluna.chave} className={td} title="Sem custo cadastrado nem estimado">
                        —
                      </td>
                    ) : (
                      <td key={coluna.chave} className={`${td} ${coluna.classe?.(linha) ?? ""}`}>
                        {coluna.formatar(linha)}
                      </td>
                    ),
                  )}
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      <PaginacaoTabela
        id="desempenho-por-pagina"
        rotulo="Linhas por página"
        total={linhasOrdenadas.length}
        pagina={pagina}
        onPaginaChange={setPagina}
        porPagina={porPagina}
        onPorPaginaChange={setPorPagina}
      />

      <ModalPedidosDoGrupo
        aberto={grupoAberto !== null}
        onOpenChange={(aberto) => { if (!aberto) setGrupoAberto(null); }}
        titulo={grupoAberto ? `Pedidos · ${grupoAberto.rotulo}` : ""}
        filtro={grupoAberto ? filtroDaLinha(grupoAberto, periodo) : null}
      />
    </div>
  );
};

export default TabelaDesempenho;
