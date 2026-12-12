import {Hono} from "hono";
import {cors} from "hono/cors";
import {neon} from "@neondatabase/serverless";

type Env={
  APP_ORIGIN:string;
  DATABASE_URL?:string;
  GOOGLE_CLIENT_ID?:string;
  GOOGLE_CLIENT_SECRET?:string;
  GITHUB_CLIENT_ID?:string;
  GITHUB_CLIENT_SECRET?:string;
};
type AuthUser={id:string;username:string;displayName:string;avatarUrl:string|null;bio:string|null};
type Provider="google"|"github";
const app=new Hono<{Bindings:Env}>();
const SESSION_COOKIE="pengusnake_session";
const SESSION_TTL=60*60*24*30;

function cookieValue(header:string|null,name:string){
  if(!header)return null;
  for(const part of header.split(";")){
    const [key,...value]=part.trim().split("=");
    if(key===name)return value.join("=");
  }
  return null;
}
function setCookie(c:any,name:string,value:string,maxAge:number,path="/"){
  c.header("Set-Cookie",`${name}=${value}; Path=${path}; Max-Age=${maxAge}; HttpOnly; Secure; SameSite=Lax`,{append:true});
}
function clearCookie(c:any,name:string,path="/"){
  c.header("Set-Cookie",`${name}=; Path=${path}; Max-Age=0; HttpOnly; Secure; SameSite=Lax`,{append:true});
}
function randomToken(bytes=32){
  const data=crypto.getRandomValues(new Uint8Array(bytes));
  return btoa(String.fromCharCode(...data)).replace(/\+/g,"-").replace(/\//g,"_").replace(/=+$/,"");
}
async function sha256(value:string){
  const digest=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(value));
  return [...new Uint8Array(digest)].map(v=>v.toString(16).padStart(2,"0")).join("");
}
function callbackUrl(provider:Provider){return `https://pengusnake.pages.dev/api/auth/${provider}/callback`;}
function providerReady(env:Env,provider:Provider){
  return provider==="google"?Boolean(env.GOOGLE_CLIENT_ID&&env.GOOGLE_CLIENT_SECRET):Boolean(env.GITHUB_CLIENT_ID&&env.GITHUB_CLIENT_SECRET);
}
function safeUsername(value:string){
  const base=value.toLowerCase().replace(/[^a-z0-9_]/g,"_").replace(/_+/g,"_").replace(/^_+|_+$/g,"").slice(0,22);
  return base.length>=3?base:`user_${base}`.slice(0,30);
}
function redirectResult(c:any,status:string){
  return c.redirect(`${c.env.APP_ORIGIN}/?auth=${encodeURIComponent(status)}`);
}

app.use("*",async(c,next)=>{
  return cors({
    origin:c.env.APP_ORIGIN||"https://pengusnake.pages.dev",
    credentials:true,
    allowMethods:["GET","POST","OPTIONS"],
    allowHeaders:["Content-Type","Authorization"]
  })(c,next);
});

app.get("/api/health",c=>c.json({
  name:"PenguSnake API",
  status:"ok",
  version:"0.3.0",
  database:Boolean(c.env.DATABASE_URL)
}));

app.get("/api/auth/providers",c=>c.json({
  google:providerReady(c.env,"google"),
  github:providerReady(c.env,"github"),
  guest:true
}));

app.get("/api/auth/:provider",async c=>{
  const provider=c.req.param("provider") as Provider;
  if(provider!=="google"&&provider!=="github")return c.json({error:"Unsupported provider"},404);
  if(!providerReady(c.env,provider))return c.json({error:`${provider} OAuth is not configured yet`},503);
  const state=randomToken(24);
  setCookie(c,`ps_oauth_state_${provider}`,state,600,"/api/auth");
  const redirect=callbackUrl(provider);
  const url=provider==="google"
    ?new URL("https://accounts.google.com/o/oauth2/v2/auth")
    :new URL("https://github.com/login/oauth/authorize");
  url.searchParams.set("client_id",provider==="google"?c.env.GOOGLE_CLIENT_ID!:c.env.GITHUB_CLIENT_ID!);
  url.searchParams.set("redirect_uri",redirect);
  url.searchParams.set("state",state);
  if(provider==="google"){
    url.searchParams.set("response_type","code");
    url.searchParams.set("scope","openid email profile");
    url.searchParams.set("prompt","select_account");
  }else{
    url.searchParams.set("scope","read:user user:email");
  }
  return c.redirect(url.toString());
});

