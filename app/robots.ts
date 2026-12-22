import type {MetadataRoute} from "next";
export default function robots():MetadataRoute.Robots{
 if(process.env.SADROSVET_ENV==='staging') return {rules:[{userAgent:"*",disallow:"/"}]};
 return {rules:[{userAgent:"*",allow:"/",disallow:["/admin","/api/"]}],sitemap:"https://sadrosvet.cz/sitemap.xml",host:"https://sadrosvet.cz"};
}
