// The former proof-bound linking implementation is preserved in Git history.
 // Self-declared sessions cannot import or expose historical private archives.
import {json} from './index.mjs';
export async function v8Legacy(request,env){
 const path=new URL(request.url).pathname;
 if(['/api/v8/legacy','/api/v8/legacy/link','/api/v8/sessions/revoke-other'].includes(path))return json({error:'Independent owner authorization required'},403);
 return null;
}
