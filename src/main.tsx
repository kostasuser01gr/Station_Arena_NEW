import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import "./index.css";

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);

// Optional enhancement; ordinary browser use does not depend on installation.
if(import.meta.env.PROD && 'serviceWorker' in navigator && window.isSecureContext){
 window.addEventListener('load',()=>{void navigator.serviceWorker.register('/sa-offline-sw.js',{scope:'/',updateViaCache:'none'}).catch(()=>{/* Native browser operation remains available. */})},{once:true});
}
