import {readFileSync,readdirSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';

// Miniflare takes the first module as its entry point. Register the real
// Worker source tree without maintaining a parallel list of its dependency graph.
export function workerFixtureModules(entry,{root=fileURLToPath(new URL('../',import.meta.url))}={}){
 const modulesRoot=resolve(root);
 const files=[];
 function add(directory){
  for(const item of readdirSync(directory,{withFileTypes:true})){
   if(item.name.startsWith('.'))continue;
   const path=join(directory,item.name);
   if(item.isDirectory())add(path);
   else if(item.isFile()&&item.name.endsWith('.mjs'))files.push(path);
  }
 }
 add(join(modulesRoot,'worker'));
 const entryPath=resolve(modulesRoot,entry);
 if(!files.length||files.includes(entryPath))throw new Error('Expected a separate fixture entry and Worker modules');
 return {modulesRoot,modules:[entryPath,...files.sort()].map(path=>({type:'ESModule',path,contents:readFileSync(path,'utf8')}))};
}
