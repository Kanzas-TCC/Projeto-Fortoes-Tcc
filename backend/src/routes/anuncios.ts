import { Router, raw } from "express";
import {
    consultarTarifa,
    consultarTarifasLote,
    alterarStatus,
    autenticarMercadoLivre,
    buscarAnuncio,
    criar,
    detalharAnuncio,
    editar,
    enviarImagem,
    excluir,
    gerarUrlAutorizacao,
    iniciarLoginMercadoLivre,
    listarAnuncios,
    listarAnunciosML,
    listarGradesAnuncio,
    listarTabelasMedidas,
    criarTabelaMedidas,
    excluirTabelaMedidas,
    listarVinculosDisponiveis,
    renovarAutenticacaoMercadoLivre,
    sincronizarML,
    sincronizarUm,
    validar,
    vincular,
} from "../controllers/anuncios.js";
import { exigirAutenticacao } from "../middlewares/autenticacao.js";
import { exigirMercadoLivreConectado } from "../middlewares/mercadoLivre.js";

const route = Router();

// OAuth
route.get("/autorizacao", exigirAutenticacao, gerarUrlAutorizacao);
route.get("/login", exigirAutenticacao, iniciarLoginMercadoLivre);
route.get("/callback", autenticarMercadoLivre);
route.post("/token/renovar", exigirAutenticacao, renovarAutenticacaoMercadoLivre);

// Anúncios locais (banco). Ler o acervo continua liberado sem conta conectada: é o que permite
// à tela mostrar os anúncios esmaecidos e explicar que falta reconectar.
route.get("/", exigirAutenticacao, listarAnuncios);
route.post("/", exigirAutenticacao, exigirMercadoLivreConectado, criar);
// Mesma checagem da criação, sem publicar: usada pela tela antes de avançar para a revisão.
route.post("/validar", exigirAutenticacao, exigirMercadoLivreConectado, validar);
route.get("/vinculos-disponiveis", exigirAutenticacao, listarVinculosDisponiveis);

// Integração ML
route.get("/ml", exigirAutenticacao, exigirMercadoLivreConectado, listarAnunciosML);
route.post("/sincronizar-ml", exigirAutenticacao, exigirMercadoLivreConectado, sincronizarML);
route.post("/:id/sincronizar", exigirAutenticacao, exigirMercadoLivreConectado, sincronizarUm);
route.patch("/:id/vincular", exigirAutenticacao, exigirMercadoLivreConectado, vincular);

// Edição local + sincronização com o ML
route.post(
    "/imagens",
    exigirAutenticacao,
    exigirMercadoLivreConectado,
    raw({ type: ["image/jpeg", "image/png"], limit: "10mb" }),
    enviarImagem,
);
// Antes de "/:id" para o Express não tratar "tarifa"/"grades" como id de anúncio.
route.get("/tarifa", exigirAutenticacao, exigirMercadoLivreConectado, consultarTarifa);
route.post("/tarifas", exigirAutenticacao, exigirMercadoLivreConectado, consultarTarifasLote);
route.get("/grades", exigirAutenticacao, exigirMercadoLivreConectado, listarGradesAnuncio);
// Tela de tabelas de medidas: lista o que a conta tem no domínio e cria uma nova.
route.get("/tabelas-medidas", exigirAutenticacao, exigirMercadoLivreConectado, listarTabelasMedidas);
route.post("/tabelas-medidas", exigirAutenticacao, exigirMercadoLivreConectado, criarTabelaMedidas);
route.delete("/tabelas-medidas/:id", exigirAutenticacao, exigirMercadoLivreConectado, excluirTabelaMedidas);
route.get("/:id/detalhe", exigirAutenticacao, detalharAnuncio);
route.put("/:id", exigirAutenticacao, exigirMercadoLivreConectado, editar);
route.patch("/:id/status", exigirAutenticacao, exigirMercadoLivreConectado, alterarStatus);
route.delete("/:id", exigirAutenticacao, exigirMercadoLivreConectado, excluir);

route.get("/:id", exigirAutenticacao, buscarAnuncio);

export default route;
