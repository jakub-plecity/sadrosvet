"use client";
import {useState} from "react";
import {orderStatusLabels,orderTransitions,orderStateLabel,type OrderState} from "@/lib/admin-order-labels";
import {Check} from "lucide-react";

export function OrderStatus({id,status,paymentMethod,paymentStatus,onUpdated}:{id:string;status:OrderState;paymentMethod:string;paymentStatus:string;onUpdated?:(next:OrderState,payment?:string)=>void}){
 const [current,setCurrent]=useState<OrderState>(status);
 const [next,setNext]=useState<OrderState|"">("");
 const [busy,setBusy]=useState(false),[message,setMessage]=useState("");
 const allowed=orderTransitions[current]??[];
 async function save(target:OrderState|""=next,verifyOnly=false,receivedReturn=false,refundConfirmed=false){
  if(!target||busy)return;
  if(target==="cancelled"&&!verifyOnly&&!window.confirm(receivedReturn&&refundConfirmed?"Potvrzujete dokončenou plnou refundaci v Comgate i fyzické převzetí všech kusů zpět na sklad?":receivedReturn?"Potvrzujete fyzické převzetí všech kusů zpět na sklad?":refundConfirmed?"Potvrzujete dokončenou plnou refundaci v portálu Comgate a vrácení všech kusů na sklad?":"Stornovat objednávku a vrátit kusy na sklad po potvrzení storna?"))return;
  setBusy(true);setMessage("");
  try{
   const r=await fetch("/api/admin/real-orders/"+encodeURIComponent(id),{method:"PATCH",headers:{"content-type":"application/json"},body:JSON.stringify({status:target,verifyOnly,receivedReturn,refundConfirmed})});
   const d=await r.json() as {error?:string;message?:string;paymentStatus?:string;status?:OrderState};
   if(!r.ok||!d.status)throw Error(d.error??"Změnu stavu objednávky nelze uložit.");
   setCurrent(d.status);setNext("");setMessage(d.message??"Stav byl uložen.");if(current!==d.status||d.paymentStatus&&d.paymentStatus!==paymentStatus)onUpdated?.(d.status,d.paymentStatus);
  }catch(e){setMessage(e instanceof Error?e.message:"Změnu stavu nelze uložit.");}
  finally{setBusy(false);}
 }
 return <div className="admin-order-status">
  <span className={"admin-order-status-pill admin-order-state-"+current}>{orderStateLabel(current)}</span>
  {allowed.length>0&&<div className="admin-order-status-form">
   <label className="sr-only" htmlFor={"order-status-"+id}>Nový stav objednávky</label>
   <select id={"order-status-"+id} aria-label="Nový stav objednávky" value={next} disabled={busy} onChange={e=>setNext(e.target.value as OrderState|"")}>
    <option value="">Změnit stav objednávky…</option>
    {allowed.filter(value=>value!=="cancelled").map(value=><option key={value} value={value}>{orderStatusLabels[value]}</option>)}
   </select>
   <button type="button" className="button outline" disabled={!next||busy} onClick={()=>void save()}><Check size={15}/>{busy?"Ukládám…":"Potvrdit"}</button>
  </div>}
  {current!=="cancelled"&&<>
   {["shipped","completed"].includes(current)&&<small>Vrácení zboží potvrďte až po fyzickém převzetí všech kusů.</small>}
   {paymentMethod==="comgate"&&paymentStatus==="paid"&&<small>Vyžaduje refundaci v portálu Comgate.</small>}
   <button type="button" className="button outline" disabled={busy} onClick={()=>void save("cancelled",false,["shipped","completed"].includes(current),paymentMethod==="comgate"&&paymentStatus==="paid")}>
    {["shipped","completed"].includes(current)?"Potvrdit přijetí vratky":paymentMethod==="comgate"&&paymentStatus==="paid"?"Potvrdit storno po plné refundaci":"Stornovat objednávku"}
   </button>
   {paymentMethod==="comgate"&&paymentStatus==="unpaid"&&allowed.includes("cancelled")&&<button type="button" className="button outline" disabled={busy} onClick={()=>void save("cancelled",true)}>Ověřit stav platby</button>}
  </>}
  {message&&<small role="status">{message}</small>}
 </div>;
}
