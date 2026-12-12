import {Hono} from "hono";
import {cors} from "hono/cors";
import {neon} from "@neondatabase/serverless";

type Env={
  APP_ORIGIN:string;
  DATABASE_URL?:string;
  GOOGLE_CLIENT_ID?:string;
  GITHUB_CLIENT_ID?:string;
};

type FeedRow={
  id:string;
  body:string;
  createdAt:string;
  tags:string[];
  likeCount:number;
  commentCount:number;
  author:{id:string;username:string;displayName:string;avatarUrl:string|null;bio:string|null};
};

const app=new Hono<{Bindings:Env}>();

app.use("*",async(c,next)=>{
  const origin=c.env.APP_ORIGIN || "http://localhost:5173";
  return cors({
    origin,
    credentials:true,
    allowMethods:["GET","POST","OPTIONS"],
    allowHeaders:["Content-Type","Authorization"]
  })(c,next);
});

app.get("/api/health",c=>c.json({
  name:"PenguSnake API",
  status:"ok",
  version:"0.2.0",
  database:Boolean(c.env.DATABASE_URL)
}));

app.get("/api/auth/providers",c=>c.json({
  google:Boolean(c.env.GOOGLE_CLIENT_ID),
  github:Boolean(c.env.GITHUB_CLIENT_ID),
  guest:true
}));

app.get("/api/feed",async c=>{
  if(!c.env.DATABASE_URL){
    return c.json({error:"Database is not configured",code:"DATABASE_NOT_CONFIGURED"},503);
  }

  const mode=c.req.query("mode")==="latest"?"latest":"for-you";
  const limit=Math.min(Math.max(Number(c.req.query("limit") || 30),1),50);

  try{
    const sql=neon(c.env.DATABASE_URL);
    const rows=await sql\`
      SELECT
        p.id::text AS id,
        p.body AS body,
        p.created_at::text AS "createdAt",
        p.tags AS tags,
        json_build_object(
          'id',u.id::text,
          'username',u.username,
          'displayName',u.display_name,
          'avatarUrl',u.avatar_url,
          'bio',u.bio
        ) AS author,
        (SELECT COUNT(*)::int FROM post_likes pl WHERE pl.post_id=p.id) AS "likeCount",
        (SELECT COUNT(*)::int FROM comments cm WHERE cm.post_id=p.id) AS "commentCount"
      FROM posts p
      INNER JOIN users u ON u.id=p.user_id
      WHERE p.visibility='public'
      ORDER BY
        CASE WHEN \${mode}='latest'
          THEN EXTRACT(EPOCH FROM p.created_at)
          ELSE
            (SELECT COUNT(*) FROM post_likes pl2 WHERE pl2.post_id=p.id)*1000
            + (SELECT COUNT(*) FROM comments cm2 WHERE cm2.post_id=p.id)*500
            + EXTRACT(EPOCH FROM p.created_at)/100000
        END DESC
      LIMIT \${limit}
    \` as FeedRow[];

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
