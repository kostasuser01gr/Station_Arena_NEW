export const PROVIDER_PREVIEW_NAME='arena-validation';
export const PROVIDER_WORKER_NAME='station-arena-new';

export function providerPreviewHost(accountSubdomain){
 if(typeof accountSubdomain!=='string'||!/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(accountSubdomain))
  throw new Error('Expected the verified account workers.dev label');
 return `${PROVIDER_PREVIEW_NAME}-${PROVIDER_WORKER_NAME}.${accountSubdomain}.workers.dev`;
}

export function onlyAdmittedPreviewHost(gateway){
 return {fetch(request,env,ctx){
  const host=env?.SA_ARENA_PROVIDER_PREVIEW_HOST;
  const url=new URL(request.url);
  // Only the stable hostname covered by the separately verified hostname Access
  // policy can reach the application. An immutable deployment URL is not usable.
  if(typeof host!=='string'||!/^arena-validation-station-arena-new\.[a-z0-9-]+\.workers\.dev$/.test(host)
     ||url.origin!==`https://${host}`)
   return new Response('Not found',{status:404,headers:{'Cache-Control':'no-store'}});
  return gateway.fetch(request,env,ctx);
 }};
}
