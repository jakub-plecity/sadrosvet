import {verifyComgatePayment} from "@/lib/comgate";
export const dynamic="force-dynamic";
const plain={"Content-Type":"text/plain; charset=utf-8","Cache-Control":"no-store"};
import {applyComgateStatus} from "@/lib/apply-comgate-status";
export async function POST(request:Request){
 if(!request.headers.get("content-type")?.toLowerCase().includes("application/x-www-form-urlencoded"))
  return new Response("Unsupported format",{status:415,headers:plain});
 const raw=await request.text();
 if(raw.length>4096)return new Response("Too large",{status:413,headers:plain});
 const fields=new URLSearchParams(raw);
 const transId=fields.get("transId")??"";
 const merchant=fields.get("merchant")??"";
 if(!/^[a-zA-Z0-9-]{6,64}$/.test(transId)||merchant!==process.env.COMGATE_MERCHANT)
  return new Response("Invalid notification",{status:400,headers:plain});
 // The notification is untrusted. Recheck against authenticated Comgate API before DB update.
 let remote;
 try{remote=await verifyComgatePayment(transId)}catch{return new Response("Verification unavailable",{status:503,headers:plain})}
 return applyComgateStatus(transId,remote,fields.get("status")??"");
}
export async function GET(){return new Response("Method not allowed",{status:405,headers:plain})}
