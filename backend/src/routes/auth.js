const router = require("express").Router();
const bcrypt = require("bcryptjs");
const jwt = require("jsonwebtoken");
const { pool } = require("../config/database");
const { requireAuth } = require("../middleware/auth");

const safeUser = (u) => ({
  id:u.id, username:u.username, email:u.email,
  displayName:u.display_name, bio:u.bio, avatarUrl:u.avatar_url,
  lastSeenAt:u.last_seen_at, createdAt:u.created_at
});
function tokenFor(user) {
  return jwt.sign({ id:user.id, username:user.username }, process.env.JWT_SECRET,
    { expiresIn:process.env.JWT_EXPIRES_IN || "7d" });
}
router.post("/register", async (req,res,next) => {
  try {
    let {displayName,username,email,password} = req.body || {};
    displayName = String(displayName || "").trim();
    username = String(username || "").trim().toLowerCase();
    email = String(email || "").trim().toLowerCase();
    if (!displayName || displayName.length > 100) return res.status(400).json({error:"Enter a display name (maximum 100 characters)."});
    if (!/^[a-z0-9_]{3,30}$/.test(username)) return res.status(400).json({error:"Username must be 3–30 characters using letters, numbers or underscores."});
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 255) return res.status(400).json({error:"Enter a valid email address."});
    if (typeof password !== "string" || password.length < 8 || password.length > 72) return res.status(400).json({error:"Password must be between 8 and 72 characters."});
    const hash = await bcrypt.hash(password, 12);
    const result = await pool.query(
      `INSERT INTO users(username,email,password_hash,display_name)
       VALUES($1,$2,$3,$4)
       RETURNING id,username,email,display_name,bio,avatar_url,last_seen_at,created_at`,
      [username,email,hash,displayName]
    );
    const user = result.rows[0];
    res.status(201).json({token:tokenFor(user),user:safeUser(user)});
  } catch(err) {
    if (err.code === "23505") return res.status(409).json({error:"That username or email is already registered."});
    next(err);
  }
});
router.post("/login", async (req,res,next) => {
  try {
    const email = String(req.body?.email || "").trim().toLowerCase();
    const password = req.body?.password;
    if (!email || typeof password !== "string") return res.status(400).json({error:"Email and password are required."});
    const result = await pool.query("SELECT * FROM users WHERE LOWER(email)=$1",[email]);
    const user = result.rows[0];
    if (!user || !(await bcrypt.compare(password,user.password_hash))) {
      return res.status(401).json({error:"Incorrect email or password."});
    }
    await pool.query("UPDATE users SET last_seen_at=NOW() WHERE id=$1",[user.id]);
    res.json({token:tokenFor(user),user:safeUser(user)});
  } catch(err) { next(err); }
});
router.get("/me",requireAuth,async(req,res,next)=>{
  try {
    const result=await pool.query(
      `SELECT id,username,email,display_name,bio,avatar_url,last_seen_at,created_at
       FROM users WHERE id=$1`,[req.user.id]);
    if(!result.rows[0]) return res.status(404).json({error:"Account not found."});
    res.json({user:safeUser(result.rows[0])});
  } catch(err){next(err);}
});
module.exports=router;
