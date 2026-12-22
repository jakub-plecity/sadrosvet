"use client";
import {useEffect,useState} from "react";
import {saveSessionCart} from "@/lib/session-cart";
import {attemptKey} from "@/lib/checkout-attempt";
type SavedOrder={number:string;status:string;payment:string;online:boolean;redirect:string|null};
export async function recoverOrder(token:string,pay=false):Promise<SavedOrder|null>{
 const response=await fetch("/api/checkout/resume",{method:"POST",headers:{"Content-Type":"application/json","x-resume-payment":String(pay)},body:JSON.stringify(token),cache:"no-store"});
 if(!response.ok)throw Error("Stav objednávky se nepodařilo načíst. Zkuste ověření znovu.");
 return response.json();
}
export function CheckoutRecovery({onNew,version=0}:{onNew?:()=>void;version?:number}){
 const [order,setOrder]=useState<SavedOrder|null>(null),[error,setError]=useState(""),[retry,setRetry]=useState(0);
 useEffect(()=>{
  let active=true;
  const token=sessionStorage.getItem(attemptKey);
  setError("");setOrder(null);
  if(token)recoverOrder(token).then(value=>{if(active)setOrder(value);}).catch(()=>{if(active)setError("Stav objednávky se nepodařilo ověřit.");});
  return ()=>{active=false;};
 },[retry,version]);
 async function pay(){
  try{
   const current=await recoverOrder(sessionStorage.getItem(attemptKey)??"",true);
   if(current?.redirect&&/^https:\/\/([a-z0-9-]+\.)+comgate\.cz\//i.test(current.redirect))location.assign(current.redirect);
   else setRetry(r=>r+1);
  }catch{setError("Platbu nelze obnovit. Ověřte stav objednávky.");}
 }
 if(!order&&!error)return null;
 const redirect=order?.redirect;
 return <section className="notice" role="status">
 {error?<p>{error}</p>:<><strong>Objednávka č. {order?.number}</strong>
 <p>{order?.status==="cancelled"?"Objednávka byla stornována.":order?.payment==="paid"?"Zaplaceno.":order?.online?"Objednávka je vytvořená. Čekáme na potvrzení platby.":"Objednávku jsme přijali."}</p></>}
 {redirect&&/^https:\/\/([a-z0-9-]+\.)+comgate\.cz\//i.test(redirect)&&<button type="button" className="button blue" onClick={()=>void pay()}>Pokračovat k platbě</button>}
 <button type="button" className="button outline" onClick={()=>setRetry(r=>r+1)}>Ověřit stav objednávky</button>
 {order&&<button type="button" className="button outline" onClick={()=>{sessionStorage.removeItem(attemptKey);setOrder(null);if(onNew)onNew();else {saveSessionCart({});location.assign("/");}}}>Zahájit novou objednávku</button>}
 </section>;
}
