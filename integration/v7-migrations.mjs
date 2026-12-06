// Existing migrations are semicolon-separated; trigger migration explicitly marks boundaries.
// Do not split trigger bodies at their internal semicolons.
export function migrationStatements(sql){
 if(sql.includes('-- sa:statement')){
  return sql.split(/^-- sa:statement\s*$/m).map(s=>s.replace(/^\s*--.*$/gm,'').trim()).filter(Boolean);
 }
 return sql.replace(/^\s*--.*$/gm,'').split(';').map(s=>s.trim()).filter(Boolean);
}
