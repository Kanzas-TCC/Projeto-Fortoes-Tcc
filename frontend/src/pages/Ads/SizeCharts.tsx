import { useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import toast from "react-hot-toast";
import { ArrowLeft, Copy, Plus, Trash, Ruler } from "@phosphor-icons/react";

import { Button } from "@/components/ui/button";
import type { GradeAnuncioModel, ModeloGradeModel, TabelasMedidasModel } from "@/model/anuncioModel";

// Tabelas de medidas (guia de tamanhos) da conta do Mercado Livre. A tabela é do **domínio** do
// catálogo ("MLB-PANTS"), não da categoria: uma tabela de calça vale para toda categoria de calça,
// e o que separa uma tabela da outra é o gênero. Por isso não há "escolher categorias" aqui — o
// domínio vem do produto que originou a visita. A marca entra na busca porque o ML a exige como
// filtro, mas não restringe nada: a tabela não guarda marca.
//
// Criar e excluir existem; **editar não**. A API do Mercado Livre só oferece criar a tabela e
// acrescentar linha, então corrigir uma medida errada significa criar outra tabela. Daí o aviso
// antes de gravar.

type LinhaForm = { tamanho: string; medidas: Record<string, string> };

const linhaVazia = (): LinhaForm => ({ tamanho: "", medidas: {} });

const SizeCharts = () => {
  const [params] = useSearchParams();
  const ids = params.get("ids") ?? "";

  const [dados, setDados] = useState<TabelasMedidasModel | null>(null);
  const [carregando, setCarregando] = useState(true);
  const [salvando, setSalvando] = useState(false);

  const [genero, setGenero] = useState(params.get("template") ?? "");
  const [nome, setNome] = useState("");
  const [linhas, setLinhas] = useState<LinhaForm[]>([linhaVazia()]);
  const [mostrarOpcionais, setMostrarOpcionais] = useState(false);

  const modelo: ModeloGradeModel | null = dados?.modelo ?? null;
  const generos = modelo?.atributo_template?.valores ?? [];
  const nomeTemplate = modelo?.atributo_template?.nome_atributo ?? "Gênero";
  const colunasLista = modelo?.colunas_lista ?? [];
  const colunasObrigatorias = (modelo?.colunas_medida ?? []).filter((c) => c.obrigatorio);
  const colunasOpcionais = (modelo?.colunas_medida ?? []).filter((c) => !c.obrigatorio);
  const colunasVisiveis = mostrarOpcionais ? [...colunasObrigatorias, ...colunasOpcionais] : colunasObrigatorias;

  // Busca pura, sem tocar em estado: é o que o efeito usa para não disparar render em cascata.
  async function buscarTabelas(templateEscolhido?: string): Promise<TabelasMedidasModel> {
    const query = new URLSearchParams({ ids });
    if (templateEscolhido) query.set("template", templateEscolhido);
    const res = await fetch(`/api/anuncios/tabelas-medidas?${query}`, { credentials: "include" });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || "Erro ao carregar as tabelas de medidas.");
    return data as TabelasMedidasModel;
  }

  // Recarga disparada por ação do usuário (trocou o gênero, acabou de criar uma tabela).
  async function carregar(templateEscolhido?: string) {
    setCarregando(true);
    try {
      setDados(await buscarTabelas(templateEscolhido));
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Erro ao carregar as tabelas de medidas.");
    } finally {
      setCarregando(false);
    }
  }

  useEffect(() => {
    if (!ids) return;
    let cancelado = false;

    (async () => {
      try {
        const data = await buscarTabelas(params.get("template") ?? undefined);
        if (cancelado) return;
        setDados(data);
        setGenero((atual) => atual || data.modelo?.atributo_template?.valores[0] || "");
      } catch (err) {
        if (!cancelado) toast.error(err instanceof Error ? err.message : "Erro ao carregar as tabelas de medidas.");
      } finally {
        if (!cancelado) setCarregando(false);
      }
    })();

    return () => { cancelado = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ids]);

  // Copia os tamanhos e as medidas de uma tabela que já existe. É como se "aplica" uma tabela a
  // outro gênero: o Mercado Livre não compartilha a mesma tabela entre gêneros, então o que dá
  // para fazer é criar uma nova com o mesmo conteúdo.
  function copiarDe(codigoGrade: string) {
    const grade = (dados?.grades ?? []).find((g) => g.codigo_grade_ml === codigoGrade);
    if (!grade) return;

    setNome(`${grade.nome_grade} (${genero || "novo gênero"})`);
    setLinhas(
      grade.linhas.map((l) => ({
        tamanho: l.tamanho ?? "",
        // As medidas da tabela de origem vêm como texto pronto ("88 cm"); o backend aceita com ou
        // sem a unidade. Copiar só os tamanhos já resolve a maior parte dos casos, então medidas
        // ficam em branco quando a linha de origem não as expõe individualmente.
        medidas: {},
      })),
    );
    toast.success(`Tamanhos de "${grade.nome_grade}" copiados. Confira as medidas antes de salvar.`);
  }

  async function excluir(codigoGrade: string, nomeGrade: string) {
    if (!window.confirm(`Excluir a tabela "${nomeGrade}"? O Mercado Livre só remove se nenhum anúncio estiver usando ela.`)) return;

    const toastId = toast.loading("Excluindo no Mercado Livre...");
    try {
      const res = await fetch(`/api/anuncios/tabelas-medidas/${codigoGrade}`, { method: "DELETE", credentials: "include" });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Erro ao excluir a tabela.");
      toast.success("Tabela enviada para exclusão.", { id: toastId });
      // O ML confere o vínculo com anúncios por conta própria e avisa o que vai acontecer.
      if (data.aviso_mercado_livre) toast(data.aviso_mercado_livre, { duration: 10000, icon: "ℹ️" });
      carregar(genero);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Erro ao excluir a tabela.", { id: toastId });
    }
  }

  async function salvar() {
    if (!genero) {
      toast.error(`Escolha o ${nomeTemplate.toLowerCase()} da tabela.`);
      return;
    }
    if (!nome.trim()) {
      toast.error("Dê um nome à tabela (é o que aparece no anúncio).");
      return;
    }
    const preenchidas = linhas.filter((l) => l.tamanho.trim());
    if (preenchidas.length === 0) {
      toast.error("Adicione ao menos um tamanho.");
      return;
    }

    setSalvando(true);
    const toastId = toast.loading("Criando a tabela no Mercado Livre...");
    try {
      const res = await fetch("/api/anuncios/tabelas-medidas", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({
          ids_produtos: ids.split(",").map(Number),
          nome_grade: nome.trim(),
          valor_template: genero,
          linhas: preenchidas,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.details?.message || data.error || "Erro ao criar a tabela.");

      toast.success("Tabela criada. Volte ao anúncio e clique em \"Atualizar\" no cartão Tabela de Medidas.", { id: toastId, duration: 9000 });
      setNome("");
      setLinhas([linhaVazia()]);

      // A busca do ML leva alguns segundos para indexar a tabela nova (medido: aparece entre 0 e 5s
      // depois de criada). Mostra na hora o que o POST devolveu, para a lista não parecer vazia, e
      // recarrega em seguida para pegar a versão do servidor.
      const nova = data.grade as GradeAnuncioModel | undefined;
      if (nova) {
        setDados((prev) => (prev ? { ...prev, grades: [...prev.grades, { ...nova, valor_template: genero }] } : prev));
      }
      setTimeout(() => carregar(genero), 6000);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Erro ao criar a tabela.", { id: toastId });
    } finally {
      setSalvando(false);
    }
  }

  if (!ids) {
    return (
      <div className="px-4 py-6 md:p-8 flex-1 w-full mx-auto max-w-3xl">
        <div className="mb-4 flex items-center gap-3">
          <Link to="/anuncios">
            <Button variant="outline" size="icon" className="rounded-xl h-10 w-10">
              <ArrowLeft size={18} />
            </Button>
          </Link>
          <h1 className="text-lg font-bold text-foreground flex items-center gap-2">
            <Ruler size={20} /> Tabelas de Medidas
          </h1>
        </div>
        <div className="bg-card rounded-2xl border border-border shadow-sm p-6 text-sm leading-relaxed text-muted-foreground">
          <p className="font-semibold text-foreground mb-2">Abra esta tela a partir de um anúncio de roupa.</p>
          <p>
            A tabela de medidas não é de um produto nem de uma categoria: ela é de um <strong>tipo de peça</strong> no
            catálogo do Mercado Livre (calça, camiseta, calçado). Esta tela precisa saber de qual tipo você está
            falando, e quem responde isso é o produto — pela categoria dele o Mercado Livre diz o tipo.
          </p>
          <p className="mt-3">
            Vá em <Link to="/anuncios/criar" className="font-semibold text-primary underline">criar um anúncio</Link>,
            escolha o produto e use o link "Gerenciar tabelas de medidas" no cartão Tabela de Medidas.
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="px-4 py-6 md:p-8 pb-24 md:pb-8 flex-1 w-full mx-auto max-w-5xl">
      <div className="mb-4 flex items-center gap-3">
        <Link to="/anuncios">
          <Button variant="outline" size="icon" className="rounded-xl h-10 w-10">
            <ArrowLeft size={18} />
          </Button>
        </Link>
        <div>
          <h1 className="text-lg font-bold text-foreground flex items-center gap-2">
            <Ruler size={20} /> Tabelas de Medidas
          </h1>
          <p className="text-xs text-muted-foreground">
            Guia de tamanhos do Mercado Livre para {dados?.dominio_ml ?? "este tipo de peça"}. Vale para todas as
            categorias desse tipo — o que muda de uma tabela para outra é o {nomeTemplate.toLowerCase()}.
          </p>
        </div>
      </div>

      {/* Sem esta explicação a tela não se sustenta sozinha: ela mostra tabelas de um "domínio" que
          o usuário nunca escolheu e que não aparece em lugar nenhum do sistema. */}
      <div className="bg-muted/50 rounded-2xl border border-border p-5 mb-5 text-xs leading-relaxed text-muted-foreground">
        <p className="text-sm font-bold text-foreground mb-2">Como funciona</p>
        <dl className="flex flex-col gap-2">
          <div>
            <dt className="font-semibold text-foreground inline">Por que existe: </dt>
            <dd className="inline">
              o Mercado Livre não publica roupa sem um guia de tamanhos. Sem tabela, a publicação volta com
              "Attribute [SIZE_GRID_ID] is missing" — não é exigência deste sistema, é do Mercado Livre.
            </dd>
          </div>
          <div>
            <dt className="font-semibold text-foreground inline">Onde ela fica: </dt>
            <dd className="inline">
              na sua conta do Mercado Livre, não aqui. Esta tela cria, lista e exclui lá; aqui o anúncio guarda só o
              código da tabela escolhida. Tabelas criadas direto no site do Mercado Livre também aparecem nesta lista.
            </dd>
          </div>
          <div>
            <dt className="font-semibold text-foreground inline">Não é por produto nem por categoria: </dt>
            <dd className="inline">
              é por <strong>tipo de peça</strong> ({dados?.dominio_ml ?? "domínio do catálogo"}) e por{" "}
              <strong>{nomeTemplate.toLowerCase()}</strong>. Uma tabela de calça feminina <em>pode</em> ser usada em qualquer
              calça feminina sua; a mesma tabela não atende outro {nomeTemplate.toLowerCase()}. O domínio define quais
              colunas a tabela tem, não quantas tabelas existem: dá para ter várias no mesmo tipo de peça e gênero.
              A marca <em>não</em> separa tabelas — o Mercado Livre pede a marca na busca, mas a tabela não guarda marca.
            </dd>
          </div>
          <div>
            <dt className="font-semibold text-foreground inline">Quantas você precisa: </dt>
            <dd className="inline">
              no mínimo uma por {nomeTemplate.toLowerCase()} que você vende neste tipo de peça. Mas as medidas da peça
              mudam de modelo para modelo — uma skinny 40 e uma wide leg 40 não têm a mesma largura de quadril —, então
              vale criar uma tabela por modelagem (skinny, wide leg, reta…) e escolher a certa em cada anúncio. Tabela só
              com medidas do corpo pode ser compartilhada; com medidas da peça, só entre peças de mesma modelagem.
            </dd>
          </div>
        </dl>
      </div>

      {carregando ? (
        <p className="text-sm text-muted-foreground">Carregando...</p>
      ) : (
        <>
          {/* Existentes */}
          <div className="bg-card rounded-2xl border border-border shadow-sm overflow-hidden mb-5">
            <div className="px-5 py-4 border-b border-border">
              <div className="text-sm font-bold text-foreground">Tabelas que a conta já tem</div>
              <div className="text-xs text-muted-foreground mt-0.5">
                Criadas aqui ou no site do Mercado Livre. Excluir só funciona em tabela que nenhum anúncio esteja usando.
              </div>
            </div>
            <div className="p-6">
              {(dados?.grades ?? []).length === 0 ? (
                <p className="text-sm text-muted-foreground">Nenhuma tabela nesta conta para este tipo de peça.</p>
              ) : (
                <div className="flex flex-col gap-2">
                  {(dados?.grades ?? []).map((g) => (
                    <div key={g.codigo_grade_ml} className="flex flex-col sm:flex-row sm:items-center gap-3 rounded-lg border border-border p-3">
                      <div className="flex-1 min-w-0">
                        <p className="text-sm font-medium text-foreground">
                          {g.nome_grade}{" "}
                          <span className="text-xs font-normal text-muted-foreground">· {nomeTemplate}: {g.valor_template}</span>
                        </p>
                        <p className="text-[11px] text-muted-foreground">
                          Tamanhos: {g.linhas.map((l) => l.tamanho).filter(Boolean).join(", ") || "—"}
                        </p>
                      </div>
                      <div className="flex-shrink-0 flex items-center gap-4">
                        <button
                          type="button"
                          onClick={() => copiarDe(g.codigo_grade_ml)}
                          className="inline-flex items-center gap-1.5 text-xs font-semibold text-primary hover:underline"
                        >
                          <Copy size={14} /> Copiar tamanhos
                        </button>
                        <button
                          type="button"
                          onClick={() => excluir(g.codigo_grade_ml, g.nome_grade)}
                          className="inline-flex items-center gap-1.5 text-xs font-semibold text-destructive hover:underline"
                        >
                          <Trash size={14} /> Excluir
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>

          {/* Nova tabela */}
          <div className="bg-card rounded-2xl border border-border shadow-sm overflow-hidden mb-5">
            <div className="px-5 py-4 border-b border-border">
              <div className="text-sm font-bold text-foreground">Nova tabela</div>
              <div className="text-xs text-muted-foreground mt-0.5">
                O Mercado Livre não permite corrigir uma tabela depois de criada: dá para excluí-la (se nenhum anúncio a
                usar) e criar outra, mas não editar linha. Confira antes de salvar.
              </div>
            </div>

            <div className="p-6 flex flex-col gap-5">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-bold text-foreground/80 mb-1.5">
                    Nome da tabela <span className="text-destructive">*</span>
                  </label>
                  <input
                    type="text"
                    value={nome}
                    onChange={(e) => setNome(e.target.value)}
                    placeholder="Ex.: Tamanhos calça masculina"
                    className="w-full px-4 py-2.5 border border-border rounded-lg text-sm bg-muted focus:outline-none focus:ring-1 focus:ring-ring"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-foreground/80 mb-1.5">
                    {nomeTemplate} <span className="text-destructive">*</span>
                  </label>
                  <select
                    value={genero}
                    onChange={(e) => { setGenero(e.target.value); carregar(e.target.value); }}
                    className="w-full px-4 py-2.5 border border-border rounded-lg text-sm bg-muted focus:outline-none focus:ring-1 focus:ring-ring"
                  >
                    {generos.map((g) => (
                      <option key={g} value={g}>{g}</option>
                    ))}
                  </select>
                  <p className="text-xs text-muted-foreground mt-1">
                    Uma tabela atende um {nomeTemplate.toLowerCase()} só. Para outro, crie outra (dá para copiar os
                    tamanhos de uma existente acima).
                  </p>
                </div>
              </div>

              <div>
                <div className="flex items-center justify-between mb-2">
                  <label className="text-xs font-bold text-foreground/80">
                    Tamanhos e medidas <span className="text-destructive">*</span>
                  </label>
                  {colunasOpcionais.length > 0 && (
                    <button
                      type="button"
                      onClick={() => setMostrarOpcionais((v) => !v)}
                      className="text-xs font-semibold text-primary hover:underline"
                    >
                      {mostrarOpcionais ? "Mostrar só as obrigatórias" : `Mostrar as outras ${colunasOpcionais.length} medidas`}
                    </button>
                  )}
                </div>

                <div className="overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="text-[11px] uppercase text-muted-foreground">
                        <th className="text-left font-semibold px-2 py-1">Tamanho da etiqueta</th>
                        {colunasLista.map((c) => (
                          <th key={c.codigo_atributo_ml} className="text-left font-semibold px-2 py-1 whitespace-nowrap">
                            {c.nome_atributo}<span className="text-destructive"> *</span>
                          </th>
                        ))}
                        {colunasVisiveis.map((c) => (
                          <th key={c.codigo_atributo_ml} className="text-left font-semibold px-2 py-1 whitespace-nowrap">
                            {c.nome_atributo}{c.obrigatorio ? <span className="text-destructive"> *</span> : null}
                          </th>
                        ))}
                        <th />
                      </tr>
                    </thead>
                    <tbody>
                      {linhas.map((linha, i) => (
                        <tr key={i}>
                          <td className="px-2 py-1">
                            <input
                              type="text"
                              value={linha.tamanho}
                              onChange={(e) => setLinhas((prev) => prev.map((l, j) => (j === i ? { ...l, tamanho: e.target.value } : l)))}
                              placeholder="38"
                              className="w-24 px-3 py-2 border border-border rounded-lg text-sm bg-muted focus:outline-none focus:ring-1 focus:ring-ring"
                            />
                          </td>
                          {colunasLista.map((c) => {
                            // Casa sozinho com o tamanho digitado quando ele está na lista do ML;
                            // fora disso é preciso escolher, e é por isso que a coluna existe aqui.
                            const automatico = c.valores.find((v) => v.toLowerCase() === linha.tamanho.trim().toLowerCase()) ?? "";
                            return (
                              <td key={c.codigo_atributo_ml} className="px-2 py-1">
                                <select
                                  value={linha.medidas[c.codigo_atributo_ml] ?? automatico}
                                  onChange={(e) =>
                                    setLinhas((prev) =>
                                      prev.map((l, j) => (j === i ? { ...l, medidas: { ...l.medidas, [c.codigo_atributo_ml]: e.target.value } } : l)),
                                    )
                                  }
                                  className="w-28 px-2 py-2 border border-border rounded-lg text-sm bg-muted focus:outline-none focus:ring-1 focus:ring-ring"
                                >
                                  <option value="">—</option>
                                  {c.valores.map((v) => (
                                    <option key={v} value={v}>{v}</option>
                                  ))}
                                </select>
                              </td>
                            );
                          })}
                          {colunasVisiveis.map((c) => (
                            <td key={c.codigo_atributo_ml} className="px-2 py-1">
                              <div className="relative">
                                <input
                                  type="text"
                                  inputMode="decimal"
                                  value={linha.medidas[c.codigo_atributo_ml] ?? ""}
                                  onChange={(e) =>
                                    setLinhas((prev) =>
                                      prev.map((l, j) => (j === i ? { ...l, medidas: { ...l.medidas, [c.codigo_atributo_ml]: e.target.value } } : l)),
                                    )
                                  }
                                  placeholder="0"
                                  className="w-28 pl-3 pr-9 py-2 border border-border rounded-lg text-sm bg-muted focus:outline-none focus:ring-1 focus:ring-ring"
                                />
                                <span className="absolute right-2 top-1/2 -translate-y-1/2 text-xs text-muted-foreground pointer-events-none">
                                  {c.unidade ?? "cm"}
                                </span>
                              </div>
                            </td>
                          ))}
                          <td className="px-2 py-1">
                            <button
                              type="button"
                              onClick={() => setLinhas((prev) => (prev.length === 1 ? [linhaVazia()] : prev.filter((_, j) => j !== i)))}
                              className="p-2 text-destructive hover:bg-destructive/10 rounded-lg"
                              title="Remover linha"
                            >
                              <Trash size={14} />
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                <button
                  type="button"
                  onClick={() => setLinhas((prev) => [...prev, linhaVazia()])}
                  className="mt-2 inline-flex items-center gap-1.5 text-xs font-semibold text-primary hover:underline"
                >
                  <Plus size={14} /> Adicionar tamanho
                </button>
              </div>

              <div className="flex justify-end">
                <button
                  type="button"
                  onClick={salvar}
                  disabled={salvando}
                  className="inline-flex items-center gap-2 px-6 py-2.5 bg-primary text-white rounded-xl text-sm font-bold hover:bg-primary/90 disabled:opacity-60"
                >
                  {salvando ? "Criando..." : "Criar tabela no Mercado Livre"}
                </button>
              </div>
            </div>
          </div>
        </>
      )}
    </div>
  );
};

export default SizeCharts;
