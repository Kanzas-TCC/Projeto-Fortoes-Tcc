import { Router } from "express";
import {
  buscaTodasFamilias,
  buscarFamilia,
  cadastrarFamilia,
  deletarFamilia,
  desvincularProduto,
  editarFamilia,
  vincularProduto,
} from "../controllers/familias.js";
import { exigirAutenticacao } from "../middlewares/autenticacao.js";

const route = Router();

route.get("/", exigirAutenticacao, buscaTodasFamilias);
route.get("/:id", exigirAutenticacao, buscarFamilia);
route.post("/cadastrar", exigirAutenticacao, cadastrarFamilia);
route.put("/:id", exigirAutenticacao, editarFamilia);
route.post("/:id/vincular-produto", exigirAutenticacao, vincularProduto);
route.delete("/produto/:idProduto/desvincular", exigirAutenticacao, desvincularProduto);
route.delete("/:id", exigirAutenticacao, deletarFamilia);

export default route;
