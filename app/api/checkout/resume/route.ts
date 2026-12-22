import {getDatabase} from "@/lib/database-pool.mjs";
import {orderIdForToken} from "@/lib/checkout-attempt";
import {verifyComgatePayment} from "@/lib/comgate";
import {applyComgateStatus} from "@/lib/apply-comgate-status";
import {z} from "zod";
export async function POST(request:Request){
 const token=z.string().uuid().safeParse(await request.json().catch(()=>null));
 if(!token.success)return Response.json({error:"Neplatný pokus."},{status:400});
 const {rows}=await getDatabase().pool.query(`SELECT o.order_number,o.status,o.payment_status,o.payment_method,o.total_minor,p.trans_id,p.state,p.redirect_url
 FROM customer_orders o LEFT JOIN comgate_payments p ON p.order_id=o.id WHERE o.id=$1`,[await orderIdForToken(token.data)]);
 const o=rows[0];
 if(request.headers.get("x-resume-payment")==="true"&&o?.trans_id&&o.status!=="cancelled"&&o.payment_status==="unpaid"){
  try{
   const remote=await verifyComgatePayment(o.trans_id);
   if(remote.transId!==o.trans_id||remote.refId!==String(o.order_number)||remote.test||remote.currency!=="CZK"||remote.priceMinor!==Number(o.total_minor))throw Error();
   const applied=await applyComgateStatus(o.trans_id,remote,"resume");
   if(!applied.ok||remote.status!=="PENDING")return Response.json({error:"Stav platby se změnil. Ověřte stav objednávky."},{status:409});
  }catch{return Response.json({error:"Platební brána nyní nemůže potvrdit stav platby."},{status:503});}
 }
 return Response.json(o?{number:String(o.order_number),status:o.status,payment:o.payment_status,online:o.payment_method==="comgate",
 redirect:o.status!=="cancelled"&&o.payment_status==="unpaid"&&o.state==="pending"?o.redirect_url:null}:null,{headers:{"Cache-Control":"no-store"}});
}
