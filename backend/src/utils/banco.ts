import { createPool } from "mariadb";

export const db = createPool({
  host: process.env.DB_HOST,
  port: Number(process.env.DB_PORT) || 3306,
  user: process.env.DB_USER,
  password: process.env.DB_PASSWORD,
  database: process.env.DB_NAME,
  connectionLimit: 15,
  // Espera no máximo 10s por uma conexão livre antes de falhar (ER_GET_CONNECTION_TIMEOUT).
  acquireTimeout: 10000,
  // Recicla conexões ociosas após 60s — abaixo do wait_timeout do MariaDB (padrão 28800s,
  // mas a rede/docker pode derrubar antes). Evita reuso de conexão morta ("Got an error
  // reading communication packets") e o acúmulo de conexões presas no pool.
  idleTimeout: 60,
  // Valida a conexão (ping) se ela ficou ociosa mais que este tempo antes de ser reutilizada.
  minDelayValidation: 500,
  bigIntAsNumber: true,
  insertIdAsNumber: true,
  decimalAsNumber: true,
});
