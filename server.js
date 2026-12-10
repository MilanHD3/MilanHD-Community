require('dotenv').config();
if(!process.env.SESSION_SECRET)throw new Error('SESSION_SECRET in .env setzen');
const express=require('express'),session=require('express-session'),bcrypt=require('bcryptjs'),crypto=require('crypto'),http=require('http'),{Server}=require('socket.io');
const db=require('./db');
const app=express(),server=http.createServer(app),io=new Server(server);
if(process.env.HTTPS==='1')app.set('trust proxy',1);
const sess=session({secret:process.env.SESSION_SECRET,resave:false,saveUninitialized:false,cookie:{httpOnly:true,sameSite:'lax',secure:process.env.HTTPS==='1',maxAge:864e5}});
app.use(express.json({limit:'100kb'}),sess,express.static(__dirname+'/public'));
io.engine.use(sess);
const PERMS=['tickets','applications','forms','team'],ROLES=['admin','leitung','moderator','supporter'],ST=['offen','in_bearbeitung','geschlossen'];
const clip=(s,n)=>String(s??'').trim().slice(0,n),err=(res,c,m)=>res.status(c).json({error:m});
const emit=(e,d)=>io.to('staff').emit(e,d);
const bot=require('./bot')({db,decide,addMessage});

// --- Sicherheit: Rate-Limit + CORS für öffentliche Endpunkte ---
const limiter=max=>{const m=new Map();return(req,res,next)=>{if(req.method!=='POST')return next();const now=Date.now(),h=(m.get(req.ip)||[]).filter(t=>now-t<6e4);h.push(now);m.set(req.ip,h);if(h.length>max)return err(res,429,'Zu viele Anfragen – bitte kurz warten');next()}};
const origins=(process.env.ALLOWED_ORIGINS||'').split(',').map(s=>s.trim()).filter(Boolean);
app.use('/api/public',(req,res,next)=>{const o=req.headers.origin;if(o&&origins.includes(o))res.set({'Access-Control-Allow-Origin':o,'Access-Control-Allow-Headers':'Content-Type','Access-Control-Allow-Methods':'GET,POST'});if(req.method==='OPTIONS')return res.sendStatus(204);next()},limiter(15));

// --- Auth ---
const me=req=>req.session?.uid&&db.prepare('SELECT id,username,role,perms FROM users WHERE id=?').get(req.session.uid);
const can=(u,p)=>u.role==='admin'||JSON.parse(u.perms).includes(p);
const auth=p=>(req,res,next)=>{const u=me(req);if(!u)return err(res,401,'Nicht eingeloggt');if(p&&!can(u,p))return err(res,403,'Keine Berechtigung');req.user=u;next()};
io.on('connection',s=>{if(me(s.request))s.join('staff');s.on('watch',tok=>{const t=db.prepare('SELECT id FROM tickets WHERE token=?').get(String(tok));if(t)s.join('t'+t.id)})});

app.post('/api/login',limiter(8),(req,res)=>{const u=db.prepare('SELECT * FROM users WHERE username=?').get(clip(req.body.username,32));
  if(!u||!bcrypt.compareSync(String(req.body.password||''),u.pw))return err(res,401,'Benutzername oder Passwort falsch');
  req.session.regenerate(()=>{req.session.uid=u.id;db.log(u.username,'hat sich eingeloggt');res.json({ok:1})})});
app.post('/api/logout',(req,res)=>req.session.destroy(()=>res.json({ok:1})));
app.get('/api/me',auth(),(req,res)=>res.json({...req.user,perms:JSON.parse(req.user.perms),all:PERMS,roles:ROLES}));
app.post('/api/password',auth(),(req,res)=>{const u=db.prepare('SELECT pw FROM users WHERE id=?').get(req.user.id);
  if(!bcrypt.compareSync(String(req.body.old||''),u.pw))return err(res,400,'Aktuelles Passwort ist falsch');
  if(String(req.body.pw||'').length<8)return err(res,400,'Neues Passwort braucht mindestens 8 Zeichen');
  db.prepare('UPDATE users SET pw=? WHERE id=?').run(bcrypt.hashSync(req.body.pw,12),req.user.id);res.json({ok:1})});
app.get('/api/stats',auth(),(req,res)=>{const n=(t,s)=>db.prepare(`SELECT COUNT(*) n FROM ${t}${s?' WHERE status=?':''}`).get(...(s?[s]:[])).n;
  res.json({open:n('tickets','offen'),progress:n('tickets','in_bearbeitung'),closed:n('tickets','geschlossen'),pending:n('applications','ausstehend'),accepted:n('applications','angenommen'),rejected:n('applications','abgelehnt'),team:n('users')})});
app.get('/api/activity',auth(),(req,res)=>res.json(db.prepare('SELECT * FROM activity ORDER BY id DESC LIMIT 40').all()));

