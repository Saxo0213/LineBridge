// Vite 的 ?raw 匯入：把 .sql 檔內容當字串打包進 bundle。
declare module '*.sql?raw' {
  const sql: string;
  export default sql;
}
