import { Router } from "express";
import {
  buscaTodasCategorias,
  buscarAtributosCategoriaML,
  buscarCategoria,
  buscarCategoriasML,
  buscarDependentes,
  cadastrarCategoria,
  editarCategoria,
  deletarCategoria,
  importarAtributosMercadoLivre,
} from "../controllers/categorias.js";
import { exigirAutenticacao } from "../middlewares/autenticacao.js";

const route = Router();

route.get("/", exigirAutenticacao, buscaTodasCategorias);
route.get("/buscar-ml", exigirAutenticacao, buscarCategoriasML);
route.get("/atributos-ml", exigirAutenticacao, buscarAtributosCategoriaML);
route.get("/:id/dependentes", exigirAutenticacao, buscarDependentes);
route.post("/:id/importar-atributos-ml", exigirAutenticacao, importarAtributosMercadoLivre);
route.get("/:id", exigirAutenticacao, buscarCategoria);
route.post("/cadastrar", exigirAutenticacao, cadastrarCategoria);
route.put("/editar/:id", exigirAutenticacao, editarCategoria);
route.delete("/deletar/:id", exigirAutenticacao, deletarCategoria);

export default route;