// --- Tickets ---
const getT=id=>db.prepare('SELECT * FROM tickets WHERE id=?').get(id),msgs=id=>db.prepare('SELECT * FROM messages WHERE ticket_id=? ORDER BY id').all(id);
function addMessage(tid,author,staff,content,fromDiscord){content=clip(content,4000);if(!content)return;
  const r=db.prepare('INSERT INTO messages(ticket_id,author,staff,content) VALUES(?,?,?,?)').run(tid,author,staff?1:0,content);
  db.prepare('UPDATE tickets SET updated=unixepoch() WHERE id=?').run(tid);
  const m={id:r.lastInsertRowid,ticket_id:tid,author,staff:staff?1:0,content,created:Math.floor(Date.now()/1e3)};
  io.to('staff').to('t'+tid).emit('message',m);if(!fromDiscord)bot.postMessage(tid,m);return m}
app.post('/api/public/tickets',(req,res)=>{const b=req.body||{},subject=clip(b.subject,120),author=clip(b.author,60);
  if(!subject||!author||!clip(b.message,10))return err(res,400,'Name, Betreff und Nachricht ausfüllen');
  const token=crypto.randomBytes(18).toString('hex');
  const id=db.prepare('INSERT INTO tickets(token,subject,source,author) VALUES(?,?,?,?)').run(token,subject,clip(b.source,60)||'Webseite',author).lastInsertRowid;
  addMessage(id,author,0,b.message);const t=getT(id);emit('ticket:new',t);bot.postTicket(t,clip(b.message,4000));res.json({id,token})});
app.get('/api/public/tickets/:token',(req,res)=>{const t=db.prepare('SELECT id,subject,status FROM tickets WHERE token=?').get(req.params.token);if(!t)return err(res,404,'Ticket nicht gefunden');res.json({...t,messages:msgs(t.id)})});
app.post('/api/public/tickets/:token/messages',(req,res)=>{const t=db.prepare('SELECT * FROM tickets WHERE token=?').get(req.params.token);
  if(!t||t.status==='geschlossen')return err(res,400,'Ticket ist geschlossen');res.json(addMessage(t.id,t.author,0,req.body.content)||{})});
app.get('/api/tickets',auth('tickets'),(req,res)=>res.json(db.prepare('SELECT id,subject,source,author,status,assignee,updated FROM tickets ORDER BY updated DESC').all()));
app.get('/api/tickets/:id',auth('tickets'),(req,res)=>{const t=getT(req.params.id);if(!t)return err(res,404,'Ticket nicht gefunden');res.json({...t,messages:msgs(t.id)})});
app.post('/api/tickets/:id/messages',auth('tickets'),(req,res)=>{const t=getT(req.params.id);if(!t||t.status==='geschlossen')return err(res,400,'Ticket ist geschlossen');res.json(addMessage(t.id,req.user.username,1,req.body.content)||{})});
function setTicket(req,res,f,action){const t=getT(req.params.id);if(!t)return err(res,404,'Ticket nicht gefunden');
  db.prepare(`UPDATE tickets SET ${Object.keys(f).map(k=>k+'=?').join(',')},updated=unixepoch() WHERE id=?`).run(...Object.values(f),t.id);
  db.log(req.user.username,`${action} (Ticket #${t.id})`);const n=getT(t.id);emit('ticket',n);bot.ticketUpdate(n);res.json(n)}
app.post('/api/tickets/:id/claim',auth('tickets'),(req,res)=>setTicket(req,res,{assignee:req.user.username,status:'in_bearbeitung'},'hat ein Ticket übernommen'));
app.post('/api/tickets/:id/status',auth('tickets'),(req,res)=>ST.includes(req.body.status)?setTicket(req,res,{status:req.body.status},`hat den Status auf „${req.body.status}“ gesetzt`):err(res,400,'Ungültiger Status'));

// --- Formulare & Bewerbungen ---
const form=f=>({...f,questions:JSON.parse(f.questions)});
const getA=id=>{const a=db.prepare('SELECT * FROM applications WHERE id=?').get(id);return a&&{...a,answers:JSON.parse(a.answers)}};
app.get('/api/public/forms',(req,res)=>res.json(db.prepare('SELECT id,name,questions FROM forms WHERE active=1').all().map(form)));
app.get('/api/forms',auth('forms'),(req,res)=>res.json(db.prepare('SELECT * FROM forms').all().map(form)));
app.post('/api/forms',auth('forms'),(req,res)=>{const name=clip(req.body.name,60),q=(Array.isArray(req.body.questions)?req.body.questions:[]).map(x=>clip(x,200)).filter(Boolean).slice(0,20);
  if(!name||!q.length)return err(res,400,'Name und mindestens eine Frage angeben');
  db.prepare('INSERT INTO forms(name,questions) VALUES(?,?)').run(name,JSON.stringify(q));db.log(req.user.username,`hat das Formular „${name}“ erstellt`);res.json({ok:1})});