app.get("/api/auth/:provider/callback",async c=>{
  const provider=c.req.param("provider") as Provider;
  if(provider!=="google"&&provider!=="github")return c.json({error:"Unsupported provider"},404);
  const state=c.req.query("state");
  const expected=cookieValue(c.req.header("Cookie")??null,`ps_oauth_state_${provider}`);
  clearCookie(c,`ps_oauth_state_${provider}`, "/api/auth");
  if(!state||!expected||state!==expected)return redirectResult(c,"oauth_state_error");
  const code=c.req.query("code");
  if(!code||!c.env.DATABASE_URL||!providerReady(c.env,provider))return redirectResult(c,"oauth_not_configured");

  try{
    let providerId="",displayName="",usernameHint="",avatarUrl:string|null=null;
    if(provider==="google"){
      const tokenResponse=await fetch("https://oauth2.googleapis.com/token",{
        method:"POST",headers:{"Content-Type":"application/x-www-form-urlencoded"},
        body:new URLSearchParams({
          code,client_id:c.env.GOOGLE_CLIENT_ID!,client_secret:c.env.GOOGLE_CLIENT_SECRET!,
          redirect_uri:callbackUrl("google"),grant_type:"authorization_code"
        })
      });
      if(!tokenResponse.ok)throw new Error("Google token exchange failed");
      const token=await tokenResponse.json() as {access_token:string};
      const profileResponse=await fetch("https://openidconnect.googleapis.com/v1/userinfo",{
        headers:{Authorization:`Bearer ${token.access_token}`}
      });
      if(!profileResponse.ok)throw new Error("Google profile request failed");
      const profile=await profileResponse.json() as {sub:string;name?:string;given_name?:string;email_verified?:boolean;picture?:string};
      if(!profile.sub||profile.email_verified===false)throw new Error("Google account could not be verified");
      providerId=profile.sub;displayName=profile.name||profile.given_name||"Usuario";usernameHint=profile.given_name||displayName;avatarUrl=profile.picture||null;
    }else{
      const tokenResponse=await fetch("https://github.com/login/oauth/access_token",{
        method:"POST",headers:{Accept:"application/json","Content-Type":"application/json"},
        body:JSON.stringify({client_id:c.env.GITHUB_CLIENT_ID,client_secret:c.env.GITHUB_CLIENT_SECRET,code,redirect_uri:callbackUrl("github")})
      });
      if(!tokenResponse.ok)throw new Error("GitHub token exchange failed");
      const token=await tokenResponse.json() as {access_token?:string};
      if(!token.access_token)throw new Error("GitHub did not return an access token");
      const profileResponse=await fetch("https://api.github.com/user",{
        headers:{Authorization:`Bearer ${token.access_token}`,Accept:"application/vnd.github+json","User-Agent":"PenguSnake"}
      });
      if(!profileResponse.ok)throw new Error("GitHub profile request failed");
      const profile=await profileResponse.json() as {id:number;login:string;name?:string|null;avatar_url?:string};
      providerId=String(profile.id);displayName=profile.name||profile.login;usernameHint=profile.login;avatarUrl=profile.avatar_url||null;
    }

    const sql=neon(c.env.DATABASE_URL);
    const existing=await sql`
      SELECT u.id::text AS id,u.username,u.display_name AS "displayName",u.avatar_url AS "avatarUrl",u.bio
      FROM oauth_accounts oa JOIN users u ON u.id=oa.user_id
      WHERE oa.provider=${provider} AND oa.provider_user_id=${providerId} LIMIT 1
    ` as AuthUser[];
    let user=existing[0];
    if(!user){
      let created:AuthUser|undefined;
      const base=safeUsername(usernameHint);
      for(let attempt=0;attempt<8&&!created;attempt++){
        const candidate=attempt===0?base:`${base.slice(0,20)}_${randomToken(3).toLowerCase().slice(0,5)}`;
        const rows=await sql`
          INSERT INTO users(username,display_name,avatar_url)
          VALUES(${candidate},${displayName.slice(0,60)},${avatarUrl})
          ON CONFLICT(username) DO NOTHING
          RETURNING id::text AS id,username,display_name AS "displayName",avatar_url AS "avatarUrl",bio
        ` as AuthUser[];
        created=rows[0];
      }
      if(!created)throw new Error("Could not allocate a username");
      user=created;
      await sql`INSERT INTO oauth_accounts(user_id,provider,provider_user_id) VALUES(${user.id}::uuid,${provider},${providerId})`;
    }

    const sessionToken=randomToken(32);
    const tokenHash=await sha256(sessionToken);
    await sql`
      INSERT INTO sessions(user_id,token_hash,expires_at)
      VALUES(${user.id}::uuid,${tokenHash},NOW()+INTERVAL '30 days')
    `;
    setCookie(c,SESSION_COOKIE,sessionToken,SESSION_TTL);
    return redirectResult(c,"success");
  }catch(error){
    console.error("PenguSnake OAuth callback failed",error);
    return redirectResult(c,"oauth_failed");
  }
});

