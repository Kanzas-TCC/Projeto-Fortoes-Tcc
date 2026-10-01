import { Router } from "express";
import { deletarProduto, editarProduto, editarDadosAnuncioProduto, cadastrarProduto, buscaTodosProdutos, buscarProduto, buscarProdutosParaSku, buscarDependentesProduto, cadastrarPorNFe, uploadXmlNFe } from "../controllers/produtos.js";
import { exigirAutenticacao } from "../middlewares/autenticacao.js";

const route = Router();

route.get("/", exigirAutenticacao, buscaTodosProdutos);
// Precisa vir antes de "/:id" — senão o Express casaria "busca" como valor do parâmetro :id.
route.get("/busca", exigirAutenticacao, buscarProdutosParaSku);
route.get("/:id/dependentes", exigirAutenticacao, buscarDependentesProduto);
route.get("/:id", exigirAutenticacao, buscarProduto);

route.post("/cadastrar", exigirAutenticacao, cadastrarProduto);

// NF-e: processa XML enviado pelo usuário
route.post("/nfe/upload-xml", exigirAutenticacao, uploadXmlNFe);

// NF-e: salva a nota revisada no estoque
route.post("/nfe/cadastrar", exigirAutenticacao, cadastrarPorNFe);

route.put("/editar/:id", exigirAutenticacao, editarProduto);

// Ajuste rápido feito na tela de criação de anúncio (atributos + custo unitário).
route.patch("/:id/dados-anuncio", exigirAutenticacao, editarDadosAnuncioProduto);
route.delete("/deletar/:id", exigirAutenticacao, deletarProduto);

export default route;