app.patch('/api/forms/:id',auth('forms'),(req,res)=>{db.prepare('UPDATE forms SET active=? WHERE id=?').run(req.body.active?1:0,req.params.id);res.json({ok:1})});
app.post('/api/public/applications',(req,res)=>{const b=req.body||{},f=db.prepare('SELECT * FROM forms WHERE id=? AND active=1').get(b.form_id),name=clip(b.name,60),did=clip(b.discord_id,20);
  if(!f||!name||!Array.isArray(b.answers))return err(res,400,'Bitte Formular und Namen ausfüllen');
  if(did&&!/^\d{17,20}$/.test(did))return err(res,400,'Die Discord-ID besteht aus 17–20 Ziffern');
  const answers=JSON.parse(f.questions).map((q,i)=>({q,a:clip(b.answers[i],1500)}));
  const id=db.prepare('INSERT INTO applications(form,name,discord_id,answers) VALUES(?,?,?,?)').run(f.name,name,did||null,JSON.stringify(answers)).lastInsertRowid;
  const a=getA(id);emit('application:new',a);bot.postApplication(a);res.json({id})});
app.get('/api/applications',auth('applications'),(req,res)=>res.json(db.prepare('SELECT id FROM applications ORDER BY id DESC').all().map(r=>getA(r.id))));
function decide(id,status,reason,by){if(!['angenommen','abgelehnt'].includes(status))throw Error('Ungültiger Status');
  const a=getA(id);if(!a)throw Error('Bewerbung nicht gefunden');if(a.status!=='ausstehend')throw Error('Bewerbung wurde bereits entschieden');
  db.prepare('UPDATE applications SET status=?,reason=?,decided_by=? WHERE id=?').run(status,clip(reason,1000)||null,by,id);
  db.log(by,`hat Bewerbung #${id} ${status}`);const n=getA(id);emit('application',n);bot.decided(n);return n}
app.post('/api/applications/:id/decide',auth('applications'),(req,res)=>{try{res.json(decide(+req.params.id,req.body.status,req.body.reason,req.user.username))}catch(e){err(res,400,e.message)}});

// --- Teamverwaltung ---
const perms=p=>JSON.stringify((Array.isArray(p)?p:[]).filter(x=>PERMS.includes(x)));
app.get('/api/team',auth('team'),(req,res)=>res.json(db.prepare('SELECT id,username,role,perms,created FROM users').all().map(u=>({...u,perms:JSON.parse(u.perms)}))));
app.post('/api/team',auth('team'),(req,res)=>{const {username,password,role}=req.body;
  if(!/^[\w.-]{3,32}$/.test(username||''))return err(res,400,'Benutzername: 3–32 Zeichen (Buchstaben, Zahlen, . _ -)');
  if(String(password||'').length<8)return err(res,400,'Startpasswort braucht mindestens 8 Zeichen');
  if(!ROLES.includes(role))return err(res,400,'Ungültige Rolle');if(role==='admin'&&req.user.role!=='admin')return err(res,403,'Nur Admins können Admins ernennen');
  try{db.prepare('INSERT INTO users(username,pw,role,perms) VALUES(?,?,?,?)').run(username,bcrypt.hashSync(password,12),role,perms(req.body.perms))}catch{return err(res,409,'Benutzername ist schon vergeben')}
  db.log(req.user.username,`hat ${username} als ${role} hinzugefügt`);emit('team');res.json({ok:1})});
const guard=(req,res)=>{const u=db.prepare('SELECT * FROM users WHERE id=?').get(req.params.id);if(!u)return err(res,404,'Mitglied nicht gefunden');
  if(u.username==='MilanHD'||u.id===req.user.id)return err(res,403,'Dieses Konto kann hier nicht geändert werden');if(u.role==='admin'&&req.user.role!=='admin')return err(res,403,'Nur Admins können Admins ändern');return u};
app.patch('/api/team/:id',auth('team'),(req,res)=>{const u=guard(req,res);if(!u.id)return;const role=req.body.role;
  if(!ROLES.includes(role)||(role==='admin'&&req.user.role!=='admin'))return err(res,403,'Diese Rolle darfst du nicht vergeben');
  db.prepare('UPDATE users SET role=?,perms=? WHERE id=?').run(role,perms(req.body.perms),u.id);db.log(req.user.username,`hat Rolle/Rechte von ${u.username} geändert`);emit('team');res.json({ok:1})});
app.delete('/api/team/:id',auth('team'),(req,res)=>{const u=guard(req,res);if(!u.id)return;db.prepare('DELETE FROM users WHERE id=?').run(u.id);db.log(req.user.username,`hat ${u.username} entfernt`);emit('team');res.json({ok:1})});

server.listen(process.env.PORT||3000,()=>console.log('DiamondBot-Dashboard läuft auf Port '+(process.env.PORT||3000)));
