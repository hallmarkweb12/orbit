require("dotenv").config();
const http=require("http");
const express=require("express");
const cors=require("cors");
const helmet=require("helmet");
const rateLimit=require("express-rate-limit");
const {Server}=require("socket.io");
const {pool,checkDatabaseConnection}=require("./config/database");
const {attachSocketHandlers}=require("./sockets");
const authRoutes=require("./routes/auth");
const conversationRoutes=require("./routes/conversations");


if(!process.env.JWT_SECRET || process.env.JWT_SECRET.length<32){
  console.error("JWT_SECRET must be set to a random value of at least 32 characters.");
  process.exit(1);
}
const app=express(),server=http.createServer(app);
app.get("/health", async (req, res) => {
  try {
    const database = await checkDatabaseConnection();

    res.status(200).json({
      status: "success",
      api: "online",
      database: "connected",
      databaseTime: database.database_time
    });

  } catch (error) {
    console.error("Database health check failed:", error);

    res.status(503).json({
      status: "error",
      api: "online",
      database: "disconnected"
    });
  }
});
const origins=(process.env.CLIENT_ORIGIN||"").split(",").map(x=>x.trim()).filter(Boolean);
const corsOptions={origin(origin,cb){
  if(!origin || origins.includes(origin)) return cb(null,true);
  cb(new Error("Origin not allowed by CORS"));
}};
app.use(helmet());
app.use(cors(corsOptions));
app.use(express.json({limit:"1mb"}));
app.use("/api/auth",rateLimit({windowMs:15*60*1000,limit:30,standardHeaders:true,legacyHeaders:false}));
app.set("trust proxy",process.env.NODE_ENV==="production"?1:false);
app.get("/api/health",async(req,res)=>{
  try{const db=await checkDatabaseConnection();res.json({status:"ok",database:"connected",databaseTime:db.database_time});}
  catch{res.status(503).json({status:"error",database:"unavailable"});}
});
app.use("/api/auth",authRoutes);
app.use("/api/conversations",conversationRoutes);
const io=new Server(server,{cors:{origin:origins,methods:["GET","POST"]}, connectionStateRecovery:{maxDisconnectionDuration:2*60*1000,skipMiddlewares:false}});
app.set("io",io);
attachSocketHandlers(io);
app.use((err,req,res,next)=>{
  console.error(err);
  if(err.message==="Origin not allowed by CORS") return res.status(403).json({error:"Origin not allowed."});
  res.status(500).json({error:"An unexpected server error occurred."});
});
const port=Number(process.env.PORT)||5000;
async function start(){
  try{await checkDatabaseConnection();server.listen(port,()=>console.log(`Messaging API listening on ${port}`));}
  catch(err){console.error("Could not connect to PostgreSQL:",err.message);process.exit(1);}
}
process.on("SIGTERM",()=>{server.close(async()=>{await pool.end();process.exit(0);});});
start();