app.get("/api/auth/me",async c=>{
  const token=cookieValue(c.req.header("Cookie")??null,SESSION_COOKIE);
  if(!token)return c.json({user:null,reason:"missing_session_cookie"});
  if(!c.env.DATABASE_URL)return c.json({user:null,reason:"database_unavailable"});
  try{
    const hash=await sha256(token),sql=neon(c.env.DATABASE_URL);
    const rows=await sql`
      SELECT u.id::text AS id,u.username,u.display_name AS "displayName",u.avatar_url AS "avatarUrl",u.bio
      FROM sessions s JOIN users u ON u.id=s.user_id
      WHERE s.token_hash=${hash} AND s.expires_at>NOW() LIMIT 1
    ` as AuthUser[];
    return c.json({user:rows[0]||null,reason:rows[0]?null:"session_not_found"});
  }catch(error){
    console.error("PenguSnake session lookup failed",error);
    return c.json({user:null,reason:"session_lookup_failed"},500);
  }
});

app.post("/api/auth/logout",async c=>{
  const token=cookieValue(c.req.header("Cookie")??null,SESSION_COOKIE);
  if(token&&c.env.DATABASE_URL){
    try{const hash=await sha256(token);const sql=neon(c.env.DATABASE_URL);await sql`DELETE FROM sessions WHERE token_hash=${hash}`;}
    catch(error){console.error("PenguSnake logout failed",error);}
  }
  clearCookie(c,SESSION_COOKIE);
  return c.json({ok:true});
});

app.get("/api/feed",async c=>{
  if(!c.env.DATABASE_URL)return c.json({error:"Database is not configured",code:"DATABASE_NOT_CONFIGURED"},503);
  const mode=c.req.query("mode")==="latest"?"latest":"for-you";
  const limit=Math.min(Math.max(Number(c.req.query("limit")||30),1),50);
  try{
    const sql=neon(c.env.DATABASE_URL);
    const rows=await sql`
      SELECT p.id::text AS id,p.body AS body,p.created_at::text AS "createdAt",p.tags AS tags,
        json_build_object('id',u.id::text,'username',u.username,'displayName',u.display_name,'avatarUrl',u.avatar_url,'bio',u.bio) AS author,
        (SELECT COUNT(*)::int FROM post_likes pl WHERE pl.post_id=p.id) AS "likeCount",
        (SELECT COUNT(*)::int FROM comments cm WHERE cm.post_id=p.id) AS "commentCount"
      FROM posts p INNER JOIN users u ON u.id=p.user_id WHERE p.visibility='public'
      ORDER BY CASE WHEN ${mode}='latest' THEN EXTRACT(EPOCH FROM p.created_at)
        ELSE (SELECT COUNT(*) FROM post_likes pl2 WHERE pl2.post_id=p.id)*1000
          +(SELECT COUNT(*) FROM comments cm2 WHERE cm2.post_id=p.id)*500
          +EXTRACT(EPOCH FROM p.created_at)/100000 END DESC
      LIMIT ${limit}
    ` as any[];
    return c.json({mode,posts:rows});
  }catch(error){
    console.error("PenguSnake feed query failed",error);
    return c.json({error:"Unable to load feed",code:"FEED_QUERY_FAILED"},500);
  }
});

app.notFound(c=>c.json({error:"Not found"},404));
app.onError((error,c)=>{
  console.error("PenguSnake API error",error);
  return c.json({error:"Internal server error"},500);
});
export default app;
