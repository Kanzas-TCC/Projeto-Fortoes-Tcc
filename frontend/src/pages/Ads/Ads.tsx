import { useEffect, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { useAnuncioContext } from "@/Context/AdsContext";
import { useMercadoLivre } from "@/Context/MercadoLivreContext";
import { Plus, ArrowSquareOut, Megaphone, Link as LinkIcon, LinkBreak, MagnifyingGlass, X, PauseCircle, PlayCircle, PencilSimple, XCircle, DotsThreeVertical, ArrowUp, ArrowDown, ArrowsDownUp, Calculator, FunnelSimple, PlugsConnected, Stack, Trash, Warning } from "@phosphor-icons/react";
import toast from "react-hot-toast";
import { Button } from "@/components/ui/button";
import { TableEmptyRow, TableLoadingRow } from "@/components/ui/table-states";
import { Field, FieldLabel } from "@/components/ui/field";
import {
  Pagination,
  PaginationContent,
  PaginationItem,
  PaginationNext,
  PaginationPrevious,
} from "@/components/ui/pagination";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from "@/components/ui/dialog";

type StatusAnuncio = "rascunho" | "ativo" | "pausado" | "encerrado";
type TipoOrigem = "produto" | "familia" | "importado";

type AnuncioListagem = {
  id_anuncio: number;
  codigo_anuncio: string;
  titulo_anuncio: string;
  tipo_anuncio: "classico" | "premium";
  status_anuncio: StatusAnuncio;
  permalink_anuncio: string | null;
  tipo_origem_anuncio: TipoOrigem;
  id_familia: number | null;
  nome_familia: string | null;
  id_produto: number | null;
  nome_produto: string | null;
  preco_minimo: number | null;
  preco_maximo: number | null;
  quantidade_total: number;
  total_itens: number;
  total_variacoes: number;
  thumbnail: string | null;
  custo_minimo: number | null;
  custo_maximo: number | null;
  itens_com_custo: number;
  itens_com_produto: number;
  custo_estimado: number | null;
  id_categoria: number | null;
};

type VinculosDisponiveis = {
  familias: { id_familia: number; nome_familia: string }[];
  produtos: { id_produto: number; nome_produto: string; sku_produto: string }[];
};

const STATUS_LABEL: Record<StatusAnuncio, string> = {
  rascunho: "Rascunho",
  ativo: "Ativo",
  pausado: "Pausado",
  encerrado: "Encerrado",
};

const STATUS_CLASS: Record<StatusAnuncio, string> = {
  rascunho: "bg-muted text-muted-foreground",
  ativo: "bg-primary/15 text-primary",
  pausado: "bg-warning text-warning-foreground",
  encerrado: "bg-muted text-muted-foreground",
};

const TIPO_ANUNCIO_LABEL: Record<"classico" | "premium", string> = {
  classico: "Clássico",
  premium: "Premium",
};

// Prioridade de exibição padrão: ativos antes de pausados, depois rascunhos e encerrados por último.
const STATUS_PESO: Record<StatusAnuncio, number> = {
  ativo: 0,
  pausado: 1,
  rascunho: 2,
  encerrado: 3,
};

const formatarPreco = (valor: number | null) => {
  if (valor === null) return "—";
  return valor.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
};

// ---------------------------------------------------------------------------
// Custo e margem ao lado do preço
//
// Só anúncios com vínculo interno têm custo: o custo mora no produto, e anúncio importado sem
// vínculo não tem de onde tirá-lo. A margem desconta a tarifa que o ML cobra na venda, consultada
// na própria API (POST /api/anuncios/tarifas) — a tarifa varia por preço, tipo de anúncio e
// categoria, e uma porcentagem chumbada aqui mostraria lucro onde não há, justamente nos itens
// baratos, onde a parcela fixa pesa mais. Sem tarifa carregada a linha mostra só o custo: um número
// com cara de exato e errado é pior do que número nenhum.
const chaveTarifa = (preco: number, tipo: "classico" | "premium", idCategoria: number | null) =>
  `${preco}|${tipo}|${idCategoria ?? ""}`;

// Uma ponta da faixa do anúncio: o item mais barato e o mais caro. Anúncio de preço único tem só
// uma; família com variações de preços diferentes tem duas, e a tela mostra o intervalo.
type PontaMargem = {
  preco: number;
  custo: number;
  tarifa: number | null;
  lucro: number | null;
  percentual: number | null;
};

type MargemAnuncio =
  // Vinculado a produto do sistema, mas nenhum deles tem custo preenchido: a tela marca, porque
  // esse é o mesmo dado que faz o Financeiro apurar lucro incompleto.
  | { tipo: "sem-custo" }
  // Custo arbitrado no Financeiro (regra de custo zero ou de lucro alvo) para um anúncio sem
  // produto vinculado. Aparece marcado como estimativa: passar por medido um número que foi
  // arbitrado é pior do que não mostrá-lo.
  | { tipo: "estimado"; custo: string }
  | { tipo: "com-custo"; custo: string; lucro: string | null; positivo: boolean; pontas: PontaMargem[] };

const calcularMargem = (
  anuncio: AnuncioListagem,
  tarifas: Record<string, number>,
): MargemAnuncio | null => {
  const { custo_minimo, custo_maximo, preco_minimo, preco_maximo } = anuncio;
  if (anuncio.custo_estimado !== null) {
    return { tipo: "estimado", custo: formatarPreco(anuncio.custo_estimado) };
  }
  if (anuncio.itens_com_produto === 0) return null;
  if (custo_minimo === null || anuncio.itens_com_custo === 0) return { tipo: "sem-custo" };

  const custo =
    custo_maximo !== null && custo_maximo !== custo_minimo
      ? `${formatarPreco(custo_minimo)} – ${formatarPreco(custo_maximo)}`
      : formatarPreco(custo_minimo);

  // Extremos: o par (menor preço, menor custo) e o (maior preço, maior custo). Iguais, viram uma
  // porcentagem só; diferentes, viram a faixa em que a margem do anúncio cai.
  const entradas: { preco: number; custo: number }[] = [];
  if (preco_minimo !== null) entradas.push({ preco: preco_minimo, custo: custo_minimo });
  if (preco_maximo !== null && preco_maximo !== preco_minimo) {
    entradas.push({ preco: preco_maximo, custo: custo_maximo ?? custo_minimo });
  }

  const pontas: PontaMargem[] = entradas.map((entrada) => {
    const tarifa = tarifas[chaveTarifa(entrada.preco, anuncio.tipo_anuncio, anuncio.id_categoria)] ?? null;
    const lucro = tarifa !== null ? entrada.preco - entrada.custo - tarifa : null;
    return {
      ...entrada,
      tarifa,
      lucro,
      percentual: lucro !== null && entrada.preco > 0 ? (lucro / entrada.preco) * 100 : null,
    };
  });

  const percentuais = pontas.map((p) => p.percentual).filter((p): p is number => p !== null);
  if (percentuais.length !== pontas.length || percentuais.length === 0) {
    return { tipo: "com-custo", custo, lucro: null, positivo: true, pontas };
  }

  const menor = Math.min(...percentuais);
  const maior = Math.max(...percentuais);
  const lucro =
    maior - menor >= 0.5
      ? `${menor.toFixed(0)}–${maior.toFixed(0)}%`
      : `${menor.toFixed(0)}%`;

  return { tipo: "com-custo", custo, lucro, positivo: menor > 0, pontas };
};

type ModalVincularProps = {
  anuncio: AnuncioListagem;
  vinculos: VinculosDisponiveis;
  onConfirm: (tipo: "familia" | "produto" | "desvincular", id: number | null) => Promise<void>;
  onClose: () => void;
};

const valorInicial = (anuncio: AnuncioListagem): string => {
  if (anuncio.id_familia) return `familia:${anuncio.id_familia}`;
  if (anuncio.id_produto) return `produto:${anuncio.id_produto}`;
  return "";
};

const ModalVincularFamilia = ({ anuncio, vinculos, onConfirm, onClose }: ModalVincularProps) => {
  const [selecionado, setSelecionado] = useState<string>(valorInicial(anuncio));
  const [salvando, setSalvando] = useState(false);

  const handleConfirm = async () => {
    setSalvando(true);
    try {
      if (selecionado === "") {
        await onConfirm("desvincular", null);
      } else {
        const [tipo, idStr] = selecionado.split(":");
        await onConfirm(tipo as "familia" | "produto", Number(idStr));
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Erro ao vincular.");
    } finally {
      setSalvando(false);
    }
  };

  const semOpcoes = vinculos.familias.length === 0 && vinculos.produtos.length === 0;

  return (
    <Dialog open onOpenChange={(v) => { if (!v && !salvando) onClose(); }}>
      <DialogContent className="max-w-md rounded-2xl p-0 overflow-hidden gap-0">
        <DialogHeader className="px-6 pt-6 pb-4 border-b border-border min-w-0">
          <DialogTitle className="text-base font-semibold text-foreground flex items-center gap-2">
            <LinkIcon size={16} className="text-primary" />
            Vincular Anúncio
          </DialogTitle>
          <p className="text-sm text-muted-foreground truncate mt-1" title={anuncio.titulo_anuncio}>
            {anuncio.titulo_anuncio}
          </p>
        </DialogHeader>

        <div className="px-6 py-5">
          <label className="block text-xs font-semibold text-muted-foreground uppercase tracking-wide mb-1.5">
            Família ou Produto
          </label>
          <select
            value={selecionado}
            onChange={(e) => setSelecionado(e.target.value)}
            className="w-full border border-border rounded-lg px-3 py-2.5 text-sm bg-muted
                       focus:outline-none focus:ring-2 focus:ring-modamym-green/20 focus:border-modamym-green"
          >
            <option value="">— Sem vínculo —</option>
            {vinculos.familias.length > 0 && (
              <optgroup label="Famílias">
                {vinculos.familias.map((f) => (
                  <option key={`familia:${f.id_familia}`} value={`familia:${f.id_familia}`}>
                    {f.nome_familia}
                  </option>
                ))}
              </optgroup>
            )}
            {vinculos.produtos.length > 0 && (
              <optgroup label="Produtos individuais">
                {vinculos.produtos.map((p) => (
                  <option key={`produto:${p.id_produto}`} value={`produto:${p.id_produto}`}>
                    {p.nome_produto}{p.sku_produto ? ` — ${p.sku_produto}` : ""}
                  </option>
                ))}
              </optgroup>
            )}
          </select>
          {semOpcoes && (
            <p className="text-xs text-muted-foreground mt-1.5">
              Nenhuma família ou produto individual disponível. Crie em{" "}
              <Link to="/familias" className="underline text-primary" onClick={onClose}>Famílias</Link>{" "}
              ou{" "}
              <Link to="/produtos" className="underline text-primary" onClick={onClose}>Produtos</Link>.
            </p>
          )}
        </div>

        <DialogFooter className="px-6 py-4 border-t border-border bg-muted flex justify-end gap-2">
          <Button onClick={handleConfirm} disabled={salvando}>
            {salvando ? "Salvando..." : "Confirmar"}
          </Button>
          <Button variant="outline" onClick={onClose} disabled={salvando}>
            Cancelar
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};

// Fora do componente: declarado no corpo do render, o React trataria como um tipo novo a cada
// atualização e remontaria o ícone. Por isso o estado de ordenação chega por prop.
const SortIcon = ({ coluna, sortColuna, sortDirecao }: { coluna: string; sortColuna: string | null; sortDirecao: "asc" | "desc" }) => {
  if (sortColuna !== coluna) return <ArrowsDownUp size={11} className="opacity-30 flex-shrink-0" />;
  return sortDirecao === "asc"
    ? <ArrowUp size={11} className="text-primary flex-shrink-0" />
    : <ArrowDown size={11} className="text-primary flex-shrink-0" />;
};

const Ads = () => {
  const navigate = useNavigate();
  const [parametrosBusca, setParametrosBusca] = useSearchParams();
  const { alterarStatusAnuncio, excluirAnuncio } = useAnuncioContext();
  // Esta tela só abre desconectada numa instalação que nunca integrou o ML (quem já integrou e
  // perdeu a conexão cai na tela de bloqueio, em RotaExigeMercadoLivreComAcervo). Aí a lista está
  // vazia, mas as ações continuam desabilitadas: todas terminam no ML, e o backend já as recusa
  // (middlewares/mercadoLivre.ts).
  const { conectado: mlConectado } = useMercadoLivre();
  const mlIndisponivel = mlConectado === false;
  const semML = "Conecte a conta do Mercado Livre em Configurações para usar esta ação.";

  const [anuncios, setAnuncios] = useState<AnuncioListagem[]>([]);
  const [filtrados, setFiltrados] = useState<AnuncioListagem[]>([]);
  const [carregando, setCarregando] = useState(true);

  const [busca, setBusca] = useState("");
  const [filtroStatus, setFiltroStatus] = useState<StatusAnuncio | "">("");
  const [filtroTipo, setFiltroTipo] = useState<"classico" | "premium" | "">("");
  const [sortColuna, setSortColuna] = useState<string | null>(null);
  const [sortDirecao, setSortDirecao] = useState<"asc" | "desc">("asc");

  const [modalAnuncio, setModalAnuncio] = useState<AnuncioListagem | null>(null);
  const [encerrarAlvo, setEncerrarAlvo] = useState<AnuncioListagem | null>(null);
  const [encerrando, setEncerrando] = useState(false);
  const [excluirAlvo, setExcluirAlvo] = useState<AnuncioListagem | null>(null);
  const [excluindo, setExcluindo] = useState(false);
  const [vinculosDisponiveis, setVinculosDisponiveis] = useState<VinculosDisponiveis>({ familias: [], produtos: [] });

  useEffect(() => {
    carregarAnuncios();
    carregarVinculos();
  }, []);

  useEffect(() => {
    aplicarFiltros(anuncios, busca, filtroStatus, filtroTipo);
  }, [busca, filtroStatus, filtroTipo, anuncios]);


  async function carregarAnuncios() {
    try {
      setCarregando(true);
      const res = await fetch("/api/anuncios/", { credentials: "include" });
      const data = await res.json();

      if (!res.ok) {
        toast.error(data.error || "Erro ao carregar anúncios.");
        return;
      }

      const lista: AnuncioListagem[] = data.anuncios ?? [];
      setAnuncios(lista);
      abrirVinculoDaUrl(lista);
    } catch {
      toast.error("Erro ao carregar anúncios.");
    } finally {
      setCarregando(false);
    }
  }

  // `?vincular=<id>` abre esta tela já com o modal de vínculo do anúncio indicado — é como o
  // financeiro manda o usuário resolver um item vendido sem produto do sistema atrás dele. Roda
  // junto do carregamento porque o modal precisa do anúncio inteiro, e limpa o parâmetro em
  // seguida para o modal não reabrir a cada volta para a listagem.
  function abrirVinculoDaUrl(lista: AnuncioListagem[]) {
    const idParaVincular = Number(parametrosBusca.get("vincular"));
    if (!idParaVincular) return;

    const anuncio = lista.find((a) => a.id_anuncio === idParaVincular);
    if (anuncio) setModalAnuncio(anuncio);
    else toast.error("Anúncio não encontrado na listagem.");

    setParametrosBusca(
      (atuais) => {
        const proximos = new URLSearchParams(atuais);
        proximos.delete("vincular");
        return proximos;
      },
      { replace: true },
    );
  }

  async function carregarVinculos() {
    try {
      const res = await fetch("/api/anuncios/vinculos-disponiveis", { credentials: "include" });
      if (!res.ok) return;
      const data = await res.json();
      setVinculosDisponiveis({ familias: data.familias ?? [], produtos: data.produtos ?? [] });
    } catch (err) {
      console.error("Erro ao carregar vínculos:", err);
    }
  }


  async function abrirModal(anuncio: AnuncioListagem) {
    await carregarVinculos();
    setModalAnuncio(anuncio);
  }

  async function vincular(idAnuncio: number, tipo: "familia" | "produto" | "desvincular", id: number | null) {
    const body =
      tipo === "familia" ? { tipo, idFamilia: id } :
      tipo === "produto" ? { tipo, idProduto: id } :
      { tipo };

    const res = await fetch(`/api/anuncios/${idAnuncio}/vincular`, {
      method: "PATCH",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    const data = await res.json();

    if (!res.ok) {
      throw new Error(data.error || "Erro ao vincular.");
    }

    const acao = tipo === "desvincular" ? "desvinculado" : "vinculado";
    toast.success(`Anúncio ${acao} com sucesso.`);

    setAnuncios((prev) =>
      prev.map((a) => {
        if (a.id_anuncio !== idAnuncio) return a;
        if (tipo === "familia") {
          const familia = vinculosDisponiveis.familias.find((f) => f.id_familia === id);
          return { ...a, id_familia: id, nome_familia: familia?.nome_familia ?? null, id_produto: null, nome_produto: null };
        }
        if (tipo === "produto") {
          const produto = vinculosDisponiveis.produtos.find((p) => p.id_produto === id);
          return { ...a, id_produto: id, nome_produto: produto?.nome_produto ?? null, id_familia: null, nome_familia: null };
        }
        return { ...a, id_familia: null, nome_familia: null, id_produto: null, nome_produto: null };
      }),
    );
    setModalAnuncio(null);
  }

  async function alterarStatus(anuncio: AnuncioListagem, novoStatus: "ativo" | "pausado" | "encerrado") {
    const toastId = toast.loading("Atualizando status...");
    try {
      const avisos = await alterarStatusAnuncio(anuncio.id_anuncio, novoStatus);
      toast.success(novoStatus === "pausado" ? "Anúncio pausado." : "Anúncio ativado.", { id: toastId });
      for (const aviso of avisos) toast(aviso, { duration: 12000 });
      setAnuncios((prev) =>
        prev.map((a) => (a.id_anuncio === anuncio.id_anuncio ? { ...a, status_anuncio: novoStatus } : a)),
      );
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Erro ao atualizar status.", { id: toastId });
    }
  }

  async function confirmarEncerramento() {
    if (!encerrarAlvo) return;
    setEncerrando(true);
    try {
      await alterarStatus(encerrarAlvo, "encerrado");
      setEncerrarAlvo(null);
    } finally {
      setEncerrando(false);
    }
  }

  async function confirmarExclusao() {
    if (!excluirAlvo) return;
    setExcluindo(true);
    const toastId = toast.loading("Excluindo anúncio...");
    try {
      await excluirAnuncio(excluirAlvo.id_anuncio);
      toast.success("Anúncio excluído.", { id: toastId });
      setAnuncios((prev) => prev.filter((a) => a.id_anuncio !== excluirAlvo.id_anuncio));
      setExcluirAlvo(null);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Erro ao excluir anúncio.", { id: toastId });
    } finally {
      setExcluindo(false);
    }
  }

  function aplicarFiltros(lista: AnuncioListagem[], texto: string, status: StatusAnuncio | "", tipo: "classico" | "premium" | "") {
    let resultado = lista;

    if (texto.trim()) {
      const lower = texto.toLowerCase();
      resultado = resultado.filter(
        (a) =>
          a.titulo_anuncio.toLowerCase().includes(lower) ||
          a.codigo_anuncio.toLowerCase().includes(lower),
      );
    }

    if (status) {
      resultado = resultado.filter((a) => a.status_anuncio === status);
    }

    if (tipo) {
      resultado = resultado.filter((a) => a.tipo_anuncio === tipo);
    }

    setFiltrados(resultado);
    setPaginaAtual(0);
  }

  function forcarSort(coluna: string, direcao: "asc" | "desc") {
    setSortColuna(coluna);
    setSortDirecao(direcao);
    setPaginaAtual(0);
  }

  function aplicarOrdenacao(lista: AnuncioListagem[]): AnuncioListagem[] {
    // Sem ordenação manual: prioriza por status (ativos primeiro), mantendo a ordem original
    // (id desc) como desempate dentro de cada status.
    if (!sortColuna) {
      return [...lista].sort((a, b) => STATUS_PESO[a.status_anuncio] - STATUS_PESO[b.status_anuncio]);
    }
    return [...lista].sort((a, b) => {
      let va: string | number, vb: string | number;
      switch (sortColuna) {
        case "titulo": va = a.titulo_anuncio.toLowerCase(); vb = b.titulo_anuncio.toLowerCase(); break;
        case "codigo": va = a.codigo_anuncio.toLowerCase(); vb = b.codigo_anuncio.toLowerCase(); break;
        case "familia": va = (a.nome_familia ?? a.nome_produto ?? "").toLowerCase(); vb = (b.nome_familia ?? b.nome_produto ?? "").toLowerCase(); break;
        case "tipo": va = a.tipo_anuncio; vb = b.tipo_anuncio; break;
        case "preco": va = a.preco_minimo ?? -1; vb = b.preco_minimo ?? -1; break;
        case "quantidade": va = a.quantidade_total; vb = b.quantidade_total; break;
        case "status": va = a.status_anuncio; vb = b.status_anuncio; break;
        default: return 0;
      }
      if (va < vb) return sortDirecao === "asc" ? -1 : 1;
      if (va > vb) return sortDirecao === "asc" ? 1 : -1;
      return 0;
    });
  }

  const listaBase = busca || filtroStatus || filtroTipo ? filtrados : anuncios;
  const listaExibida = aplicarOrdenacao(listaBase);

  const [paginaAtual, setPaginaAtual] = useState(0);
  const [anunciosPorPagina, setAnunciosPorPagina] = useState("20");

  const offsetAd = paginaAtual * parseInt(anunciosPorPagina);
  const limitAd = offsetAd + parseInt(anunciosPorPagina);
  const listaExibidaPaginada = listaExibida.slice(offsetAd, limitAd);

  // Tarifas só da página visível, e só dos anúncios que têm custo para comparar. As respostas se
  // acumulam no mesmo objeto: voltar para uma página já vista não consulta o ML de novo (o backend
  // também guarda em cache). Falha aqui é silenciosa de propósito — conta do ML desconectada não
  // pode encher a tela de anúncios de erro; a linha simplesmente fica só com o custo.
  const [tarifas, setTarifas] = useState<Record<string, number>>({});

  const combosPagina = listaExibidaPaginada
    .filter((a) => a.custo_minimo !== null && a.itens_com_custo > 0)
    .flatMap((a) =>
      [a.preco_minimo, a.preco_maximo === a.preco_minimo ? null : a.preco_maximo]
        .filter((p): p is number => p !== null && p > 0)
        .map((preco) => ({ preco, tipo_anuncio: a.tipo_anuncio, id_categoria: a.id_categoria })),
    );
  const combosFaltando = combosPagina.filter(
    (c) => tarifas[chaveTarifa(c.preco, c.tipo_anuncio, c.id_categoria)] === undefined,
  );
  const chavePendente = [...new Set(combosFaltando.map((c) => chaveTarifa(c.preco, c.tipo_anuncio, c.id_categoria)))]
    .sort()
    .join(";");

  useEffect(() => {
    if (chavePendente === "" || mlConectado !== true) return;

    let cancelado = false;
    (async () => {
      try {
        const res = await fetch("/api/anuncios/tarifas", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          credentials: "include",
          body: JSON.stringify({ combos: combosFaltando }),
        });
        if (!res.ok) return;
        const data = (await res.json()) as { tarifas: { chave: string; tarifa: number }[] };
        if (cancelado) return;
        setTarifas((atual) => ({
          ...atual,
          ...Object.fromEntries(data.tarifas.map((t) => [t.chave, t.tarifa])),
        }));
      } catch {
        // Silencioso: ver comentário acima.
      }
    })();

    return () => {
      cancelado = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chavePendente, mlConectado]);

  // Os três cards particionam o total: somados, dão exatamente anuncios.length. O terceiro é
  // definido como "tudo o que não está ativo nem pausado com estoque" justamente por isso — antes
  // ele contava só os pausados sem estoque, e os encerrados (a maior fatia do acervo) não
  // apareciam em card nenhum, deixando a soma bem menor que o total exibido ao lado.
  const totalAtivos = anuncios.filter((a) => a.status_anuncio === "ativo").length;
  const totalPausadosComEstoque = anuncios.filter((a) => a.status_anuncio === "pausado" && a.quantidade_total > 0).length;
  const totalSemEstoqueOuEncerrado = anuncios.filter(
    (a) => a.status_anuncio !== "ativo" && !(a.status_anuncio === "pausado" && a.quantidade_total > 0),
  ).length;

  return (
    <div className="px-4 py-6 md:p-8 pb-24 md:pb-8 flex-1 w-full mx-auto max-w-7xl">

      {/* Stats */}
      {!carregando && anuncios.length > 0 && (
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 mb-6">
          {[
            { label: "Total", valor: anuncios.length, cor: "text-foreground", bg: "bg-card border-border" },
            { label: "Ativos", valor: totalAtivos, cor: "text-primary", bg: "bg-card border-border" },
            { label: "Pausados", valor: totalPausadosComEstoque, cor: "text-warning-foreground", bg: "bg-card border-border" },
            { label: "Sem estoque/Encerrado", valor: totalSemEstoqueOuEncerrado, cor: "text-destructive", bg: "bg-card border-border" },
          ].map(({ label, valor, cor, bg }) => (
            <div key={label} className={`rounded-xl shadow-sm border p-4 shrink-0 hover:bg-muted transition-colors ${bg}`}>
              <p className="text-xs text-muted-foreground font-medium">{label}</p>
              <p className={`text-xl md:text-2xl font-bold mt-2 ${cor}`}>{valor}</p>
            </div>
          ))}
        </div>
      )}

      {/* Filtros e ações */}
      <div className="bg-card rounded-xl shadow-sm border border-border p-4 mb-6">
        <div className="flex flex-col md:flex-row gap-y-4 gap-x-4 justify-between items-center">
          <div className="relative w-full md:max-w-md">
            <div className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none">
              <MagnifyingGlass className="h-5 w-5 text-muted-foreground" />
            </div>
            <input
              type="text"
              value={busca}
              onChange={(e) => setBusca(e.target.value)}
              placeholder="Buscar por título ou código MLB..."
              className="block w-full pl-10 pr-9 py-2.5 border border-border rounded-lg bg-background text-sm placeholder-muted-foreground
                         focus:outline-none focus:ring-1 focus:ring-ring transition-all"
            />
            {busca && (
              <button
                onClick={() => setBusca("")}
                className="absolute inset-y-0 right-0 pr-3 flex items-center text-muted-foreground hover:text-foreground transition-colors"
              >
                <X size={15} />
              </button>
            )}
          </div>

          <div className="flex flex-col md:flex-row w-full md:w-auto gap-y-4 gap-x-3 items-stretch md:items-center">
            <div className="relative flex-1 md:flex-none">
              <select
                value={filtroStatus}
                onChange={(e) => setFiltroStatus(e.target.value as StatusAnuncio | "")}
                className="appearance-none w-full md:w-40 pl-3 pr-8 py-2.5 border border-border rounded-lg bg-muted text-sm
                           focus:outline-none focus:ring-1 focus:ring-ring transition-all"
              >
                <option value="">Todos os status</option>
                <option value="ativo">Ativos</option>
                <option value="pausado">Pausados</option>
                <option value="encerrado">Encerrados</option>
                <option value="rascunho">Rascunhos</option>
              </select>
              {filtroStatus ? (
                <button
                  onClick={() => setFiltroStatus("")}
                  className="absolute inset-y-0 right-0 pr-2.5 flex items-center text-muted-foreground hover:text-foreground transition-colors"
                >
                  <X size={15} />
                </button>
              ) : (
                <div className="absolute inset-y-0 right-0 pr-2.5 flex items-center pointer-events-none">
                  <svg className="h-3.5 w-3.5 text-muted-foreground" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M19 9l-7 7-7-7" />
                  </svg>
                </div>
              )}
            </div>

            {/* O w-full do botão é relativo ao wrapper, não à barra de filtros: sem ele o botão
                desabilitado (que não tem o Link em volta) se esticava por toda a linha. */}
            <div className="w-full md:w-auto">
              {mlIndisponivel ? (
                <Button className="rounded-xl py-5 w-full" disabled title={semML}>
                  <Plus size={18} />
                  Novo Anúncio
                </Button>
              ) : (
                <Link to="/anuncios/criar">
                  <Button className="rounded-xl py-5 w-full">
                    <Plus size={18} />
                    Novo Anúncio
                  </Button>
                </Link>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* Tabela */}
      <TooltipProvider delayDuration={200}>
      <div className="bg-card rounded-xl shadow-sm border border-border overflow-hidden">
        <div className="overflow-x-auto w-full">
          <table className="w-full text-left border-collapse min-w-[800px] md:min-w-0">
            <thead className="bg-muted/50 border-b border-border">
              <tr>
                {/* Anúncio — sort por nome */}
                <th className="px-4 md:px-6 py-4">
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <button className="flex items-center gap-1.5 text-xs font-bold text-muted-foreground uppercase tracking-wider hover:text-foreground transition-colors">
                        Anúncio <SortIcon coluna="titulo" sortColuna={sortColuna} sortDirecao={sortDirecao} />
                      </button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="start" className="w-44">
                      <DropdownMenuItem className={`gap-2 cursor-pointer ${sortColuna === "titulo" && sortDirecao === "asc" ? "text-primary" : ""}`} onClick={() => forcarSort("titulo", "asc")}><ArrowUp size={13} />A → Z</DropdownMenuItem>
                      <DropdownMenuItem className={`gap-2 cursor-pointer ${sortColuna === "titulo" && sortDirecao === "desc" ? "text-primary" : ""}`} onClick={() => forcarSort("titulo", "desc")}><ArrowDown size={13} />Z → A</DropdownMenuItem>
                      {sortColuna === "titulo" && <><DropdownMenuSeparator /><DropdownMenuItem className="gap-2 cursor-pointer text-muted-foreground" onClick={() => { setSortColuna(null); setPaginaAtual(0); }}><X size={13} />Limpar</DropdownMenuItem></>}
                    </DropdownMenuContent>
                  </DropdownMenu>
                </th>
                {/* Vínculo interno (família, produto ou nenhum) — sort por nome */}
                <th className="px-4 md:px-6 py-4 hidden md:table-cell">
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <button className="flex items-center gap-1.5 text-xs font-bold text-muted-foreground uppercase tracking-wider hover:text-foreground transition-colors">
                        Vínculo <SortIcon coluna="familia" sortColuna={sortColuna} sortDirecao={sortDirecao} />
                      </button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="start" className="w-44">
                      <DropdownMenuItem className={`gap-2 cursor-pointer ${sortColuna === "familia" && sortDirecao === "asc" ? "text-primary" : ""}`} onClick={() => forcarSort("familia", "asc")}><ArrowUp size={13} />A → Z</DropdownMenuItem>
                      <DropdownMenuItem className={`gap-2 cursor-pointer ${sortColuna === "familia" && sortDirecao === "desc" ? "text-primary" : ""}`} onClick={() => forcarSort("familia", "desc")}><ArrowDown size={13} />Z → A</DropdownMenuItem>
                      {sortColuna === "familia" && <><DropdownMenuSeparator /><DropdownMenuItem className="gap-2 cursor-pointer text-muted-foreground" onClick={() => { setSortColuna(null); setPaginaAtual(0); }}><X size={13} />Limpar</DropdownMenuItem></>}
                    </DropdownMenuContent>
                  </DropdownMenu>
                </th>
                {/* Tipo — filtro + sort */}
                <th className="px-4 md:px-6 py-4">
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <button className="flex items-center gap-1.5 text-xs font-bold text-muted-foreground uppercase tracking-wider hover:text-foreground transition-colors">
                        Tipo
                        {filtroTipo ? <FunnelSimple size={11} className="text-primary flex-shrink-0" /> : <SortIcon coluna="tipo" sortColuna={sortColuna} sortDirecao={sortDirecao} />}
                      </button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="start" className="w-44">
                      <DropdownMenuItem className={`gap-2 cursor-pointer ${filtroTipo === "classico" ? "text-primary" : ""}`} onClick={() => { setFiltroTipo(filtroTipo === "classico" ? "" : "classico"); setPaginaAtual(0); }}>Clássico</DropdownMenuItem>
                      <DropdownMenuItem className={`gap-2 cursor-pointer ${filtroTipo === "premium" ? "text-primary" : ""}`} onClick={() => { setFiltroTipo(filtroTipo === "premium" ? "" : "premium"); setPaginaAtual(0); }}>Premium</DropdownMenuItem>
                      <DropdownMenuSeparator />
                      <DropdownMenuItem className={`gap-2 cursor-pointer ${sortColuna === "tipo" && sortDirecao === "asc" ? "text-primary" : ""}`} onClick={() => forcarSort("tipo", "asc")}><ArrowUp size={13} />A → Z</DropdownMenuItem>
                      <DropdownMenuItem className={`gap-2 cursor-pointer ${sortColuna === "tipo" && sortDirecao === "desc" ? "text-primary" : ""}`} onClick={() => forcarSort("tipo", "desc")}><ArrowDown size={13} />Z → A</DropdownMenuItem>
                      {(filtroTipo || sortColuna === "tipo") && <><DropdownMenuSeparator /><DropdownMenuItem className="gap-2 cursor-pointer text-muted-foreground" onClick={() => { setFiltroTipo(""); setSortColuna(null); setPaginaAtual(0); }}><X size={13} />Limpar tudo</DropdownMenuItem></>}
                    </DropdownMenuContent>
                  </DropdownMenu>
                </th>
                {/* Preço — sort numérico */}
                <th className="px-4 md:px-6 py-4 text-right">
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <button className="flex items-center gap-1.5 text-xs font-bold text-muted-foreground uppercase tracking-wider hover:text-foreground transition-colors ml-auto">
                        Preço <SortIcon coluna="preco" sortColuna={sortColuna} sortDirecao={sortDirecao} />
                      </button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end" className="w-44">
                      <DropdownMenuItem className={`gap-2 cursor-pointer ${sortColuna === "preco" && sortDirecao === "asc" ? "text-primary" : ""}`} onClick={() => forcarSort("preco", "asc")}><ArrowUp size={13} />Menor → Maior</DropdownMenuItem>
                      <DropdownMenuItem className={`gap-2 cursor-pointer ${sortColuna === "preco" && sortDirecao === "desc" ? "text-primary" : ""}`} onClick={() => forcarSort("preco", "desc")}><ArrowDown size={13} />Maior → Menor</DropdownMenuItem>
                      {sortColuna === "preco" && <><DropdownMenuSeparator /><DropdownMenuItem className="gap-2 cursor-pointer text-muted-foreground" onClick={() => { setSortColuna(null); setPaginaAtual(0); }}><X size={13} />Limpar</DropdownMenuItem></>}
                    </DropdownMenuContent>
                  </DropdownMenu>
                </th>
                {/* Status + estoque — filtro de status e as duas ordenações, já que a coluna
                    passou a carregar as duas informações. */}
                <th className="px-4 md:px-6 py-4 text-center">
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <button className="flex items-center gap-1.5 text-xs font-bold text-muted-foreground uppercase tracking-wider hover:text-foreground transition-colors mx-auto">
                        Status / Estoque
                        {filtroStatus ? <FunnelSimple size={11} className="text-primary flex-shrink-0" /> : <SortIcon coluna={sortColuna === "quantidade" ? "quantidade" : "status"} sortColuna={sortColuna} sortDirecao={sortDirecao} />}
                      </button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="center" className="w-44">
                      {(["ativo", "pausado", "encerrado", "rascunho"] as StatusAnuncio[]).map((s) => (
                        <DropdownMenuItem key={s} className={`gap-2 cursor-pointer ${filtroStatus === s ? "text-primary" : ""}`} onClick={() => { setFiltroStatus(filtroStatus === s ? "" : s); setPaginaAtual(0); }}>
                          {STATUS_LABEL[s]}
                        </DropdownMenuItem>
                      ))}
                      <DropdownMenuSeparator />
                      <DropdownMenuItem className={`gap-2 cursor-pointer ${sortColuna === "status" && sortDirecao === "asc" ? "text-primary" : ""}`} onClick={() => forcarSort("status", "asc")}><ArrowUp size={13} />Status A → Z</DropdownMenuItem>
                      <DropdownMenuItem className={`gap-2 cursor-pointer ${sortColuna === "status" && sortDirecao === "desc" ? "text-primary" : ""}`} onClick={() => forcarSort("status", "desc")}><ArrowDown size={13} />Status Z → A</DropdownMenuItem>
                      <DropdownMenuItem className={`gap-2 cursor-pointer ${sortColuna === "quantidade" && sortDirecao === "asc" ? "text-primary" : ""}`} onClick={() => forcarSort("quantidade", "asc")}><ArrowUp size={13} />Estoque menor → maior</DropdownMenuItem>
                      <DropdownMenuItem className={`gap-2 cursor-pointer ${sortColuna === "quantidade" && sortDirecao === "desc" ? "text-primary" : ""}`} onClick={() => forcarSort("quantidade", "desc")}><ArrowDown size={13} />Estoque maior → menor</DropdownMenuItem>
                      {(filtroStatus || sortColuna === "status" || sortColuna === "quantidade") && <><DropdownMenuSeparator /><DropdownMenuItem className="gap-2 cursor-pointer text-muted-foreground" onClick={() => { setFiltroStatus(""); setSortColuna(null); setPaginaAtual(0); }}><X size={13} />Limpar tudo</DropdownMenuItem></>}
                    </DropdownMenuContent>
                  </DropdownMenu>
                </th>
                <th className="px-4 md:px-6 py-4">
                  <span className="block text-right text-xs font-bold text-muted-foreground uppercase tracking-wider">Ações</span>
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {carregando ? (
                <TableLoadingRow colSpan={6} texto="Carregando anúncios..." />
              ) : listaExibida.length === 0 ? (
                <TableEmptyRow
                  colSpan={6}
                  icone={Megaphone}
                  titulo={anuncios.length === 0 ? "Nenhum anúncio encontrado" : "Nenhum resultado para os filtros aplicados"}
                  dica={anuncios.length === 0 ? (
                    <>Conecte a conta do Mercado Livre em <span className="font-medium">Configurações</span> para importar seus anúncios.</>
                  ) : undefined}
                  acao={anuncios.length === 0 && mlIndisponivel ? (
                    <Link to="/configuracoes?aba=conexoes">
                      <Button className="rounded-xl">
                        <PlugsConnected size={17} />
                        Ir para Configurações
                      </Button>
                    </Link>
                  ) : undefined}
                />
              ) : (
                listaExibidaPaginada.map((anuncio) => (
                  <tr
                    key={anuncio.id_anuncio}
                    className={`hover:bg-muted/50 transition-colors ${
                      anuncio.status_anuncio === "encerrado" ? "opacity-55" : ""
                    }`}
                  >
                    {/* Anúncio — miniatura na altura da linha, como na listagem do próprio ML.
                        object-contain para a foto não sair cortada nem esticada quando não for
                        quadrada; o padding dá a folga entre a imagem e a borda do quadro. */}
                    <td className="px-4 md:px-6 py-2">
                      <div className="flex items-center gap-3.5">
                        <div className="h-21 w-21 rounded-xl bg-background border border-border flex-shrink-0 overflow-hidden p-1">
                          {anuncio.thumbnail ? (
                            <img
                              src={anuncio.thumbnail}
                              alt={anuncio.titulo_anuncio}
                              className="h-full w-full object-contain rounded-lg"
                              loading="lazy"
                              onError={(e) => {
                                (e.target as HTMLImageElement).style.display = "none";
                              }}
                            />
                          ) : (
                            <div className="h-full w-full flex items-center justify-center">
                              <Megaphone className="h-6 w-6 text-border" />
                            </div>
                          )}
                        </div>
                        <div className="min-w-0 flex flex-col gap-0.5">
                          <p
                            className="text-sm font-semibold text-foreground leading-snug line-clamp-2 max-w-[200px] md:max-w-[320px]"
                            title={anuncio.titulo_anuncio}
                          >
                            {anuncio.titulo_anuncio}
                          </p>
                          <div className="flex items-center gap-2 text-[11px] text-muted-foreground">
                            <span className="font-mono tracking-tight">{anuncio.codigo_anuncio}</span>
                            {anuncio.total_variacoes > 0 && (
                              <span className="inline-flex items-center gap-1 font-medium text-primary">
                                <Stack size={11} weight="bold" />
                                {anuncio.total_variacoes} variações
                              </span>
                            )}
                          </div>
                        </div>
                      </div>
                    </td>

                    {/* Família / Produto vinculado */}
                    <td className="px-4 md:px-6 py-2 hidden md:table-cell">
                      {anuncio.tipo_origem_anuncio === "importado" ? (
                        <div className="flex items-center gap-1.5">
                          {anuncio.nome_familia ? (
                            <>
                              <span className="text-xs text-info-foreground bg-info px-2 py-0.5 rounded font-medium truncate max-w-[100px]" title={anuncio.nome_familia}>
                                {anuncio.nome_familia}
                              </span>
                              <button
                                onClick={() => abrirModal(anuncio)}
                                disabled={mlIndisponivel}
                                title={mlIndisponivel ? semML : "Alterar vínculo"}
                                className="p-1 rounded text-muted-foreground hover:text-modamym-green hover:bg-primary/10 transition-colors disabled:opacity-40 disabled:hover:text-muted-foreground disabled:hover:bg-transparent disabled:cursor-not-allowed"
                              >
                                <LinkIcon className="h-3.5 w-3.5" />
                              </button>
                            </>
                          ) : anuncio.nome_produto ? (
                            <>
                              <span className="text-xs text-primary/80 bg-primary/10 px-2 py-0.5 rounded font-medium truncate max-w-[100px]" title={anuncio.nome_produto}>
                                {anuncio.nome_produto}
                              </span>
                              <button
                                onClick={() => abrirModal(anuncio)}
                                disabled={mlIndisponivel}
                                title={mlIndisponivel ? semML : "Alterar vínculo"}
                                className="p-1 rounded text-muted-foreground hover:text-modamym-green hover:bg-primary/10 transition-colors disabled:opacity-40 disabled:hover:text-muted-foreground disabled:hover:bg-transparent disabled:cursor-not-allowed"
                              >
                                <LinkIcon className="h-3.5 w-3.5" />
                              </button>
                            </>
                          ) : (
                            <button
                              onClick={() => abrirModal(anuncio)}
                              disabled={mlIndisponivel}
                              className="flex items-center gap-1 text-xs text-muted-foreground hover:text-modamym-green hover:bg-primary/10 px-2 py-1 rounded transition-colors disabled:opacity-40 disabled:hover:text-muted-foreground disabled:hover:bg-transparent disabled:cursor-not-allowed"
                              title={mlIndisponivel ? semML : "Vincular a família ou produto"}
                            >
                              <LinkBreak className="h-3 w-3" />
                              <span>Vincular</span>
                            </button>
                          )}
                        </div>
                      ) : (
                        <span className="text-[12px] text-muted-foreground">—</span>
                      )}
                    </td>

                    {/* Tipo */}
                    <td className="px-4 md:px-6 py-2">
                      <span className={`text-[12px] font-medium ${anuncio.tipo_anuncio === "premium" ? "text-warning-foreground" : "text-muted-foreground"}`}>
                        {TIPO_ANUNCIO_LABEL[anuncio.tipo_anuncio]}
                      </span>
                    </td>

                    {/* Preço — com custo e margem embaixo quando o anúncio tem produto vinculado */}
                    <td className="px-4 md:px-6 py-2 text-right">
                      <div className="flex flex-col items-end gap-0.5">
                        <span className="text-[13px] md:text-sm font-bold text-foreground">
                          {anuncio.preco_maximo !== null && anuncio.preco_maximo !== anuncio.preco_minimo
                            ? `${formatarPreco(anuncio.preco_minimo)} – ${formatarPreco(anuncio.preco_maximo)}`
                            : formatarPreco(anuncio.preco_minimo)}
                        </span>
                        {(() => {
                          const margem = calcularMargem(anuncio, tarifas);
                          if (!margem) return null;

                          if (margem.tipo === "estimado") {
                            return (
                              <Tooltip>
                                <TooltipTrigger asChild>
                                  <span className="inline-flex items-center gap-1 text-[11px] text-muted-foreground border-b border-dotted border-muted-foreground/40 cursor-default">
                                    <Calculator size={11} />
                                    custo estimado {margem.custo}
                                  </span>
                                </TooltipTrigger>
                                <TooltipContent side="left" className="text-xs">
                                  Este anúncio não tem produto do sistema vinculado. O custo veio de
                                  uma regra aplicada no Financeiro, não de cadastro — é média do que
                                  foi atribuído às vendas dele.
                                </TooltipContent>
                              </Tooltip>
                            );
                          }

                          if (margem.tipo === "sem-custo") {
                            return (
                              <Tooltip>
                                <TooltipTrigger asChild>
                                  <span className="inline-flex items-center gap-1 text-[11px] text-muted-foreground/70 border-b border-dotted border-muted-foreground/40 cursor-default">
                                    <Warning size={11} />
                                    sem custo
                                  </span>
                                </TooltipTrigger>
                                <TooltipContent side="left" className="text-xs">
                                  O produto vinculado está sem custo cadastrado, então o lucro deste
                                  anúncio não pode ser calculado — nem aqui, nem no Financeiro.
                                </TooltipContent>
                              </Tooltip>
                            );
                          }

                          return (
                            <Tooltip>
                              <TooltipTrigger asChild>
                                <span className="text-[11px] text-muted-foreground whitespace-nowrap cursor-default">
                                  Custo {margem.custo}
                                  {margem.lucro && (
                                    <span className={margem.positivo ? "text-primary" : "text-destructive"}>
                                      {" · "}{margem.lucro}
                                    </span>
                                  )}
                                </span>
                              </TooltipTrigger>
                              <TooltipContent side="left" className="text-xs">
                                <div className="flex flex-col gap-1.5 py-0.5">
                                  {margem.pontas.map((ponta) => (
                                    <div key={ponta.preco} className="flex flex-col gap-0.5">
                                      <div className="flex justify-between gap-4">
                                        <span className="opacity-70">Preço</span>
                                        <span className="font-semibold">{formatarPreco(ponta.preco)}</span>
                                      </div>
                                      <div className="flex justify-between gap-4">
                                        <span className="opacity-70">Custo</span>
                                        <span className="font-semibold">− {formatarPreco(ponta.custo)}</span>
                                      </div>
                                      <div className="flex justify-between gap-4">
                                        <span className="opacity-70">Tarifa ML</span>
                                        <span className="font-semibold">
                                          {ponta.tarifa !== null ? `− ${formatarPreco(ponta.tarifa)}` : "indisponível"}
                                        </span>
                                      </div>
                                      <div className="flex justify-between gap-4 border-t border-background/20 pt-0.5">
                                        <span className="opacity-70">Lucro por unidade</span>
                                        <span className="font-semibold">
                                          {ponta.lucro !== null && ponta.percentual !== null
                                            ? `${formatarPreco(ponta.lucro)} (${ponta.percentual.toFixed(1)}%)`
                                            : "—"}
                                        </span>
                                      </div>
                                    </div>
                                  ))}
                                  <p className="opacity-70 max-w-[13rem]">
                                    Tarifa consultada no Mercado Livre para este preço, tipo de anúncio e
                                    categoria. Frete e impostos não entram na conta.
                                  </p>
                                </div>
                              </TooltipContent>
                            </Tooltip>
                          );
                        })()}
                      </div>
                    </td>

                    {/* Status + estoque na mesma célula: são a mesma pergunta ("dá para vender
                        isso agora?") e ocupavam duas colunas para dizer uma coisa só. */}
                    <td className="px-4 md:px-6 py-2 text-center">
                      <div className="flex flex-col items-center gap-1">
                        <span className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-semibold ${STATUS_CLASS[anuncio.status_anuncio]}`}>
                          {STATUS_LABEL[anuncio.status_anuncio]}
                        </span>
                        <span className={`text-[11px] font-semibold ${anuncio.quantidade_total === 0 ? "text-destructive" : "text-muted-foreground"}`}>
                          {anuncio.quantidade_total === 0 ? "sem estoque" : `${anuncio.quantidade_total} un.`}
                        </span>
                      </div>
                    </td>

                    {/* Ações */}
                    <td className="px-4 md:px-6 py-2 text-right">
                      <div className="flex justify-end items-center gap-1.5">
                        {anuncio.permalink_anuncio ? (
                          <a href={anuncio.permalink_anuncio} target="_blank" rel="noopener noreferrer">
                            <Button variant="outline" size="icon" className="h-8 w-8 text-muted-foreground hover:text-foreground hover:bg-muted border-border" title="Ver no Mercado Livre">
                              <ArrowSquareOut size={15} />
                            </Button>
                          </a>
                        ) : (
                          <Button variant="outline" size="icon" className="h-8 w-8 text-muted-foreground/40 border-border/50 cursor-not-allowed" disabled title="Sem link disponível">
                            <ArrowSquareOut size={15} />
                          </Button>
                        )}

                        <DropdownMenu>
                          <DropdownMenuTrigger asChild disabled={mlIndisponivel}>
                            <Button
                              variant="outline"
                              size="icon"
                              disabled={mlIndisponivel}
                              title={mlIndisponivel ? semML : undefined}
                              className="h-8 w-8 text-muted-foreground hover:text-foreground hover:bg-muted border-border disabled:opacity-40"
                            >
                              <DotsThreeVertical size={15} />
                            </Button>
                          </DropdownMenuTrigger>
                          <DropdownMenuContent align="end" className="w-40">
                            {anuncio.status_anuncio === "ativo" ? (
                              <DropdownMenuItem className="gap-2 cursor-pointer" onClick={() => alterarStatus(anuncio, "pausado")}>
                                <PauseCircle size={14} />
                                Pausar
                              </DropdownMenuItem>
                            ) : anuncio.status_anuncio === "pausado" ? (
                              <DropdownMenuItem
                                className="gap-2 cursor-pointer"
                                disabled={anuncio.quantidade_total === 0}
                                title={anuncio.quantidade_total === 0 ? "Sem estoque: informe uma quantidade antes de ativar" : undefined}
                                onClick={() => alterarStatus(anuncio, "ativo")}
                              >
                                <PlayCircle size={14} />
                                Ativar
                              </DropdownMenuItem>
                            ) : null}
                            <DropdownMenuItem className="gap-2 cursor-pointer" onClick={() => navigate(`/anuncios/editar/${anuncio.id_anuncio}`)}>
                              <PencilSimple size={14} />
                              Editar
                            </DropdownMenuItem>
                            <DropdownMenuSeparator />
                            {/* A API do ML exige encerrar antes de excluir, e o backend cobra a mesma
                                ordem: "Excluir" só aparece para quem já está encerrado. Rascunho
                                nunca foi ao ML, mas passa pelo mesmo caminho para não ficar sem
                                nenhuma saída — encerrá-lo só mexe no banco local. */}
                            {/* variant="destructive" em vez de classes soltas: no hover o item
                                padrão pinta TODOS os filhos com a cor de destaque (regra
                                focus:**:text-accent-foreground do componente), e o ícone destrutivo
                                sumia no fundo claro. A variante já trata texto e ícone juntos. */}
                            {anuncio.status_anuncio === "encerrado" ? (
                              <DropdownMenuItem
                                variant="destructive"
                                className="gap-2 cursor-pointer"
                                onClick={() => setExcluirAlvo(anuncio)}
                              >
                                <Trash size={14} />
                                Excluir
                              </DropdownMenuItem>
                            ) : (
                              <DropdownMenuItem
                                variant="destructive"
                                className="gap-2 cursor-pointer"
                                onClick={() => setEncerrarAlvo(anuncio)}
                              >
                                <XCircle size={14} />
                                Encerrar
                              </DropdownMenuItem>
                            )}
                          </DropdownMenuContent>
                        </DropdownMenu>
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>

        {/* Footer */}
        {!carregando && listaExibida.length > parseInt(anunciosPorPagina) && (
          <div className="px-4 md:px-6 py-4 border-t border-border flex items-center text-sm bg-sidebar">
            <div className="flex items-center justify-between gap-4 w-full">
              <Field orientation="horizontal" className="w-fit">
                <FieldLabel htmlFor="select-ad-per-page">Por página</FieldLabel>
                <select
                  id="select-ad-per-page"
                  value={anunciosPorPagina}
                  onChange={(e) => { setAnunciosPorPagina(e.target.value); setPaginaAtual(0); }}
                  className="h-8 px-2 text-sm border border-border rounded-lg bg-background"
                >
                  <option value="20">20</option>
                  <option value="50">50</option>
                  <option value="100">100</option>
                </select>
              </Field>
              <Pagination className="mx-0 w-auto">
                <PaginationContent>
                  <PaginationItem>
                    <PaginationPrevious text="Anterior"
                      className={`${offsetAd === 0 && "cursor-not-allowed pointer-events-none border-none"} border border-ring cursor-pointer`}
                      onClick={() => { if (paginaAtual > 0) setPaginaAtual((p) => p - 1); }}
                    />
                  </PaginationItem>
                  <PaginationItem>
                    <PaginationNext text="Próximo"
                      className={`${limitAd >= listaExibida.length && "cursor-not-allowed pointer-events-none border-none"} border border-ring cursor-pointer`}
                      onClick={() => { if (limitAd < listaExibida.length) setPaginaAtual((p) => p + 1); }}
                    />
                  </PaginationItem>
                </PaginationContent>
              </Pagination>
            </div>
          </div>
        )}
      </div>
      </TooltipProvider>

      {/* Modal vincular */}
      {modalAnuncio && (
        <ModalVincularFamilia
          anuncio={modalAnuncio}
          vinculos={vinculosDisponiveis}
          onConfirm={(tipo, id) => vincular(modalAnuncio.id_anuncio, tipo, id)}
          onClose={() => setModalAnuncio(null)}
        />
      )}

      {/* Confirmar encerramento */}
      <Dialog open={!!encerrarAlvo} onOpenChange={(v) => { if (!v && !encerrando) setEncerrarAlvo(null); }}>
        <DialogContent className="max-w-md rounded-2xl p-0 overflow-hidden gap-0">
          <DialogHeader className="px-6 pt-6 pb-4 border-b border-border">
            <DialogTitle className="text-base font-semibold text-foreground flex items-center gap-2">
              <XCircle size={16} className="text-destructive" />
              Encerrar Anúncio
            </DialogTitle>
            <p className="text-sm text-muted-foreground truncate mt-1" title={encerrarAlvo?.titulo_anuncio}>
              {encerrarAlvo?.titulo_anuncio}
            </p>
          </DialogHeader>

          <div className="px-6 py-5 text-sm text-muted-foreground">
            {encerrarAlvo?.status_anuncio === "rascunho" ? (
              <>
                O rascunho será marcado como encerrado. Ele nunca foi publicado, então nada muda no
                Mercado Livre — e a partir daí ele pode ser excluído deste sistema.
              </>
            ) : (
              <>
                O anúncio será encerrado no Mercado Livre e deixará de ser exibido aos compradores.
                O histórico de vendas é preservado. Para voltar a vender, será necessário republicá-lo.
              </>
            )}
          </div>

          <DialogFooter className="px-6 py-4 border-t border-border bg-muted flex justify-end gap-2">
            <Button variant="destructive" onClick={confirmarEncerramento} disabled={encerrando}>
              {encerrando ? "Encerrando..." : "Encerrar"}
            </Button>
            <Button variant="outline" onClick={() => setEncerrarAlvo(null)} disabled={encerrando}>
              Cancelar
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Confirmar exclusão definitiva (apaga no ML e aqui) */}
      <Dialog open={!!excluirAlvo} onOpenChange={(v) => { if (!v && !excluindo) setExcluirAlvo(null); }}>
        <DialogContent className="max-w-md rounded-2xl p-0 overflow-hidden gap-0">
          <DialogHeader className="px-6 pt-6 pb-4 border-b border-border">
            <DialogTitle className="text-base font-semibold text-foreground flex items-center gap-2">
              <Trash size={16} className="text-destructive" />
              Excluir Anúncio
            </DialogTitle>
            <p className="text-sm text-muted-foreground truncate mt-1" title={excluirAlvo?.titulo_anuncio}>
              {excluirAlvo?.titulo_anuncio}
            </p>
          </DialogHeader>

          <div className="px-6 py-5 text-sm text-muted-foreground">
            O anúncio será apagado de vez no Mercado Livre e removido deste sistema, junto com suas
            variações e imagens. Essa ação não tem volta: o anúncio não poderá ser republicado nem
            voltará em uma próxima sincronização.
          </div>

          <DialogFooter className="px-6 py-4 border-t border-border bg-muted flex justify-end gap-2">
            <Button variant="destructive" onClick={confirmarExclusao} disabled={excluindo}>
              {excluindo ? "Excluindo..." : "Excluir"}
            </Button>
            <Button variant="outline" onClick={() => setExcluirAlvo(null)} disabled={excluindo}>
              Cancelar
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
};

export default Ads;
