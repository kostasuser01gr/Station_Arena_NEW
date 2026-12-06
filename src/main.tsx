import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import "./index.css";

// Fragment never reaches the provider, Referer, localStorage or sessionStorage.
const fragment=window.location.hash;
if(fragment.startsWith("#invite="))window.history.replaceState(null,"",window.location.pathname+window.location.search);
ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App/>
  </React.StrictMode>,
);

// Optional enhancement; ordinary browser use does not depend on installation.
if(import.meta.env.PROD && 'serviceWorker' in navigator && window.isSecureContext){
 window.addEventListener('load',()=>{void navigator.serviceWorker.register('/sa-offline-sw.js',{scope:'/',updateViaCache:'none'}).catch(()=>{/* Native browser operation remains available. */})},{once:true});
}
